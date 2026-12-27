import { Plugin } from "@opencode/plugin"
import { resolveCredential } from "./credential"
import { UsageRpc } from "./rpc"
import { UsageError, createUsageService, normalizeServerOptions } from "./service"
import { PLUGIN_VERSION } from "./version"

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
