import { Plugin, usePlugin } from "@opencode/plugin/tui"
import { For, Show, createMemo, createSignal, type Accessor } from "solid-js"
import {
  DIALOG_BAR_WIDTH,
  METERS,
  SIDEBAR_BAR_WIDTH,
  barSegments,
  compactError,
  describeMeter,
  formatUpdatedAt,
  meterViewByKey,
  normalizeThresholds,
  progressBar,
  relativeResetText,
  sourceDescription,
  type MeterThresholds,
  type MeterTone,
  type MeterView,
} from "./format"
import { UsageRpc, type UsageErrorInfo, type UsageSnapshot } from "./rpc"
import { CREDENTIAL_SETTLE_DELAY_MS, USAGE_SETTLE_DELAY_MS } from "../gui/core/types"
import { normalizeIntegrationId, normalizeRefreshIntervalMs } from "../gui/core/options"
import { createRefreshController } from "../gui/core/refresh"
import { parseSnapshot } from "../gui/core/snapshot"

interface UiOptions {
  readonly refreshIntervalMs: number
  readonly showSidebar: boolean
  readonly showHomeFooter: boolean
  readonly thresholds: MeterThresholds
  readonly integrationId: string
}

interface LimitsState {
  readonly snapshot: () => UsageSnapshot | null
  readonly error: () => UsageErrorInfo | null
  readonly loading: () => boolean
  readonly refreshing: () => boolean
  /** Wall clock refreshed periodically so countdowns stay current even without new data. */
  readonly now: () => number
}

type Theme = ReturnType<typeof usePlugin>["theme"]

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function normalizeUiOptions(input: unknown): UiOptions {
  const raw = isRecord(input) ? input : {}
  return {
    refreshIntervalMs: normalizeRefreshIntervalMs(raw.refreshIntervalMs),
    showSidebar: raw.showSidebar !== false,
    showHomeFooter: raw.showHomeFooter !== false,
    thresholds: normalizeThresholds(raw),
    integrationId: normalizeIntegrationId(raw.integrationId),
  }
}

function toneColor(theme: Theme, tone: MeterTone) {
  switch (tone) {
    case "ok":
      return theme.text.feedback.success.base
    case "warning":
      return theme.text.feedback.warning.base
    case "danger":
      return theme.text.feedback.error.base
  }
}

function errorInfo(error: unknown): UsageErrorInfo {
  if (isRecord(error)) {
    const message = typeof error.message === "string" && error.message ? error.message : "Не удалось получить лимиты OpenCode Go."
    const data = isRecord(error.data) ? error.data : undefined
    let code = typeof data?.code === "string" ? data.code : typeof error.type === "string" ? error.type : "internal"
    if (code === "unavailable") code = "internal"
    return { code, message }
  }
  if (error instanceof Error) {
    return {
      code: "network_error",
      message: `Не удалось связаться с сервером OpenCode: ${error.message || "неизвестная ошибка"}`,
    }
  }
  return { code: "internal", message: "Не удалось получить лимиты OpenCode Go." }
}

function useMeterViews(state: LimitsState, thresholds: MeterThresholds) {
  return createMemo<MeterView[]>(() => {
    const snapshot = state.snapshot()
    if (!snapshot) return []
    const now = state.now()
    return METERS.map((meter) => describeMeter(meter.key, snapshot.usage[meter.key], now, thresholds))
  })
}

function SidebarRow(props: { readonly view: MeterView }) {
  const context = usePlugin()
  const color = () => toneColor(context.theme, props.view.tone)
  return (
    <box flexDirection="row" columnGap={1}>
      <text fg={context.theme.text.muted}>{props.view.shortLabel.padEnd(3)}</text>
      <text fg={color()}>{progressBar(props.view.percent, SIDEBAR_BAR_WIDTH)}</text>
      <text fg={color()}>{props.view.percentColumn}</text>
      <text fg={context.theme.text.muted}>{`· ${props.view.countdownCompact}`}</text>
    </box>
  )
}

function SidebarWidget(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
  const context = usePlugin()
  const views = useMeterViews(props.state, props.thresholds)
  const monthly = createMemo(() => meterViewByKey(views(), "monthly"))

  return (
    <box flexDirection="column" width="100%" marginTop={1}>
      <box flexDirection="row" width="100%" justifyContent="space-between">
        <text fg={context.theme.text.base}>
          <b>OpenCode Go</b>
        </text>
        <Show when={monthly()}>
          {(meter: Accessor<MeterView>) => (
            <box flexDirection="row" columnGap={1}>
              <Show when={props.state.error()}>
                <text fg={context.theme.text.feedback.warning.base}>⚠</text>
              </Show>
              <text fg={toneColor(context.theme, meter().tone)}>{meter().percentText}</text>
            </box>
          )}
        </Show>
      </box>

      <Show
        when={views().length > 0}
        fallback={
          <Show
            when={props.state.error()}
            fallback={<text fg={context.theme.text.muted}>Загрузка лимитов…</text>}
          >
            {(error: Accessor<UsageErrorInfo>) => (
              <text fg={context.theme.text.feedback.warning.base}>{`⚠ ${compactError(error().code)}`}</text>
            )}
          </Show>
        }
      >
        <For each={views()}>{(view) => <SidebarRow view={view} />}</For>
      </Show>
    </box>
  )
}

function HomeFooter(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
  const context = usePlugin()
  const views = useMeterViews(props.state, props.thresholds)

  return (
    <Show
      when={views().length > 0}
      fallback={
        <Show
          when={props.state.error()}
          fallback={<text fg={context.theme.text.muted}>Go · загрузка…</text>}
        >
          <text fg={context.theme.text.feedback.warning.base}>Go · /go-limits</text>
        </Show>
      }
    >
      <box flexDirection="row" columnGap={1}>
        <text fg={context.theme.text.base}>Go</text>
        <For each={views()}>
          {(view, index) => (
            <box flexDirection="row" columnGap={1}>
              <Show when={index() > 0}>
                <text fg={context.theme.text.faint}>·</text>
              </Show>
              <box flexDirection="row" columnGap={0}>
                <text fg={context.theme.text.muted}>{`${view.shortLabel.toLowerCase()} `}</text>
                <text fg={toneColor(context.theme, view.tone)}>{view.percentText}</text>
              </box>
            </box>
          )}
        </For>
        <Show when={props.state.error()}>
          <text fg={context.theme.text.feedback.warning.base}>⚠</text>
        </Show>
      </box>
    </Show>
  )
}

function DialogMeter(props: { readonly view: MeterView }) {
  const context = usePlugin()
  const color = () => toneColor(context.theme, props.view.tone)
  const bar = () => barSegments(props.view.percent, DIALOG_BAR_WIDTH)

  return (
    <box flexDirection="column" width="100%">
      <box flexDirection="row" width="100%" justifyContent="space-between">
        <text fg={context.theme.text.base}>
          <b>{props.view.label}</b>
        </text>
        <text fg={color()}>
          <b>{props.view.percentText}</b>
        </text>
      </box>
      <box flexDirection="row" columnGap={1}>
        <box flexDirection="row" columnGap={0}>
          <text fg={color()}>{bar().filled}</text>
          <text fg={context.theme.text.faint}>{bar().empty}</text>
        </box>
        <text fg={props.view.limited ? color() : context.theme.text.muted}>
          {props.view.limited
            ? `использовано ${props.view.percentText} · лимит исчерпан`
            : `использовано ${props.view.percentText} · осталось ${props.view.remainingText}`}
        </text>
      </box>
      <text fg={context.theme.text.muted}>
        {`Сброс: ${props.view.resetLocal}${relativeResetText(props.view.msLeft)}`}
      </text>
    </box>
  )
}

function LimitsDialog(props: { readonly state: LimitsState; readonly thresholds: MeterThresholds }) {
  const context = usePlugin()
  const views = useMeterViews(props.state, props.thresholds)
  const limitedLabels = createMemo(() => views().filter((view) => view.limited).map((view) => view.label.toLowerCase()))

  const refreshLabel = () => {
    if (props.state.refreshing()) return "обновление…"
    const snapshot = props.state.snapshot()
    return snapshot ? `обновлено в ${formatUpdatedAt(snapshot.fetchedAt)}` : ""
  }

  return (
    <box flexDirection="column" width="100%" gap={1}>
      <box flexDirection="column" width="100%">
        <box flexDirection="row" width="100%" justifyContent="space-between">
          <text fg={context.theme.text.base}>
            <b>OpenCode Go — лимиты подписки</b>
          </text>
          <text fg={context.theme.text.muted}>{refreshLabel()}</text>
        </box>
        <Show when={props.state.snapshot()}>
          {(snapshot: Accessor<UsageSnapshot>) => (
            <text fg={context.theme.text.muted}>{`Ключ: ${sourceDescription(snapshot().source)}`}</text>
          )}
        </Show>
      </box>

      <Show when={limitedLabels().length > 0}>
        <box flexDirection="column" width="100%">
          <text fg={context.theme.text.feedback.error.base}>
            <b>{`Лимит исчерпан: ${limitedLabels().join(", ")}`}</b>
          </text>
          <text fg={context.theme.text.feedback.error.muted} wrapMode="word">
            Запросы к платным моделям могут быть ограничены до сброса этого окна.
          </text>
        </box>
      </Show>

      <Show
        when={views().length > 0}
        fallback={
          <Show
            when={props.state.error()}
            fallback={<text fg={context.theme.text.muted}>Загрузка лимитов OpenCode Go…</text>}
          >
            {(error: Accessor<UsageErrorInfo>) => (
              <box flexDirection="column" width="100%">
                <text fg={context.theme.text.feedback.warning.base} wrapMode="word">{`⚠ ${error().message}`}</text>
              </box>
            )}
          </Show>
        }
      >
        <For each={views()}>{(view) => <DialogMeter view={view} />}</For>
      </Show>

      <Show when={props.state.snapshot() ? props.state.error() : null}>
        {(error: Accessor<UsageErrorInfo>) => (
          <box flexDirection="column" width="100%">
            <text fg={context.theme.text.feedback.warning.base} wrapMode="word">
              {`⚠ Не удалось обновить данные, показаны последние известные. ${error().message}`}
            </text>
          </box>
        )}
      </Show>

      <text fg={context.theme.text.faint}>Esc — закрыть · /go-limits — обновить</text>
    </box>
  )
}

export default Plugin.define({
  id: "opencode-go-limits.tui",
  setup(context) {
    const options = normalizeUiOptions(context.options)
    const rpc = context.client.rpc(UsageRpc)

    const [snapshot, setSnapshot] = createSignal<UsageSnapshot | null>(null)
    const [error, setError] = createSignal<UsageErrorInfo | null>(null)
    const [loading, setLoading] = createSignal(true)
    const [refreshing, setRefreshing] = createSignal(false)
    const [now, setNow] = createSignal(Date.now())

    const state: LimitsState = { snapshot, error, loading, refreshing, now }

    const controller = createRefreshController({
      request: async (fresh, signal) => {
        const raw = await rpc.get({ fresh }, { signal })
        const parsed = parseSnapshot(raw)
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
      },
      mapError: errorInfo,
      refreshIntervalMs: options.refreshIntervalMs,
      onChange(next) {
        setSnapshot(next.snapshot)
        setError(next.error)
        setLoading(next.loading)
        setRefreshing(next.refreshing)
      },
      onClock() {
        setNow(Date.now())
      },
    })

    function openDialog() {
      controller.clearScheduled()
      context.ui.dialog.show(() => <LimitsDialog state={state} thresholds={options.thresholds} />)
      context.ui.dialog.set({ size: "large", centered: true })
      void controller.refresh(true)
    }

    const disposeSidebar = options.showSidebar
      ? context.ui.slot({
          append: "sidebar.content",
          render: () => <SidebarWidget state={state} thresholds={options.thresholds} />,
        })
      : undefined

    const disposeHomeFooter = options.showHomeFooter
      ? context.ui.slot({
          append: "home.footer.status",
          render: () => <HomeFooter state={state} thresholds={options.thresholds} />,
        })
      : undefined

    context.keymap.layer(() => ({
      mode: "global",
      commands: [
        {
          id: "opencode-go-limits.show",
          title: "OpenCode Go: лимиты",
          description: "Показать использование лимитов подписки OpenCode Go",
          group: "OpenCode Go",
          palette: true,
          slash: { name: "go-limits", aliases: ["go"] },
          run: () => {
            openDialog()
          },
        },
      ],
    }))

    const disposeEvents: Array<() => void> = []
    for (const event of ["session.execution.succeeded", "session.execution.failed", "session.execution.interrupted"] as const) {
      disposeEvents.push(
        context.data.on(event, () => {
          controller.scheduleRefresh(USAGE_SETTLE_DELAY_MS)
        }),
      )
    }
    for (const event of ["credential.updated", "credential.switched"] as const) {
      disposeEvents.push(
        context.data.on(event, (payload) => {
          if (payload.data.integrationID === options.integrationId) {
            controller.scheduleRefresh(CREDENTIAL_SETTLE_DELAY_MS)
          }
        }),
      )
    }

    void controller.refresh(false)

    return () => {
      controller.dispose()
      for (const dispose of disposeEvents) dispose()
      disposeSidebar?.()
      disposeHomeFooter?.()
    }
  },
})
