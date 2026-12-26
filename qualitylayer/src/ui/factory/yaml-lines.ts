// Reads raw YAML line by line, for edits and lookups that keep the file as its author wrote it.

/** The column of the first character; -1 for a blank line. */
export const indentOf = (line: string): number => line.search(/\S/)

export const isBlankOrComment = (line: string): boolean => {
  const trimmed = line.trim()
  return trimmed === "" || trimmed.startsWith("#")
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
}
