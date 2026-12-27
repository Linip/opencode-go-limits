import type { MeterThresholds } from "./core/types"

export type {
  Meter,
  MeterDescriptor,
  MeterKey,
  MeterThresholds,
  MeterTone,
  MeterView,
  UsageErrorInfo,
  UsageMeters,
  UsageSnapshot,
  UsageSource,
} from "./core/types"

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

export interface GuiOptions {
  readonly refreshIntervalMs: number
  readonly showSessionHeader: boolean
  readonly showModelPicker: boolean
  readonly thresholds: MeterThresholds
  readonly integrationId: string
}
