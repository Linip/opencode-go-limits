import plugin from "@opencode/plugin"
import ui from "@opencode/ui"
import {
  CLOCK_TICK_MS,
  CREDENTIAL_SETTLE_DELAY_MS,
  METERS,
  STARTUP_RETRY_DELAYS_MS,
  USAGE_SETTLE_DELAY_MS,
  compactError,
  describeMeter,
  formatUpdatedAt,
  isGoProvider,
  isTransientStartupError,
  normalizeGuiOptions,
  progressTone,
  resetRelative,
  sourceDescription,
  toneToken,
} from "./format"
import type { GuiOptions, MeterThresholds, MeterView, UsageErrorInfo, UsageSnapshot } from "./types"
import { parseRpcFailure, parseSnapshot, toGoUsage, unwrapRpcOutput } from "./usage"

const RPC_ID = "opencode-go-limits"
const RPC_METHOD = "get"
const DIALOG_ID = "limits"
const TITLEBAR_ICON = "opencode-go-limits:go"
// Matches the session header's context usage trigger: 16 pt glyph, 13/440 metric text at 20 pt.
const HEADER_ICON_SIZE = 16
const HEADER_TEXT_STYLE = {
  size: 13,
  weight: 440,
  lineHeight: 20,
  tracking: -0.04,
} as const

function errorMessage(caught: unknown): string {
  if (caught && typeof caught === "object" && "message" in caught) {
    const message = (caught as { message?: unknown }).message
    if (typeof message === "string" && message) return message
  }
  return "неизвестная ошибка"
}

export default plugin.defineWindow((ctx) => {
  const Server = ctx.GetService("Server")
  const Servers = ctx.GetService("Servers")
  const Models = ctx.GetService("Models")
  const Composer = ctx.GetService("Composer")
  const Dialog = ctx.GetService("Dialog")
  const options: GuiOptions = normalizeGuiOptions(ctx.options)

  const changed = ctx.CreateSignal()
  const clock = ctx.CreateSignal()

  let snapshot: UsageSnapshot | null = null
  let error: UsageErrorInfo | null = null
  let loading = true
  let refreshing = false

  let disposed = false
  let inFlight: Promise<void> | null = null
  let inFlightFresh = false
  let startupRetries = 0
  let debounceTimer: number | null = null
  let publishedGoUsageKey = ""

  function clearDebounce(): void {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer)
      debounceTimer = null
    }
  }

  function meterViews(now: number, thresholds: MeterThresholds = options.thresholds): MeterView[] {
    if (!snapshot) return []
    const current = snapshot
    return METERS.map((meter) => describeMeter(meter.key, current.usage[meter.key], now, thresholds))
  }

  function publishGoUsage(): void {
    if (!options.showModelPicker) return
    const next = snapshot ? toGoUsage(snapshot) : null
    const key = next ? JSON.stringify(next) : ""
    if (key === publishedGoUsageKey) return
    publishedGoUsageKey = key
    try {
      Models.SetGoUsage(next ?? undefined)
    } catch (caught) {
      console.warn("[opencode-go-limits] Models.SetGoUsage failed:", errorMessage(caught))
    }
  }

  async function requestSnapshot(fresh: boolean): Promise<{ snapshot?: UsageSnapshot; error?: UsageErrorInfo }> {
    if (!Server.IsLive()) {
      return {
        error: {
          code: "network_error",
          message: "Сервер OpenCode недоступен. Подключитесь к серверу и попробуйте снова.",
        },
      }
    }
    let response: ServerResponse
    try {
      response = await Server.RpcAsync(RPC_ID, RPC_METHOD, { fresh })
    } catch (caught) {
      return {
        error: {
          code: "network_error",
          message: `Не удалось вызвать сервер OpenCode: ${errorMessage(caught)}`,
        },
      }
    }
    if (!response || !response.ok) {
      return { error: parseRpcFailure(response ?? { status: 0 }) }
    }
    const parsed = parseSnapshot(unwrapRpcOutput(response.json))
    if (!parsed) {
      return {
        error: {
          code: "invalid_response",
          message:
            "OpenCode вернул неожиданный ответ RPC. Убедитесь, что серверная часть плагина opencode-go-limits загружена и обновлена.",
        },
      }
    }
    return { snapshot: parsed }
  }

  async function fetchOnce(fresh: boolean): Promise<void> {
    let retryScheduled = false
    try {
      const result = await requestSnapshot(fresh)
      if (disposed) return
      if (result.snapshot) {
        clearDebounce()
        startupRetries = 0
        snapshot = result.snapshot
        error = null
        publishGoUsage()
      } else {
        const info = result.error ?? { code: "internal", message: "Не удалось получить лимиты OpenCode Go." }
        if (info.code === "aborted") return
        if (snapshot === null && startupRetries < STARTUP_RETRY_DELAYS_MS.length && isTransientStartupError(info.code)) {
          // The GUI half can load before the server RPC is registered or the
          // server is connected; stay in the loading state and retry shortly.
          const delay = STARTUP_RETRY_DELAYS_MS[startupRetries]!
          startupRetries += 1
          retryScheduled = true
          error = null
          loading = true
          scheduleRefresh(delay)
        } else {
          error = info
          if (snapshot === null) publishGoUsage()
        }
      }
    } catch (caught) {
      if (!disposed) {
        error = { code: "internal", message: `Внутренняя ошибка плагина: ${errorMessage(caught)}` }
        if (snapshot === null) publishGoUsage()
      }
    } finally {
      if (!disposed) {
        if (!retryScheduled) loading = false
        refreshing = false
        changed.Fire()
      }
    }
  }

  async function refresh(fresh = false): Promise<void> {
    if (disposed) return
    while (inFlight) {
      if (!fresh || inFlightFresh) return inFlight
      await inFlight
      if (disposed) return
    }
    refreshing = true
    inFlightFresh = fresh
    changed.Fire()
    let current: Promise<void>
    current = fetchOnce(fresh).finally(() => {
      if (inFlight === current) {
        inFlight = null
        inFlightFresh = false
      }
    })
    inFlight = current
    return current
  }

  function scheduleRefresh(delayMs: number): void {
    if (disposed) return
    clearDebounce()
    debounceTimer = setTimeout(() => {
      debounceTimer = null
      void refresh(true)
    }, delayMs)
  }

  function openLimits(): void {
    clearDebounce()
    Dialog.Open(DIALOG_ID, { openedAt: Date.now() })
    void refresh(true)
  }

  // ---- Session header pill -------------------------------------------------

  function buildPill(view: View): UiNode {
    const now = Date.now()
    const views = meterViews(now)
    const onPress = view.Handler(() => {
      openLimits()
    })
    const base = {
      key: "go-pill",
      align: "center" as const,
      gap: 8,
      h: 28,
      px: 6,
      radius: 6,
      hover: "surface-hover" as const,
      press: "surface-press" as const,
      cursor: "pointer" as const,
      role: "button" as const,
      onPress,
    }

    if (views.length === 0) {
      if (error) {
        return ui.row(
          {
            ...base,
            label: "OpenCode Go: не удалось загрузить лимиты. Открыть подробности",
            help: error.message,
          },
          [
            ui.icon("warning", { size: HEADER_ICON_SIZE, tone: "warning" }),
            ui.text("Go", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
            ui.text("—", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
          ],
        )
      }
      return ui.row({ ...base, label: "OpenCode Go: загрузка лимитов", help: "Загрузка лимитов OpenCode Go…" }, [
        ui.icon("refresh", { size: HEADER_ICON_SIZE, color: "text-weak", spin: true }),
        ui.text("Go", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
        ui.text("…", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
      ])
    }

    const rolling = views[0]!
    const weekly = views[1]!
    const monthly = views[2]!
    const anyLimited = views.some((item) => item.limited)
    const alert = anyLimited || error !== null
    const summary = `5ч осталось ${rolling.remainingText} · нед ${weekly.percentText} · мес ${monthly.percentText}`
    const help = `OpenCode Go: ${summary}${error ? " · данные могут быть устаревшими" : ""}`
    const label = `OpenCode Go: осталось ${rolling.remainingText} 5-часового лимита, неделя ${weekly.percentText}, месяц ${monthly.percentText}. Открыть лимиты`

    return ui.row({ ...base, label, help }, [
      alert
        ? ui.icon("warning", { size: HEADER_ICON_SIZE, tone: anyLimited ? "danger" : "warning" })
        : ui.icon(TITLEBAR_ICON, { size: HEADER_ICON_SIZE, color: "text-weak" }),
      ui.text("Go", { ...HEADER_TEXT_STYLE, color: "text-weak" }),
      ui.text(rolling.remainingText, { ...HEADER_TEXT_STYLE, color: toneToken(rolling.tone), tabular: true }),
    ])
  }

  function renderPill(view: View, props: SlotPropsMap["session.header"]): UiNode | null {
    // Read the composer selection outside the memo so the host subscribes to model changes.
    const model = Composer.Model()
    if (props.active === false || !isGoProvider(model?.providerId)) return null
    return view.Memo("go-session-header", `${changed.Version()}:${clock.Version()}`, () => buildPill(view))!
  }

  // ---- New-session draft strip ---------------------------------------------

  function draftResetLabel(item: MeterView): string {
    if (item.countdownCompact === "сейчас") return "сброс вот-вот"
    if (item.countdownCompact === "<1м") return "сброс <1м"
    if (item.countdownCompact === "—") return "сброс —"
    return `сброс через ${item.countdownCompact}`
  }

  function draftMeter(item: MeterView): UiNode {
    return ui.col({ key: `go-draft-${item.key}`, grow: 1, shrink: true, minW: 150, gap: 4 }, [
      ui.row({ w: "full", justify: "between", align: "center", gap: 6 }, [
        ui.text(item.label, {
          size: 12,
          weight: "medium",
          color: "text-base",
          noWrap: true,
          truncate: true,
          shrink: true,
        }),
        ui.text(item.percentText, {
          size: 12,
          weight: "semibold",
          color: toneToken(item.tone),
          tabular: true,
          noWrap: true,
        }),
      ]),
      ui.progressBar({
        value: item.percent,
        max: 100,
        tone: progressTone(item.tone),
        height: 4,
        label: `${item.label}: использовано ${item.percentText}${item.limited ? ", лимит исчерпан" : ""}`,
      }),
      ui.row({ w: "full", justify: "between", align: "center", gap: 6 }, [
        ui.text(item.limited ? "лимит исчерпан" : `осталось ${item.remainingText}`, {
          size: 11,
          color: item.limited ? toneToken(item.tone) : "text-weak",
          weight: item.limited ? "medium" : "regular",
          noWrap: true,
        }),
        ui.text(draftResetLabel(item), {
          size: 11,
          color: "text-weaker",
          tabular: true,
          noWrap: true,
        }),
      ]),
    ])
  }

  function buildDraft(view: View, now: number): UiNode {
    const views = meterViews(now)
    const anyLimited = views.some((item) => item.limited)
    const alert = anyLimited || error !== null

    const icon =
      views.length === 0 && error
        ? ui.icon("warning", { size: 14, tone: "warning" })
        : views.length === 0
          ? ui.icon("refresh", { size: 13, color: "text-weak", spin: true })
          : alert
            ? ui.icon("warning", { size: 14, tone: anyLimited ? "danger" : "warning" })
            : ui.icon(TITLEBAR_ICON, { size: 14, color: "text-weak" })

    const subtitle =
      views.length === 0
        ? null
        : ui.text(
            refreshing
              ? "обновление…"
              : error
                ? "данные устарели"
                : `обновлено в ${formatUpdatedAt(snapshot!.fetchedAt)}`,
            {
              size: 11,
              color: error ? "status-warning" : "text-weaker",
              tabular: !error && !refreshing,
              noWrap: true,
            },
          )

    const brand = ui.row({ key: "go-draft-brand", gap: 6, align: "center", shrink: false }, [
      icon,
      ui.col({ gap: 0 }, [
        ui.text("OpenCode Go", { size: 12, weight: "semibold", color: "text-weak", noWrap: true }),
        subtitle,
      ]),
    ])

    const body: UiNode[] =
      views.length > 0
        ? [
            brand,
            ui.divider({ key: "go-draft-divider", vertical: true, color: "border-weak", h: 40 }),
            ui.row({ key: "go-draft-meters", grow: 1, wrap: true, align: "start", gap: 14 }, views.map(draftMeter)),
          ]
        : [
            brand,
            ui.text(
              error ? compactError(error.code) : "Загрузка лимитов OpenCode Go…",
              {
                key: "go-draft-status",
                size: 12,
                color: error ? "status-warning" : "text-weak",
                wrap: true,
                grow: 1,
                shrink: true,
              },
            ),
          ]

    const label =
      views.length > 0
        ? `OpenCode Go: 5ч ${views[0]!.percentText}, неделя ${views[1]!.percentText}, месяц ${views[2]!.percentText}. Открыть лимиты`
        : "OpenCode Go: открыть лимиты"

    return ui.frame(
      {
        key: "go-draft-card",
        w: "full",
        direction: "row",
        align: "center",
        gap: 12,
        px: 12,
        py: 10,
        fill: "surface-1",
        border: "border-weak",
        borderWidth: 1,
        radius: 10,
        hover: "surface-hover",
        press: "surface-press",
        cursor: "pointer",
        role: "button",
        label,
        onPress: view.Handler(() => {
          openLimits()
        }),
      },
      body,
    )
  }

  function renderDraft(view: View): UiNode {
    return view.Memo("go-draft", `${changed.Version()}:${clock.Version()}`, () =>
      ui.col({ w: "full" }, [buildDraft(view, Date.now())]),
    )!
  }

  // ---- Detailed dialog -----------------------------------------------------

  function dialogMeter(view: MeterView): UiNode {
    return ui.col({ key: `go-dialog-${view.key}`, w: "full", gap: 6 }, [
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(view.label, { size: 13, weight: "semibold", color: "text-strong" }),
        ui.text(view.percentText, { size: 13, weight: "semibold", color: toneToken(view.tone), tabular: true }),
      ]),
      ui.progressBar({
        value: view.percent,
        max: 100,
        tone: progressTone(view.tone),
        height: 8,
        label: `${view.label}: использовано ${view.percentText}${view.limited ? ", лимит исчерпан" : ""}`,
      }),
      ui.row({ w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.text(view.limited ? "Лимит исчерпан" : `Осталось ${view.remainingText}`, {
          size: 12,
          color: view.limited ? toneToken(view.tone) : "text-weak",
          weight: view.limited ? "medium" : "regular",
        }),
        ui.text(`Сброс: ${view.resetLocal}${resetRelative(view.countdownVerbose)}`, {
          size: 12,
          color: "text-weaker",
          tabular: true,
          textAlign: "end",
        }),
      ]),
    ])
  }

  function buildDialog(view: View, now: number): UiNode {
    const views = meterViews(now)
    const monthly = views[2]
    const limitedLabels = views.filter((item) => item.limited).map((item) => item.label.toLowerCase())

    const metaText = refreshing
      ? "Обновление…"
      : snapshot
        ? `Обновлено в ${formatUpdatedAt(snapshot.fetchedAt)}`
        : loading
          ? "Загрузка…"
          : "Нет данных"

    const content: UiNode[] = [
      ui.row({ key: "go-dialog-meta", w: "full", justify: "between", align: "center", gap: 8 }, [
        ui.row({ gap: 6, align: "center" }, [
          ui.icon("clock", { size: 13, color: "text-weak" }),
          ui.text(metaText, { size: 12, color: "text-weak", tabular: true }),
        ]),
        ui.button({
          key: "go-refresh",
          text: "Обновить",
          icon: "refresh",
          size: "small",
          variant: "outline",
          loading: refreshing,
          onPress: view.Handler(() => {
            void refresh(true)
          }),
        }),
      ]),
    ]

    if (limitedLabels.length > 0) {
      content.push(
        ui.col({ key: "go-dialog-limited", w: "full", gap: 4, pad: 10, radius: 8, fill: "status-warning-bg" }, [
          ui.text(`Лимит исчерпан: ${limitedLabels.join(", ")}`, {
            size: 12,
            weight: "semibold",
            color: "status-warning",
            w: "full",
            wrap: true,
          }),
          ui.text("Запросы к платным моделям могут быть ограничены до сброса этого окна.", {
            size: 12,
            color: "text-weak",
            w: "full",
            wrap: true,
          }),
        ]),
      )
    }

    if (views.length > 0) {
      for (const item of views) content.push(dialogMeter(item))
      if (error) {
        content.push(
          ui.col({ key: "go-dialog-stale", w: "full", gap: 4, pad: 10, radius: 8, fill: "status-warning-bg" }, [
            ui.row({ gap: 6, align: "center" }, [
              ui.icon("warning", { size: 14, tone: "warning" }),
              ui.text("Данные могут быть устаревшими", { size: 12, weight: "semibold", color: "status-warning" }),
            ]),
            ui.text(error.message, { size: 12, color: "text-weak", w: "full", wrap: true }),
          ]),
        )
      }
    } else if (error) {
      content.push(
        ui.col({ key: "go-dialog-error", w: "full", gap: 6, pad: 10, radius: 8, fill: "status-warning-bg" }, [
          ui.row({ gap: 6, align: "center" }, [
            ui.icon("warning", { size: 14, tone: "warning" }),
            ui.text("Не удалось получить лимиты", { size: 12, weight: "semibold", color: "status-warning" }),
          ]),
          ui.text(error.message, { size: 12, color: "text-weak", w: "full", wrap: true }),
        ]),
      )
    } else {
      content.push(
        ui.row({ key: "go-dialog-loading", gap: 8, align: "center", pad: 6 }, [
          ui.icon("refresh", { size: 14, color: "text-weak", spin: true }),
          ui.text("Загрузка лимитов OpenCode Go…", { size: 12, color: "text-weak" }),
        ]),
      )
    }

    const description = snapshot ? `Ключ: ${sourceDescription(snapshot.source)}` : "Лимиты подписки OpenCode Go"
    return ui.col({ w: "full", gap: 0 }, [
      ui.dialogHeader({
        key: "go-dialog-header",
        title: "OpenCode Go — лимиты подписки",
        description,
        ...(monthly ? { badge: monthly.percentText } : {}),
      }),
      ui.col({ w: "full", px: 16, pb: 16, gap: 14 }, content),
    ])
  }

  function renderDialog(view: View): UiNode {
    return view.Memo("go-dialog", `${changed.Version()}:${clock.Version()}`, () => buildDialog(view, Date.now()))!
  }

  // ---- Contributions and lifecycle -----------------------------------------

  if (options.showSessionHeader) {
    // Order 5 places the pill left of the built-in context usage trigger (order 10).
    ctx.AddSlot({
      id: "header-pill",
      at: "session.header",
      order: 5,
      render: (view, props) => renderPill(view, props),
    })
  }
  ctx.AddSlot({ id: "draft-limits", at: "new-session.composer.after", render: (view) => renderDraft(view) })

  ctx.AddDialog({
    id: DIALOG_ID,
    title: "OpenCode Go — лимиты подписки",
    size: "normal",
    render: (view) => renderDialog(view),
  })

  ctx.AddCommand({
    id: "show",
    title: "OpenCode Go: лимиты",
    description: "Показать использование лимитов подписки OpenCode Go",
    keywords: "opencode go limits usage лимиты подписка quota",
    group: "OpenCode Go",
    slash: { name: "go-limits" },
    run: () => {
      openLimits()
    },
  })

  Server.OnEvent("session.execution.").Connect(() => {
    scheduleRefresh(USAGE_SETTLE_DELAY_MS)
  })
  Server.OnEvent("credential.").Connect((event) => {
    const data = event?.data as { integrationID?: unknown } | undefined
    if (data && data.integrationID === options.integrationId) {
      scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
    }
  })
  let activeServerKey = ""
  function currentServerKey(): string {
    try {
      return Servers.Current() ?? ""
    } catch {
      return ""
    }
  }
  activeServerKey = currentServerKey()
  function refreshOnServerChange(): void {
    const next = currentServerKey()
    if (next === activeServerKey) return
    activeServerKey = next
    scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
  }
  Servers.Changed.Connect(refreshOnServerChange)
  Server.Connected.Connect((connected) => {
    refreshOnServerChange()
    if (connected && !disposed && !loading) void refresh(true)
  })

  const refreshTimer = setInterval(() => {
    void refresh(true)
  }, options.refreshIntervalMs)
  const clockTimer = setInterval(() => {
    if (!disposed) clock.Fire()
  }, CLOCK_TICK_MS)

  ctx.Disposing.Connect(() => {
    disposed = true
    clearInterval(refreshTimer)
    clearInterval(clockTimer)
    clearDebounce()
    if (options.showModelPicker && publishedGoUsageKey !== "") {
      publishedGoUsageKey = ""
      try {
        Models.SetGoUsage(undefined)
      } catch {
        // The host can already be tearing this window down.
      }
    }
  })

  void refresh(false)
})
