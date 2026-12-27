import { usedPercent } from "./format"
import type {
  GoUsageModel,
  GoUsageWindowModel,
  Meter,
  MeterKey,
  UsageErrorInfo,
  UsageMeters,
  UsageSnapshot,
  UsageSource,
} from "./types"

export interface RpcFailureLike {
  readonly status?: number
  readonly json?: unknown
  readonly text?: string
  readonly error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

/**
 * `Server.RpcAsync` returns the RPC HTTP body, which wraps the method result
 * as `{ output: ... }`. Accept an already unwrapped value as well.
 */
export function unwrapRpcOutput(json: unknown): unknown {
  if (isRecord(json) && Object.prototype.hasOwnProperty.call(json, "output")) return json.output
  return json
}

function parseMeter(value: unknown): Meter | undefined {
  if (!isRecord(value)) return undefined
  const percent = value.percent
  if (typeof percent !== "number" || !Number.isFinite(percent)) return undefined
  const resetsAt = value.resetsAt
  if (typeof resetsAt !== "string" || !Number.isFinite(Date.parse(resetsAt))) return undefined
  const status = typeof value.status === "string" && value.status.trim().length > 0 ? value.status : "ok"
  return { status, percent: clampPercent(percent), resetsAt }
}

function parseSource(value: unknown): UsageSource {
  if (!isRecord(value)) return { kind: "connection", label: "opencode-go" }
  const kind = value.kind === "env" ? "env" : "connection"
  const rawLabel = value.label
  const label = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : kind === "env" ? "OPENCODE_API_KEY" : "opencode-go"
  return { kind, label }
}

/** Validates and normalizes the output of the server RPC method `get`. */
export function parseSnapshot(payload: unknown, now: number = Date.now()): UsageSnapshot | undefined {
  if (!isRecord(payload) || !isRecord(payload.usage)) return undefined
  const raw = payload.usage
  const rolling = parseMeter(raw.rolling)
  const weekly = parseMeter(raw.weekly)
  const monthly = parseMeter(raw.monthly)
  if (!rolling || !weekly || !monthly) return undefined
  const usage: UsageMeters = { rolling, weekly, monthly }
  const fetchedAt = typeof payload.fetchedAt === "number" && Number.isFinite(payload.fetchedAt) ? payload.fetchedAt : now
  return {
    usage,
    fetchedAt,
    source: parseSource(payload.source),
  }
}

function parseJsonText(text: string | undefined): unknown {
  if (typeof text !== "string") return undefined
  const trimmed = text.trim()
  if (!trimmed) return undefined
  try {
    return JSON.parse(trimmed)
  } catch {
    return undefined
  }
}

function nonEmptyString(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined
  const trimmed = value.trim()
  return trimmed.length > 0 ? trimmed : undefined
}

/**
 * Turns a failed `Server.RpcAsync` response into a displayable error.
 * Handles the server RPC error envelope, plain error objects, transport
 * failures and non-JSON responses.
 */
export function parseRpcFailure(response: RpcFailureLike): UsageErrorInfo {
  const json = isRecord(response.json) ? response.json : parseJsonText(response.text)
  const nested = isRecord(json) ? json : undefined
  const errorObject = isRecord(nested?.error) ? nested.error : undefined
  const source = errorObject ?? nested

  const data = isRecord(source?.data) ? source.data : undefined
  let code =
    nonEmptyString(data?.code) ??
    nonEmptyString(source?.code) ??
    (typeof source?.type === "string" && source.type.startsWith("rpc.") ? source.type : undefined)
  const status = typeof response.status === "number" ? response.status : 0

  if (!code) {
    if (status === 0 || nonEmptyString(response.error)) code = "network_error"
    else if (status === 401) code = "unauthorized"
    else if (status === 403) code = "forbidden"
    else if (status >= 500) code = "http_error"
    else code = "rpc_error"
  }

  const structured =
    nonEmptyString(source?.message) ??
    nonEmptyString(nested?.message) ??
    nonEmptyString(nested?.error)
  const text = typeof response.text === "string" ? response.text.trim().slice(0, 200) : ""
  const upstream = structured ?? (code === "network_error" ? undefined : text || undefined)

  let fallback = "Не удалось получить лимиты OpenCode Go."
  if (code === "network_error") {
    fallback = "Не удалось связаться с сервером OpenCode. Проверьте подключение и попробуйте снова."
  } else if (code === "rpc_error") {
    fallback = `Сервер OpenCode не принял запрос лимитов${status ? ` (HTTP ${status})` : ""}. Убедитесь, что серверная часть плагина загружена и обновлена.`
  } else if (code === "http_error") {
    fallback = `Сервис OpenCode Go временно недоступен${status ? ` (HTTP ${status})` : ""}. Попробуйте позже.`
  } else if (code === "unauthorized") {
    fallback = "Ключ OpenCode Go отклонён (HTTP 401). Переподключите OpenCode Go через /connect."
  } else if (code === "forbidden") {
    fallback = "OpenCode Go недоступен для этого ключа (HTTP 403). Проверьте, что подписка Go активна, и при необходимости переподключите её через /connect."
  }

  return { code, message: upstream ?? fallback }
}

function goUsageWindow(meter: Meter): GoUsageWindowModel {
  const resetsAt = Date.parse(meter.resetsAt)
  return {
    percent: usedPercent(meter.percent),
    limited: meter.status !== "ok",
    resetsAt: Number.isFinite(resetsAt) ? resetsAt : 0,
  }
}

/** Maps the server snapshot to the host's model-picker Go usage meter (`Models.SetGoUsage`). */
export function toGoUsage(snapshot: UsageSnapshot): GoUsageModel {
  return {
    rolling: goUsageWindow(snapshot.usage.rolling),
    weekly: goUsageWindow(snapshot.usage.weekly),
    monthly: goUsageWindow(snapshot.usage.monthly),
  }
}

/** Meter keys in display order. */
export const GUI_METER_KEYS: readonly MeterKey[] = ["rolling", "weekly", "monthly"]
