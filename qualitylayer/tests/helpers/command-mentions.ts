// Every `qualitylayer <command> [<sub>] [--flag]` an agent or a person reads (skills, phase texts,
// schemas, CLI replies, hooks, agent templates, the docs' command reference) names a command,
// subcommand and flag the CLI has. The grammar is the help text plus the literals of each command's
// handler, so an undocumented but real subcommand (`question poll`) still counts.

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import { dirname, join, relative, resolve } from "node:path"

export const ROOT = resolve(import.meta.dir, "../..")

/** Commands main.ts routes before its table, and the words every command takes. */
const ROUTED = ["hook", "native-helper", "guide", "peers", "statusline", "help", "version"]
const GLOBAL_FLAGS = new Set(["json", "task", "help"])
/** Commands whose first word is free text (a topic, a task, a document), not a subcommand. */
const FREE_FIRST = new Set([
  "show",
  "find",
  "progress",
  "feedback",
  "app",
  "read",
  "validate",
  "card",
])
/** Prose after a command in a sentence ("run qualitylayer next to read it"), never a subcommand. */
const PROSE = new Set(
  "a again and as at after before by failed first for from in instead is it its now once only or so than that the then there this to until when which while with without yourself".split(
    " ",
  ),
)

/** Commands whose name is also a common word in a code span (`read 01-plan.md`, `help` texts). */
const PROSE_SPAN = new Set(["help", "version", "status"])
/** "a qualitylayer command", "the qualitylayer binary": the product named in prose. */
const PRODUCT_NOUN = new Set(["command", "commands", "binary", "process", "processes"])

export interface Grammar {
  commands: Set<string>
  words: Map<string, Set<string>>
  flags: Map<string, Set<string>>
}

function literals(file: string): { words: Set<string>; flags: Set<string> } {
  const text = readFileSync(file, "utf8")
  const words = new Set<string>()
  const flags = new Set<string>()
  for (const [, word] of text.matchAll(/["'`]([a-z][a-z0-9-]*)["'`]/g)) if (word) words.add(word)
  // A dispatch table's keys (`restart: cmdRestart`) are subcommands too.
  for (const [, word] of text.matchAll(/^ {2}"?([a-z][a-z-]*)"?: [a-zA-Z]/gm))
    if (word) words.add(word)
  for (const [, flag] of text.matchAll(/--([a-z][a-z0-9-]*)/g)) if (flag) flags.add(flag)
  for (const [, flag] of text.matchAll(/flags\.([a-zA-Z][a-zA-Z0-9]*)/g)) if (flag) flags.add(flag)
  for (const [, flag] of text.matchAll(/flags\[["']([a-z][a-z0-9-]*)["']\]/g))
    if (flag) flags.add(flag)
  for (const word of words) flags.add(word)
  return { words, flags }
}

/** The command line files a handler file reaches without leaving src/cli. */
function handlerFiles(entry: string): string[] {
  const seen = new Set<string>()
  const cli = join(ROOT, "src/cli")
  const visit = (file: string) => {
    if (seen.has(file) || !existsSync(file)) return
    seen.add(file)
    for (const [, spec] of readFileSync(file, "utf8").matchAll(/from "(\.[^"]+\.ts)"/g)) {
      const next = resolve(dirname(file), spec ?? "")
      if (next.startsWith(cli)) visit(next)
    }
  }
  visit(entry)
  return [...seen]
}

/** Each usage segment as [command, the part before its description]. */
function usageSegments(usage: string, known: Set<string>): [string, string][] {
  const out: [string, string][] = []
  for (const line of usage.split("\n")) {
    if (!line.startsWith("  qualitylayer ")) continue
    const head = line.slice("  qualitylayer ".length).split(/ {3}\(/)[0] ?? ""
    let current = ""
    for (const part of head.split(" · ")) {
      const first = part.trim().split(/\s+/)[0] ?? ""
      if (known.has(first)) current = first
      if (current !== "") out.push([current, part])
    }
  }
  return out
}

export function grammar(usage: string, registered: string[]): Grammar {
  const main = readFileSync(join(ROOT, "src/main.ts"), "utf8")
  const importFile = new Map<string, string>()
  for (const [, names, spec] of main.matchAll(/import \{([^}]+)\} from "(\.\/cli\/[^"]+)"/g))
    for (const name of (names ?? "").split(","))
      importFile.set(name.trim(), join(ROOT, "src", spec ?? ""))
  const commands = new Set([...registered, ...ROUTED])
  const words = new Map<string, Set<string>>()
  const flags = new Map<string, Set<string>>()
  for (const command of commands) {
    words.set(command, new Set())
    flags.set(command, new Set(GLOBAL_FLAGS))
  }
  const table = main.slice(main.indexOf("export const commands"))
  const handlerOf = new Map<string, string>()
  for (const [, key, ident] of table.matchAll(/^ {2}"?([a-z-]+)"?: ([a-zA-Z]+)/gm))
    if (key && ident) handlerOf.set(key, ident)
  words.get("help")?.add("all")
  handlerOf.set("hook", "hookCmd")
  handlerOf.set("native-helper", "nativeHelperCmd")
  handlerOf.set("peers", "peersCmd")
  handlerOf.set("memory", "memoryCmd")
  for (const [command, ident] of handlerOf) {
    const file = importFile.get(ident)
    if (file === undefined) continue
    // `peers` parses in core/peers, past the command line's own files.
    const extra = command === "peers" ? [join(ROOT, "src/core/peers/commands.ts")] : []
    for (const source of [...handlerFiles(file), ...extra]) {
      const found = literals(source)
      for (const word of found.words) words.get(command)?.add(word)
      for (const flag of found.flags) flags.get(command)?.add(flag)
    }
  }
  for (const [command, part] of usageSegments(usage, commands)) {
    for (const [, word] of part.matchAll(/(?:^|[\s[|(])([a-z][a-z0-9-]*)(?=$|[\s\]|)])/g))
      if (word) words.get(command)?.add(word)
    for (const [, flag] of part.matchAll(/--([a-z][a-z0-9-]*)/g))
      if (flag) flags.get(command)?.add(flag)
  }
  return { commands, words, flags }
}

export interface Mention {
  file: string
  line: number
  text: string
}

/** `qualitylayer …` up to where the command ends: a backtick, a quote closing a string, prose. */
const MENTION =
  /(?<![\w./@~-])(?:qualitylayer|\{\{QUALITYLAYER_BIN\}\}) ((?:[a-z][a-z0-9-]*)(?:[ \t]+(?:--?[a-z][a-z0-9-]*(?:=[^\s`"']*)?|[a-z][a-z0-9.:_-]*|<[^>\n]*>|\[[^\]\n]*\]|\\?"[^"\n]*?\\?"|'[^'\n]*'|[A-Z]\d+|[A-Z]<n>|\d[\w.]*|\.\.\.|…|\||·|-|[a-z]+\|[a-z|]+))*)/g

/**
 * The command mentions in one file. With `commands`, a Markdown code span that starts with a command
 * and a word (`artifact inspect <name>`, `quality scan --since <rev>`) counts too.
 */
export function mentions(file: string, text: string, commands?: Set<string>): Mention[] {
  const out: Mention[] = []
  const markdown = /\.(md|tmpl)$/.test(file)
  const lines = text.split("\n")
  lines.forEach((line, index) => {
    if (markdown && commands !== undefined)
      for (const [, span] of line.matchAll(
        /(?<!qualitylayer |\}\} )`([a-z][a-z-]* [a-z][^`]*)`/g,
      )) {
        const first = span?.split(" ")[0] ?? ""
        if (span && commands.has(first) && !PROSE_SPAN.has(first))
          out.push({ file, line: index + 1, text: span })
      }
    for (const match of line.matchAll(MENTION)) {
      // Prose in Markdown ("the qualitylayer binary") is no command: only code spans count there.
      if (markdown) {
        const before = line.slice(0, match.index)
        const ticks = (before.match(/`/g) ?? []).length
        const fenced =
          lines.slice(0, index).filter((l) => l.trimStart().startsWith("```")).length % 2 === 1
        if (ticks % 2 === 0 && !fenced && !/^\s{4}/.test(line)) continue
      }
      out.push({ file, line: index + 1, text: match[1] ?? "" })
    }
  })
  return out
}

/** The problem with one mention, or null when the CLI has everything it names. */
export function problem(g: Grammar, mention: string): string | null {
  const segments = mention.split(/\s+·\s+|\s+\|\s+(?=[a-z])/)
  const tokens = segments[0]?.trim().split(/\s+/) ?? []
  const command = tokens[0] ?? ""
  if (!g.commands.has(command))
    return PRODUCT_NOUN.has(command) ? null : `unknown command "${command}"`
  const sub = tokens[1]
  const words = g.words.get(command) ?? new Set()
  if (
    sub !== undefined &&
    /^[a-z][a-z-]*$/.test(sub) &&
    !FREE_FIRST.has(command) &&
    !PROSE.has(sub) &&
    !words.has(sub)
  )
    return `"${command}" has no subcommand "${sub}"`
  const known = g.flags.get(command) ?? new Set()
  for (const [, flag] of mention.matchAll(/(?:^|\s|\[)--([a-z][a-z0-9-]*)/g)) {
    if (!flag) continue
    const camel = flag.replace(/-([a-z])/g, (_, c: string) => c.toUpperCase())
    if (!known.has(flag) && !known.has(camel)) return `"${command}" has no flag --${flag}`
  }
  return null
}

const TEXT = /\.(ts|tsx|md|tmpl|json|js|mjs|rs)$/

function walk(dir: string, out: string[]) {
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (TEXT.test(name) && !/\.test\.tsx?$/.test(name)) out.push(path)
  }
}

/** The texts agents and people read about the command line, and the CLI source that replies. */
export function surfaces(): string[] {
  const files: string[] = []
  walk(join(ROOT, "src"), files)
  // The docs' command reference is read always: a moved or renamed page fails here, never skips.
  const docs = resolve(ROOT, "../docs/docusaurus/docs/reference/commands.mdx")
  if (!existsSync(docs)) throw new Error(`The docs' command reference is missing: ${docs}`)
  files.push(docs)
  return files
}

export function findProblems(g: Grammar, files = surfaces()): string[] {
  const out: string[] = []
  for (const file of files) {
    for (const mention of mentions(file, readFileSync(file, "utf8"), g.commands)) {
      const found = problem(g, mention.text)
      if (found !== null)
        out.push(
          `${relative(resolve(ROOT, ".."), file)}:${mention.line}: ${found} in "qualitylayer ${mention.text}"`,
        )
    }
  }
  return out
}
