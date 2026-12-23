import { createHash } from "node:crypto"
import { join } from "node:path"
import type { Ctx } from "../../ctx.ts"
import { compressedLines, isCompressedRollout } from "../agents/codex-rollout.ts"
import { ledgerFolder, readJsonFile } from "./ledger-bytes.ts"
import { zeroTokens } from "./prices.ts"
import { type CodexParserState, claudeCalls, codexCalls, piCalls } from "./transcripts.ts"

type Parsed = ReturnType<typeof codexCalls>
type Offset = {
  offset: number
  size: number
  mtimeMs: number
  parsed: Parsed
  codex: CodexParserState
}
type StoredOffset = Offset & { path: string; reading?: number }
/** Raised when a transcript is read differently, so what an earlier version kept is read again. */
const readingOf = (agent: TranscriptAgent) => (agent === "codex" ? 4 : 3)
type TranscriptAgent = "claude-code" | "codex" | "pi" | "opencode"

/**
 * Each transcript's parser state is a small file of its own. One offsets.json for all of them grew
 * to megabytes, and every transcript of every cost read parsed it whole and wrote it back.
 */
const offsetsFolder = (ctx: Ctx) => join(ledgerFolder(ctx), "offsets")
export const offsetFile = (ctx: Ctx, path: string) =>
  join(offsetsFolder(ctx), `${createHash("sha256").update(path).digest("hex").slice(0, 40)}.json`)

/** Read this much of a transcript at a time: a rollout of hundreds of megabytes is never one string. */
const TRANSCRIPT_CHUNK = 8 * 1024 * 1024

/** Text read later in the same transcript, folded into what was read before it. */
function mergeParsed(prior: Parsed, parsed: Parsed): Parsed {
  parsed.id = prior.id ?? parsed.id
  parsed.parent = prior.parent ?? parsed.parent
  parsed.cwd ??= prior.cwd
  parsed.prompt = prior.prompt ?? parsed.prompt
  parsed.ownHelper = prior.ownHelper ?? parsed.ownHelper
  parsed.brief.helper = parsed.ownHelper ?? prior.brief.helper ?? parsed.brief.helper
  const calls = new Map(prior.calls.map((call) => [call.id, call]))
  for (const call of parsed.calls)
    calls.set(call.id, { ...call, at: calls.get(call.id)?.at ?? call.at })
  parsed.calls = [...calls.values()]
  return parsed
}

function parseTranscriptPiece(
  agent: TranscriptAgent,
  text: string,
  codex: CodexParserState,
): Parsed {
  if (agent === "codex") return codexCalls(text, codex)
  if (agent === "pi") return piCalls(text)
  return { id: null, parent: null, ...claudeCalls(text) }
}

function canResumePrior(
  prior: Offset | undefined,
  stat: { size: number; mtimeMs: number } | null | undefined,
  path: string,
): boolean {
  if (!prior || !stat) return true
  if (stat.size < prior.size || isCompressedRollout(path)) return false
  return stat.size !== prior.size || stat.mtimeMs === prior.mtimeMs
}

async function readCompressedTranscript(
  path: string,
  codex: CodexParserState,
  initial: Parsed | null,
  startOffset: number,
): Promise<{ parsed: Parsed | null; offset: number; end: number }> {
  let parsed = initial
  let offset = startOffset
  for await (const text of compressedLines(path, TRANSCRIPT_CHUNK)) {
    const piece = codexCalls(text, codex)
    parsed = parsed === null ? piece : mergeParsed(parsed, piece)
    offset += Buffer.byteLength(text)
  }
  return { parsed, offset, end: startOffset }
}

async function readChunkedTranscript(
  ctx: Ctx,
  path: string,
  agent: TranscriptAgent,
  codex: CodexParserState,
  initial: { parsed: Parsed | null; offset: number },
): Promise<{ parsed: Parsed | null; offset: number; end: number }> {
  let parsed = initial.parsed
  let offset = initial.offset
  let end = initial.offset
  let window = TRANSCRIPT_CHUNK
  for (;;) {
    const raw = ctx.fs.readRange
      ? await ctx.fs.readRange(path, offset, window)
      : Buffer.from(await ctx.fs.readFile(path))
          .subarray(offset)
          .toString("utf8")
    const read = Buffer.byteLength(raw)
    end = offset + read
    // A chunk cut inside a character decodes it as one replacement mark: never fewer bytes.
    const full = ctx.fs.readRange !== undefined && read >= window - 4
    const cut = raw.lastIndexOf("\n") + 1
    // One line longer than the window: read it again from the same place with a larger one.
    if (cut === 0 && full) {
      window *= 2
      continue
    }
    const text = raw.slice(0, cut)
    const piece = parseTranscriptPiece(agent, text, codex)
    parsed = parsed === null ? piece : mergeParsed(parsed, piece)
    offset += Buffer.byteLength(text)
    if (!full) break
    window = TRANSCRIPT_CHUNK
  }
  return { parsed, offset, end }
}

/** Persist complete parser state, including cumulative totals and revised message usage. */
export async function indexedTranscript(
  ctx: Ctx,
  path: string,
  agent: TranscriptAgent,
): Promise<Parsed> {
  const root = ledgerFolder(ctx)
  await ctx.fs.mkdir(root, { mode: 0o700 })
  return ctx.fs.withLock(join(root, "offsets.lock"), async () => {
    const file = offsetFile(ctx, path)
    const stored = await readJsonFile<StoredOffset | null>(ctx, file, null)
    const matched: Offset | undefined =
      stored?.path === path && stored.reading === readingOf(agent) ? stored : undefined
    const stat = await ctx.fs.stat?.(path)
    if (matched && stat && stat.size === matched.size && stat.mtimeMs === matched.mtimeMs)
      return matched.parsed
    const prior = canResumePrior(matched, stat, path) ? matched : undefined
    const start = prior?.offset ?? 0
    const codex = prior?.codex ?? { model: "unknown", before: zeroTokens(), turn: 0 }
    const compressed = agent === "codex" && isCompressedRollout(path)
    const result = compressed
      ? await readCompressedTranscript(path, codex, prior?.parsed ?? null, start)
      : await readChunkedTranscript(ctx, path, agent, codex, {
          parsed: prior?.parsed ?? null,
          offset: start,
        })
    const parsed = result.parsed ?? codexCalls("", codex)
    const entry: StoredOffset = {
      offset: result.offset,
      size: stat?.size ?? result.end,
      mtimeMs: stat?.mtimeMs ?? 0,
      parsed,
      codex,
      path,
      reading: readingOf(agent),
    }
    await ctx.fs.mkdir(offsetsFolder(ctx), { mode: 0o700 })
    await ctx.fs.atomicWrite(file, `${JSON.stringify(entry)}\n`)
    return parsed
  })
}
