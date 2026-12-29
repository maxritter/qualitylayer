// How a round's agent asks from inside its sandbox: a small shell command leaves its words as a file in
// `requests` and waits for the answer in `answers`, which it can read and not write. The folder of the
// requests is the agent's, so it is read through a handle on `agent` that follows no link.

import { mkdir, realpath, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { byCode } from "../code-order.ts"
import { type AnchoredRoot, pinNativeRoot } from "../filesystem/anchored-root.ts"
import { shellQuote } from "../shell.ts"
import { HOW_TO_APPROVE, mayAsk } from "./round-actions.ts"
import type { RoundFolders, RoundLimits, RoundReply, RoundRequest } from "./round-contract.ts"
import { wordCount } from "./round-words.ts"

const MAX_REQUEST = 64 * 1024
const MAX_WAITING = 1000
const LOOK_MS = 200
const OVER = "over"

/** Zero bytes end the words, so nothing in them needs quoting. The name of an answer is its request's. */
const client = ({ requests, answers }: RoundFolders) => `#!/bin/sh
# Asks QualityLayer for one move outside this sandbox and prints its answer.
requests=${shellQuote(requests)}
answers=${shellQuote(answers)}
id=$(date +%s)-$$
printf '%s\\0' "$@" > "$requests/.$id" && mv "$requests/.$id" "$requests/$id" || exit 2
while [ ! -f "$answers/$id" ]; do
  if [ -f "$answers/${OVER}" ]; then echo "This round is over."; exit 1; fi
  sleep 0.2 2>/dev/null || sleep 1
done
{ read -r verdict; cat; } < "$answers/$id"
[ "$verdict" = ok ]
`

const digits = (word: string | undefined) =>
  word !== undefined && /^\d{1,9}$/.test(word) ? Number(word) : undefined

const OPTIONS = {
  "--in": "repository",
  "--thread": "thread",
  "--file": "file",
  "--line": "line",
} as const

/** The command's words as a request. What they may be is for `act` to judge. */
function requestOf(words: readonly string[]): Partial<RoundRequest> {
  const [verb, first, ...rest] = words
  const named: Record<string, string> = {}
  const plain: string[] = []
  // The options come after the text, which may itself start with a dash.
  const fixed = verb === "push" || verb === "reply" || verb === "review" ? 1 : 0
  for (let at = 0; at < rest.length; at++) {
    const word = rest[at] as string
    const option = at < fixed ? undefined : OPTIONS[word as keyof typeof OPTIONS]
    if (option !== undefined && rest[at + 1] !== undefined) named[option] = rest[++at] as string
    else plain.push(word)
  }
  const { line, ...others } = named
  return {
    verb: verb as RoundRequest["verb"],
    ...(verb === "run"
      ? { name: first ?? "", args: plain }
      : // More than one word is a text without quotes or a mistyped option: nothing to publish.
        { number: digits(first), text: plain.length > 1 ? undefined : plain[0] }),
    ...others,
    ...(line === undefined ? {} : { line: digits(line) ?? 0 }),
  }
}

async function answerOne(
  { agent, answers }: { agent: AnchoredRoot; answers: string },
  name: string,
  act: (request: unknown) => Promise<RoundReply>,
): Promise<void> {
  let reply: RoundReply
  try {
    const bytes = agent.read(`requests/${name}`, MAX_REQUEST)
    if (bytes === null) return
    agent.unlinkFile(`requests/${name}`)
    const words = new TextDecoder("utf-8", { fatal: true }).decode(bytes).split("\0")
    // The last word ends like the others: without its zero byte the file is not whole.
    if (words.pop() !== "") throw new Error("torn")
    reply = await act(requestOf(words))
  } catch {
    reply = { ok: false, text: "The request cannot be read: a plain file of 64 KB at most." }
  }
  const at = join(answers, name)
  await writeFile(`${at}.part`, `${reply.ok ? "ok" : "no"}\n${reply.text}\n`, { mode: 0o600 })
  await rename(`${at}.part`, at)
}

/** Opens the way for one agent: its command, and an answer to each request in turn until it is closed. */
export async function openMailbox(
  folders: RoundFolders,
  act: (request: unknown) => Promise<RoundReply>,
): Promise<{ close(): Promise<void> }> {
  // No agent runs yet. What an earlier one left under these names goes, a link as a link.
  const command = join(folders.agent, "round")
  await rm(command, { recursive: true, force: true })
  await rm(folders.requests, { recursive: true, force: true })
  for (const dir of [folders.requests, folders.answers, folders.tmp])
    await mkdir(dir, { recursive: true, mode: 0o700 })
  await rm(join(folders.answers, OVER), { force: true })
  await writeFile(command, client(folders), { mode: 0o755, flag: "wx" })

  const agent = await pinNativeRoot(await realpath(folders.agent))
  const answered = new Set<string>()
  let open = true
  const waiting = (): string[] => {
    try {
      return (agent.entries("requests", MAX_WAITING) ?? [])
        .map(({ name }) => name)
        .filter((name) => /^[a-z0-9-]{1,40}$/.test(name) && !answered.has(name))
        .sort(byCode)
    } catch {
      // The agent put something else in the folder's place; it waits for itself.
      return []
    }
  }
  const work = (async () => {
    while (open) {
      for (const name of waiting()) {
        if (!open) break
        answered.add(name)
        await answerOne({ agent, answers: folders.answers }, name, act).catch(() => {})
      }
      await Bun.sleep(LOOK_MS)
    }
  })()
  return {
    async close() {
      open = false
      await work
      await writeFile(join(folders.answers, OVER), "")
      agent.close()
    },
  }
}

/** The lines the agent may use, for its prompt: only what this round allows. */
export function roundHelp({ agent }: RoundFolders, limits: RoundLimits): string {
  const lines: Record<Exclude<RoundRequest["verb"], "run">, string> = {
    show: "show <n>: what it says, its checks, comments and failed logs",
    checkout: "checkout <n>: its files, in a folder of yours",
    push: 'push <n> "<message>": commit and push what you changed there (your person\'s own)',
    reply: 'reply <n> "<text>" [--thread <id>]: answer on your person\'s own',
    review: 'review <n> "<text>" [--file <path> --line <n>]: comment on someone else\'s',
    merge: "merge <n>: merge your person's own, once approved and green",
  }
  const allowed = Object.entries(lines).filter(([verb]) =>
    mayAsk(limits, verb as RoundRequest["verb"]),
  )
  const own = Object.entries(limits.commands).map(([name, line]) => {
    const words = Array.from({ length: wordCount(line) }, (_, at) => ` <word ${at + 1}>`)
    return `run ${name}${words.join("")}`
  })
  const command = shellQuote(join(agent, "round"))
  const several = limits.repositories.length > 1
  const acts = own.length > 0 || Object.values(limits.own).includes(true)
  return [
    ...[...allowed.map(([, line]) => line), ...own].map((line) => `${command} ${line}`),
    ...(several ? [`Add --in <repository>, one of ${limits.repositories.join(", ")}.`] : []),
    ...(limits.others.approve ? [HOW_TO_APPROVE] : []),
    ...(acts
      ? [
          "Finish your person's own before you check out someone else's: from then on only show, checkout and review are left.",
        ]
      : []),
  ].join("\n")
}
