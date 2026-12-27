import { describe, expect, test } from "bun:test"
import {
  DEFAULT_THRESHOLDS,
  METERS,
  barSegments,
  compactError,
  describeMeter,
  draftResetLabel,
  formatCountdownCompact,
  formatCountdownVerbose,
  formatResetLocal,
  formatUpdatedAt,
  meterTone,
  msUntil,
  normalizeThresholds,
  progressBar,
  relativeResetText,
  usedPercent,
} from "../src/format"

const NOW = Date.parse("2026-12-27T03:00:00.000Z")

describe("progress bar", () => {
  test("0% and 100% fill the expected cells", () => {
    expect(barSegments(0, 10)).toEqual({ filled: "", empty: "░".repeat(10) })
    expect(barSegments(100, 10)).toEqual({ filled: "█".repeat(10), empty: "" })
  })

  test("keeps at least one cell for any non-zero usage below 100%", () => {
    expect(barSegments(1, 10)).toEqual({ filled: "█", empty: "░".repeat(9) })
    expect(barSegments(3, 10)).toEqual({ filled: "█", empty: "░".repeat(9) })
    expect(barSegments(50, 10)).toEqual({ filled: "█".repeat(5), empty: "░".repeat(5) })
    expect(barSegments(99, 10)).toEqual({ filled: "█".repeat(9), empty: "░" })
  })

  test("clamps out-of-range and invalid values", () => {
    expect(barSegments(-20, 10)).toEqual({ filled: "", empty: "░".repeat(10) })
    expect(barSegments(250, 10)).toEqual({ filled: "█".repeat(10), empty: "" })
    expect(barSegments(Number.NaN, 10)).toEqual({ filled: "", empty: "░".repeat(10) })
    expect(barSegments(50, 0)).toEqual({ filled: "", empty: "" })
  })

  test("progressBar joins filled and empty segments", () => {
    expect(progressBar(30, 10)).toBe("███░░░░░░░")
    expect(usedPercent(69.6)).toBe(70)
    expect(usedPercent(-1)).toBe(0)
    expect(usedPercent(101)).toBe(100)
    expect(usedPercent(Number.NaN)).toBe(0)
  })
})

describe("meter tone", () => {
  test("uses thresholds for ok meters", () => {
    expect(meterTone({ status: "ok", percent: 0 })).toBe("ok")
    expect(meterTone({ status: "ok", percent: 69 })).toBe("ok")
    expect(meterTone({ status: "ok", percent: 70 })).toBe("warning")
    expect(meterTone({ status: "ok", percent: 89 })).toBe("warning")
    expect(meterTone({ status: "ok", percent: 90 })).toBe("danger")
    expect(meterTone({ status: "ok", percent: 100 })).toBe("danger")
  })

  test("any rate-limited or unknown status is danger regardless of percent", () => {
    expect(meterTone({ status: "rate-limited", percent: 0 })).toBe("danger")
    expect(meterTone({ status: "paused", percent: 10 })).toBe("danger")
  })

  test("supports custom thresholds", () => {
    expect(meterTone({ status: "ok", percent: 40 }, { warningAt: 50, dangerAt: 60 })).toBe("ok")
    expect(meterTone({ status: "ok", percent: 55 }, { warningAt: 50, dangerAt: 60 })).toBe("warning")
    expect(meterTone({ status: "ok", percent: 60 }, { warningAt: 50, dangerAt: 60 })).toBe("danger")
  })
})

describe("countdown formatting", () => {
  test("compact format", () => {
    expect(formatCountdownCompact(2 * 3600_000 + 14 * 60_000 + 30_000)).toBe("2ч 14м")
    expect(formatCountdownCompact(2 * 3600_000)).toBe("2ч 0м")
    expect(formatCountdownCompact(30 * 60_000)).toBe("30м")
    expect(formatCountdownCompact(40_000)).toBe("<1м")
    expect(formatCountdownCompact(0)).toBe("сейчас")
    expect(formatCountdownCompact(-5000)).toBe("сейчас")
    expect(formatCountdownCompact(26 * 3600_000 + 20 * 60_000)).toBe("1д 2ч")
    expect(formatCountdownCompact(Number.NaN)).toBe("—")
  })

  test("verbose format", () => {
    expect(formatCountdownVerbose(2 * 3600_000 + 14 * 60_000 + 59_000)).toBe("2 ч 14 мин")
    expect(formatCountdownVerbose(45 * 60_000 + 500)).toBe("45 мин")
    expect(formatCountdownVerbose(20 * 24 * 3600_000 + 5 * 3600_000 + 12 * 60_000)).toBe("20 д 5 ч 12 мин")
    expect(formatCountdownVerbose(24 * 3600_000 + 5 * 60_000)).toBe("1 д 0 ч 5 мин")
    expect(formatCountdownVerbose(30_000)).toBe("меньше минуты")
    expect(formatCountdownVerbose(0)).toBe("меньше минуты")
    expect(formatCountdownVerbose(-1)).toBe("меньше минуты")
    expect(formatCountdownVerbose(Number.NaN)).toBe("—")
  })

  test("msUntil handles valid and invalid dates", () => {
    expect(msUntil("2026-12-27T05:00:00.000Z", NOW)).toBe(2 * 3600_000)
    expect(msUntil("not a date", NOW)).toBe(Number.NaN)
  })
})

describe("relative reset helpers", () => {
  test("derive dialog and draft labels from raw milliseconds", () => {
    expect(relativeResetText(Number.NaN)).toBe("")
    expect(relativeResetText(-1)).toBe(" · вот-вот")
    expect(relativeResetText(30_000)).toBe(" · вот-вот")
    expect(relativeResetText(2 * 3600_000 + 14 * 60_000)).toBe(" · через 2 ч 14 мин")

    expect(draftResetLabel(Number.NaN)).toBe("сброс —")
    expect(draftResetLabel(-1)).toBe("сброс вот-вот")
    expect(draftResetLabel(30_000)).toBe("сброс <1м")
    expect(draftResetLabel(2 * 3600_000 + 56 * 60_000)).toBe("сброс через 2ч 56м")
  })
})

describe("local date formatting", () => {
  test("formats reset time in Russian", () => {
    expect(formatResetLocal("2026-12-27T03:36:59.000Z", { timeZone: "UTC" })).toBe("27 дек. 2026 г., 03:36")
    expect(formatResetLocal("2027-01-16T11:21:16.000Z", { timeZone: "UTC" })).toBe("16 янв. 2027 г., 11:21")
    expect(formatResetLocal("bad", { timeZone: "UTC" })).toBe("—")
  })

  test("formats fetch time", () => {
    expect(formatUpdatedAt(Date.parse("2026-12-27T03:05:00.000Z"), { timeZone: "UTC" })).toBe("03:05")
    expect(formatUpdatedAt(Date.parse("2026-12-27T03:05:00.000Z"), { timeZone: "Europe/Moscow" })).toBe("06:05")
  })
})

describe("describeMeter", () => {
  test("returns formatted fields for an active meter", () => {
    const view = describeMeter(
      "weekly",
      { status: "ok", percent: 19, resetsAt: "2026-12-28T00:00:00.000Z" },
      NOW,
      DEFAULT_THRESHOLDS,
      "UTC",
    )
    expect(view).toEqual({
      key: "weekly",
      label: "Недельное окно",
      shortLabel: "Нед",
      percent: 19,
      percentText: "19%",
      percentColumn: " 19%",
      remaining: 81,
      remainingText: "81%",
      tone: "ok",
      limited: false,
      countdownCompact: "21ч 0м",
      countdownVerbose: "21 ч 0 мин",
      msLeft: 21 * 3600_000,
      resetLocal: "28 дек. 2026 г., 00:00",
    })
  })

  test("pads single-digit percentages and marks a rate-limited meter", () => {
    const view = describeMeter(
      "rolling",
      { status: "rate-limited", percent: 100, resetsAt: "2026-12-27T08:00:00.000Z" },
      NOW,
      DEFAULT_THRESHOLDS,
      "UTC",
    )
    expect(view.percentText).toBe("100%")
    expect(view.percentColumn).toBe("100%")
    expect(view.remaining).toBe(0)
    expect(view.tone).toBe("danger")
    expect(view.limited).toBe(true)
    expect(view.countdownVerbose).toBe("5 ч 0 мин")

    const small = describeMeter("rolling", { status: "ok", percent: 3, resetsAt: "2026-12-27T08:00:00.000Z" }, NOW)
    expect(small.percentColumn).toBe("  3%")

    const full = describeMeter("monthly", { status: "ok", percent: 100, resetsAt: "2027-01-16T11:21:16.000Z" }, NOW)
    expect(full.limited).toBe(true)
    expect(full.tone).toBe("danger")
  })

  test("exposes the three meters in display order", () => {
    expect(METERS.map((meter) => meter.key)).toEqual(["rolling", "weekly", "monthly"])
    expect(METERS.map((meter) => meter.shortLabel)).toEqual(["5ч", "Нед", "Мес"])
  })
})

describe("compact errors and thresholds", () => {
  test("maps server error codes to short sidebar labels", () => {
    expect(compactError("not_connected")).toContain("/connect")
    expect(compactError("unauthorized")).toContain("/connect")
    expect(compactError("forbidden")).toBe("подписка Go не активна")
    expect(compactError("timeout")).toBe("сервис не ответил")
    expect(compactError("network_error")).toBe("нет связи с сервисом")
    expect(compactError("invalid_response")).toBe("некорректный ответ")
    expect(compactError("http_error")).toBe("ошибка сервиса")
    expect(compactError("something_new")).toBe("ошибка обновления")
    expect(compactError(undefined)).toBe("ошибка обновления")
  })

  test("normalizes thresholds", () => {
    expect(normalizeThresholds(undefined)).toEqual(DEFAULT_THRESHOLDS)
    expect(normalizeThresholds({ warningAt: 50, dangerAt: 80 })).toEqual({ warningAt: 50, dangerAt: 80 })
    expect(normalizeThresholds({ warningAt: -10, dangerAt: 120 })).toEqual({ warningAt: 0, dangerAt: 100 })
    expect(normalizeThresholds({ warningAt: 80, dangerAt: 60 })).toEqual({ warningAt: 80, dangerAt: 80 })
    expect(normalizeThresholds({ warningAt: "x", dangerAt: Number.NaN })).toEqual(DEFAULT_THRESHOLDS)
  })
})
