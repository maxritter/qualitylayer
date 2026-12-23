// The first message an artifact's agent gets, as text: where the person's words stand in it, and how
// a message typed into Claude Code's terminal comes back. Pure, so the App reads it too.

const HEAD = "Iterate with the person on this QualityLayer HTML artifact. "
/** Between QualityLayer's instructions and the person's words. */
export const REQUEST_HEAD = "\n\nRequested change:\n"
/** Between the person's words and the facts about the artifact. */
export const CONTEXT_HEAD = "\n\nArtifact context:\n"

const PASTED =
  /^\s*<pasted_content(?: id="[^"]*")?>\r?\n([\s\S]*)\n<\/pasted_content(?: id="[^"]*")?>\s*$/

/** The words inside the mark Claude Code puts around a long message typed into its terminal. */
export const pastedWords = (message: string): string | null => PASTED.exec(message)?.[1] ?? null

/** The first message as the conversation shows it: what the person asked, the instructions apart. */
export function readArtifactRequest(
  message: string,
): { request: string; instructions: string } | undefined {
  const start = message.indexOf(REQUEST_HEAD)
  const end = message.lastIndexOf(CONTEXT_HEAD)
  if (!message.startsWith(HEAD) || start < 0 || end < start + REQUEST_HEAD.length) return undefined
  return {
    request: message.slice(start + REQUEST_HEAD.length, end),
    instructions: `${message.slice(0, start)}${message.slice(end)}`,
  }
}
