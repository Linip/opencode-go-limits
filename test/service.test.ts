import { describe, expect, test } from "bun:test"
import {
  DEFAULT_BASE_URL,
  UsageError,
  createUsageService,
  normalizeServerOptions,
  parseUsageResponse,
  type FetchLike,
  type ResolvedCredential,
  type UsageServiceOptions,
} from "../src/service"

const USAGE_PAYLOAD = {
  usage: {
    rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
    weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
    monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
  },
}

const CREDENTIAL: ResolvedCredential = {
  key: "test-secret-key",
  source: { kind: "connection", label: "OpenCode Go" },
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
}

function baseOptions(overrides: Partial<UsageServiceOptions> = {}): UsageServiceOptions {
  return {
    ...normalizeServerOptions(undefined),
    resolveCredential: async () => CREDENTIAL,
    fetch: async () => jsonResponse(USAGE_PAYLOAD),
    now: () => 1_000,
    userAgent: "opencode-go-limits-plugin/test",
    ...overrides,
  }
}

async function usageError(promise: Promise<unknown>): Promise<UsageError> {
  try {
    await promise
  } catch (error) {
    if (error instanceof UsageError) return error
    throw error
  }
  throw new Error("Expected the promise to reject with UsageError")
}

describe("parseUsageResponse", () => {
  test("accepts the documented response", () => {
    expect(parseUsageResponse(USAGE_PAYLOAD)).toEqual({
      rolling: { status: "ok", percent: 30, resetsAt: "2026-11-21T15:00:00.000Z" },
      weekly: { status: "rate-limited", percent: 100, resetsAt: "2026-11-23T00:00:00.000Z" },
      monthly: { status: "ok", percent: 50, resetsAt: "2026-12-01T00:00:00.000Z" },
    })
  })

  test("clamps percentages, defaults missing status and ignores extra fields", () => {
    const parsed = parseUsageResponse({
      usage: {
        rolling: { percent: 120, resetsAt: "2026-11-21T15:00:00.000Z" },
        weekly: { status: " ok ", percent: -5, resetsAt: "2026-11-23T00:00:00.000Z", extra: true },
        monthly: { status: "   ", percent: 12.5, resetsAt: "2026-12-01T00:00:00.000Z" },
      },
      extra: "ignored",
    })
    expect(parsed.rolling).toEqual({ status: "ok", percent: 100, resetsAt: "2026-11-21T15:00:00.000Z" })
    expect(parsed.weekly).toEqual({ status: "ok", percent: 0, resetsAt: "2026-11-23T00:00:00.000Z" })
    expect(parsed.monthly).toEqual({ status: "ok", percent: 12.5, resetsAt: "2026-12-01T00:00:00.000Z" })
  })

  test("rejects malformed responses", async () => {
    for (const payload of [
      null,
      [],
      {},
      { usage: null },
      { usage: { rolling: USAGE_PAYLOAD.usage.rolling, weekly: USAGE_PAYLOAD.usage.weekly } },
      { usage: { ...USAGE_PAYLOAD.usage, rolling: { percent: "30", resetsAt: "2026-11-21T15:00:00.000Z" } } },
      { usage: { ...USAGE_PAYLOAD.usage, monthly: { percent: 50, resetsAt: "nope" } } },
    ]) {
      const error = await usageError(Promise.resolve().then(() => parseUsageResponse(payload)))
      expect(error.code).toBe("invalid_response")
    }
  })
})

describe("createUsageService", () => {
  test("requests the documented endpoint with the resolved key and caches the result", async () => {
    let now = 10_000
    let calls = 0
    const requests: Array<{ url: string; init?: RequestInit }> = []
    const fetchMock: FetchLike = async (url, init) => {
      calls += 1
      requests.push({ url, init })
      return jsonResponse(USAGE_PAYLOAD)
    }
    const service = createUsageService(baseOptions({ fetch: fetchMock, now: () => now }))

    const first = await service.get()
    expect(first).toEqual({
      usage: USAGE_PAYLOAD.usage,
      fetchedAt: 10_000,
      source: CREDENTIAL.source,
    })
    expect(requests).toHaveLength(1)
    expect(requests[0]!.url).toBe(`${DEFAULT_BASE_URL}/v1/usage`)
    expect(requests[0]!.init?.method).toBe("GET")
    expect(requests[0]!.init?.headers).toEqual({
      Authorization: "Bearer test-secret-key",
      Accept: "application/json",
      "User-Agent": "opencode-go-limits-plugin/test",
    })

    // Cached within the TTL.
    now = 15_000
    await service.get()
    expect(calls).toBe(1)

    // Cached response also satisfies explicit non-fresh calls at the boundary.
    now = 20_000
    await service.get()
    expect(calls).toBe(2)

    // fresh bypasses the cache.
    now = 20_001
    await service.get({ fresh: true })
    expect(calls).toBe(3)

    // clearCache forces the next call to refetch.
    service.clearCache()
    await service.get()
    expect(calls).toBe(4)
  })

  test("deduplicates concurrent non-fresh requests", async () => {
    let resolveCredentialCalls = 0
    let fetchCalls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createUsageService(
      baseOptions({
        now: () => 1_000,
        resolveCredential: async () => {
          resolveCredentialCalls += 1
          return CREDENTIAL
        },
        fetch: async () => {
          fetchCalls += 1
          await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const first = service.get()
    const second = service.get()
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(a).toBe(b)
    expect(resolveCredentialCalls).toBe(1)
    expect(fetchCalls).toBe(1)
  })

  test("a fresh call waits for an in-flight non-fresh request and picks up a rotated key", async () => {
    let resolveCredentialCalls = 0
    let fetchCalls = 0
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const service = createUsageService(
      baseOptions({
        now: () => 1_000,
        resolveCredential: async () => {
          resolveCredentialCalls += 1
          return resolveCredentialCalls === 1
            ? CREDENTIAL
            : { key: "rotated-key", source: { kind: "env", label: "OPENCODE_API_KEY" } }
        },
        fetch: async () => {
          fetchCalls += 1
          if (fetchCalls === 1) await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const first = service.get()
    const second = service.get({ fresh: true })
    release?.()
    const [a, b] = await Promise.all([first, second])
    expect(a.source).toEqual(CREDENTIAL.source)
    expect(b.source).toEqual({ kind: "env", label: "OPENCODE_API_KEY" })
    expect(resolveCredentialCalls).toBe(2)
    expect(fetchCalls).toBe(2)
  })

  test("cancelling one waiter does not abort a shared request for another waiter", async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let fetchCalls = 0
    const service = createUsageService(
      baseOptions({
        fetch: async () => {
          fetchCalls += 1
          await gate
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )

    const controller = new AbortController()
    const cancelled = service.get({}, controller.signal)
    const shared = service.get()
    controller.abort()
    expect((await usageError(cancelled)).code).toBe("aborted")

    release?.()
    const snapshot = await shared
    expect(snapshot.usage.monthly.percent).toBe(50)
    expect(fetchCalls).toBe(1)
  })

  test("does not cache failed responses", async () => {
    let calls = 0
    const service = createUsageService(
      baseOptions({
        fetch: async () => {
          calls += 1
          return calls === 1 ? new Response("oops", { status: 503 }) : jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    expect((await usageError(service.get())).code).toBe("http_error")
    expect((await service.get()).usage.monthly.percent).toBe(50)
    expect(calls).toBe(2)
  })

  test("uses a custom base URL without trailing slash", async () => {
    let requestedUrl = ""
    const service = createUsageService(
      baseOptions({
        baseUrl: "http://127.0.0.1:9999/custom/",
        fetch: async (url) => {
          requestedUrl = url
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    await service.get()
    expect(requestedUrl).toBe("http://127.0.0.1:9999/custom/v1/usage")
  })
})

describe("credential handling", () => {
  test("preserves an expected UsageError from the credential resolver", async () => {
    const expected = new UsageError("not_connected", "OpenCode Go не подключён.")
    const service = createUsageService(
      baseOptions({
        resolveCredential: async () => {
          throw expected
        },
      }),
    )
    const error = await usageError(service.get())
    expect(error).toBe(expected)
    expect(error.code).toBe("not_connected")
  })

  test("wraps unexpected resolver failures", async () => {
    const service = createUsageService(
      baseOptions({
        resolveCredential: async () => {
          throw new Error("storage unavailable")
        },
      }),
    )
    const error = await usageError(service.get())
    expect(error.code).toBe("credential_unavailable")
    expect(error.message).toContain("/connect")
  })

  test("rejects an empty key", async () => {
    const service = createUsageService(
      baseOptions({
        resolveCredential: async () => ({ key: "", source: CREDENTIAL.source }),
      }),
    )
    expect((await usageError(service.get())).code).toBe("credential_unavailable")
  })
})

describe("HTTP error mapping", () => {
  test("401 maps to unauthorized with reconnect guidance", async () => {
    const service = createUsageService(baseOptions({ fetch: async () => jsonResponse({ error: "nope" }, 401) }))
    const error = await usageError(service.get())
    expect(error.code).toBe("unauthorized")
    expect(error.status).toBe(401)
    expect(error.message).toContain("401")
    expect(error.message).toContain("/connect")
  })

  test("403 maps to forbidden and includes a non-generic upstream message", async () => {
    const generic = createUsageService(
      baseOptions({
        fetch: async () =>
          jsonResponse({ type: "error", error: { type: "EntitlementError", message: "OpenCode Go subscription required." } }, 403),
      }),
    )
    const genericError = await usageError(generic.get())
    expect(genericError.code).toBe("forbidden")
    expect(genericError.status).toBe(403)
    expect(genericError.message).not.toContain("subscription required")

    const detailed = createUsageService(
      baseOptions({
        fetch: async () => jsonResponse({ error: { message: "Workspace has no active subscription" } }, 403),
      }),
    )
    const detailedError = await usageError(detailed.get())
    expect(detailedError.code).toBe("forbidden")
    expect(detailedError.message).toContain("Workspace has no active subscription")
  })

  test("429 and 5xx map to http_error with the status", async () => {
    for (const [status, text] of [
      [429, "429"],
      [500, "500"],
      [502, "502"],
    ] as const) {
      const service = createUsageService(baseOptions({ fetch: async () => new Response("<html>bad gateway</html>", { status }) }))
      const error = await usageError(service.get())
      expect(error.code).toBe("http_error")
      expect(error.status).toBe(status)
      expect(error.message).toContain(text)
    }
  })

  test("other 4xx statuses map to http_error", async () => {
    const service = createUsageService(baseOptions({ fetch: async () => jsonResponse({}, 404) }))
    const error = await usageError(service.get())
    expect(error.code).toBe("http_error")
    expect(error.status).toBe(404)
    expect(error.message).toContain("404")
  })

  test("200 with invalid JSON or invalid payload maps to invalid_response", async () => {
    const invalidJson = createUsageService(baseOptions({ fetch: async () => new Response("not json", { status: 200 }) }))
    expect((await usageError(invalidJson.get())).code).toBe("invalid_response")

    const invalidPayload = createUsageService(baseOptions({ fetch: async () => jsonResponse({ usage: {} }) }))
    expect((await usageError(invalidPayload.get())).code).toBe("invalid_response")
  })

  test("fetch failures map to network_error without leaking credentials", async () => {
    const service = createUsageService(
      baseOptions({
        fetch: async () => {
          throw new TypeError("fetch failed: connect ECONNREFUSED")
        },
      }),
    )
    const error = await usageError(service.get())
    expect(error.code).toBe("network_error")
    expect(error.message).toContain("ECONNREFUSED")
    expect(error.message).not.toContain("test-secret-key")
  })
})

describe("abort and timeout", () => {
  function hangingFetch(): FetchLike {
    return (_url, init) =>
      new Promise((_resolve, reject) => {
        const signal = init?.signal
        if (!signal) return
        if (signal.aborted) {
          reject(signal.reason ?? new DOMException("Aborted", "AbortError"))
          return
        }
        signal.addEventListener("abort", () => reject(signal.reason ?? new DOMException("Aborted", "AbortError")), {
          once: true,
        })
      })
  }

  test("times out when the upstream service hangs", async () => {
    const service = createUsageService(baseOptions({ timeoutMs: 20, fetch: hangingFetch() }))
    const error = await usageError(service.get())
    expect(error.code).toBe("timeout")
    expect(error.message).toContain("OpenCode Go")
  })

  test("propagates caller cancellation as aborted", async () => {
    const controller = new AbortController()
    const service = createUsageService(baseOptions({ timeoutMs: 5_000, fetch: hangingFetch() }))
    const promise = service.get({}, controller.signal)
    controller.abort()
    const error = await usageError(promise)
    expect(error.code).toBe("aborted")
  })

  test("an already-aborted caller signal prevents the request", async () => {
    let called = false
    const controller = new AbortController()
    controller.abort()
    const service = createUsageService(
      baseOptions({
        fetch: async () => {
          called = true
          return jsonResponse(USAGE_PAYLOAD)
        },
      }),
    )
    const error = await usageError(service.get({}, controller.signal))
    expect(error.code).toBe("aborted")
    expect(called).toBe(false)
  })
})

describe("normalizeServerOptions", () => {
  test("uses documented defaults", () => {
    expect(normalizeServerOptions(undefined)).toEqual({
      integrationId: "opencode-go",
      apiKeyEnv: "OPENCODE_API_KEY",
      baseUrl: "https://opencode.ai/inference/go",
      timeoutMs: 15_000,
      cacheTtlMs: 10_000,
    })
  })

  test("normalizes custom values and clamps ranges", () => {
    expect(
      normalizeServerOptions({
        integrationId: "  my-go  ",
        apiKeyEnv: "MY_GO_KEY",
        baseUrl: "https://example.test/go///",
        timeoutMs: 999_999,
        cacheTtlMs: -50,
      }),
    ).toEqual({
      integrationId: "my-go",
      apiKeyEnv: "MY_GO_KEY",
      baseUrl: "https://example.test/go",
      timeoutMs: 60_000,
      cacheTtlMs: 0,
    })

    expect(normalizeServerOptions({ timeoutMs: 1, cacheTtlMs: 100.6 })).toMatchObject({
      timeoutMs: 1_000,
      cacheTtlMs: 101,
    })
    expect(normalizeServerOptions({ baseUrl: "https://example.test/go/?debug=1#frag" }).baseUrl).toBe(
      "https://example.test/go",
    )
  })

  test("falls back on invalid values", () => {
    expect(
      normalizeServerOptions({
        integrationId: "   ",
        apiKeyEnv: 42,
        baseUrl: "ftp://example.test",
        timeoutMs: "fast",
        cacheTtlMs: Number.POSITIVE_INFINITY,
      }),
    ).toMatchObject({
      integrationId: "opencode-go",
      apiKeyEnv: "OPENCODE_API_KEY",
      baseUrl: DEFAULT_BASE_URL,
      timeoutMs: 15_000,
      cacheTtlMs: 10_000,
    })
  })
})
