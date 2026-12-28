// What a persona run reads from outside the App about its agents: whether planning left the sources
// alone, and whether an agent sent the person to the App by its local address.

/** The files `git status --porcelain` names beyond the task's own folder and hidden ones. */
export const touchedWhilePlanning = (status: string): string[] =>
  status
    .split("\n")
    .map((line) => line.slice(3).trim())
    .filter((path) => path !== "" && !path.startsWith("docs/") && !path.startsWith("."))

type Row = {
  type?: string
  message?: { content?: unknown }
  payload?: { type?: string; role?: string; content?: unknown }
}

const texts = (content: unknown): string[] =>
  Array.isArray(content)
    ? (content as { type?: string; text?: string }[]).flatMap(({ type, text }) =>
        (type === "text" || type === "output_text") && text !== undefined ? [text] : [],
      )
    : []

function said(line: string): string[] {
  let row: Row
  try {
    row = JSON.parse(line) as Row
  } catch {
    return []
  }
  if (row.type === "assistant") return texts(row.message?.content)
  return row.payload?.type === "message" && row.payload.role === "assistant"
    ? texts(row.payload.content)
    : []
}

/** What an agent wrote to the person that holds the App's local address; tool output does not count. */
export function localAddressesSaid(transcript: string, base: string): string[] {
  const { port } = new URL(base)
  const address = new RegExp(`(?:localhost|127\\.0\\.0\\.1):${port}\\b`)
  return transcript
    .split("\n")
    .flatMap(said)
    .filter((text) => address.test(text))
}
