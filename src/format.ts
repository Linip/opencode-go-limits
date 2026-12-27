import {
  DEFAULT_THRESHOLDS,
  type Meter,
  type MeterKey,
  type MeterThresholds,
  type MeterView as CoreMeterView,
} from "../gui/core/types"
import { clamp, describeMeter as describeMeterCore } from "../gui/core/format"

export { METERS, DEFAULT_THRESHOLDS } from "../gui/core/types"
export type {
  MeterDescriptor,
  MeterKey,
  MeterThresholds,
  MeterTone,
} from "../gui/core/types"
export {
  clamp,
  draftResetLabel,
  formatCountdownCompact,
  formatCountdownVerbose,
  meterTone,
  meterViewByKey,
  msUntil,
  relativeResetText,
  sourceDescription,
  usedPercent,
} from "../gui/core/format"
export { normalizeThresholds } from "../gui/core/options"

export const SIDEBAR_BAR_WIDTH = 10
export const DIALOG_BAR_WIDTH = 36

export interface MeterView extends CoreMeterView {
  /** Right-aligned for the compact sidebar: `"  3%"`, `" 19%"`, `"100%"`. */
  readonly percentColumn: string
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
  const view = describeMeterCore(key, meter, now, thresholds, (resetsAt) => formatResetLocal(resetsAt, { timeZone }))
  return {
    ...view,
    percentColumn: `${String(view.percent).padStart(3)}%`,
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
