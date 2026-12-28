// The commit-msg hook's model drift guard (.github/hooks/commit-msg): `bun model-guard.ts <message-file>`,
// run from the repository root. It reads what the commit records from the index (GIT_INDEX_FILE is
// honoured) and the escape line from the message; the rules are in models/guard.ts.
//
//   --dry-run <commit> [--mapping <coverage.json>]
//                        judge an existing commit against its parent instead (exit 1 when it would
//                        be blocked), for trying the rules on history; --mapping uses that coverage
//                        file for both sides and checks the pairing rules only

import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { parseCoverage } from "./models/app-coverage.ts"
import { formatVerdict, judgeCommit, parseNameStatus } from "./models/guard.ts"
import { gitTree, type Tree } from "./models/tree.ts"

const repo = process.cwd()
const git = (args: string[]) => {
  const run = spawnSync("git", args, { cwd: repo, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
  return { ok: run.status === 0, out: run.stdout ?? "" }
}

/** The files a commit changed, for `Model: updated in <commit>`; undefined when it names no commit. */
function commitFiles(commit: string): string[] | undefined {
  if (!git(["rev-parse", "-q", "--verify", `${commit}^{commit}`]).ok) return undefined
  const shown = git(["show", "--no-renames", "--name-only", "-z", "--format=", commit])
  return shown.ok ? shown.out.split("\0").filter(Boolean) : undefined
}

/** A tree at any commit, for the dry run. */
function commitTree(commit: string): Tree {
  let files: Set<string> | undefined
  const all = () => {
    if (!files) {
      const listed = git(["ls-tree", "-r", "-z", "--name-only", commit])
      files = new Set(listed.ok ? listed.out.split("\0").filter(Boolean) : [])
    }
    return files
  }
  const bytes = (path: string) => {
    if (!all().has(path)) return undefined
    const run = spawnSync("git", ["cat-file", "--filters", `${commit}:${path}`], {
      cwd: repo,
      maxBuffer: 256 * 1024 * 1024,
    })
    return run.status === 0 ? run.stdout : undefined
  }
  return {
    label: commit,
    list: (prefix) => [...all()].filter((path) => path.startsWith(prefix)).sort(),
    read: (path) => bytes(path)?.toString("utf8"),
    has: (path) => all().has(path),
  }
}

const args = process.argv.slice(2)
const dry = args.indexOf("--dry-run")
if (dry !== -1) {
  const commit = args[dry + 1] as string
  const changes = parseNameStatus(
    git(["diff", "--name-status", "-z", "-M", `${commit}^`, commit]).out,
  )
  const message = git(["log", "-1", "--format=%B", commit]).out
  // Commits from before coverage.json existed are judged with today's mapping, pairing rules only.
  const mappingAt = args.indexOf("--mapping")
  const mapping =
    mappingAt === -1
      ? undefined
      : parseCoverage(readFileSync(args[mappingAt + 1] as string, "utf8"))
  const verdict = await judgeCommit(
    changes,
    message,
    commitTree(commit),
    commitTree(`${commit}^`),
    typeof mapping === "object" ? { mapping, pairingOnly: true, commitFiles } : { commitFiles },
  )
  const text = formatVerdict(verdict)
  if (text) console.log(text)
  process.exit(verdict.blocks.length && !verdict.escape ? 1 : 0)
}

const messageFile = args[0]
if (!messageFile) {
  console.error("model-guard: pass the commit message file")
  process.exit(2)
}
// The first commit has no parent to compare with; a merge records work already judged on its branch.
if (
  !git(["rev-parse", "-q", "--verify", "HEAD"]).ok ||
  git(["rev-parse", "-q", "--verify", "MERGE_HEAD"]).ok
)
  process.exit(0)
const changes = parseNameStatus(git(["diff", "--cached", "--name-status", "-z", "-M", "HEAD"]).out)
if (changes.length === 0) process.exit(0)
const message = readFileSync(messageFile, "utf8")
const verdict = await judgeCommit(changes, message, gitTree(repo, ":"), gitTree(repo, "HEAD"), {
  commitFiles,
})
const blocked = verdict.blocks.length > 0 && !verdict.escape
// The guard reported without blocking until 15:30 on 22 October 2026, so builders finishing the 12.1
// cut were not stopped mid-commit; QL_MODEL_GUARD_BLOCK=1 blocks before then (the tests use it).
const BLOCKING_FROM = Date.parse("2026-10-22T15:30:00+02:00")
const blocking = Date.now() >= BLOCKING_FROM || process.env.QL_MODEL_GUARD_BLOCK === "1"
const text = formatVerdict(verdict)
if (text)
  console.error(
    blocked && !blocking
      ? `${text}\n  (Report only until 15:30 on 22 October; from then this commit is refused.)`
      : text,
  )
process.exit(blocked && blocking ? 1 : 0)
