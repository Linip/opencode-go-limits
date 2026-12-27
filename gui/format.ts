import type { GuiOptions, Meter, MeterKey, MeterThresholds, MeterTone, MeterView, UsageSource } from "./types"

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

export const GO_PROVIDER_ID = "opencode-go"

export const DEFAULT_THRESHOLDS: MeterThresholds = {
  warningAt: 70,
  dangerAt: 90,
}

export const DEFAULT_REFRESH_INTERVAL_MS = 60_000
export const MIN_REFRESH_INTERVAL_MS = 10_000
export const MAX_REFRESH_INTERVAL_MS = 600_000
export const STARTUP_RETRY_DELAYS_MS = [500, 1_500, 3_000, 5_000] as const
export const USAGE_SETTLE_DELAY_MS = 1_500
export const CREDENTIAL_SETTLE_DELAY_MS = 300
export const CLOCK_TICK_MS = 30_000

export type ProgressTone = "success" | "warning" | "danger"
export type StatusToken = "status-success" | "status-warning" | "status-danger"

export function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function usedPercent(value: number): number {
  return Math.round(clamp(value, 0, 100))
}

export function meterTone(meter: Pick<Meter, "status" | "percent">, thresholds: MeterThresholds = DEFAULT_THRESHOLDS): MeterTone {
  if (meter.status !== "ok") return "danger"
  const percent = usedPercent(meter.percent)
  if (percent >= thresholds.dangerAt) return "danger"
  if (percent >= thresholds.warningAt) return "warning"
  return "ok"
}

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

export function msUntil(resetsAt: string, now: number = Date.now()): number {
  const target = Date.parse(resetsAt)
  if (!Number.isFinite(target)) return Number.NaN
  return target - now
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

/** Local reset time in Russian, e.g. `27 дек. 2026 г., 08:56`. */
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

export function resetRelative(countdownVerbose: string): string {
  if (countdownVerbose === "—") return ""
  if (countdownVerbose === "меньше минуты") return " · вот-вот"
  return ` · через ${countdownVerbose}`
}

export function describeMeter(
  key: MeterKey,
  meter: Meter,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  formatReset: (resetsAt: string) => string = (resetsAt) => formatResetLocal(resetsAt),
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
    remaining,
    remainingText: `${remaining}%`,
    tone: meterTone(meter, thresholds),
    limited: meter.status !== "ok",
    countdownCompact: formatCountdownCompact(msLeft),
    countdownVerbose: formatCountdownVerbose(msLeft),
    resetLocal: formatReset(meter.resetsAt),
  }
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

export function sourceDescription(source: UsageSource): string {
  return source.kind === "env" ? `переменная окружения ${source.label}` : `подключение «${source.label}»`
}

export function isTransientStartupError(code: string): boolean {
  return (
    code === "network_error" ||
    code === "timeout" ||
    code === "http_error" ||
    code === "invalid_response" ||
    code === "rpc_error" ||
    code === "internal" ||
    code.startsWith("rpc.")
  )
}

export function normalizeThresholds(input: unknown): MeterThresholds {
  const raw = isRecord(input) ? input : {}
  const warningAt =
    typeof raw.warningAt === "number" && Number.isFinite(raw.warningAt)
      ? clamp(raw.warningAt, 0, 100)
      : DEFAULT_THRESHOLDS.warningAt
  const dangerCandidate =
    typeof raw.dangerAt === "number" && Number.isFinite(raw.dangerAt)
      ? clamp(raw.dangerAt, 0, 100)
      : DEFAULT_THRESHOLDS.dangerAt
  return {
    warningAt,
    dangerAt: Math.max(warningAt, dangerCandidate),
  }
}

export function normalizeGuiOptions(input: unknown): GuiOptions {
  const raw = isRecord(input) ? input : {}
  const refreshIntervalMs =
    typeof raw.refreshIntervalMs === "number" && Number.isFinite(raw.refreshIntervalMs)
      ? Math.min(MAX_REFRESH_INTERVAL_MS, Math.max(MIN_REFRESH_INTERVAL_MS, Math.round(raw.refreshIntervalMs)))
      : DEFAULT_REFRESH_INTERVAL_MS
  return {
    refreshIntervalMs,
    // `showTitlebar` is the legacy name of the session-header pill option.
    showSessionHeader: raw.showSessionHeader !== false && raw.showTitlebar !== false,
    showModelPicker: raw.showModelPicker === true,
    thresholds: normalizeThresholds(raw),
    integrationId:
      typeof raw.integrationId === "string" && raw.integrationId.trim() ? raw.integrationId.trim() : "opencode-go",
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
