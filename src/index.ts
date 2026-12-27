import { Plugin } from "@opencode/plugin"
import type { Context as PluginContext } from "@opencode/plugin/promise/plugin"
import { UsageRpc } from "./rpc"
import {
  UsageError,
  createUsageService,
  normalizeServerOptions,
  type ResolvedCredential,
  type ServerOptions,
} from "./service"

const PLUGIN_VERSION = "0.1.0"

function connectionLabel(connection: { readonly type: string; readonly label?: string; readonly name?: string }, fallback: string): string {
  if (typeof connection.label === "string" && connection.label.trim()) return connection.label.trim()
  if (typeof connection.name === "string" && connection.name.trim()) return connection.name.trim()
  return fallback
}

async function resolveCredential(ctx: PluginContext, options: ServerOptions): Promise<ResolvedCredential> {
  const connection = await ctx.integration.connection.active(options.integrationId)
  if (connection) {
    let value: Awaited<ReturnType<typeof ctx.integration.connection.resolve>>
    try {
      value = await ctx.integration.connection.resolve(connection)
    } catch (cause) {
      throw new UsageError(
        "credential_unavailable",
        "OpenCode не смог прочитать сохранённый ключ OpenCode Go. Переподключите OpenCode Go через /connect.",
        { cause },
      )
    }
    if (!value) {
      throw new UsageError(
        "credential_unavailable",
        "OpenCode не вернул сохранённый ключ OpenCode Go. Переподключите OpenCode Go через /connect.",
      )
    }
    if (value.type !== "key" || typeof value.key !== "string" || value.key.length === 0) {
      const label = connectionLabel(connection, options.integrationId)
      throw new UsageError(
        "unsupported_credential",
        `Подключение «${label}» не содержит API-ключ OpenCode Go. Подключите OpenCode Go с API-ключом через /connect.`,
      )
    }
    return {
      key: value.key,
      source: {
        kind: "connection",
        label: connectionLabel(connection, options.integrationId),
      },
    }
  }

  const envKey = process.env[options.apiKeyEnv]?.trim()
  if (envKey) {
    return {
      key: envKey,
      source: { kind: "env", label: options.apiKeyEnv },
    }
  }

  const envHint = options.apiKeyEnv === "OPENCODE_API_KEY" ? " или задайте OPENCODE_API_KEY" : ` или задайте ${options.apiKeyEnv}`
  throw new UsageError(
    "not_connected",
    `OpenCode Go не подключён. Выполните /connect, выберите OpenCode Go и укажите API-ключ${envHint}.`,
  )
}

export default Plugin.define({
  id: "opencode-go-limits",
  async setup(ctx) {
    const options = normalizeServerOptions(ctx.options)
    const service = createUsageService({
      ...options,
      resolveCredential: () => resolveCredential(ctx, options),
      userAgent: `opencode-go-limits-plugin/${PLUGIN_VERSION} opencode/${ctx.app.version}`,
    })

    const registration = await ctx.rpc.register(UsageRpc, {
      get: async (input, call) => {
        const fresh = typeof input === "object" && input !== null && (input as { fresh?: unknown }).fresh === true
        try {
          return await service.get({ fresh }, call.signal)
        } catch (error) {
          if (error instanceof UsageError) {
            return call.error("unavailable", error.message, { code: error.code })
          }
          console.error("[opencode-go-limits] unexpected error while loading usage", error)
          return call.error("unavailable", "Не удалось получить лимиты OpenCode Go из-за внутренней ошибки.", {
            code: "internal",
          })
        }
      },
    })

    return () => registration.dispose()
  },
})
