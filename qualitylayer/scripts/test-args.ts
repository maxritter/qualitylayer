import { readFileSync, realpathSync } from "node:fs"
import { join, relative, resolve, sep } from "node:path"
import { requestTestCancellation } from "./test-run-record.ts"

export type ShardRange = { index: number; total: number }

export type ParsedTestArgs = {
  wanted: string[]
  shard: ShardRange | null
  shardPart: ShardRange | null
  namePattern: string | null
  writeTimings: boolean
  explicitWorkers: number | undefined
}

const MOD_SOURCE = "src/workflow/mod/"
const MOD_TEST = "tests/core/install/mod-plugin.test.ts"

function parseShardRange(value: string | undefined): ShardRange | null {
  const match = /^(\d+)\/(\d+)$/.exec(value ?? "")
  const index = Number(match?.[1])
  const total = Number(match?.[2])
  return Number.isSafeInteger(index) && Number.isSafeInteger(total) && index >= 1 && index <= total
    ? { index, total }
    : null
}

function parseExplicitWorkers(): number | undefined {
  const workerLimit = process.env.QUALITYLAYER_TEST_WORKERS
  if (workerLimit === undefined) return undefined
  const value = Number(workerLimit)
  if (!/^[1-9]\d*$/.test(workerLimit) || !Number.isSafeInteger(value)) {
    console.error("invalid QUALITYLAYER_TEST_WORKERS: expected a positive whole number")
    process.exit(1)
  }
  return value
}

function handleCancelCli(root: string, args: string[]): never {
  try {
    if (args.length !== 2) throw new Error("use bun run test --cancel <run-record.json>")
    requestTestCancellation(join(root, "dist", "test-runs"), args[1] as string)
    console.log("Cancellation requested; the run owner will drain its workers and retain outcomes.")
    process.exit(0)
  } catch (error) {
    console.error(String(error))
    process.exit(1)
  }
}

function parseShardOption(raw: string | undefined, existing: ShardRange | null) {
  const coordinates = (raw ?? "").split(":")
  const base = parseShardRange(coordinates[0])
  const part = parseShardRange(coordinates[1])
  if (existing || !base || coordinates.length > 2 || (coordinates.length === 2 && !part)) {
    console.error("invalid --shard: expected i/n or i/n:j/m with positive in-range indexes, once")
    process.exit(1)
  }
  return { shard: base, shardPart: part }
}

export function parseTestCli(root: string, args: string[]): ParsedTestArgs {
  const explicitWorkers = parseExplicitWorkers()
  if (args[0] === "--cancel") handleCancelCli(root, args)
  const wanted: string[] = []
  let shard: ShardRange | null = null
  let shardPart: ShardRange | null = null
  let namePattern: string | null = null
  let writeTimings = false
  for (let i = 0; i < args.length; i++) {
    const arg = args[i] ?? ""
    if (arg === "--write-timings") writeTimings = true
    // Every file is the default; CI still says so.
    else if (arg === "--all") continue
    else if (arg === "--shard") {
      const parsed = parseShardOption(args[++i], shard)
      shard = parsed.shard
      shardPart = parsed.shardPart
    } else {
      const named = /^(-t|--test-name-pattern)(?:=(.*))?$/.exec(arg)
      if (named === null) {
        wanted.push(arg)
        continue
      }
      const value = named[2] ?? args[++i]
      if (!value) {
        console.error(`${named[1]} needs a test name: bun run test <files> -t "<name>"`)
        process.exit(1)
      }
      namePattern = value
    }
  }
  return { wanted, shard, shardPart, namePattern, writeTimings, explicitWorkers }
}

/** Seconds each file took in an earlier full run; missing or unreadable means "no history". */
export function knownTimings(timingsPath: string): Record<string, number> {
  try {
    const parsed = JSON.parse(readFileSync(timingsPath, "utf8")) as Record<string, unknown>
    return Object.fromEntries(
      Object.entries(parsed).filter(
        (entry): entry is [string, number] => typeof entry[1] === "number",
      ),
    )
  } catch {
    return {}
  }
}

export async function discoverTestFiles(root: string, wanted: string[]): Promise<string[]> {
  const files: string[] = []
  for await (const file of new Bun.Glob("tests/**/*.test.{ts,tsx}").scan({ cwd: root })) {
    const portable = file.split(sep).join("/")
    if (
      !portable.startsWith("tests/release/reference-") &&
      !portable.startsWith("tests/release/fixtures/")
    )
      files.push(portable)
  }
  if (wanted.length === 0) return files.sort()
  const paths = wanted.map((w) => {
    const path = resolve(root, w)
    let canonical = path
    try {
      canonical = realpathSync(path)
    } catch {}
    const portable = relative(root, canonical).split(sep).join("/")
    return portable.startsWith(MOD_SOURCE) ? MOD_TEST : portable
  })
  const matches = (file: string, path: string) =>
    path === "" || file === path || file.startsWith(`${path}/`)
  const missing = paths.filter((p) => !files.some((f) => matches(f, p)))
  if (missing.length > 0) {
    console.error(`no test files match: ${missing.join(", ")}`)
    process.exit(1)
  }
  return files.filter((f) => paths.some((p) => matches(f, p))).sort()
}

export function shardFiles(
  all: string[],
  index: number,
  total: number,
  expected: (file: string) => number,
): string[] {
  const loads = Array.from({ length: total }, () => 0)
  const mine: string[] = []
  const bySeconds = [...all].sort((a, b) => expected(b) - expected(a) || (a < b ? -1 : 1))
  for (const file of bySeconds) {
    let part = 0
    for (let i = 1; i < total; i++) if ((loads[i] as number) < (loads[part] as number)) part = i
    loads[part] = (loads[part] as number) + Math.max(expected(file), 0.1)
    if (part === index - 1) mine.push(file)
  }
  return mine.sort()
}
