// What the Create pull request sheet knows and does: the facts read when it opens, and the click that
// takes the steps they ask for one after the other. A step that fails stops the rest; the facts are read
// again, so trying once more goes on from there.

import { useCallback, useEffect, useState } from "react"
import type { PublishInput, PublishStep, StepResult } from "../../../../core/ship/publish.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../../api.ts"

export type Failure = { step: PublishStep; why: string; state?: string; output?: string }
export type Done = { step: PublishStep; words: string; note?: string }
/** `created` without a `url`: GitHub made the request and did not say where. */
export type Outcome = {
  done: Done[]
  created: boolean
  url: string | null
  number: number | null
}

/** The steps the click takes for these facts: only what is still to do, and only where it can go. */
export function stepsOf(facts: PublishFacts): PublishStep[] {
  const create = facts.how === "create"
  return [
    ...(facts.files.length > 0 ? (["commit"] as const) : []),
    ...(facts.remote && !facts.pushed ? (["push"] as const) : []),
    ...(create ? (["create"] as const) : []),
  ]
}

/** What the button says it does: "Commit, push and create PR". */
export function clickWords(steps: PublishStep[], draft: boolean): string {
  const words = steps.map((step) =>
    step === "create" ? (draft ? "create draft PR" : "create PR") : step,
  )
  const text =
    words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`
  return text.charAt(0).toUpperCase() + text.slice(1)
}

function doneWords(step: PublishStep, result: StepResult & { done: true }): Done {
  const note = "note" in result && result.note ? { note: result.note } : {}
  if (step === "create")
    return {
      step,
      words: "number" in result && result.number !== null ? `Created #${result.number}` : "Created",
      ...note,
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
    if (facts === null || !api?.publishStep) return null
    setFailure(null)
    const made: Done[] = [...done]
    let url: string | null = null
    let number: number | null = null
    let commit = ""
    for (const step of stepsOf(facts)) {
      setRunning(step)
      const result = await api
        .publishStep(task.id, step, { ...input, revision: facts.revision, to: facts.to, commit })
        .catch(
          (cause): StepResult => ({
            done: false,
            why: said(cause, "The App gave no answer."),
            state: "",
          }),
        )
      if (!result.done) {
        setFailure({
          step,
          why: result.why,
          state: result.state,
          ...(result.output ? { output: result.output } : {}),
        })
        setRunning(null)
        await read()
        return null
      }
      if (step === "commit" && "commit" in result) commit = result.commit
      if ("url" in result) {
        url = result.url
        number = result.number
      }
      made.push(doneWords(step, result))
      setDone([...made])
    }
    setRunning(null)
    const created = made.some(({ step }) => step === "create")
    if (!created) await read()
    return { done: made, created, url, number }
  }

  /** What stopped the last click is dealt with. */
  const forget = () => setFailure(null)

  return { facts, unread, read, run, running, done, failure, forget }
}
