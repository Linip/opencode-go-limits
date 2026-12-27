/**
 * Pure contract shared by the server, TUI and GUI halves.
 * Keep this folder free of host, Solid and Intl dependencies: the Desktop GUI
 * runtime loads it as part of the `gui/` plugin folder, while the server/TUI
 * import the same files relative to the package root.
 */

export type MeterKey = "rolling" | "weekly" | "monthly"

export interface Meter {
  status: string
  percent: number
  resetsAt: string
}

export interface UsageMeters {
  rolling: Meter
  weekly: Meter
  monthly: Meter
}

export interface UsageSource {
  kind: "connection" | "env"
  label: string
}

export interface UsageSnapshot {
  usage: UsageMeters
  fetchedAt: number
  source: UsageSource
}

export interface UsageErrorInfo {
  code: string
  message: string
}

export const USAGE_ERROR_CODES = [
  "not_connected",
  "credential_unavailable",
  "unsupported_credential",
  "unauthorized",
  "forbidden",
  "http_error",
  "timeout",
  "network_error",
  "invalid_response",
  "aborted",
  "internal",
] as const

export type UsageErrorCode = (typeof USAGE_ERROR_CODES)[number]

export const DEFAULT_INTEGRATION_ID = "opencode-go"
export const DEFAULT_API_KEY_ENV = "OPENCODE_API_KEY"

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
  readonly remaining: number
  readonly remainingText: string
  readonly tone: MeterTone
  readonly limited: boolean
  readonly countdownCompact: string
  readonly countdownVerbose: string
  /** Milliseconds until reset; `NaN` when `resetsAt` is invalid. */
  readonly msLeft: number
  readonly resetLocal: string
}

export const DEFAULT_REFRESH_INTERVAL_MS = 60_000
export const MIN_REFRESH_INTERVAL_MS = 10_000
export const MAX_REFRESH_INTERVAL_MS = 600_000
export const STARTUP_RETRY_DELAYS_MS = [500, 1_500, 3_000, 5_000] as const
export const USAGE_SETTLE_DELAY_MS = 1_500
export const CREDENTIAL_SETTLE_DELAY_MS = 300
export const CLOCK_TICK_MS = 30_000

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}
