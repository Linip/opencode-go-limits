import { isTransientStartupError } from "./options"
import {
  CLOCK_TICK_MS,
  STARTUP_RETRY_DELAYS_MS,
  type UsageErrorInfo,
  type UsageSnapshot,
} from "./types"

export interface RefreshState {
  readonly snapshot: UsageSnapshot | null
  readonly error: UsageErrorInfo | null
  readonly loading: boolean
  readonly refreshing: boolean
}

export type RefreshResult =
  | { readonly snapshot: UsageSnapshot }
  | { readonly error: UsageErrorInfo }

export interface RefreshControllerOptions {
  readonly request: (fresh: boolean, signal: AbortSignal) => Promise<RefreshResult>
  readonly mapError: (caught: unknown) => UsageErrorInfo
  readonly onChange?: (state: RefreshState) => void
  readonly onClock?: () => void
  readonly refreshIntervalMs: number
  readonly clockTickMs?: number
  readonly startupRetryDelaysMs?: readonly number[]
  /** Tests can disable the periodic/clock timers and drive the controller manually. */
  readonly autoStart?: boolean
}

export interface RefreshController {
  readonly state: RefreshState
  refresh(fresh?: boolean): Promise<void>
  scheduleRefresh(delayMs: number): void
  clearScheduled(): void
  dispose(): void
}

const FALLBACK_ERROR: UsageErrorInfo = {
  code: "internal",
  message: "Не удалось получить лимиты OpenCode Go.",
}

/**
 * Framework-agnostic refresh lifecycle shared by TUI and GUI:
 * cache-free RPC fetch, startup retries, in-flight deduplication, debounce,
 * periodic refresh, wall-clock tick and disposal.
 */
export function createRefreshController(options: RefreshControllerOptions): RefreshController {
  const abortController = new AbortController()
  const startupRetryDelaysMs = options.startupRetryDelaysMs ?? STARTUP_RETRY_DELAYS_MS
  const clockTickMs = options.clockTickMs ?? CLOCK_TICK_MS

  let state: RefreshState = { snapshot: null, error: null, loading: true, refreshing: false }
  let disposed = false
  let inFlight: Promise<void> | undefined
  let queuedFresh: Promise<void> | undefined
  let resolveQueuedFresh: (() => void) | undefined
  let startupRetries = 0
  let scheduledTimer: ReturnType<typeof setTimeout> | undefined
  let refreshTimer: ReturnType<typeof setInterval> | undefined
  let clockTimer: ReturnType<typeof setInterval> | undefined

  function notify(): void {
    options.onChange?.(state)
  }

  function clearScheduled(): void {
    if (scheduledTimer !== undefined) {
      clearTimeout(scheduledTimer)
      scheduledTimer = undefined
    }
  }

  async function fetchOnce(fresh: boolean): Promise<void> {
    let next = state
    let retryScheduled = false
    try {
      const result = await options.request(fresh, abortController.signal)
      if (disposed || abortController.signal.aborted) return
      if ("snapshot" in result) {
        startupRetries = 0
        next = { ...next, snapshot: result.snapshot, error: null }
      } else {
        const info = result.error ?? FALLBACK_ERROR
        if (info.code === "aborted") return
        if (state.snapshot === null && startupRetries < startupRetryDelaysMs.length && isTransientStartupError(info.code)) {
          // Stay in the loading state while the startup handshake settles.
          const delay = startupRetryDelaysMs[startupRetries]!
          startupRetries += 1
          retryScheduled = true
          next = { ...next, error: null, loading: true }
          scheduleRefresh(delay)
        } else {
          next = { ...next, error: info }
        }
      }
    } catch (caught) {
      if (!disposed) next = { ...next, error: options.mapError(caught) }
    } finally {
      if (!disposed) {
        state = { ...next, loading: retryScheduled ? next.loading : false, refreshing: false }
        notify()
      }
    }
  }

  function launch(fresh: boolean): Promise<void> {
    state = { ...state, refreshing: true }
    notify()
    let current: Promise<void>
    current = fetchOnce(fresh).finally(() => {
      if (inFlight !== current) return
      inFlight = undefined
      const resolve = resolveQueuedFresh
      resolveQueuedFresh = undefined
      queuedFresh = undefined
      if (!resolve) return
      if (disposed) {
        resolve()
        return
      }
      const next = launch(true)
      void next.then(resolve, resolve)
    })
    inFlight = current
    return current
  }

  async function refresh(fresh = false): Promise<void> {
    if (disposed) return
    if (inFlight) {
      if (!fresh) return inFlight
      if (!queuedFresh) {
        queuedFresh = new Promise<void>((resolve) => {
          resolveQueuedFresh = resolve
        })
      }
      return queuedFresh
    }

    await launch(fresh)
  }

  function scheduleRefresh(delayMs: number): void {
    if (disposed) return
    clearScheduled()
    scheduledTimer = setTimeout(() => {
      scheduledTimer = undefined
      void refresh(true)
    }, delayMs)
  }

  function dispose(): void {
    if (disposed) return
    disposed = true
    abortController.abort()
    clearScheduled()
    if (refreshTimer !== undefined) clearInterval(refreshTimer)
    if (clockTimer !== undefined) clearInterval(clockTimer)
  }

  if (options.autoStart !== false) {
    refreshTimer = setInterval(() => {
      void refresh(true)
    }, options.refreshIntervalMs)
    clockTimer = setInterval(() => {
      if (!disposed) options.onClock?.()
    }, clockTickMs)
  }

  return {
    get state() {
      return state
    },
    refresh,
    scheduleRefresh,
    clearScheduled,
    dispose,
  }
}
