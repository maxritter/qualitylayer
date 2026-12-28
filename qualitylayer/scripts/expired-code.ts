// Code that only reads what an earlier version wrote says until when it is needed:
// `// Until version 17: open tasks of 15.x keep their answers in one file`. Once that version is the one
// being built, this check refuses it, so it is deleted instead of shipped for years.
// knip cannot see such code: it is called, only never with anything to do. Part of `bun run deadcode`.

import { readFile } from "node:fs/promises"
import { join } from "node:path"
import { version } from "../package.json"

const root = join(import.meta.dir, "..")
const UNTIL = /(?:\/\/|\*|<!--)\s*Until version (\d+):/g

async function expired(): Promise<string[]> {
  const major = Number(version.split(".")[0])
  const files = await Array.fromAsync(new Bun.Glob("src/**/*.{ts,tsx,css,md}").scan(root))
  const found = await Promise.all(
    files.map(async (file) => {
      const text = await readFile(join(root, file), "utf8")
      return [...text.matchAll(UNTIL)]
        .filter(([, until]) => Number(until) <= major)
        .map((match) => `${file}:${text.slice(0, match.index).split("\n").length}`)
    }),
  )
  return found.flat().sort()
}

const places = await expired()
if (places.length > 0) {
  console.error(
    `This code was needed until version ${version.split(".")[0]}. Delete it with its tests:\n${places.join("\n")}`,
  )
  process.exit(1)
}
