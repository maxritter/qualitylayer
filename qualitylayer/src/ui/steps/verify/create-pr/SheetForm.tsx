// The Create pull request sheet once its facts are read: the text large, beside it where it goes and what
// goes out, above the foot what still stands in the way, and in the foot the next thing to do.

import { useMemo, useState } from "react"
import { picturesIn, withoutPictures } from "../../../../core/ship/pr-picture-names.ts"
import {
  configuredReviewersOf,
  requestLacksChange,
  requestPage,
} from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../../api.ts"
import { useEvidenceSources } from "../../evidence-pictures.ts"
import { announce } from "./announce.ts"
import { Description, WritingRules } from "./Description.tsx"
import { handOverMove, settleMove, stepsMove } from "./next-move.tsx"
import { InFull, type Shown } from "./PublishWork.tsx"
import { SheetFoot } from "./SheetFoot.tsx"
import { SheetNotes } from "./SheetNotes.tsx"
import { SheetSide } from "./SheetSide.tsx"
import { OwnSteps, TwoSteps } from "./Steps.tsx"
import { sheetDraft, useFields } from "./sheet-draft.ts"
import { clickWords, stepsOf, type usePublish } from "./use-publish.ts"
import { useSinceApproval } from "./use-since-approval.ts"
import { useTakeAlong } from "./use-take-along.ts"

const HOSTS = { github: "GitHub", gitlab: "GitLab", bitbucket: "Bitbucket" }

/** What the person calls the place their requests are; null where the remote names none. */
function hostOf({ provider, host }: PublishFacts["destination"]): string | null {
  return provider === "other" ? host || null : HOSTS[provider]
}

/** A commit empties the list of files it was made of: its view goes back to the text. */
const shownOf = (chosen: Shown, { files }: PublishFacts): Shown =>
  (chosen === "files" || chosen === "message") && files.length === 0 ? "text" : chosen

type Props = {
  task: TaskDetail
  api: Api | undefined
  facts: PublishFacts
  work: ReturnType<typeof usePublish>
  close: () => void
  reload?: () => void
}

/** What the sheet knows, and its one next move. */
function useSheet({ task, api, facts, work, close, reload }: Props) {
  const fields = useFields(task, facts)
  const draft = sheetDraft(task, facts, fields)
  const { running, done } = work
  const { blocked } = facts
  const steps = stepsOf(facts)
  const create = facts.how === "create"
  const untouched = done.length === 0
  // A click refused before its first step has failed at nothing: the note says what it waits for.
  const failure = blocked && untouched ? null : work.failure
  const host = hostOf(facts.destination)
  const page = requestPage(facts, draft.target)
  const text = `${draft.title}\n\n${withoutPictures(draft.clean)}`
  const along = useTakeAlong(text, !create && steps.length === 0)
  const read = () => {
    work.forget()
    void work.read()
  }
  const since = useSinceApproval(task.id, api, () => {
    read()
    reload?.()
  })
  const again = () => {
    since.forget()
    read()
  }
  const leave = () => {
    close()
    reload?.()
  }
  const go = async () => {
    const outcome = await work.run({
      message: fields.message,
      branch: draft.branch,
      title: draft.title,
      body: draft.clean,
      draft: fields.route.draft,
      base: draft.target,
      reviewers: configuredReviewersOf(task),
    })
    if (!outcome?.created) return
    announce(outcome)
    leave()
  }
  const move = () => {
    if (blocked)
      return settleMove(blocked, since, {
        leave,
        again,
        ...(api ? { approve: (later) => void since.approve(later) } : {}),
      })
    if (steps.length === 0)
      return handOverMove({ copied: along.copied, host, page }, () => void along.takeAlong(page))
    const words = clickWords(steps, fields.route.draft, requestLacksChange(task))
    const now = { words, busy: running !== null, again: failure !== null, ready: draft.ready }
    return stepsMove(now, () => void go())
  }
  return { fields, draft, along, since, again, failure, steps, create, untouched, host, move }
}

export function SheetForm(props: Props) {
  const { task, api, facts, work, close } = props
  const [chosen, setChosen] = useState<Shown>("text")
  const sheet = useSheet(props)
  const { fields, draft, along, failure, steps, untouched } = sheet
  const named = picturesIn(fields.body)
  const load = useMemo(() => api && ((name: string) => api.evidence(task.id, name)), [api, task.id])
  const sources = useEvidenceSources(named, load)
  const { running, done } = work
  const busy = running !== null
  const shown = shownOf(chosen, facts)
  const progress = { steps, work: { done, running, failure } }
  const handOver = !sheet.create || failure?.step === "create"
  return (
    <>
      <div className="cpr-main">
        <div className="cpr-large">
          {shown === "text" ? (
            <>
              <Description
                title={fields.title}
                body={fields.body}
                clean={draft.clean}
                sources={sources}
                onTitle={fields.setTitle}
                onBody={fields.setBody}
                {...(handOver ? { onCopy: () => void along.copy() } : {})}
                disabled={busy}
              />
              <WritingRules task={task} title={fields.title} body={fields.body} />
            </>
          ) : (
            <InFull
              shown={shown}
              facts={facts}
              message={fields.message}
              onMessage={fields.setMessage}
              disabled={busy}
            />
          )}
        </div>
        <SheetSide
          task={task}
          facts={facts}
          fields={fields}
          named={named}
          shown={shown}
          onShow={setChosen}
          disabled={busy}
        />
      </div>
      <SheetNotes
        facts={facts}
        taskId={task.id}
        api={api}
        draft={draft}
        since={sheet.since}
        again={sheet.again}
        untouched={untouched}
        failure={failure}
        said={done.map(({ note }) => note).find(Boolean)}
        onBody={fields.setBody}
      />
      <SheetFoot
        move={sheet.move()}
        finished={along.copied && steps.length === 0 && !facts.blocked}
        busy={busy}
        untouched={untouched && steps.length > 0}
        close={close}
      >
        {sheet.create ? (
          <OwnSteps {...progress} />
        ) : (
          <TwoSteps
            {...progress}
            remote={facts.remote}
            words={clickWords(steps, fields.route.draft, requestLacksChange(task))}
            host={sheet.host}
            copied={along.copied}
          />
        )}
      </SheetFoot>
    </>
  )
}
