import {
  lstatSync,
  mkdirSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
  unlinkSync,
} from "node:fs"
import { join } from "node:path"

// agy on macOS looks up the login keychain relative to HOME. Let agy use that
// one path without importing the person's settings, hooks or conversation store.
export function openAntigravityLogin(
  source: string,
  home: string,
  executable: string,
  env: Record<string, string>,
): Disposable {
  const state = join(home, "state")
  if (
    env.HOME !== home ||
    env.QUALITYLAYER_HOME !== state ||
    realpathSync(state) !== state ||
    realpathSync(source) === home
  )
    throw new Error("Antigravity requires the disposable profile and its own QualityLayer state")
  const target = join(source, "Library", "Keychains", "login.keychain-db")
  if (!lstatSync(target).isFile() || realpathSync(target) !== target)
    throw new Error("Antigravity requires an existing macOS login keychain")
  let folder = home
  for (const part of ["Library", "Keychains"]) {
    folder = join(folder, part)
    mkdirSync(folder, { recursive: true, mode: 0o700 })
    if (realpathSync(folder) !== folder) throw new Error("Antigravity profile contains a link")
  }
  const link = join(folder, "login.keychain-db")
  symlinkSync(target, link)
  const close = () => {
    process.off("exit", close)
    if (realpathSync(folder) === folder && readlinkSync(link) === target) unlinkSync(link)
  }
  // A signal can end the gate before the turn unwinds. Unlink before root cleanup.
  process.prependOnceListener("exit", close)
  try {
    // 'models' alone can succeed even though a print turn would start OAuth.
    const status = Bun.spawnSync([executable, "login", "--status"], {
      cwd: home,
      env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
      timeout: 10_000,
    })
    if (!status.success) throw new Error("Antigravity is not signed in. No prompt sent.")
    return { [Symbol.dispose]: close }
  } catch (cause) {
    close()
    throw cause
  }
}

// Install from the selected binary, then move its integrations into the fixture
// after the fixture's initial commit. Leave no duplicate global hooks in HOME.
export function placeAntigravityIntegration(home: string, repo: string) {
  const config = join(home, ".gemini", "config")
  const workspace = join(repo, ".agents")
  mkdirSync(workspace, { mode: 0o700 })
  for (const [from, to] of [
    ["skills", "skills"],
    ["hooks.json", "hooks.json"],
    ["global_workflows", "workflows"],
  ] as const)
    renameSync(join(config, from), join(workspace, to))
}
