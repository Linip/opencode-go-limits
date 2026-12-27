import { describe, expect, test } from "bun:test"
import {
  DEFAULT_THRESHOLDS,
  METERS,
  compactError,
  describeMeter,
  draftResetLabel,
  formatCountdownCompact,
  formatCountdownVerbose,
  formatResetLocal,
  formatUpdatedAt,
  isGoProvider,
  meterTone,
  normalizeGuiOptions,
  normalizeThresholds,
  progressTone,
  relativeResetText,
  sourceDescription,
  toneToken,
} from "../gui/format"
import { parseRpcFailure, parseSnapshot, toGoUsage, unwrapRpcOutput } from "../gui/usage"

const NOW = Date.parse("2026-12-27T03:00:00.000Z")

function localIso(year: number, monthIndex: number, day: number, hours: number, minutes: number): string {
  return new Date(year, monthIndex, day, hours, minutes, 0, 0).toISOString()
}

const SNAPSHOT = {
  usage: {
    rolling: { status: "ok", percent: 4, resetsAt: "2026-12-27T05:56:00.000Z" },
    weekly: { status: "rate-limited", percent: 72, resetsAt: "2026-12-30T07:59:00.000Z" },
    monthly: { status: "ok", percent: 93, resetsAt: "2027-01-16T07:59:00.000Z" },
  },
  fetchedAt: NOW,
  source: { kind: "connection", label: "OpenCode Go" },
} as const

describe("GUI options", () => {
  test("defaults", () => {
    expect(normalizeGuiOptions(undefined)).toEqual({
      refreshIntervalMs: 60_000,
      showSessionHeader: true,
      showModelPicker: false,
      thresholds: DEFAULT_THRESHOLDS,
      integrationId: "opencode-go",
    })
  })

  test("custom values, booleans and clamping", () => {
    expect(
      normalizeGuiOptions({
        refreshIntervalMs: 1_000_000,
        showSessionHeader: false,
        showModelPicker: false,
        warningAt: 50,
        dangerAt: 80,
        integrationId: "  my-go  ",
      }),
    ).toEqual({
      refreshIntervalMs: 600_000,
      showSessionHeader: false,
      showModelPicker: false,
      thresholds: { warningAt: 50, dangerAt: 80 },
      integrationId: "my-go",
    })

    expect(normalizeGuiOptions({ refreshIntervalMs: 5 }).refreshIntervalMs).toBe(10_000)
    expect(normalizeGuiOptions({ refreshIntervalMs: "fast" }).refreshIntervalMs).toBe(60_000)
    expect(normalizeGuiOptions({ showSidebar: false, showSessionHeader: null, showModelPicker: undefined })).toMatchObject({
      showSessionHeader: true,
      showModelPicker: false,
    })
    expect(normalizeGuiOptions({ showTitlebar: false }).showSessionHeader).toBe(false)
    expect(normalizeGuiOptions({ showTitlebar: null }).showSessionHeader).toBe(true)
    expect(normalizeGuiOptions({ showSessionHeader: true, showTitlebar: false }).showSessionHeader).toBe(true)
    expect(normalizeGuiOptions({ showSessionHeader: false, showTitlebar: true }).showSessionHeader).toBe(false)
    expect(normalizeGuiOptions({ showModelPicker: true }).showModelPicker).toBe(true)
    expect(normalizeGuiOptions({ warningAt: "x", dangerAt: Number.NaN }).thresholds).toEqual(DEFAULT_THRESHOLDS)
    expect(normalizeGuiOptions({ warningAt: 80, dangerAt: 60 }).thresholds).toEqual({ warningAt: 80, dangerAt: 80 })
    expect(normalizeGuiOptions({ warningAt: -5, dangerAt: 500 }).thresholds).toEqual({ warningAt: 0, dangerAt: 100 })
    expect(normalizeThresholds({ warningAt: 60, dangerAt: 75 })).toEqual({ warningAt: 60, dangerAt: 75 })
  })
})

describe("GUI formatting", () => {
  test("Russian reset date and updated time use local time", () => {
    expect(formatResetLocal(localIso(2026, 11, 27, 8, 5))).toBe("27 дек. 2026 г., 08:05")
    expect(formatResetLocal(localIso(2027, 0, 16, 16, 21))).toBe("16 янв. 2027 г., 16:21")
    expect(formatResetLocal(localIso(2026, 4, 9, 0, 0))).toBe("9 мая 2026 г., 00:00")
    expect(formatResetLocal("bad")).toBe("—")
    expect(formatUpdatedAt(new Date(2026, 11, 27, 5, 54).getTime())).toBe("05:54")
    expect(formatUpdatedAt(Number.NaN)).toBe("—")
  })

  test("countdown and relative reset text", () => {
    expect(formatCountdownCompact(2 * 3600_000 + 56 * 60_000)).toBe("2ч 56м")
    expect(formatCountdownCompact(20 * 86400_000 + 10 * 3600_000)).toBe("20д 10ч")
    expect(formatCountdownCompact(59_000)).toBe("<1м")
    expect(formatCountdownCompact(-1)).toBe("сейчас")
    expect(formatCountdownCompact(Number.NaN)).toBe("—")

    expect(formatCountdownVerbose(2 * 3600_000 + 56 * 60_000)).toBe("2 ч 56 мин")
    expect(formatCountdownVerbose(20 * 86400_000 + 10 * 3600_000 + 59 * 60_000)).toBe("20 д 10 ч 59 мин")
    expect(formatCountdownVerbose(30_000)).toBe("меньше минуты")
    expect(formatCountdownVerbose(Number.NaN)).toBe("—")

    expect(relativeResetText(2 * 3600_000 + 56 * 60_000)).toBe(" · через 2 ч 56 мин")
    expect(relativeResetText(30_000)).toBe(" · вот-вот")
    expect(relativeResetText(Number.NaN)).toBe("")
    expect(draftResetLabel(2 * 3600_000 + 56 * 60_000)).toBe("сброс через 2ч 56м")
    expect(draftResetLabel(-1)).toBe("сброс вот-вот")
    expect(draftResetLabel(Number.NaN)).toBe("сброс —")
  })

  test("tones map to semantic tokens and progress tones", () => {
    expect(meterTone({ status: "ok", percent: 10 })).toBe("ok")
    expect(meterTone({ status: "ok", percent: 70 })).toBe("warning")
    expect(meterTone({ status: "ok", percent: 90 })).toBe("danger")
    expect(meterTone({ status: "rate-limited", percent: 1 })).toBe("danger")
    expect(toneToken("ok")).toBe("status-success")
    expect(toneToken("warning")).toBe("status-warning")
    expect(toneToken("danger")).toBe("status-danger")
    expect(progressTone("ok")).toBe("success")
    expect(progressTone("warning")).toBe("warning")
    expect(progressTone("danger")).toBe("danger")
  })

  test("only the opencode-go provider shows the session header pill", () => {
    expect(isGoProvider("opencode-go")).toBe(true)
    expect(isGoProvider("opencode")).toBe(false)
    expect(isGoProvider("anthropic")).toBe(false)
    expect(isGoProvider("")).toBe(false)
    expect(isGoProvider(null)).toBe(false)
    expect(isGoProvider(undefined)).toBe(false)
  })

  test("describeMeter builds the view used by the dialog and session header pill", () => {
    const view = describeMeter(
      "weekly",
      { status: "rate-limited", percent: 72, resetsAt: "2026-12-30T07:59:00.000Z" },
      NOW,
      DEFAULT_THRESHOLDS,
      () => "30 дек. 2026 г., 10:59",
    )
    expect(view).toEqual({
      key: "weekly",
      label: "Недельное окно",
      shortLabel: "Нед",
      percent: 72,
      percentText: "72%",
      remaining: 28,
      remainingText: "28%",
      tone: "danger",
      limited: true,
      countdownCompact: "3д 4ч",
      countdownVerbose: "3 д 4 ч 59 мин",
      msLeft: 3 * 86400_000 + 4 * 3600_000 + 59 * 60_000,
      resetLocal: "30 дек. 2026 г., 10:59",
    })
    expect(METERS.map((meter) => meter.key)).toEqual(["rolling", "weekly", "monthly"])

    const rolling = describeMeter(
      "rolling",
      { status: "ok", percent: 4, resetsAt: "2026-12-27T05:56:00.000Z" },
      NOW,
      DEFAULT_THRESHOLDS,
      () => "27 дек. 2026 г., 08:56",
    )
    expect(rolling.percentText).toBe("4%")
    expect(rolling.remainingText).toBe("96%")
    expect(rolling.tone).toBe("ok")
  })

  test("short draft-strip error labels and source descriptions", () => {
    expect(compactError("not_connected")).toContain("/connect")
    expect(compactError("forbidden")).toBe("Подписка OpenCode Go не активна")
    expect(compactError("rpc_error")).toBe("Серверная часть плагина ещё не загрузилась")
    expect(compactError("unknown")).toBe("Не удалось загрузить лимиты OpenCode Go")
    expect(sourceDescription({ kind: "connection", label: "OpenCode Go" })).toBe("подключение «OpenCode Go»")
    expect(sourceDescription({ kind: "env", label: "OPENCODE_API_KEY" })).toBe("переменная окружения OPENCODE_API_KEY")
  })
})

describe("GUI RPC parsing", () => {
  test("unwrapRpcOutput accepts wrapped and raw outputs", () => {
    const snapshot = { usage: SNAPSHOT.usage, fetchedAt: NOW, source: SNAPSHOT.source }
    expect(unwrapRpcOutput({ output: snapshot })).toEqual(snapshot)
    expect(unwrapRpcOutput(snapshot)).toEqual(snapshot)
    expect(unwrapRpcOutput({ output: null })).toBeNull()
    expect(unwrapRpcOutput(null)).toBeNull()
  })

  test("parseSnapshot validates and normalizes the server output", () => {
    expect(parseSnapshot(SNAPSHOT)).toEqual(SNAPSHOT)

    const parsed = parseSnapshot(
      {
        usage: {
          rolling: { percent: 150, resetsAt: "2026-12-27T05:56:00.000Z" },
          weekly: { status: "ok", percent: -3, resetsAt: "2026-12-30T07:59:00.000Z", extra: true },
          monthly: { status: "ok", percent: 12.5, resetsAt: "2027-01-16T07:59:00.000Z" },
        },
      },
      12345,
    )
    expect(parsed).toEqual({
      usage: {
        rolling: { status: "ok", percent: 100, resetsAt: "2026-12-27T05:56:00.000Z" },
        weekly: { status: "ok", percent: 0, resetsAt: "2026-12-30T07:59:00.000Z" },
        monthly: { status: "ok", percent: 12.5, resetsAt: "2027-01-16T07:59:00.000Z" },
      },
      fetchedAt: 12345,
      source: { kind: "connection", label: "opencode-go" },
    })

    const env = parseSnapshot(
      {
        ...SNAPSHOT,
        source: { kind: "env", label: "OPENCODE_API_KEY" },
      },
      0,
    )
    expect(env?.source).toEqual({ kind: "env", label: "OPENCODE_API_KEY" })
    expect(env?.fetchedAt).toBe(NOW)
  })

  test("parseSnapshot rejects malformed output", () => {
    for (const payload of [
      undefined,
      null,
      [],
      {},
      { usage: null },
      { usage: { rolling: SNAPSHOT.usage.rolling, weekly: SNAPSHOT.usage.weekly } },
      { usage: { ...SNAPSHOT.usage, rolling: { percent: "4", resetsAt: "2026-12-27T05:56:00.000Z" } } },
      { usage: { ...SNAPSHOT.usage, monthly: { percent: 10, resetsAt: "not a date" } } },
    ]) {
      expect(parseSnapshot(payload)).toBeUndefined()
    }
  })

  test("toGoUsage maps meters to the host model-picker contract", () => {
    const snapshot = parseSnapshot(SNAPSHOT)!
    expect(toGoUsage(snapshot)).toEqual({
      rolling: { percent: 4, limited: false, resetsAt: Date.parse("2026-12-27T05:56:00.000Z") },
      weekly: { percent: 72, limited: true, resetsAt: Date.parse("2026-12-30T07:59:00.000Z") },
      monthly: { percent: 93, limited: false, resetsAt: Date.parse("2027-01-16T07:59:00.000Z") },
    })
  })

  test("toGoUsage marks 100% usage as limited even when status is ok", () => {
    const snapshot = parseSnapshot({
      ...SNAPSHOT,
      usage: {
        ...SNAPSHOT.usage,
        monthly: { status: "ok", percent: 100, resetsAt: "2027-01-16T07:59:00.000Z" },
      },
    })!
    expect(toGoUsage(snapshot).monthly).toEqual({
      percent: 100,
      limited: true,
      resetsAt: Date.parse("2027-01-16T07:59:00.000Z"),
    })
  })

  test("parseRpcFailure unwraps top-level RPC errors", () => {
    const failure = parseRpcFailure({
      status: 400,
      json: {
        type: "unavailable",
        message: "OpenCode Go не подключён. Выполните /connect.",
        data: { code: "not_connected" },
      },
      text: "",
    })
    expect(failure).toEqual({
      code: "not_connected",
      message: "OpenCode Go не подключён. Выполните /connect.",
    })
  })

  test("parseRpcFailure handles nested error envelopes and HTTP fallbacks", () => {
    expect(
      parseRpcFailure({
        status: 403,
        json: { type: "error", error: { type: "EntitlementError", message: "OpenCode Go subscription required." } },
        text: "",
      }),
    ).toEqual({ code: "forbidden", message: "OpenCode Go subscription required." })

    const unauthorized = parseRpcFailure({ status: 401, json: undefined, text: "" })
    expect(unauthorized.code).toBe("unauthorized")
    expect(unauthorized.message).toContain("/connect")

    const serverError = parseRpcFailure({ status: 502, json: undefined, text: "" })
    expect(serverError.code).toBe("http_error")
    expect(serverError.message).toContain("HTTP 502")

    const rpcError = parseRpcFailure({ status: 404, json: undefined, text: "404 page not found" })
    expect(rpcError.code).toBe("rpc_error")
    expect(rpcError.message).toBe("404 page not found")

    const rpcNoText = parseRpcFailure({ status: 404, json: undefined, text: "" })
    expect(rpcNoText.code).toBe("rpc_error")
    expect(rpcNoText.message).toContain("HTTP 404")
  })

  test("parseRpcFailure handles transport failures and JSON in text", () => {
    const transport = parseRpcFailure({ status: 0, error: "Failed to fetch", text: "" })
    expect(transport.code).toBe("network_error")
    expect(transport.message).toContain("Не удалось связаться с сервером OpenCode")

    const inText = parseRpcFailure({
      status: 400,
      text: JSON.stringify({ error: { message: "boom", data: { code: "timeout" } } }),
    })
    expect(inText).toEqual({ code: "timeout", message: "boom" })
  })

  test("parseRpcFailure hides HTML error pages and strips control characters", () => {
    const html = parseRpcFailure({
      status: 502,
      json: undefined,
      text: "<html><body>bad gateway</body></html>",
    })
    expect(html.code).toBe("http_error")
    expect(html.message).toContain("HTTP 502")
    expect(html.message).not.toContain("<html>")

    const controls = parseRpcFailure({
      status: 400,
      json: { error: { message: "\u001b[31mboom\u001b[0m", data: { code: "timeout" } } },
      text: "",
    })
    expect(controls).toEqual({ code: "timeout", message: "boom" })
  })
})
