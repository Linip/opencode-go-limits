import { describe, expect, test } from "bun:test"
import { createRefreshController, type RefreshResult, type RefreshState } from "../gui/core/refresh"
import type { UsageSnapshot } from "../gui/core/types"

const SNAPSHOT: UsageSnapshot = {
  usage: {
    rolling: { status: "ok", percent: 4, resetsAt: "2026-12-27T05:56:00.000Z" },
    weekly: { status: "ok", percent: 19, resetsAt: "2026-12-30T00:00:00.000Z" },
    monthly: { status: "ok", percent: 21, resetsAt: "2027-01-16T00:00:00.000Z" },
  },
  fetchedAt: Date.parse("2026-12-27T03:00:00.000Z"),
  source: { kind: "connection", label: "OpenCode Go" },
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function waitFor(predicate: () => boolean, timeoutMs = 1_000): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for condition")
    await delay(5)
  }
}

const mapError = (): { code: string; message: string } => ({ code: "internal", message: "unexpected" })

describe("createRefreshController", () => {
  test("deduplicates non-fresh requests and lets a fresh request refetch after them", async () => {
    const calls: boolean[] = []
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const changes: RefreshState[] = []
    const controller = createRefreshController({
      request: async (fresh) => {
        calls.push(fresh)
        if (calls.length === 1) await gate
        return { snapshot: SNAPSHOT }
      },
      mapError,
      refreshIntervalMs: 60_000,
      autoStart: false,
      onChange: (state) => changes.push(state),
    })

    const first = controller.refresh(false)
    const shared = controller.refresh(false)
    const fresh = controller.refresh(true)
    release?.()
    await Promise.all([first, shared, fresh])

    expect(calls).toEqual([false, true])
    expect(controller.state.snapshot).toEqual(SNAPSHOT)
    expect(controller.state.loading).toBe(false)
    expect(controller.state.refreshing).toBe(false)
    expect(changes.at(-1)?.snapshot).toEqual(SNAPSHOT)
    controller.dispose()
  })

  test("coalesces fresh requests made during an in-flight fresh refresh into one follow-up", async () => {
    const calls: boolean[] = []
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const controller = createRefreshController({
      request: async (fresh) => {
        calls.push(fresh)
        if (calls.length === 1) await gate
        return { snapshot: SNAPSHOT }
      },
      mapError,
      refreshIntervalMs: 60_000,
      autoStart: false,
    })

    const first = controller.refresh(true)
    const followUp = controller.refresh(true)
    const sharedFollowUp = controller.refresh(true)
    expect(calls).toEqual([true])
    release?.()
    await Promise.all([first, followUp, sharedFollowUp])

    expect(calls).toEqual([true, true])
    expect(controller.state.snapshot).toEqual(SNAPSHOT)
    expect(controller.state.refreshing).toBe(false)
    controller.dispose()
  })

  test("retries transient startup errors while staying in the loading state", async () => {
    let attempts = 0
    const changes: RefreshState[] = []
    const controller = createRefreshController({
      request: async (): Promise<RefreshResult> => {
        attempts += 1
        if (attempts === 1) return { error: { code: "network_error", message: "offline" } }
        return { snapshot: SNAPSHOT }
      },
      mapError,
      refreshIntervalMs: 60_000,
      autoStart: false,
      startupRetryDelaysMs: [5],
      onChange: (state) => changes.push(state),
    })

    await controller.refresh(false)
    expect(attempts).toBe(1)
    expect(controller.state.loading).toBe(true)
    expect(controller.state.error).toBeNull()
    expect(controller.state.refreshing).toBe(false)

    await waitFor(() => attempts === 2 && controller.state.snapshot !== null)
    expect(controller.state.snapshot).toEqual(SNAPSHOT)
    expect(controller.state.loading).toBe(false)
    expect(controller.state.error).toBeNull()
    expect(changes.at(-1)?.snapshot).toEqual(SNAPSHOT)
    controller.dispose()
  })

  test("a successful fetch does not cancel an already scheduled refresh", async () => {
    let calls = 0
    const controller = createRefreshController({
      request: async () => {
        calls += 1
        return { snapshot: SNAPSHOT }
      },
      mapError,
      refreshIntervalMs: 60_000,
      autoStart: false,
    })

    controller.scheduleRefresh(10)
    await controller.refresh(false)
    expect(calls).toBe(1)
    await waitFor(() => calls === 2)
    expect(calls).toBe(2)
    controller.dispose()
  })

  test("clearScheduled cancels a pending refresh", async () => {
    let calls = 0
    const controller = createRefreshController({
      request: async () => {
        calls += 1
        return { snapshot: SNAPSHOT }
      },
      mapError,
      refreshIntervalMs: 60_000,
      autoStart: false,
    })

    controller.scheduleRefresh(10)
    controller.clearScheduled()
    await delay(30)
    expect(calls).toBe(0)
    controller.dispose()
  })

  test("dispose aborts the active request and ignores its late result", async () => {
    let receivedSignal: AbortSignal | undefined
    let resolveRequest: ((result: RefreshResult) => void) | undefined
    const changes: RefreshState[] = []
    const controller = createRefreshController({
      request: (_fresh, signal) => {
        receivedSignal = signal
        return new Promise<RefreshResult>((resolve) => {
          resolveRequest = resolve
        })
      },
      mapError,
      refreshIntervalMs: 60_000,
      autoStart: false,
      onChange: (state) => changes.push(state),
    })

    const pending = controller.refresh(false)
    controller.dispose()
    expect(receivedSignal?.aborted).toBe(true)
    resolveRequest?.({ snapshot: SNAPSHOT })
    await pending
    expect(controller.state.snapshot).toBeNull()
    expect(changes).toHaveLength(1)
  })

  test("unexpected request failures are mapped through mapError", async () => {
    const controller = createRefreshController({
      request: async () => {
        throw new Error("boom")
      },
      mapError: (caught) => ({
        code: "internal",
        message: `mapped: ${caught instanceof Error ? caught.message : "unknown"}`,
      }),
      refreshIntervalMs: 60_000,
      autoStart: false,
    })

    await controller.refresh(false)
    expect(controller.state.error).toEqual({ code: "internal", message: "mapped: boom" })
    expect(controller.state.loading).toBe(false)
    controller.dispose()
  })
})
