import type { ResttyHeadlessTerminal } from "restty/headless"
import { dcs, modesOf } from "../../src/core/run/restore.ts"

/** Everything a terminal shows and remembers, to compare a rebuilt one with its original. */
export function terminalState(t: ResttyHeadlessTerminal) {
  const s = t.snapshot()
  if (!s?.codepoints) throw new Error("terminal has no snapshot")
  return {
    cols: s.cols,
    rows: s.rows,
    codepoints: Array.from(s.codepoints, (cp) => cp || 32),
    fg: Array.from(s.fgBytes ?? []),
    bg: Array.from(s.bgBytes ?? []),
    style: Array.from(s.styleFlags ?? []),
    graphemes: Array.from({ length: s.cellCount }, (_, i) =>
      Array.from(
        s.graphemeBuffer?.subarray(
          s.graphemeOffset?.[i] ?? 0,
          (s.graphemeOffset?.[i] ?? 0) + (s.graphemeLen?.[i] ?? 0),
        ) ?? [],
      ),
    ),
    cursor: s.cursor,
    modes: modesOf(t),
    pen: dcs(t, "m"),
    kitty: t.getKittyKeyboardFlags(),
    scroll: dcs(t, "r"),
    margins: dcs(t, "s"),
    cursorStyle: dcs(t, " q"),
  }
}
