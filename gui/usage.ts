import { usedPercent } from "./core/format"
import { looksLikeHtml, sanitizeDisplayText } from "./core/text"
import type { GoUsageModel, GoUsageWindowModel, Meter, UsageErrorInfo, UsageSnapshot } from "./types"

export { parseSnapshot, unwrapRpcOutput } from "./core/snapshot"

export interface RpcFailureLike {
  readonly status?: number
  readonly json?: unknown
  readonly text?: string
  readonly error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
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

  const structuredMessage =
    nonEmptyString(source?.message) ??
    nonEmptyString(nested?.message) ??
    nonEmptyString(nested?.error)
  const structured = structuredMessage ? sanitizeDisplayText(structuredMessage, 500) : undefined
  const rawText = typeof response.text === "string" ? response.text.trim() : ""
  const text =
    rawText && !looksLikeHtml(rawText) ? sanitizeDisplayText(rawText, 200) : ""
  const upstream = structured || (code === "network_error" ? undefined : text || undefined)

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
    limited: meter.status !== "ok" || usedPercent(meter.percent) >= 100,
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
