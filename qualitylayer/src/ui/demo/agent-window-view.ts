// Synthetic terminal view for the demo's agent window (agent-window.ts).

import {
  appearanceTheme,
  readTerminalAppearance,
  subscribeTerminalAppearance,
} from "../agent-window/appearance.ts"
import type { TerminalOptions, TerminalView } from "../agent-window/view.ts"
import { terminalTheme } from "../agent-window/view.ts"
import type { RunWindow } from "../run-context.tsx"
import { SYNTHETIC_AGENT_OUTPUT } from "./agent-window-fixture.ts"
import { authority, type RunDemoMoment } from "./agent-window-runs.ts"
import { renderClaudeTerminal, TERMINAL_META, type TerminalMeta } from "./claude-terminal.ts"
import { demoMessage } from "./conversation.ts"
import { storyTerminal } from "./story-terminal.ts"

const LIGHT_PALETTE = {
  muted: "#626262",
  you: "#9d6607",
  "you-bg": "#fff4dc",
  "prompt-bg": "#ededed",
  cyan: "#006a7c",
  yellow: "#806000",
  orange: "#925700",
  green: "#287433",
  blue: "#1766a6",
  purple: "#8b42a8",
}

const DARK_PALETTE = {
  muted: "#969696",
  you: "#f7b23b",
  "you-bg": "#2a2112",
  "prompt-bg": "#242424",
  cyan: "#56b6c2",
  yellow: "#d7ba7d",
  orange: "#e5a95c",
  green: "#79b87e",
  blue: "#61afef",
  purple: "#c678dd",
}

function applyTerminalAppearance(
  root: HTMLElement | undefined,
  output: HTMLDivElement | undefined,
  theme: TerminalOptions["theme"],
): void {
  if (!root || !output) return
  const value = readTerminalAppearance()
  const colors = appearanceTheme(theme ?? terminalTheme(root), value)
  output.style.fontSize = `${value.fontSize}px`
  output.style.lineHeight = String(value.lineHeight)
  output.style.fontFamily = value.fontFamily
    ? `"${value.fontFamily}", "Geist Mono", monospace`
    : '"Geist Mono", monospace'
  output.style.fontWeight = value.fontWeight
  output.style.letterSpacing = `${value.letterSpacing}px`
  root.style.color = colors.foreground
  root.style.backgroundColor = colors.background
  const light = ["#fafafa", "#ffffff"].includes(colors.background.toLowerCase())
  const palette = light ? LIGHT_PALETTE : DARK_PALETTE
  for (const [name, color] of Object.entries(palette)) root.style.setProperty(`--cc-${name}`, color)
}

type StatusScene = {
  scene: keyof typeof SYNTHETIC_AGENT_OUTPUT
  when: (run: RunWindow) => boolean
}

/** The scenes a session's state shows instead of its story; the first that fits. */
const STATUS_SCENES: readonly StatusScene[] = [
  { scene: "other", when: (run) => run.agent === "other" },
  { scene: "starting", when: (run) => run.status === "starting" },
  { scene: "menu", when: (run) => run.terminalPrompt === "menu" },
  { scene: "stopped", when: (run) => run.status === "stopped" },
  { scene: "waiting", when: (run) => run.attention === "waiting" },
]

function statusOutputText(next: RunWindow): string | undefined {
  if (next.purpose.kind === "terminal" && next.purpose.shell)
    return "Synthetic project shell\n~/code/qualitylayer-demo\n\n$ "
  const fitting = STATUS_SCENES.find(({ when }) => when(next))
  return fitting && SYNTHETIC_AGENT_OUTPUT[fitting.scene]
}

/** What the window shows while its agent runs: its task's story, or one of the scenes the address asks for. */
function sessionShown(
  next: RunWindow,
  initial: RunDemoMoment | undefined,
): { text: string; meta: TerminalMeta } {
  if (initial === "plan-asking")
    return { text: SYNTHETIC_AGENT_OUTPUT.questions, meta: TERMINAL_META.questions }
  if (initial === "artifact-working")
    return { text: SYNTHETIC_AGENT_OUTPUT.artifact, meta: TERMINAL_META.artifact }
  return storyTerminal(next) ?? { text: SYNTHETIC_AGENT_OUTPUT.running, meta: TERMINAL_META.plan }
}

function renderSyntheticOutput(
  output: HTMLDivElement,
  next: RunWindow,
  initial: RunDemoMoment | undefined,
): void {
  const status = statusOutputText(next)
  const claude = status === undefined && next.agent === "claude-code" && next.status === "running"
  const { text, meta } = sessionShown(next, initial)
  output.style.height = claude ? "100%" : "auto"
  output.style.whiteSpace = claude ? "normal" : "pre-wrap"
  if (claude) renderClaudeTerminal(output, text, meta)
  else output.textContent = status ?? text
}

export function syntheticView(
  run: RunWindow,
  options: TerminalOptions,
  windows: Map<string, Set<(run: RunWindow) => void>>,
  initial?: RunDemoMoment,
): TerminalView {
  let root: HTMLElement | undefined
  let output: HTMLDivElement | undefined
  let theme = options.theme
  let unsubscribeAppearance: (() => void) | undefined
  const appearance = () => applyTerminalAppearance(root, output, theme)
  const inputs = new Set<(text: string) => void>()
  let canType = run.viewer?.canType === true
  const show = (next: RunWindow) => {
    canType = next.viewer?.canType === true
    options.onViewer?.(next.viewer ?? authority(next.generation, true))
    options.onEvent?.({ type: "status", status: next.status, cols: 100, rows: 24 })
    options.onEvent?.({ type: "attention", kind: next.attention ?? "clear" })
    if (output) renderSyntheticOutput(output, next, initial)
  }
  let connected = false
  const sender = (action: "interrupt" | "stop" | "take-control") => {
    if (!connected || !run.viewer?.canTakeControl || action !== "take-control") return false
    options.onViewer?.(authority(run.generation, false))
    return true
  }
  return {
    async mount(target) {
      root = target
      root.dataset.synthetic = "true"
      root.setAttribute(
        "aria-description",
        "Illustrative output; this demonstration runs no agent.",
      )
      if (initial === "renderer-error") options.onRenderer?.("failed")
      output = document.createElement("div")
      root.replaceChildren(output)
      appearance()
      unsubscribeAppearance = subscribeTerminalAppearance(appearance)
      connected = true
      options.onControl?.(sender)
      show(run)
      const listeners = windows.get(run.id) ?? new Set()
      listeners.add(show)
      windows.set(run.id, listeners)
    },
    write(text) {
      if (output) output.textContent += text
    },
    onInput(listener) {
      inputs.add(listener)
      return () => {
        inputs.delete(listener)
      }
    },
    sendInput(text) {
      if (!connected || !canType) return false
      demoMessage(run, text)
      for (const listener of inputs) listener(text)
      return true
    },
    resize() {},
    focus() {},
    retryRenderer() {
      options.onRenderer?.("webgl")
    },
    setTheme(next) {
      theme = next
      appearance()
    },
    dispose() {
      unsubscribeAppearance?.()
      connected = false
      options.onControl?.(undefined)
      windows.get(run.id)?.delete(show)
      inputs.clear()
      root?.replaceChildren()
    },
  }
}
