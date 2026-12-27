import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { parseUsageResponse } from "../src/service"
import { PLUGIN_VERSION } from "../src/version"
import { parseSnapshot, toGoUsage } from "../gui/usage"

const NOW = Date.parse("2026-12-27T03:00:00.000Z")
const PAYLOAD = {
  usage: {
    rolling: { status: "ok", percent: 4, resetsAt: "2026-12-27T05:56:00.000Z" },
    weekly: { status: "rate-limited", percent: 72, resetsAt: "2026-12-30T07:59:00.000Z" },
    monthly: { status: "ok", percent: 93, resetsAt: "2027-01-16T07:59:00.000Z" },
  },
}

describe("server and GUI contract", () => {
  test("server output is accepted by the GUI snapshot parser", () => {
    const usage = parseUsageResponse(PAYLOAD)
    const snapshot = parseSnapshot({
      usage,
      fetchedAt: NOW,
      source: { kind: "connection", label: "OpenCode Go" },
    })
    expect(snapshot).toEqual({
      usage: PAYLOAD.usage,
      fetchedAt: NOW,
      source: { kind: "connection", label: "OpenCode Go" },
    })
    expect(toGoUsage(snapshot!).weekly).toEqual({
      percent: 72,
      limited: true,
      resetsAt: Date.parse("2026-12-30T07:59:00.000Z"),
    })
  })

  test("plugin version stays in sync with package.json and the GUI manifest", () => {
    const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string }
    expect(PLUGIN_VERSION).toBe(pkg.version)
    const manifest = readFileSync(new URL("../gui/plugin.toml", import.meta.url), "utf8")
    expect(/^version\s*=\s*"([^"]+)"/m.exec(manifest)?.[1]).toBe(PLUGIN_VERSION)
  })
})
