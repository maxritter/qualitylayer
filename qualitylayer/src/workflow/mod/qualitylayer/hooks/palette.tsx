// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
export type Turn = 'you' | 'agents' | 'failed' | null
/** One tone: the stripe's colour, and the row's tint behind it (none where the theme is unknown). */
export type Tone = { ink?: string; tint?: string }
export type Palette = Record<'you' | 'agents' | 'failed', Tone>
/** The surface's own elements: the module has none, so each drawing is handed them. */
export type Ui = { Box: any; Text: any }

/**
 * The App's colours (DESIGN.md) for Claude Code's light and dark themes: amber for your turn, blue
 * while agents work, red for a failure. An ANSI or unknown theme gets the terminal's own named colours
 * and no tint, so nothing is drawn against a background it cannot see.
 */
const PALETTES: Record<'dark' | 'light' | 'ansi', Palette> = {
  dark: {
    you: { ink: '#f7b23b', tint: '#2a2112' },
    agents: { ink: '#5da3e5', tint: '#132235' },
    failed: { ink: '#ff6166', tint: '#2d1416' },
  },
  light: {
    you: { ink: '#9d6607', tint: '#fff4dc' },
    agents: { ink: '#2076c5', tint: '#e8f1fb' },
    failed: { ink: '#c9292f', tint: '#fdecec' },
  },
  ansi: {
    you: { ink: 'yellow' },
    agents: { ink: 'blue' },
    failed: { ink: 'red' },
  },
}

const PALETTE_KEYS = ['dark', 'light'] as const

/** Claude Code's theme setting in the palette's terms: `dark`, `light` and their daltonized forms have one; ANSI and the rest do not. */
export const paletteOf = (setting: string | null): Palette => {
  const key = setting && !/ansi/.test(setting) ? PALETTE_KEYS.find(k => setting.startsWith(k)) : undefined
  return key ? PALETTES[key] : PALETTES.ansi
}

export const toneOf = (palette: Palette, turn: Turn): Tone => (turn === null ? {} : palette[turn])

/**
 * A row in the App's step-line form: a stripe in the tone's ink and the words, over the tone's tint
 * across the whole width. A row without a tone is dim.
 */
export const drawRow = ({ Box, Text }: Ui, tone: Tone, text: string, width?: number) => (
  <Box width={width} backgroundColor={tone.tint}>
    <Box flexShrink={1}>
      <Text color={tone.ink} dimColor={tone.ink === undefined}>
        {'▎ '}
      </Text>
      <Text wrap="truncate-end" dimColor={tone.ink === undefined}>
        {text}
      </Text>
    </Box>
  </Box>
)

const WIDE_CODE_RANGES: readonly (readonly [number, number])[] = [
  [0x1100, 0x115f],
  [0x2329, 0x232a],
  [0x2e80, 0x303e],
  [0x3040, 0xa4cf],
  [0xac00, 0xd7a3],
  [0xf900, 0xfaff],
  [0xfe10, 0xfe19],
  [0xfe30, 0xfe6f],
  [0xff01, 0xff60],
  [0xffe0, 0xffe6],
  [0x1f300, 0x1faff],
  [0x20000, 0x10ffff],
]

/** One terminal line; long prose stays intact in the pane. */
export const oneLine = (text: string): string => text.replace(/[\u0000-\u001f\u007f-\u009f]/g, ' ')

const glyphWidth = (glyph: string): number => {
  const code = glyph.codePointAt(0) ?? 0
  if (/\p{Mark}/u.test(glyph) || code === 0x200d || code === 0xfe0e || code === 0xfe0f) return 0
  return WIDE_CODE_RANGES.some(([lo, hi]) => code >= lo && code <= hi) ? 2 : 1
}

export const cellsOf = (text: string): number => [...text].reduce((sum, glyph) => sum + glyphWidth(glyph), 0)

export const clip = (text: string, cells: number): string => {
  text = oneLine(text)
  if (cellsOf(text) <= cells) return text
  if (cells <= 0) return ''
  let result = ''
  for (const glyph of text) {
    if (cellsOf(result) + glyphWidth(glyph) > cells - 1) break
    result += glyph
  }
  return `${result.trimEnd()}…`
}
