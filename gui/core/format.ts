import {
  DEFAULT_THRESHOLDS,
  METERS,
  type Meter,
  type MeterKey,
  type MeterThresholds,
  type MeterTone,
  type MeterView,
  type UsageSource,
} from "./types"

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

/** Dialog suffix after the local reset time, e.g. `" · через 2 ч 14 мин"`. */
export function relativeResetText(msLeft: number): string {
  if (!Number.isFinite(msLeft)) return ""
  if (msLeft < 60_000) return " · вот-вот"
  return ` · через ${formatCountdownVerbose(msLeft)}`
}

/** Short draft-strip reset label, e.g. `"сброс через 2ч 56м"`. */
export function draftResetLabel(msLeft: number): string {
  if (!Number.isFinite(msLeft)) return "сброс —"
  if (msLeft <= 0) return "сброс вот-вот"
  if (msLeft < 60_000) return "сброс <1м"
  return `сброс через ${formatCountdownCompact(msLeft)}`
}

export function describeMeter(
  key: MeterKey,
  meter: Meter,
  now: number = Date.now(),
  thresholds: MeterThresholds = DEFAULT_THRESHOLDS,
  formatReset: (resetsAt: string) => string = (resetsAt) => resetsAt,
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
    limited: meter.status !== "ok" || percent >= 100,
    countdownCompact: formatCountdownCompact(msLeft),
    countdownVerbose: formatCountdownVerbose(msLeft),
    msLeft,
    resetLocal: formatReset(meter.resetsAt),
  }
}

export function meterViewByKey(views: readonly MeterView[], key: MeterKey): MeterView | undefined {
  return views.find((view) => view.key === key)
}

export function sourceDescription(source: UsageSource): string {
  return source.kind === "env" ? `переменная окружения ${source.label}` : `подключение «${source.label}»`
}
