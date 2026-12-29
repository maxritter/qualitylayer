// An approval of someone else's pull request is the agent's own: one exact line at the very end of its last
// message, with a word that only its prompt held. Everything else in that message may be quoted from what a
// stranger wrote or a test printed, so it approves nothing.

import { randomBytes } from "node:crypto"
import type { RoundLimits } from "./round-contract.ts"

/** New for each agent; its commands never see it. */
export const approvalWord = (): string => randomBytes(6).toString("hex")

/** For its prompt; nothing where the round may not approve. */
export const howToApprove = ({ others }: RoundLimits, word: string): string =>
  others.approve
    ? `To approve someone else's, check it out first. Then end your last message with one line that has nothing before or after it, outside any code block, each at its full commit: Approve ${word} <owner>/<name>#<n> at <commit>, <owner>/<name>#<n> at <commit>\nUse the word ${word} nowhere else.`
    : ""

type Approval = { repository: string; number: number; commit: string }

const ONE = /^([\w.~-]+\/[\w.-]+)#([1-9]\d{0,8}) at ([0-9a-f]{40,64})$/

/** Whether the lines leave a code block open. */
function inCode(lines: readonly string[]): boolean {
  let open = ""
  for (const line of lines) {
    const text = line.trim()
    const fence = /^(?:`{3,}|~{3,})/.exec(text)?.[0]
    // Backticks with more of them on the line are code within a sentence.
    if (!fence || (fence.startsWith("`") && text.slice(fence.length).includes("`"))) continue
    if (open === "") open = fence
    else if (text === fence && fence.startsWith(open)) open = ""
  }
  return open !== ""
}

/** What the message approves, or why it approves nothing although it says so: the person reads both. */
export function approvalsIn(
  message: string,
  word: string,
): { approvals: Approval[]; why: string | null } {
  const lines = message.trimEnd().split(/\r?\n/)
  const last = lines.pop() ?? ""
  const start = `Approve ${word} `
  const parts = last.startsWith(start) ? last.slice(start.length).split(", ") : []
  const approvals = parts.flatMap((part) => {
    const [, repository, number, commit] = ONE.exec(part) ?? []
    return repository && commit ? [{ repository, number: Number(number), commit }] : []
  })
  if (approvals.length > 0 && approvals.length === parts.length && !inCode(lines))
    return { approvals, why: null }
  const why = "Nothing is approved: the last line of the report is not the one that approves."
  const speaks = (line: string) => /^\W*approved?\b/i.test(line) && /#\d/.test(line)
  const says = message.includes(word) || message.split("\n").some(speaks)
  return { approvals: [], why: says ? why : null }
}

/** The message as it is kept for people: what it approved is told with everything else that went out. */
export const withoutApproval = (message: string, word: string): string =>
  message
    .split("\n")
    .filter((line) => !line.includes(word))
    .join("\n")
