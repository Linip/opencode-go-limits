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

export interface GoUsageWindowModel {
  percent: number
  limited: boolean
  resetsAt: number
}

export interface GoUsageModel {
  rolling: GoUsageWindowModel
  weekly: GoUsageWindowModel
  monthly: GoUsageWindowModel
}

export type MeterTone = "ok" | "warning" | "danger"

export interface MeterThresholds {
  readonly warningAt: number
  readonly dangerAt: number
}

export interface MeterView {
  readonly key: MeterKey
  readonly label: string
  readonly shortLabel: string
  readonly percent: number
  readonly percentText: string
  readonly remaining: number
  readonly remainingText: string
  readonly tone: MeterTone
  readonly limited: boolean
  readonly countdownCompact: string
  readonly countdownVerbose: string
  readonly resetLocal: string
}

export interface GuiOptions {
  readonly refreshIntervalMs: number
  readonly showSessionHeader: boolean
  readonly showModelPicker: boolean
  readonly thresholds: MeterThresholds
  readonly integrationId: string
}
