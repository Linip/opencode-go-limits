import { Rpc } from "@opencode/plugin/rpc"

const meterSchema = {
  type: "object",
  properties: {
    status: { type: "string" },
    percent: { type: "number", minimum: 0, maximum: 100 },
    resetsAt: { type: "string" },
  },
  required: ["status", "percent", "resetsAt"],
  additionalProperties: false,
} as const

/**
 * RPC contract shared by the server and TUI parts of the plugin.
 * The server resolves the OpenCode Go credential and never sends it to the TUI.
 */
export const UsageRpc = Rpc.define({
  id: "opencode-go-limits",
  methods: {
    get: {
      input: {
        type: "object",
        properties: {
          fresh: { type: "boolean" },
        },
        additionalProperties: false,
      },
      output: {
        type: "object",
        properties: {
          usage: {
            type: "object",
            properties: {
              rolling: meterSchema,
              weekly: meterSchema,
              monthly: meterSchema,
            },
            required: ["rolling", "weekly", "monthly"],
            additionalProperties: false,
          },
          fetchedAt: { type: "number" },
          source: {
            type: "object",
            properties: {
              kind: { type: "string", enum: ["connection", "env"] },
              label: { type: "string" },
            },
            required: ["kind", "label"],
            additionalProperties: false,
          },
        },
        required: ["usage", "fetchedAt", "source"],
        additionalProperties: false,
      },
      errors: {
        unavailable: {
          type: "object",
          properties: {
            code: { type: "string" },
          },
          required: ["code"],
          additionalProperties: false,
        },
      },
    },
  },
  events: {},
} as const)

export type MeterKey = "rolling" | "weekly" | "monthly"

export interface Meter {
  status: string
  percent: number
  resetsAt: string
}

export interface UsageMeters {
  rolling: Meter
  weekly: Meter
  monthly: Meter
}

export interface UsageSource {
  kind: "connection" | "env"
  label: string
}

export interface UsageSnapshot {
  usage: UsageMeters
  fetchedAt: number
  source: UsageSource
}

export interface UsageErrorInfo {
  code: string
  message: string
}

export type UsageRpcError = {
  type: string
  message: string
  data?: {
    code?: string
  }
}
