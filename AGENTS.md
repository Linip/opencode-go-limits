# AGENTS.md

## Repository shape

Single-package OpenCode 2 plugin, TypeScript exported directly (no build step):

- `.` (`src/index.ts`): server half; registers RPC `opencode-go-limits.get`; resolves the key in `src/credential.ts`.
- `./tui` (`src/tui.tsx`): TUI sidebar, dialog, `/go-limits`, home footer.
- `./rpc` (`src/rpc.ts`): shared RPC schema and types.
- `./gui-experimental` (`gui/plugin.toml`): OpenCode Desktop GUI (`gui/init.ts`), contract `1.22`, capability `server-rpc` only.
- `gui/core/`: pure runtime-agnostic modules shared by server, TUI and GUI (types/contract, meter formatting and options, payload/snapshot parsing, refresh controller).

## Invariants

- The API key stays server-side: resolve it via `ctx.integration.connection` or `OPENCODE_API_KEY` in `src/credential.ts`; never expose it in RPC output, TUI/GUI state, or logs.
- UI strings and README are Russian; tests assert exact Russian messages.
- Keep GUI capabilities minimal. Desktop talks to the plugin only through `Server.RpcAsync`; do not add `network`, `secrets`, or filesystem capabilities.
- Keep `gui/core/` free of Solid, host (`@opencode/*`) imports, Node/Bun-only globals and Intl: the Desktop GUI loads this folder as part of `gui/`, while the server/TUI import the same files.
- Options are normalized with shared helpers from `gui/core/options.ts`, wrapped per half: server in `src/service.ts`, TUI in `src/tui.tsx`, GUI in `gui/format.ts`. Keep affected halves and README in sync.
- There is no bundler or emit step; `tsc` is typecheck-only.

## Verification

- `npm run check` runs root + GUI typecheck and all tests (`bun test`).
- Focused test: `bun test test/gui.test.ts`, or `bun test -t "test name"`.
- Unit tests use mocked fetch/clock; no network or real API key is needed.
- Manual RPC check: `opencode api post /api/rpc/opencode-go-limits/get --data '{"input":{}}'`.
- Offscreen GUI snapshots: `/Applications/OpenCode.app/Contents/MacOS/OpenCode --snap /tmp/out.png --at 2 --size 1400x900 --scene draft --plugin-dir "$(pwd)/gui"`. Without a live server this shows the loading state; copy `gui/` to a temp directory and override `requestSnapshot` to test data/error states. The `session` fixture uses Anthropic, so the Go pill is hidden unless a temp fixture bypasses the provider check.
- Live local plugin setup is a symlink at `~/.config/opencode/plugins/opencode-go-limits`. OpenCode 2.6.7 requires `node_modules/opencode-go-limits-plugin -> ..` (created by `postinstall` / `scripts/link-self.mjs`) or it ignores `./gui-experimental`; verify with `opencode api get /api/plugin` (`"gui": true`).
- Desktop loads the GUI from the local server, not directly from `gui/`. After GUI edits, use **Settings → Extensions → Plugins → Reload** or restart Desktop.

## GUI details that are easy to break

- The limits pill is in `session.header` with `order: 5`, placing it left of the built-in context trigger (`order: 10`). It renders only in an active session when `Composer.Model()?.providerId === "opencode-go"`.
- Read `Composer.Model()` outside `view.Memo(...)`; that records the host dependency so switching providers shows/hides the pill. The memo only caches the rendered pill on plugin signal/clock versions.
- The pill intentionally matches the context trigger: 16 pt icon, `13 pt` / weight `440` / line height `20` / tracking `-0.04` tabular text, `h: 28`, `px: 6`, `gap: 8`, `radius: 6`.
- The new-session panel uses slot `new-session.composer.after`. Do not add a GUI `sidebar.section` card; the sidebar widget exists only in the TUI.
- `gui/format.ts` keeps `showTitlebar` as a legacy alias for `showSessionHeader`. `showModelPicker` defaults to `false` because the bundled `usage` plugin owns `Models.SetGoUsage` in Desktop 2.6.7.
