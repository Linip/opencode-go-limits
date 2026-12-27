import { parseMeterPayload } from "../gui/core/parse"
import { sanitizeDisplayText } from "../gui/core/text"
import {
  DEFAULT_API_KEY_ENV,
  DEFAULT_INTEGRATION_ID,
  isRecord,
  type Meter,
  type MeterKey,
  type UsageErrorCode,
  type UsageMeters,
  type UsageSnapshot,
  type UsageSource,
} from "../gui/core/types"

export type { UsageErrorCode } from "../gui/core/types"

export const DEFAULT_BASE_URL = "https://opencode.ai/inference/go"
export const DEFAULT_TIMEOUT_MS = 15_000
export const DEFAULT_CACHE_TTL_MS = 10_000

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

interface InflightRequest {
  readonly fresh: boolean
  readonly controller: AbortController
  readonly promise: Promise<UsageSnapshot>
  waiters: number
}

function parseMeter(value: unknown, key: MeterKey): Meter {
  const parsed = parseMeterPayload(value)
  if (!parsed.ok) {
    if (parsed.reason === "shape") {
      throw new UsageError("invalid_response", `OpenCode Go вернул неполные данные лимитов (нет поля «${key}»). Попробуйте обновить позже.`)
    }
    if (parsed.reason === "percent") {
      throw new UsageError("invalid_response", `OpenCode Go вернул некорректный процент лимита «${key}». Попробуйте обновить позже.`)
    }
    throw new UsageError("invalid_response", `OpenCode Go вернул некорректное время сброса лимита «${key}». Попробуйте обновить позже.`)
  }
  return parsed.meter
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
  return sanitizeDisplayText(message, 300) || undefined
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
  if (error instanceof Error && error.message) {
    return sanitizeDisplayText(error.message, 300) || "неизвестная ошибка сети"
  }
  return "неизвестная ошибка сети"
}

function isTimeoutError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false
  const name = (error as { name?: unknown }).name
  return name === "TimeoutError" || name === "AbortError"
}

function abortedError(): UsageError {
  return new UsageError("aborted", "Обновление лимитов OpenCode Go отменено.")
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
    return abortedError()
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
 * A `fresh` call waits for an in-flight non-fresh request and then starts a new one.
 */
export function createUsageService(options: UsageServiceOptions): UsageService {
  const fetchImpl = options.fetch ?? ((input, init) => globalThis.fetch(input, init))
  const now = options.now ?? (() => Date.now())
  const userAgent = options.userAgent ?? "opencode-go-limits-plugin"
  const usageUrl = new URL("v1/usage", `${options.baseUrl.replace(/\/+$/, "")}/`).toString()
  let cache: { readonly snapshot: UsageSnapshot; readonly expiresAt: number } | undefined
  let inflight: InflightRequest | undefined

  async function request(signal: AbortSignal): Promise<UsageSnapshot> {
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
    if (signal.aborted) throw abortedError()

    const requestState = requestSignal(signal, options.timeoutMs)
    try {
      let response: Response
      let text: string
      try {
        response = await fetchImpl(usageUrl, {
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

  function startFlight(fresh: boolean): InflightRequest {
    const controller = new AbortController()
    const promise = request(controller.signal)
      .then((snapshot) => {
        cache = { snapshot, expiresAt: now() + options.cacheTtlMs }
        return snapshot
      })
      .finally(() => {
        if (inflight?.controller === controller) inflight = undefined
      })
    void promise.catch(() => {})
    return { fresh, controller, promise, waiters: 0 }
  }

  function attach(flight: InflightRequest, signal?: AbortSignal): Promise<UsageSnapshot> {
    if (signal?.aborted) return Promise.reject(abortedError())
    flight.waiters += 1
    return new Promise<UsageSnapshot>((resolve, reject) => {
      let settled = false
      const release = () => {
        if (settled) return
        settled = true
        signal?.removeEventListener("abort", onAbort)
        flight.waiters -= 1
        if (flight.waiters === 0 && inflight?.controller === flight.controller) {
          inflight = undefined
          flight.controller.abort()
        }
      }
      const onAbort = () => {
        if (settled) return
        release()
        reject(abortedError())
      }
      signal?.addEventListener("abort", onAbort, { once: true })
      flight.promise.then(
        (snapshot) => {
          if (settled) return
          release()
          resolve(snapshot)
        },
        (error) => {
          if (settled) return
          release()
          reject(error)
        },
      )
    })
  }

  async function get(input?: { readonly fresh?: boolean }, signal?: AbortSignal): Promise<UsageSnapshot> {
    const fresh = input?.fresh === true
    if (signal?.aborted) throw abortedError()
    const current = now()
    if (!fresh && cache && cache.expiresAt > current) return cache.snapshot

    while (true) {
      const existing = inflight
      if (!existing) {
        if (signal?.aborted) throw abortedError()
        const flight = startFlight(fresh)
        inflight = flight
        return attach(flight, signal)
      }
      if (!fresh || existing.fresh) return attach(existing, signal)

      // A fresh call must not join an already-running non-fresh request.
      try {
        await attach(existing, signal)
      } catch (error) {
        if (signal?.aborted) throw abortedError()
        if (!(error instanceof UsageError)) throw error
      }
      if (signal?.aborted) throw abortedError()
    }
  }

  return {
    get,
    clearCache() {
      cache = undefined
    },
  }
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

function normalizeBaseUrl(value: string | undefined): string {
  if (!value) return DEFAULT_BASE_URL
  try {
    const url = new URL(value)
    if (url.protocol !== "http:" && url.protocol !== "https:") return DEFAULT_BASE_URL
    url.search = ""
    url.hash = ""
    return url.toString().replace(/\/+$/, "")
  } catch {
    return DEFAULT_BASE_URL
  }
}

/** Normalizes plugin options coming from OpenCode config (`ctx.options`). */
export function normalizeServerOptions(input: unknown): ServerOptions {
  const raw = isRecord(input) ? input : {}
  return {
    integrationId: nonEmptyString(raw.integrationId) ?? DEFAULT_INTEGRATION_ID,
    apiKeyEnv: nonEmptyString(raw.apiKeyEnv) ?? DEFAULT_API_KEY_ENV,
    baseUrl: normalizeBaseUrl(nonEmptyString(raw.baseUrl)),
    timeoutMs: integerInRange(raw.timeoutMs, 1_000, 60_000, DEFAULT_TIMEOUT_MS),
    cacheTtlMs: integerInRange(raw.cacheTtlMs, 0, 300_000, DEFAULT_CACHE_TTL_MS),
  }
}
