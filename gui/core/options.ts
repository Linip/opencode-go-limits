import { clamp } from "./format"
import {
  DEFAULT_INTEGRATION_ID,
  DEFAULT_REFRESH_INTERVAL_MS,
  DEFAULT_THRESHOLDS,
  MAX_REFRESH_INTERVAL_MS,
  MIN_REFRESH_INTERVAL_MS,
  isRecord,
  type MeterThresholds,
} from "./types"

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

export function normalizeRefreshIntervalMs(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return DEFAULT_REFRESH_INTERVAL_MS
  return Math.min(MAX_REFRESH_INTERVAL_MS, Math.max(MIN_REFRESH_INTERVAL_MS, Math.round(value)))
}

export function normalizeIntegrationId(value: unknown): string {
  return typeof value === "string" && value.trim() ? value.trim() : DEFAULT_INTEGRATION_ID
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
