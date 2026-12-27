import type { Context as PluginContext } from "@opencode/plugin/promise/plugin"
import { UsageError, type ResolvedCredential, type ServerOptions } from "./service"

function connectionLabel(connection: { readonly type: string; readonly label?: string; readonly name?: string }, fallback: string): string {
  if (typeof connection.label === "string" && connection.label.trim()) return connection.label.trim()
  if (typeof connection.name === "string" && connection.name.trim()) return connection.name.trim()
  return fallback
}

export async function resolveCredential(ctx: PluginContext, options: ServerOptions): Promise<ResolvedCredential> {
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

  throw new UsageError(
    "not_connected",
    `OpenCode Go не подключён. Выполните /connect, выберите OpenCode Go и укажите API-ключ или задайте ${options.apiKeyEnv}.`,
  )
}
