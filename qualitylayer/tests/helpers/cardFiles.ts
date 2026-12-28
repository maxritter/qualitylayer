// The build's cards are one file: `agents/02-implement.md` holds the slices, their task boxes, one card
// per task and the proof order (core/docs/outline.ts reads them). Suites author the whole file as one
// document (`TASK_CARDS` in taskDocs.ts) and write it with these helpers; a slice's boxes, Validation
// and file tree, and a card with its labels, stay as written.

import { join } from "node:path"
import { type Outline, parseOutline } from "../../src/core/docs/outline.ts"

/** Write the cards file through `write`, which takes the task folder's relative name. */
export async function writeCards(
  write: (name: string, text: string) => Promise<unknown>,
  text: string,
): Promise<void> {
  await write("agents/02-implement.md", text)
}

/** Write the cards file of the task folder `dir`. */
export async function writeCardsIn(
  fs: { writeFile(path: string, text: string): Promise<unknown> },
  dir: string,
  text: string,
): Promise<void> {
  await fs.writeFile(join(dir, "agents/02-implement.md"), text)
}

/** Write the cards to `path` (the cards file itself). */
export async function writeCardsTo(
  fs: { writeFile(path: string, text: string): Promise<unknown> },
  path: string,
  text: string,
): Promise<void> {
  await fs.writeFile(path, text)
}

/** Write the cards to `path` with Bun. */
export async function writeCardsFile(path: string, text: string): Promise<void> {
  await Bun.write(path, text)
}

/** The text of the cards file at `path`; "" while it is not written. */
export async function readCardsFile(path: string): Promise<string> {
  const file = Bun.file(path)
  return (await file.exists()) ? await file.text() : ""
}

/** The cards an authored document describes. */
export function parseCards(text: string): Outline {
  return parseOutline(text)
}

/** The cards at `path`, parsed. */
export async function readCardsParsed(path: string): Promise<Outline> {
  return parseOutline(await readCardsFile(path))
}
