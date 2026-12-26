// What a check read beside the code (`inputs` in its result): files Git may ignore, so no digest of
// the code covers them. A result stands only while each still has the content the check named.

import { createHash } from "node:crypto"
import { createReadStream } from "node:fs"
import { lstat, readdir, readlink, stat } from "node:fs/promises"
import { join } from "node:path"
import type { CheckInput, ComponentCheckRecord } from "../../factory-contracts.ts"

const sha256 = (text: string) => createHash("sha256").update(text).digest("hex")

async function fileDigest(path: string): Promise<string> {
  const hash = createHash("sha256")
  for await (const part of createReadStream(path)) hash.update(part)
  return hash.digest("hex")
}

/**
 * A file by its bytes, a folder by its entries' names and digests, and a link to anything but a file
 * by where it points. The schema of the result (check-result.schema.json) describes the same.
 */
async function inputDigest(path: string): Promise<string> {
  const target = await stat(path).catch(() => null)
  if (target?.isFile()) return fileDigest(path)
  if ((await lstat(path)).isSymbolicLink()) return sha256(`link\0${await readlink(path)}`)
  if (!target?.isDirectory()) return "no file"
  const entries: string[] = []
  for (const name of await readdir(path))
    entries.push(sha256(`${name}\0${await inputDigest(join(path, name))}`))
  return sha256(entries.sort((a, b) => (a < b ? -1 : 1)).join("\n"))
}

/** The inputs of these results that are no longer what the checks read; none for most checks. */
export async function changedInputs(
  root: string,
  records: readonly ComponentCheckRecord[],
): Promise<string[]> {
  const changed = new Set<string>()
  const differs = async ({ path, sha256: read }: CheckInput) =>
    (await inputDigest(join(root, path)).catch(() => "gone")) !== read
  for (const input of records.flatMap((record) => record.inputs ?? []))
    if (await differs(input)) changed.add(input.path)
  return [...changed]
}
