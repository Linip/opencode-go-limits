import type { Meter, MeterKey } from "./rpc"

export const SIDEBAR_BAR_WIDTH = 10
export const DIALOG_BAR_WIDTH = 36

export interface MeterDescriptor {
  readonly key: MeterKey
  readonly label: string
  readonly shortLabel: string
}

export const METERS: readonly MeterDescriptor[] = [
  { key: "rolling", label: "5-часовое окно", shortLabel: "5ч" },
  { key: "weekly", label: "Недельное окно", shortLabel: "Нед" },
  { key: "monthly", label: "Месячное окно", shortLabel: "Мес" },
]

export type MeterTone = "ok" | "warning" | "danger"

export interface MeterThresholds {
  /** Percent from which the meter turns yellow. */
  readonly warningAt: number
  /** Percent from which the meter turns red. */
  readonly dangerAt: number
}

export const DEFAULT_THRESHOLDS: MeterThresholds = {
  warningAt: 70,
  dangerAt: 90,
}

export interface MeterView {
  readonly key: MeterKey
  readonly label: string
  readonly shortLabel: string
  readonly percent: number
  /** Example: `"3%"` or `"100%"`. */
  readonly percentText: string
  /** Right-aligned for the compact sidebar: `"  3%"`, `" 19%"`, `"100%"`. */
  readonly percentColumn: string
  readonly remaining: number
  readonly remainingText: string
  readonly tone: MeterTone
  readonly limited: boolean
  readonly countdownCompact: string
  readonly countdownVerbose: string
  readonly resetLocal: string
}

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function usedPercent(value: number): number {
  return Math.round(clamp(value, 0, 100))
}

/**
 * Splits a progress bar into filled and empty cells. Any non-zero usage shows
 * at least one filled cell, and anything below 100% leaves at least one empty.
 */
export function barSegments(percent: number, width: number): { readonly filled: string; readonly empty: string } {
  const cells = Math.max(0, Math.floor(width))
  if (cells === 0) return { filled: "", empty: "" }
  const value = clamp(percent, 0, 100)
  let count: number
  if (value <= 0) count = 0
  else if (value >= 100) count = cells
  else count = Math.min(cells - 1, Math.max(1, Math.floor((value / 100) * cells)))
  return {
    filled: "█".repeat(count),
    empty: "░".repeat(cells - count),
  }
}

export function progressBar(percent: number, width: number): string {
  const { filled, empty } = barSegments(percent, width)
  return filled + empty
}

export function meterTone(meter: Pick<Meter, "status" | "percent">, thresholds: MeterThresholds = DEFAULT_THRESHOLDS): MeterTone {
  if (meter.status !== "ok") return "danger"
  const percent = usedPercent(meter.percent)
  if (percent >= thresholds.dangerAt) return "danger"
  if (percent >= thresholds.warningAt) return "warning"
  return "ok"
}

export function formatCountdownCompact(msLeft: number): string {
  if (!Number.isFinite(msLeft)) return "—"
  if (msLeft <= 0) return "сейчас"
  const totalMinutes = Math.floor(msLeft / 60_000)
  if (totalMinutes < 1) return "<1м"
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  if (days > 0) return `${days}д ${hours}ч`
  if (hours > 0) return `${hours}ч ${minutes}м`
  return `${minutes}м`
}

export function formatCountdownVerbose(msLeft: number): string {
  if (!Number.isFinite(msLeft)) return "—"
  if (msLeft <= 0) return "меньше минуты"
  const totalMinutes = Math.floor(msLeft / 60_000)
  if (totalMinutes < 1) return "меньше минуты"
  const days = Math.floor(totalMinutes / 1440)
  const hours = Math.floor((totalMinutes % 1440) / 60)
  const minutes = totalMinutes % 60
  const parts: string[] = []
  if (days > 0) parts.push(`${days} д`)
  if (hours > 0 || days > 0) parts.push(`${hours} ч`)
  parts.push(`${minutes} мин`)
  return parts.join(" ")
}

/** `ms` between `resetsAt` and `now`; NaN when `resetsAt` is not a valid date. */
export function msUntil(resetsAt: string, now: number = Date.now()): number {
  const target = Date.parse(resetsAt)
  if (!Number.isFinite(target)) return Number.NaN
  return target - now
}

/** Local reset time in Russian, e.g. `27 дек. 2026 г., 06:36`. */
export function formatResetLocal(
  resetsAt: string,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  const date = new Date(resetsAt)
  if (Number.isNaN(date.getTime())) return "—"
  try {
    return new Intl.DateTimeFormat(options.locale ?? "ru-RU", {
      day: "numeric",
      month: "short",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: options.timeZone,
    }).format(date)
  } catch {
    return "—"
  }
}

/** Local wall-clock time of a fetch, e.g. `05:31`. */
export function formatUpdatedAt(
  epochMs: number,
  options: { readonly timeZone?: string; readonly locale?: string } = {},
): string {
  const date = new Date(epochMs)
  if (Number.isNaN(date.getTime())) return "—"
  try {
    return new Intl.DateTimeFormat(options.locale ?? "ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: options.timeZone,
    }).format(date)
  } catch {
    return "—"
  }
}

export function describeMeter(
  key: MeterKey,
  meter: Meter,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  timeZone?: string,
): MeterView {
  const descriptor = METERS.find((item) => item.key === key) ?? METERS[0]!
  const percent = usedPercent(meter.percent)
  const remaining = Math.max(0, 100 - percent)
  const msLeft = msUntil(meter.resetsAt, now)
  return {
    key,
    label: descriptor.label,
    shortLabel: descriptor.shortLabel,
    percent,
    percentText: `${percent}%`,
    percentColumn: `${String(percent).padStart(3)}%`,
    remaining,
    remainingText: `${remaining}%`,
    tone: meterTone(meter, thresholds),
    limited: meter.status !== "ok",
    countdownCompact: formatCountdownCompact(msLeft),
    countdownVerbose: formatCountdownVerbose(msLeft),
    resetLocal: formatResetLocal(meter.resetsAt, { timeZone }),
  }
}

/** Short sidebar-safe explanation for when there is no data yet. */
export function compactError(code: string | undefined): string {
  switch (code) {
    case "not_connected":
      return "не подключён — /connect"
    case "credential_unavailable":
      return "ключ недоступен — /connect"
    case "unsupported_credential":
      return "нужен API-ключ Go"
    case "unauthorized":
      return "ключ отклонён — /connect"
    case "forbidden":
      return "подписка Go не активна"
    case "timeout":
      return "сервис не ответил"
    case "network_error":
      return "нет связи с сервисом"
    case "invalid_response":
      return "некорректный ответ"
    case "http_error":
      return "ошибка сервиса"
    case "aborted":
      return "обновление отменено"
    default:
      return "ошибка обновления"
  }
}

export function normalizeThresholds(input: unknown): MeterThresholds {
  const raw = isRecord(input) ? input : {}
  const warningAt = typeof raw.warningAt === "number" && Number.isFinite(raw.warningAt) ? clamp(raw.warningAt, 0, 100) : DEFAULT_THRESHOLDS.warningAt
  const dangerCandidate =
    typeof raw.dangerAt === "number" && Number.isFinite(raw.dangerAt) ? clamp(raw.dangerAt, 0, 100) : DEFAULT_THRESHOLDS.dangerAt
  return {
    warningAt,
    dangerAt: Math.max(warningAt, dangerCandidate),
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
