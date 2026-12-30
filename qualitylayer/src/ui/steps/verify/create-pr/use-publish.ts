// What the Create pull request sheet knows and does: the facts read when it opens, and the click that
// takes the steps they ask for one after the other. A step that fails stops the rest; the facts are read
// again, so trying once more goes on from there.

import { useCallback, useEffect, useState } from "react"
import type { PublishInput, PublishStep, StepResult } from "../../../../core/ship/publish.ts"
import { stepsOf } from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../../api.ts"

export { stepsOf }

export type Failure = { step: PublishStep; why: string; state?: string; output?: string }
export type Done = { step: PublishStep; words: string; note?: string }
/** `created` without a `url`: GitHub made the request and did not say where. */
export type Outcome = {
  done: Done[]
  created: boolean
  url: string | null
  number: number | null
}

/** What the button says it does: "Commit, push and create PR", or "… link PR" where it is open. */
export function clickWords(steps: PublishStep[], draft: boolean, open: boolean): string {
  const made = draft ? "create draft PR" : "create PR"
  const create = open ? "link PR" : made
  const words = steps.map((step) => (step === "create" ? create : step))
  const text =
    words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function doneWords(step: PublishStep, result: StepResult & { done: true }): Done {
  const note = "note" in result && result.note ? { note: result.note } : {}
  if (step === "create") {
    const did = "existing" in result && result.existing ? "Linked" : "Created"
    return {
      step,
      words: "number" in result && result.number !== null ? `${did} #${result.number}` : did,
      ...note,
    }
  }
  const at = "commit" in result ? result.commit.slice(0, 7) : ""
  const branch = "branch" in result ? result.branch : ""
  return {
    step,
    words: step === "commit" ? `Committed ${at} on ${branch}` : `Pushed ${branch}`,
    ...note,
  }
}

const said = (cause: unknown, otherwise: string) =>
  cause instanceof Error && cause.message.trim() ? cause.message.trim() : otherwise

const noAnswer = (cause: unknown): StepResult => ({
  done: false,
  why: said(cause, "The App gave no answer."),
  state: "",
})

const failureOf = (step: PublishStep, result: StepResult & { done: false }): Failure => ({
  step,
  why: result.why,
  state: result.state,
  ...(result.output ? { output: result.output } : {}),
})

type Steps = {
  facts: PublishFacts
  /** What earlier clicks did already. */
  done: readonly Done[]
  take: (step: PublishStep, commit: string) => Promise<StepResult>
  onStep: (step: PublishStep) => void
  onDone: (done: Done[]) => void
}

/** Take the steps the facts ask for, in order, until one of them stops. */
async function takeSteps({ facts, done, take, onStep, onDone }: Steps): Promise<Outcome | Failure> {
  const made: Done[] = [...done]
  let request: Pick<Outcome, "url" | "number"> = { url: null, number: null }
  let commit = ""
  for (const step of stepsOf(facts)) {
    onStep(step)
    const result = await take(step, commit).catch(noAnswer)
    if (!result.done) return failureOf(step, result)
    if (step === "commit" && "commit" in result) commit = result.commit
    if ("url" in result) request = { url: result.url, number: result.number }
    made.push(doneWords(step, result))
    onDone([...made])
  }
  return { done: made, created: made.some(({ step }) => step === "create"), ...request }
}

export function usePublish(task: TaskDetail, api: Api | undefined, open: boolean) {
  const [facts, setFacts] = useState<PublishFacts | null>(null)
  const [unread, setUnread] = useState<string | null>(null)
  const [running, setRunning] = useState<PublishStep | null>(null)
  const [done, setDone] = useState<Done[]>([])
  const [failure, setFailure] = useState<Failure | null>(null)

  const read = useCallback(async () => {
    try {
      if (!api?.publishFacts) throw new Error("This view cannot create a pull request.")
      setFacts(await api.publishFacts(task.id))
      setUnread(null)
    } catch (cause) {
      setUnread(said(cause, "The change could not be read."))
    }
  }, [api, task.id])

  useEffect(() => {
    if (!open) return
    setFacts(null)
    setDone([])
    setFailure(null)
    void read()
  }, [open, read])

  /** Take the steps. Resolves to what was done, or null when one of them stopped. */
  const run = async (input: PublishInput): Promise<Outcome | null> => {
    const publishStep = api?.publishStep?.bind(api)
    if (facts === null || !publishStep) return null
    setFailure(null)
    const { revision, to } = facts
    const outcome = await takeSteps({
      facts,
      done,
      take: (step, commit) => publishStep(task.id, step, { ...input, revision, to, commit }),
      onStep: setRunning,
      onDone: setDone,
    })
    setRunning(null)
    if ("why" in outcome) {
      setFailure(outcome)
      await read()
      return null
    }
    if (!outcome.created) await read()
    return outcome
  }

  /** What stopped the last click is dealt with. */
  const forget = () => setFailure(null)

  return { facts, unread, read, run, running, done, failure, forget }
}
