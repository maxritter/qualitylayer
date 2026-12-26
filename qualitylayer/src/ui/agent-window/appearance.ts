import { TERMINAL_FONT_FAMILY } from "./fonts.ts"
import type { TerminalTheme } from "./view.ts"

const LINE_HEIGHTS = [1.3, 1.5, 1.7] as const
export type TerminalAppearance = {
  fontSize: number
  /** An installed font to try first, such as a Nerd Font; "" draws with Geist Mono. */
  fontFamily: string
  fontWeight: "normal" | "500" | "bold"
  /** Extra pixels between characters; negative values tighten wide fonts. */
  letterSpacing: number
  lineHeight: (typeof LINE_HEIGHTS)[number]
  palette: "app" | "light" | "dark"
  /** Draw with WebGL; off, or when WebGL fails, the terminal draws without it. */
  webgl: boolean
  cursorBlink: boolean
  /** Lines each terminal keeps in this window. */
  scrollback: number
}
export const DEFAULT_TERMINAL_APPEARANCE: TerminalAppearance = {
  fontSize: 13,
  fontFamily: "",
  fontWeight: "normal",
  letterSpacing: 0,
  lineHeight: 1.3,
  palette: "app",
  webgl: true,
  cursorBlink: true,
  scrollback: 2000,
}
export const SCROLLBACK_CHOICES = [1000, 2000, 5000, 10000] as const
export const FONT_SIZE_RANGE = [10, 24] as const
export const LETTER_SPACING_RANGE = [-2, 4] as const
const KEY = "qualitylayer-terminal-appearance"
const EVENT = "qualitylayer-terminal-appearance-changed"
type AppearanceWindow = Window & { __qlTerminalAppearance?: TerminalAppearance }

/** A font name a person typed: one family, no quotes or separators that could start another. */
export function cleanFontFamily(value: unknown): string {
  if (typeof value !== "string") return ""
  const name = value.trim()
  return name.length <= 80 && /^[\p{L}\p{N} ._+-]*$/u.test(name) ? name : ""
}

export function readTerminalAppearance(): TerminalAppearance {
  const current = (window as AppearanceWindow).__qlTerminalAppearance
  if (current) return { ...current, cursorBlink: current.cursorBlink !== false }
  let value: Partial<TerminalAppearance> & { font?: string } = {}
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(KEY) ?? "null")
    if (saved && typeof saved === "object") value = saved as typeof value
  } catch {}
  const within = (n: unknown, [low, high]: readonly [number, number]) =>
    Number.isInteger(n) && (n as number) >= low && (n as number) <= high
  const d = DEFAULT_TERMINAL_APPEARANCE
  return {
    fontSize: within(value.fontSize, FONT_SIZE_RANGE) ? (value.fontSize as number) : d.fontSize,
    // The earlier "System monospace" choice becomes the system's monospace font by name.
    fontFamily:
      value.fontFamily === undefined && value.font === "system"
        ? "ui-monospace"
        : cleanFontFamily(value.fontFamily),
    fontWeight:
      value.fontWeight === "500" || value.fontWeight === "bold" ? value.fontWeight : "normal",
    letterSpacing: within(value.letterSpacing, LETTER_SPACING_RANGE)
      ? (value.letterSpacing as number)
      : d.letterSpacing,
    lineHeight: LINE_HEIGHTS.find((height) => height === value.lineHeight) ?? d.lineHeight,
    palette: value.palette === "light" || value.palette === "dark" ? value.palette : "app",
    webgl: value.webgl !== false,
    cursorBlink: value.cursorBlink !== false,
    scrollback: (SCROLLBACK_CHOICES as readonly number[]).includes(value.scrollback as number)
      ? (value.scrollback as number)
      : d.scrollback,
  }
}
export function writeTerminalAppearance(value: TerminalAppearance): boolean {
  // The App and lazily loaded renderer have separate bundles but share this window.
  ;(window as AppearanceWindow).__qlTerminalAppearance = value
  let saved = true
  try {
    localStorage.setItem(KEY, JSON.stringify(value))
  } catch {
    saved = false
  }
  window.dispatchEvent(new Event(EVENT))
  return saved
}
export function subscribeTerminalAppearance(changed: () => void): () => void {
  const storage = (event: StorageEvent) => {
    if (event.key !== KEY && event.key !== null) return
    delete (window as AppearanceWindow).__qlTerminalAppearance
    changed()
  }
  window.addEventListener(EVENT, changed)
  window.addEventListener("storage", storage)
  return () => {
    window.removeEventListener(EVENT, changed)
    window.removeEventListener("storage", storage)
  }
}
/** The person's font first, then the bundled stack that covers the agents' symbols. */
export function fontFamilyOf(appearance: TerminalAppearance): string {
  const name = appearance.fontFamily
  if (!name) return TERMINAL_FONT_FAMILY
  if (name === "ui-monospace")
    return TERMINAL_FONT_FAMILY.replace(
      '"QualityLayer Terminal Mono"',
      "ui-monospace, Menlo, Consolas",
    )
  return `"${name}", ${TERMINAL_FONT_FAMILY}`
}

export function appearanceTheme(
  theme: TerminalTheme,
  appearance = readTerminalAppearance(),
): TerminalTheme {
  if (appearance.palette === "light")
    return { foreground: "#171717", background: "#fafafa", cursor: "#2076c5" }
  if (appearance.palette === "dark")
    return { foreground: "#ededed", background: "#000000", cursor: "#5da3e5" }
  return theme
}
