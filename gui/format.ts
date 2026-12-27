import {
  DEFAULT_THRESHOLDS,
  type Meter,
  type MeterKey,
  type MeterThresholds,
  type MeterTone,
  type MeterView,
} from "./core/types"
import { describeMeter as describeMeterCore } from "./core/format"
import { normalizeIntegrationId, normalizeRefreshIntervalMs, normalizeThresholds } from "./core/options"
import type { GuiOptions } from "./types"

export type {
  MeterDescriptor,
  MeterKey,
  MeterThresholds,
  MeterTone,
  MeterView,
} from "./core/types"
export {
  DEFAULT_REFRESH_INTERVAL_MS,
  DEFAULT_THRESHOLDS,
  MAX_REFRESH_INTERVAL_MS,
  METERS,
  MIN_REFRESH_INTERVAL_MS,
  STARTUP_RETRY_DELAYS_MS,
  USAGE_SETTLE_DELAY_MS,
  CREDENTIAL_SETTLE_DELAY_MS,
  CLOCK_TICK_MS,
} from "./core/types"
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
} from "./core/format"
export { isTransientStartupError, normalizeIntegrationId, normalizeRefreshIntervalMs, normalizeThresholds } from "./core/options"

export const GO_PROVIDER_ID = "opencode-go"

export type ProgressTone = "success" | "warning" | "danger"
export type StatusToken = "status-success" | "status-warning" | "status-danger"

export function toneToken(tone: MeterTone): StatusToken {
  switch (tone) {
    case "ok":
      return "status-success"
    case "warning":
      return "status-warning"
    case "danger":
      return "status-danger"
  }
}

export function progressTone(tone: MeterTone): ProgressTone {
  switch (tone) {
    case "ok":
      return "success"
    case "warning":
      return "warning"
    case "danger":
      return "danger"
  }
}

const MONTHS_SHORT = [
  "янв.",
  "февр.",
  "мар.",
  "апр.",
  "мая",
  "июн.",
  "июл.",
  "авг.",
  "сент.",
  "окт.",
  "нояб.",
  "дек.",
] as const

function pad2(value: number): string {
  return String(value).padStart(2, "0")
}

/**
 * Local reset time in Russian, e.g. `27 дек. 2026 г., 08:56`.
 * Formatted manually so the GUI runtime does not depend on Intl data.
 */
export function formatResetLocal(resetsAt: string): string {
  const date = new Date(resetsAt)
  if (Number.isNaN(date.getTime())) return "—"
  const month = MONTHS_SHORT[date.getMonth()] ?? ""
  return `${date.getDate()} ${month} ${date.getFullYear()} г., ${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

/** Local wall-clock time of a fetch, e.g. `05:54`. */
export function formatUpdatedAt(epochMs: number): string {
  const date = new Date(epochMs)
  if (Number.isNaN(date.getTime())) return "—"
  return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`
}

export function describeMeter(
  key: MeterKey,
  meter: Meter,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  formatReset: (resetsAt: string) => string = (resetsAt) => formatResetLocal(resetsAt),
): MeterView {
  return describeMeterCore(key, meter, now, thresholds, formatReset)
}

export function compactError(code: string | undefined): string {
  switch (code) {
    case "not_connected":
      return "OpenCode Go не подключён — выполните /connect"
    case "credential_unavailable":
      return "Ключ OpenCode Go недоступен — выполните /connect"
    case "unsupported_credential":
      return "Нужен API-ключ OpenCode Go"
    case "unauthorized":
      return "Ключ OpenCode Go отклонён — выполните /connect"
    case "forbidden":
      return "Подписка OpenCode Go не активна"
    case "timeout":
      return "Сервис OpenCode Go не ответил вовремя"
    case "network_error":
      return "Нет связи с сервером OpenCode"
    case "invalid_response":
      return "OpenCode Go вернул некорректный ответ"
    case "http_error":
      return "Сервис OpenCode Go временно недоступен"
    case "rpc_error":
      return "Серверная часть плагина ещё не загрузилась"
    case "aborted":
      return "Обновление отменено"
    default:
      return "Не удалось загрузить лимиты OpenCode Go"
  }
}

export function isGoProvider(providerId: string | null | undefined): boolean {
  return providerId === GO_PROVIDER_ID
}

export function normalizeGuiOptions(input: unknown): GuiOptions {
  const raw = typeof input === "object" && input !== null && !Array.isArray(input) ? (input as Record<string, unknown>) : {}
  const legacyShowHeader = raw.showTitlebar !== false
  const showSessionHeader = raw.showSessionHeader === undefined ? legacyShowHeader : raw.showSessionHeader !== false
  return {
    refreshIntervalMs: normalizeRefreshIntervalMs(raw.refreshIntervalMs),
    // `showTitlebar` is the legacy name of the session-header pill option.
    // An explicit `showSessionHeader` value wins over the legacy alias.
    showSessionHeader,
    showModelPicker: raw.showModelPicker === true,
    thresholds: normalizeThresholds(raw),
    integrationId: normalizeIntegrationId(raw.integrationId),
  }
}
