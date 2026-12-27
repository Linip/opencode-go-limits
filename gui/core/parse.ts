import { isRecord, type Meter } from "./types"

export type MeterParseFailure = "shape" | "percent" | "resetsAt"

export type MeterParseResult =
  | { readonly ok: true; readonly meter: Meter }
  | { readonly ok: false; readonly reason: MeterParseFailure }

export function normalizeMeterStatus(value: unknown): string {
  if (typeof value === "string") {
    const trimmed = value.trim()
    if (trimmed.length > 0) return trimmed
  }
  return "ok"
}

function clampPercent(value: number): number {
  if (!Number.isFinite(value)) return 0
  return Math.min(100, Math.max(0, value))
}

/**
 * Validates and normalizes one usage meter payload.
 * Shared by the server parser (which maps failures to localized UsageError
 * messages) and the GUI parser (which maps any failure to `undefined`).
 */
export function parseMeterPayload(value: unknown): MeterParseResult {
  if (!isRecord(value)) return { ok: false, reason: "shape" }
  const percent = value.percent
  if (typeof percent !== "number" || !Number.isFinite(percent)) {
    return { ok: false, reason: "percent" }
  }
  const resetsAt = value.resetsAt
  if (typeof resetsAt !== "string" || !Number.isFinite(Date.parse(resetsAt))) {
    return { ok: false, reason: "resetsAt" }
  }
  return {
    ok: true,
    meter: {
      status: normalizeMeterStatus(value.status),
      percent: clampPercent(percent),
      resetsAt,
    },
  }
}
