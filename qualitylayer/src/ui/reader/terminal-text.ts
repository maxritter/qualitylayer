import { commandEnd, controlEnd, withoutSequences } from "../terminal-escapes.ts"

/** Show a saved terminal record as plain text; its original bytes stay in the record. */
export function terminalText(text: string): string {
  // Titles and links go first: what they stood between can then close up to a colour of its own.
  return withoutSequences(withoutSequences(text, [commandEnd]), [controlEnd])
}
