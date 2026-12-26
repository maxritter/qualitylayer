import type { Ctx } from "../../ctx.ts"
import type { ResolvedFactoryRun } from "../../factory-contracts.ts"
import { proseLines } from "../docs/rules/types.ts"
import { describeChange } from "../ship/pr-body.ts"
import type { Task } from "../task/store.ts"

export function branchError(head: string, base: string) {
  const clean = (name: string) => name.trim().replace(/^refs\/heads\//, "")
  if (!clean(head) || !clean(base))
    return "Choose a source and target branch before creating a pull request."
  // A name like this would reach the forge's own command as one of its options.
  if (clean(head).startsWith("-") || clean(base).startsWith("-"))
    return "A branch name cannot start with a dash."
  return clean(head) === clean(base)
    ? "The source and target branch are the same. Choose a different target or create a branch."
    : null
}

export function prRules(run: ResolvedFactoryRun | null) {
  const pr = run?.pinnedSpec.pr
  if (!pr) return undefined
  const mode = typeof pr.mode === "object" ? run?.parameters[pr.mode.param]?.value : pr.mode
  const draft = mode === undefined ? pr.draft : mode === "draft"
  const maxWords = pr.writing?.maxWords ?? pr.text?.bodyMaxWords
  const firstPerson =
    pr.writing?.firstPerson ?? (pr.text?.voice === "first-person-singular" ? true : undefined)
  return {
    ...(draft !== undefined ? { draft } : {}),
    ...(maxWords !== undefined ? { maxWords } : {}),
    ...(firstPerson !== undefined ? { firstPerson } : {}),
    ...(pr.writing?.noEmDash !== undefined ? { noEmDash: pr.writing.noEmDash } : {}),
    ...(pr.reviewers ? { requireReviewers: pr.reviewers.min > 0 } : {}),
  }
}

/** A line without what its `ql:ship` markers keep private, and whether a private block is open after it. */
function publicPart(line: string, openBefore: boolean) {
  let privateBlock = openBefore
  let text = ""
  let offset = 0
  for (const marker of line.matchAll(/<!--\s*(\/?)ql:ship\s*-->/gi)) {
    if (!privateBlock) text += line.slice(offset, marker.index)
    privateBlock = !marker[1]
    offset = marker.index + marker[0].length
  }
  if (!privateBlock) text += line.slice(offset)
  return { text, privateBlock }
}

// Keep literal Markdown examples in fences. A broken opening marker fails closed.
export function stripShip(markdown: string) {
  const prose = new Set(proseLines(markdown).map((l) => l.line))
  const lines = []
  let privateBlock = false
  for (const [index, line] of markdown.split(/\r?\n/).entries()) {
    if (!prose.has(index + 1)) {
      if (!privateBlock) lines.push(line)
      continue
    }
    if (/^##\s+Ship\s*#*$/i.test(line.trim())) break
    const read = publicPart(line, privateBlock)
    privateBlock = read.privateBlock
    if (!privateBlock || read.text) lines.push(read.text)
  }
  return lines.join("\n").trim()
}

export async function prDescription(ctx: Ctx, task: Task) {
  return stripShip(await describeChange(ctx, task)) || task.title
}
