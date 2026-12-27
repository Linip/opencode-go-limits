// OpenCode 2.6.7 resolves a local package's "./gui-experimental" export by
// package self-reference. For a plugin directory outside node_modules (for
// example a symlink in ~/.config/opencode/plugins) that lookup can fail.
// A self-link inside node_modules makes the package resolvable by name.
import { lstatSync, mkdirSync, readlinkSync, symlinkSync, unlinkSync } from "node:fs"
import { dirname, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..")
const modules = join(root, "node_modules")
const link = join(modules, "opencode-go-limits-plugin")

mkdirSync(modules, { recursive: true })

try {
  const info = lstatSync(link)
  if (!info.isSymbolicLink()) process.exit(0)
  if (readlinkSync(link) === "..") process.exit(0)
  unlinkSync(link)
} catch (error) {
  if (error?.code !== "ENOENT") throw error
}

symlinkSync("..", link, "dir")
