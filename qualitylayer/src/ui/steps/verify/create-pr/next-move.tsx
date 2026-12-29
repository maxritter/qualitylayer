// The one filled button of the Create pull request sheet: what is left to do now, and what doing it takes.

import { CheckIcon, CopyIcon, ExternalLinkIcon, FileTextIcon, RotateCcwIcon } from "lucide-react"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { plural } from "../../../timeline/parts.tsx"
import type { Move } from "./SheetFoot.tsx"

type Blocked = NonNullable<PublishFacts["blocked"]>
type Since = NonNullable<Blocked["since"]>

/** What settles a change that is not the approved one any more. */
export function settleMove(
  blocked: Blocked,
  now: { saving: boolean },
  does: { leave: () => void; approve?: (since: Since) => void; again: () => void },
): Move {
  const { since, review } = blocked
  if (review)
    return {
      icon: <FileTextIcon aria-hidden="true" />,
      words: "Back to review",
      testId: "cpr-back-to-review",
      onClick: does.leave,
    }
  const { approve } = does
  if (since === undefined || approve === undefined)
    return {
      icon: <RotateCcwIcon aria-hidden="true" />,
      words: "Check again",
      testId: "cpr-check-again",
      onClick: does.again,
    }
  const count = since.commits.length
  const words = count === 0 ? "Approve the change" : `Approve ${plural(count, "commit")} too`
  return {
    icon: <CheckIcon aria-hidden="true" />,
    words: now.saving ? "Saving…" : words,
    testId: "cpr-approve-since",
    disabled: now.saving,
    onClick: () => approve(since),
  }
}

/** The App's own steps, on one click. */
export function stepsMove(
  now: { words: string; busy: boolean; again: boolean; ready: boolean },
  go: () => void,
): Move {
  return {
    ...(now.again ? { icon: <RotateCcwIcon aria-hidden="true" /> } : {}),
    words: now.busy ? "Working…" : now.words,
    testId: "push-and-create-pr",
    disabled: now.busy || !now.ready,
    onClick: go,
  }
}

/** The text taken to where the person opens the request; without a page it is only copied. */
export function handOverMove(
  now: { copied: boolean; host: string | null; page: string | null },
  takeAlong: () => void,
): Move {
  const { copied, host, page } = now
  const first = copied ? "Copy again" : "Copy text"
  return {
    icon: page ? <ExternalLinkIcon aria-hidden="true" /> : <CopyIcon aria-hidden="true" />,
    words: page && host ? `${first} and open ${host}` : first,
    testId: "cpr-copy-and-open",
    href: page,
    onClick: takeAlong,
  }
}
