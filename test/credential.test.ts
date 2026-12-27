import { afterEach, describe, expect, test } from "bun:test"
import type { Context as PluginContext } from "@opencode/plugin/promise/plugin"
import { resolveCredential } from "../src/credential"
import { UsageError, normalizeServerOptions } from "../src/service"

const ENV_NAME = "OPENCODE_GO_LIMITS_TEST_KEY"
const options = normalizeServerOptions({ apiKeyEnv: ENV_NAME })
const originalEnv = process.env[ENV_NAME]

afterEach(() => {
  if (originalEnv === undefined) delete process.env[ENV_NAME]
  else process.env[ENV_NAME] = originalEnv
})

function makeContext(input: { connection?: unknown; resolve?: () => Promise<unknown> }): PluginContext {
  return {
    integration: {
      connection: {
        active: async () => input.connection,
        resolve: input.resolve ?? (async () => undefined),
      },
    },
  } as unknown as PluginContext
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

describe("resolveCredential", () => {
  test("reads a key from the active connection and prefers its label", async () => {
    const credential = await resolveCredential(
      makeContext({
        connection: { type: "key", label: "  My Go  ", name: "Fallback" },
        resolve: async () => ({ type: "key", key: "secret-key" }),
      }),
      options,
    )
    expect(credential).toEqual({
      key: "secret-key",
      source: { kind: "connection", label: "My Go" },
    })
  })

  test("falls back to the connection name and then the integration id", async () => {
    const named = await resolveCredential(
      makeContext({
        connection: { type: "key", name: "  Named Go  " },
        resolve: async () => ({ type: "key", key: "secret-key" }),
      }),
      options,
    )
    expect(named.source).toEqual({ kind: "connection", label: "Named Go" })

    const fallback = await resolveCredential(
      makeContext({
        connection: { type: "key" },
        resolve: async () => ({ type: "key", key: "secret-key" }),
      }),
      options,
    )
    expect(fallback.source).toEqual({ kind: "connection", label: "opencode-go" })
  })

  test("maps resolve failures and missing values to credential_unavailable", async () => {
    const thrown = await usageError(
      resolveCredential(
        makeContext({
          connection: { type: "key" },
          resolve: async () => {
            throw new Error("storage unavailable")
          },
        }),
        options,
      ),
    )
    expect(thrown.code).toBe("credential_unavailable")
    expect(thrown.message).toContain("/connect")
    expect(thrown.cause).toBeInstanceOf(Error)

    const missing = await usageError(
      resolveCredential(
        makeContext({
          connection: { type: "key" },
          resolve: async () => undefined,
        }),
        options,
      ),
    )
    expect(missing.code).toBe("credential_unavailable")
    expect(missing.message).toContain("/connect")
  })

  test("rejects a connection without a key credential even when env is set", async () => {
    process.env[ENV_NAME] = "env-key"
    const error = await usageError(
      resolveCredential(
        makeContext({
          connection: { type: "oauth", label: "OAuth Go" },
          resolve: async () => ({ type: "oauth", access: "token" }),
        }),
        options,
      ),
    )
    expect(error.code).toBe("unsupported_credential")
    expect(error.message).toContain("OAuth Go")
  })

  test("falls back to the configured environment variable", async () => {
    process.env[ENV_NAME] = "  env-key  "
    const credential = await resolveCredential(makeContext({ connection: undefined }), options)
    expect(credential).toEqual({
      key: "env-key",
      source: { kind: "env", label: ENV_NAME },
    })
  })

  test("reports not_connected with the env variable hint", async () => {
    delete process.env[ENV_NAME]
    const error = await usageError(resolveCredential(makeContext({ connection: undefined }), options))
    expect(error.code).toBe("not_connected")
    expect(error.message).toContain("/connect")
    expect(error.message).toContain(ENV_NAME)
  })
})
