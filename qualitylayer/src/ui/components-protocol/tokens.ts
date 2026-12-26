// Closed CSS custom-property token contract for Tier 2 sandboxed component views.
// Matches factory/protocol/tokens.json exactly for light and dark themes.

export type ComponentTheme = "light" | "dark"

const FONT_TEXT = '"Geist", ui-sans-serif, system-ui, sans-serif'

/** Every token with its value in each theme. */
const TOKEN_VALUES = {
  "--ql-bg": { light: "#ffffff", dark: "#0a0a0a" },
  "--ql-bg-sunken": { light: "#fafafa", dark: "#000000" },
  "--ql-surface": { light: "#ffffff", dark: "#0a0a0a" },
  "--ql-surface-2": { light: "#f2f2f2", dark: "#1a1a1a" },
  "--ql-surface-3": { light: "#ebebeb", dark: "#1f1f1f" },
  "--ql-border": { light: "#e6e6e6", dark: "#2e2e2e" },
  "--ql-border-strong": { light: "#a8a8a8", dark: "#737373" },
  "--ql-line": { light: "#ebebeb", dark: "#292929" },
  "--ql-text": { light: "#171717", dark: "#ededed" },
  "--ql-text-muted": { light: "#4d4d4d", dark: "#a1a1a1" },
  "--ql-text-dim": { light: "#6b6b6b", dark: "#a1a1a1" },
  "--ql-text-on-accent": { light: "#ffffff", dark: "#081522" },
  "--ql-accent": { light: "#2076c5", dark: "#5da3e5" },
  "--ql-accent-soft": { light: "rgb(32 118 197 / 8%)", dark: "rgb(93 163 229 / 10%)" },
  "--ql-accent-line": { light: "rgb(32 118 197 / 35%)", dark: "rgb(93 163 229 / 35%)" },
  "--ql-mint": { light: "#2076c5", dark: "#5da3e5" },
  "--ql-mint-soft": { light: "rgb(32 118 197 / 8%)", dark: "rgb(93 163 229 / 10%)" },
  "--ql-success": { light: "#171717", dark: "#ededed" },
  "--ql-success-soft": { light: "#f2f2f2", dark: "#1a1a1a" },
  "--ql-amber": { light: "#f7b23b", dark: "#f7b23b" },
  "--ql-amber-soft": { light: "rgb(247 178 59 / 12%)", dark: "rgb(247 178 59 / 12%)" },
  "--ql-danger": { light: "hsl(358 66% 48%)", dark: "hsl(358 100% 69%)" },
  "--ql-danger-soft": { light: "hsl(358 66% 48% / 8%)", dark: "hsl(358 100% 69% / 10%)" },
  "--ql-font-text": { light: FONT_TEXT, dark: FONT_TEXT },
} as const satisfies Record<`--ql-${string}`, Record<ComponentTheme, string>>

export type ClosedComponentTokenName = keyof typeof TOKEN_VALUES

type ClosedTokens = Readonly<Record<ClosedComponentTokenName, string>>

const tokensOf = (theme: ComponentTheme): ClosedTokens =>
  Object.fromEntries(
    Object.entries(TOKEN_VALUES).map(([name, value]) => [name, value[theme]]),
  ) as ClosedTokens

export const CLOSED_COMPONENT_TOKENS: Readonly<Record<ComponentTheme, ClosedTokens>> = {
  light: tokensOf("light"),
  dark: tokensOf("dark"),
}

const ALLOWED_TOKEN_NAMES = new Set<string>(Object.keys(CLOSED_COMPONENT_TOKENS.light))

/** Strip any CSS-breaking characters (`<>{};\` and control chars) from a token value. */
export function sanitizeTokenValue(value: string): string {
  let clean = ""
  for (const ch of value) {
    const code = ch.charCodeAt(0)
    if (code < 0x20 || code === 0x7f) continue
    if ("<>{};\\".includes(ch)) continue
    clean += ch
  }
  return clean.trim()
}

/** Return the closed, sanitized `--ql-*` token map for a theme. */
export function resolveComponentTokens(
  theme: ComponentTheme,
  overrides?: Partial<Record<`--ql-${string}`, string>>,
): Readonly<Record<`--ql-${string}`, string>> {
  const base = CLOSED_COMPONENT_TOKENS[theme]
  const out: Record<`--ql-${string}`, string> = { ...base }
  if (overrides) {
    for (const [name, raw] of Object.entries(overrides)) {
      if (typeof raw !== "string" || !ALLOWED_TOKEN_NAMES.has(name)) continue
      const safe = sanitizeTokenValue(raw)
      if (safe !== "") out[name as `--ql-${string}`] = safe
    }
  }
  return out
}
