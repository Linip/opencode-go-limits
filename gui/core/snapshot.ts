import { parseMeterPayload } from "./parse"
import {
  isRecord,
  type Meter,
  type UsageMeters,
  type UsageSnapshot,
  type UsageSource,
} from "./types"

/**
 * `Server.RpcAsync` returns the RPC HTTP body, which wraps the method result
 * as `{ output: ... }`. Accept an already unwrapped value as well.
 */
export function unwrapRpcOutput(json: unknown): unknown {
  if (isRecord(json) && Object.prototype.hasOwnProperty.call(json, "output")) return json.output
  return json
}

function parseMeter(value: unknown): Meter | undefined {
  const parsed = parseMeterPayload(value)
  return parsed.ok ? parsed.meter : undefined
}

function parseSource(value: unknown): UsageSource {
  if (!isRecord(value)) return { kind: "connection", label: "opencode-go" }
  const kind = value.kind === "env" ? "env" : "connection"
  const rawLabel = value.label
  const label = typeof rawLabel === "string" && rawLabel.trim() ? rawLabel.trim() : kind === "env" ? "OPENCODE_API_KEY" : "opencode-go"
  return { kind, label }
}

/** Validates and normalizes the output of the server RPC method `get`. */
export function parseSnapshot(payload: unknown, now: number = Date.now()): UsageSnapshot | undefined {
  if (!isRecord(payload) || !isRecord(payload.usage)) return undefined
  const raw = payload.usage
  const rolling = parseMeter(raw.rolling)
  const weekly = parseMeter(raw.weekly)
  const monthly = parseMeter(raw.monthly)
  if (!rolling || !weekly || !monthly) return undefined
  const usage: UsageMeters = { rolling, weekly, monthly }
  const fetchedAt = typeof payload.fetchedAt === "number" && Number.isFinite(payload.fetchedAt) ? payload.fetchedAt : now
  return {
    usage,
    fetchedAt,
    source: parseSource(payload.source),
  }
}
