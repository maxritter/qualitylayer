import { expect, test } from "bun:test"
import {
  type TerminalPrompt,
  terminalMenuScreen,
  terminalPromptOf,
  watchTerminalPrompt,
} from "../../src/core/run/terminal-menu.ts"

// The bottom of real screens: Claude Code 2.1.355, Codex 0.179, Copilot 1.0.129 and Antigravity,
// each started in an empty home and asked for the menu.
const rule = "─".repeat(100)
const claude = {
  model: `  Select model\n  ❯ 1. Default (recommended) ✔\n    2. Opus\n\n  ◐ Medium effort (default) ←/→ to adjust\n\n  ↑/↓ to navigate · s to use this session only · enter to save · esc to cancel`,
  login: `  Login\n  Select login method:\n\n  ❯ 1. Claude account with subscription\n    2. Anthropic Console account\n\n  esc to cancel`,
  config: `    Output style      default ›\n    ↓ 12 more\n\n  ↓ to navigate · ↑ to switch tabs · esc to go back`,
  // Claude Code 2.1.356 asks this on its own at the end of a turn.
  auto: `  Make auto mode your default permission mode?\n\n  ❯ Yes, set auto mode as my default permission mode\n    No, keep bypass permissions\n\n  enter to confirm · esc to decline`,
  autoPasted: `  ❯ Yes, set auto mode as my default permission mode\n    No, keep bypass permissions\n\n  Not answered yet · ↑/↓ to choose · esc to decline`,
  resume: `  No sessions in this project yet\n\n  ctrl+a to show all projects · ctrl+b to only show current branch · esc to close`,
}
const codex = {
  model: `  Select Model and Effort\n\n› 1. GPT-6.3-Astra (current)\n  2. GPT-6.2-Sol\n↓\n\n  enter select · esc back`,
  status: `  Limits:   data not available yet\n\n  ←/→ tabs · ↑/↓/j/k select · c copy all · u usage settings · esc close`,
  resume: `${rule} 0 / 0 · 100% ─\n enter resume   esc exit   ⌃c exit   tab focus sort/filter   ←/→ change option\n ⌃o comfortable view   ⌃t transcript   ⌃e expand   ↑/↓ browse`,
}
const copilot = {
  login: `   2. GitHub Enterprise Cloud\n   3. Your organization (Microsoft Entra)\n\n ↑/↓ to navigate · enter to select`,
  theme: `╰${rule}╯\n ↑/↓ to navigate · enter to select · esc to cancel`,
  resume: ` / search · ↑/↓ navigate · enter open · ←/→ change source · s sort:relevance · e\n environments · esc cancel`,
}

test("a native menu is seen by the key hints it ends in", () => {
  for (const screen of Object.values(claude))
    expect(terminalMenuScreen(screen, "claude-code")).toBe(true)
  for (const screen of Object.values(codex)) expect(terminalMenuScreen(screen, "codex")).toBe(true)
  for (const screen of Object.values(copilot))
    expect(terminalMenuScreen(screen, "copilot")).toBe(true)
  expect(
    terminalMenuScreen(
      " > 1. Continue with Google\n   2. Use enterprise SSO\n   ↑/↓ Navigate · enter Select",
      "antigravity",
    ),
  ).toBe(true)
  // Pi's own strings over its two status lines; its key names are read either way.
  for (const hint of [
    "  enter to select · ctrl+s to set as default · escape/ctrl+c to cancel",
    " (esc to cancel)",
  ])
    expect(terminalMenuScreen(`${hint}\n${rule}\n ~/acme (main)\n 0.0%/200k`, "pi")).toBe(true)
  expect(
    terminalMenuScreen(
      "     Select model                 esc\n     Search\n  ctrl+p commands",
      "opencode",
    ),
  ).toBe(true)
})

test("a composer, a working turn and words about menus are no menu", () => {
  const composer = `${rule}\n❯ \n${rule}\n  ⏸ manual mode on · ? for shortcuts · ← for agents`
  expect(terminalMenuScreen(composer, "claude-code")).toBe(false)
  expect(terminalMenuScreen(`${claude.model}\n${composer}`, "claude-code")).toBe(false)
  expect(
    terminalMenuScreen(
      `• Working (3s • esc to interrupt)\n\n› Ask Codex to do anything\n\n  ← for agents · ? for shortcuts`,
      "codex",
    ),
  ).toBe(false)
  expect(
    terminalMenuScreen("❯\n ← open sidebar · Interactive · / commands · ? help", "copilot"),
  ).toBe(false)
  expect(
    terminalMenuScreen("⠋ Generating… (esc to cancel, 12s)\n> \nesc to cancel", "antigravity"),
  ).toBe(false)
  expect(terminalMenuScreen("Retrying (1/3) in 5s... (esc to cancel)\n>\n~/acme", "pi")).toBe(false)
})

test("a permission dialog stays a permission, and the watcher reports only changes", async () => {
  const dialog =
    "Allow this tool to run?\n> Yes\n  Yes, and don't ask again for this tool\n  No\nEsc to cancel · Enter to confirm"
  expect(terminalPromptOf(dialog, "claude-code")).toBe("permission")
  expect(terminalPromptOf(claude.model, "other")).toBeUndefined()
  let screen = claude.model
  const seen: (TerminalPrompt | undefined)[] = []
  const watch = watchTerminalPrompt({
    read: () => terminalPromptOf(screen, "claude-code"),
    set: (prompt) => seen.push(prompt),
    debounceMs: 0,
  })
  const drawn = async (next: string) => {
    screen = next
    watch.changed()
    await Bun.sleep(5)
  }
  await drawn(claude.model)
  await drawn(claude.login)
  await drawn("> ")
  await drawn(dialog)
  watch.stop()
  expect(seen).toEqual(["menu", undefined, "permission", undefined])
})
