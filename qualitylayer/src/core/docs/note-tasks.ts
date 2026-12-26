/** The tasks a note is about, in its order: none for a plan-level note. */
export function noteTasks(note: { task: string | null }): string[] {
  if (note.task === null) return []
  return note.task
    .split(",")
    .map((id) => id.trim())
    .filter((id) => id !== "")
}
