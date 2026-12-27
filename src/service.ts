import type { Meter, MeterKey, UsageMeters, UsageSnapshot, UsageSource } from "./rpc"

export const DEFAULT_INTEGRATION_ID = "opencode-go"
export const DEFAULT_API_KEY_ENV = "OPENCODE_API_KEY"
export const DEFAULT_BASE_URL = "https://opencode.ai/inference/go"
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_CACHE_TTL_MS = 10_000

export type UsageErrorCode =
  | "not_connected"
  | "credential_unavailable"
  | "unsupported_credential"
  | "unauthorized"
  | "forbidden"
  | "http_error"
  | "timeout"
  | "network_error"
  | "invalid_response"
  | "aborted"
  | "internal"

export class UsageError extends Error {
  readonly code: UsageErrorCode
  readonly status?: number

  constructor(code: UsageErrorCode, message: string, options: { status?: number; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause })
    this.name = "UsageError"
    this.code = code
    this.status = options.status
  }
}

export interface ServerOptions {
  readonly integrationId: string
  readonly apiKeyEnv: string
  readonly baseUrl: string
  readonly timeoutMs: number
  readonly cacheTtlMs: number
}

export interface ResolvedCredential {
  readonly key: string
  readonly source: UsageSource
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export interface UsageServiceOptions extends ServerOptions {
  readonly resolveCredential: () => Promise<ResolvedCredential>
  readonly fetch?: FetchLike
  readonly now?: () => number
  readonly userAgent?: string
}

export interface UsageService {
  get(input?: { readonly fresh?: boolean }, signal?: AbortSignal): Promise<UsageSnapshot>
  clearCache(): void
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

function parseMeter(value: unknown, key: MeterKey): Meter {
  if (!isRecord(value)) {
    throw new UsageError("invalid_response", `OpenCode Go вернул неполные данные лимитов (нет поля «${key}»). Попробуйте обновить позже.`)
  }
  const percent = value.percent
  const resetsAt = value.resetsAt
  if (typeof percent !== "number" || !Number.isFinite(percent)) {
    throw new UsageError("invalid_response", `OpenCode Go вернул некорректный процент лимита «${key}». Попробуйте обновить позже.`)
  }
  if (typeof resetsAt !== "string" || !Number.isFinite(Date.parse(resetsAt))) {
    throw new UsageError("invalid_response", `OpenCode Go вернул некорректное время сброса лимита «${key}». Попробуйте обновить позже.`)
  }
  const status = typeof value.status === "string" && value.status.trim().length > 0 ? value.status : "ok"
  return { status, percent: clampPercent(percent), resetsAt }
}

/** Validates the response of `GET /inference/go/v1/usage`. */
export function parseUsageResponse(payload: unknown): UsageMeters {
  if (!isRecord(payload) || !isRecord(payload.usage)) {
    throw new UsageError("invalid_response", "OpenCode Go вернул неожиданный ответ. Попробуйте обновить позже.")
  }
  const usage = payload.usage
  return {
    rolling: parseMeter(usage.rolling, "rolling"),
    weekly: parseMeter(usage.weekly, "weekly"),
    monthly: parseMeter(usage.monthly, "monthly"),
  }
}

function upstreamErrorMessage(payload: unknown): string | undefined {
  if (!isRecord(payload) || !isRecord(payload.error)) return undefined
  const message = payload.error.message
  if (typeof message !== "string") return undefined
  const trimmed = message.trim()
  if (!trimmed) return undefined
  return trimmed.length > 300 ? `${trimmed.slice(0, 297)}...` : trimmed
}

function httpError(status: number, payload: unknown): UsageError {
  const upstream = upstreamErrorMessage(payload)
  if (status === 401) {
    return new UsageError("unauthorized", "Ключ OpenCode Go отклонён (HTTP 401). Переподключите OpenCode Go через /connect.", {
      status,
    })
  }
  if (status === 403) {
    const detail = upstream && upstream !== "OpenCode Go subscription required." ? ` (${upstream})` : ""
    return new UsageError(
      "forbidden",
      `OpenCode Go недоступен для этого ключа (HTTP 403)${detail}. Проверьте, что подписка Go активна, и при необходимости переподключите её через /connect.`,
      { status },
    )
  }
  if (status === 429) {
    return new UsageError("http_error", "Сервис OpenCode Go временно ограничил запросы (HTTP 429). Попробуйте позже.", {
      status,
    })
  }
  if (status >= 500) {
    return new UsageError("http_error", `Сервис OpenCode Go временно недоступен (HTTP ${status}). Попробуйте позже.`, {
      status,
    })
  }
  return new UsageError("http_error", `Сервис OpenCode Go вернул ошибку HTTP ${status}. Попробуйте позже.`, { status })
}

function errorText(error: unknown): string {
  if (error instanceof Error && error.message) return error.message
  return "неизвестная ошибка сети"
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const name = (error as { name?: unknown }).name
  return name === "TimeoutError" || name === "AbortError"
}

function requestSignal(caller: AbortSignal | undefined, timeoutMs: number) {
  const controller = new AbortController()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    controller.abort(new DOMException("The OpenCode Go usage request timed out.", "TimeoutError"))
  }, timeoutMs)
  const onAbort = () => controller.abort(caller?.reason)
  if (caller) {
    if (caller.aborted) controller.abort(caller.reason)
    else caller.addEventListener("abort", onAbort, { once: true })
  }
  return {
    signal: controller.signal,
    didTimeout: () => timedOut,
    cleanup: () => {
      clearTimeout(timer)
      caller?.removeEventListener("abort", onAbort)
    },
  }
}

function requestFailure(error: unknown, caller: AbortSignal | undefined, timedOut: boolean, timeoutMs: number): UsageError {
  if (caller?.aborted) {
    return new UsageError("aborted", "Обновление лимитов OpenCode Go отменено.", { cause: error })
  }
  if (timedOut || isTimeoutError(error)) {
    const seconds = Math.max(1, Math.round(timeoutMs / 1000))
    return new UsageError("timeout", `Сервис OpenCode Go не ответил за ${seconds} с. Попробуйте обновить позже.`, {
      cause: error,
    })
  }
  return new UsageError("network_error", `Не удалось связаться с сервисом OpenCode Go: ${errorText(error)}`, {
    cause: error,
  })
}

/**
 * Creates the usage service used by the server part of the plugin.
 * Keeps a short cache and deduplicates concurrent refreshes; the API key is
 * resolved on every actual request, so reconnecting or rotating it is picked up.
 */
export function createUsageService(options: UsageServiceOptions): UsageService {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const now = options.now ?? (() => Date.now())
  const userAgent = options.userAgent ?? "opencode-go-limits-plugin"
  let cache: { readonly snapshot: UsageSnapshot; readonly expiresAt: number } | undefined
  let inflight: Promise<UsageSnapshot> | undefined

  async function request(signal?: AbortSignal): Promise<UsageSnapshot> {
    let credential: ResolvedCredential
    try {
      credential = await options.resolveCredential()
    } catch (error) {
      if (error instanceof UsageError) throw error
      throw new UsageError("credential_unavailable", "Не удалось прочитать ключ OpenCode Go из OpenCode. Подключите OpenCode Go через /connect.", {
        cause: error,
      })
    }
    if (!credential || typeof credential.key !== "string" || credential.key.length === 0) {
      throw new UsageError("credential_unavailable", "OpenCode не вернул ключ OpenCode Go. Подключите OpenCode Go через /connect.")
    }
    if (signal?.aborted) {
      throw new UsageError("aborted", "Обновление лимитов OpenCode Go отменено.")
    }

    const url = `${options.baseUrl.replace(/\/+$/, "")}/v1/usage`
    const requestState = requestSignal(signal, options.timeoutMs)
    try {
      let response: Response
      let text: string
      try {
        response = await fetchImpl(url, {
          method: "GET",
          headers: {
            Authorization: `Bearer ${credential.key}`,
            Accept: "application/json",
            "User-Agent": userAgent,
          },
          signal: requestState.signal,
        })
        text = await response.text()
      } catch (error) {
        throw requestFailure(error, signal, requestState.didTimeout(), options.timeoutMs)
      }

      let payload: unknown
      let parsed = true
      try {
        payload = JSON.parse(text)
      } catch {
        parsed = false
      }

      if (!response.ok) throw httpError(response.status, payload)
      if (!parsed) {
        throw new UsageError("invalid_response", "OpenCode Go вернул некорректный JSON. Попробуйте обновить позже.")
      }

      const usage = parseUsageResponse(payload)
      return {
        usage,
        fetchedAt: now(),
        source: credential.source,
      }
    } finally {
      requestState.cleanup()
    }
  }

  return {
    get(input, signal) {
      const fresh = input?.fresh === true
      const current = now()
      if (!fresh && cache && cache.expiresAt > current) {
        return Promise.resolve(cache.snapshot)
      }
      if (inflight) return inflight
      const run = request(signal)
        .then((snapshot) => {
          cache = { snapshot, expiresAt: now() + options.cacheTtlMs }
          return snapshot
        })
        .finally(() => {
          if (inflight === run) inflight = undefined
        })
      inflight = run
      return run
    },
    clearCache() {
      cache = undefined
    },
  }
}

function isRecordValue(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function integerInRange(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return fallback
  return Math.min(max, Math.max(min, Math.round(value)))
}

function validHttpUrl(value: string): boolean {
  try {
    const url = new URL(value)
    return url.protocol === "http:" || url.protocol === "https:"
  } catch {
    return false
  }
}

/** Normalizes plugin options coming from OpenCode config (`ctx.options`). */
export function normalizeServerOptions(input: unknown): ServerOptions {
  const raw = isRecordValue(input) ? input : {}
  const baseUrlCandidate = nonEmptyString(raw.baseUrl)
  const baseUrl = baseUrlCandidate && validHttpUrl(baseUrlCandidate) ? baseUrlCandidate.replace(/\/+$/, "") : DEFAULT_BASE_URL
  return {
    integrationId: nonEmptyString(raw.integrationId) ?? DEFAULT_INTEGRATION_ID,
    apiKeyEnv: nonEmptyString(raw.apiKeyEnv) ?? DEFAULT_API_KEY_ENV,
    baseUrl,
    timeoutMs: integerInRange(raw.timeoutMs, 1_000, 60_000, DEFAULT_TIMEOUT_MS),
    cacheTtlMs: integerInRange(raw.cacheTtlMs, 0, 300_000, DEFAULT_CACHE_TTL_MS),
  }
}
