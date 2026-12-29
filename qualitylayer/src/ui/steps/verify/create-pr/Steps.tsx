// Where the click stands, left of its button. Where the App opens the request: commit, push and create,
// once the first of them runs. Where it cannot: the two things left to do, from the start and in order.

import { CheckIcon, CircleDashedIcon, LoaderCircleIcon, TriangleAlertIcon } from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import type { PublishStep } from "../../../../core/ship/publish.ts"
import type { usePublish } from "./use-publish.ts"

type Work = Pick<ReturnType<typeof usePublish>, "done" | "running" | "failure">

const WORDS = {
  commit: { todo: "Commit", doing: "Committing. Your hooks run now…", done: "Committed" },
  push: { todo: "Push", doing: "Pushing…", done: "Pushed" },
  create: { todo: "Create", doing: "Creating the pull request…", done: "Created" },
} as const

type State = "done" | "doing" | "failed" | "todo" | "next"

function Step({
  state,
  number,
  title,
  children,
}: {
  state: State
  /** Its place in the order, where the order is the person's to follow. */
  number?: number
  title?: string
  children: ReactNode
}) {
  const waits = state === "todo" || state === "next"
  const Mark = {
    done: CheckIcon,
    doing: LoaderCircleIcon,
    failed: TriangleAlertIcon,
    todo: CircleDashedIcon,
    next: CircleDashedIcon,
  }[state]
  return (
    <li data-state={state} aria-current={state === "next" ? "step" : undefined} title={title}>
      {waits && number !== undefined ? (
        <b aria-hidden="true">{number}</b>
      ) : (
        <Mark
          size={14}
          className={state === "doing" ? "animate-spin" : undefined}
          aria-hidden="true"
        />
      )}
      <span>{children}</span>
    </li>
  )
}

/** Commit, push and create as they go; nothing before the first one ran. */
export function OwnSteps({
  steps,
  work: { done, running, failure },
}: {
  steps: PublishStep[]
  work: Work
}): ReactElement | null {
  if (done.length === 0 && running === null && failure === null) return null
  const finished = new Set(done.map(({ step }) => step))
  const stateOf = (step: PublishStep): State => {
    if (failure?.step === step) return "failed"
    return running === step ? "doing" : "todo"
  }
  return (
    <ol className="cpr-steps" aria-label="Progress" aria-live="polite" data-testid="cpr-progress">
      {done.map(({ step, words }) => (
        <Step key={step} state="done" title={words}>
          {WORDS[step].done}
        </Step>
      ))}
      {steps
        .filter((step) => !finished.has(step))
        .map((step) => {
          const state = stateOf(step)
          return (
            <Step key={step} state={state}>
              {state === "doing" ? WORDS[step].doing : WORDS[step].todo}
            </Step>
          )
        })}
    </ol>
  )
}

/** First the App's part, then the person's on their host. */
export function TwoSteps({
  steps,
  work: { done, running, failure },
  remote,
  words,
  host,
  copied,
}: {
  steps: PublishStep[]
  work: Work
  /** There is a place to push to. */
  remote: boolean
  /** What the App's part is called: "Commit and push". */
  words: string
  /** Where the person opens the request; null when nothing says where. */
  host: string | null
  /** The text went along to it. */
  copied: boolean
}): ReactElement {
  const left = steps.length > 0
  const stopped = failure !== null
  const first: State = running !== null ? "doing" : stopped ? "failed" : left ? "next" : "done"
  const said = {
    done: remote ? "Pushed" : "Committed",
    doing: running === null ? "" : WORDS[running].doing,
    failed: words,
    next: words,
    todo: words,
  }[first]
  return (
    <ol className="cpr-steps" aria-label="Two steps" aria-live="polite" data-testid="cpr-progress">
      <Step state={first} number={1} title={done.map((step) => step.words).join(" · ")}>
        {said}
      </Step>
      <Step state={left ? "todo" : "next"} number={2}>
        {copied && !left
          ? "Copied. Paste it into the new request"
          : `Create the request ${host ? `on ${host}` : "where you do it"}`}
      </Step>
    </ol>
  )
}
