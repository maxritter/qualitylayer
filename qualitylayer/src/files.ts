import { join } from "node:path"
import { byCode } from "./core/code-order.ts"
import type { Fs } from "./ctx.ts"

/** Keep the offending path even when the runtime's read error leaves it out. */
export async function readAt<T>(path: string, read: () => Promise<T>): Promise<T> {
  try {
    return await read()
  } catch (cause) {
    if (cause instanceof Error && cause.message.startsWith(`Cannot read ${path}:`)) throw cause
    const error = new Error(
      `Cannot read ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
      { cause },
    )
    Object.assign(error, { code: (cause as NodeJS.ErrnoException)?.code })
    throw error
  }
}

/** Relative file paths, sorted, without following links or reading directories as files. */
export async function filesIn(fs: Fs, dir: string, recursive = false): Promise<string[]> {
  if (!(await fs.exists(dir))) return []
  const files: string[] = []
  for (const entry of await readAt(dir, () => fs.entries(dir))) {
    if (entry.kind === "file") files.push(entry.name)
    else if (recursive && entry.kind === "directory") {
      for (const file of await filesIn(fs, join(dir, entry.name), true))
        files.push(`${entry.name}/${file}`)
    }
  }
  return files.sort(byCode)
}
