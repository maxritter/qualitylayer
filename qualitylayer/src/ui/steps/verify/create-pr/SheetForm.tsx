// The Create pull request sheet once its facts are read: the way, the files, the text, and the click.

import { useId, useMemo } from "react"
import { Button } from "@/components/ui/button"
import { picturesIn, withoutPictures } from "../../../../core/ship/pr-picture-names.ts"
import { configuredReviewersOf } from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../../api.ts"
import { useEvidenceSources } from "../../evidence-pictures.ts"
import { announce } from "./announce.ts"
import { BlockedChange } from "./BlockedChange.tsx"
import { Description, WritingRules } from "./Description.tsx"
import { CommitBlock, Progress, SinceApproval } from "./PublishWork.tsx"
import { Route } from "./Route.tsx"
import { Screenshots } from "./Screenshots.tsx"
import { SheetFoot } from "./SheetFoot.tsx"
import { sheetDraft, targetsOf, useFields } from "./sheet-draft.ts"
import { clickWords, stepsOf, type usePublish } from "./use-publish.ts"

export function SheetForm({
  task,
  api,
  facts,
  work,
  close,
  reload,
}: {
  task: TaskDetail
  api: Api | undefined
  facts: PublishFacts
  work: ReturnType<typeof usePublish>
  close: () => void
  reload?: () => void
}) {
  const titleId = useId()
  const fields = useFields(task, facts)
  const { route, title, body } = fields
  const draft = sheetDraft(task, facts, fields)
  const { clean } = draft
  const named = picturesIn(body)
  const load = useMemo(() => api && ((name: string) => api.evidence(task.id, name)), [api, task.id])
  const sources = useEvidenceSources(named, load)
  const reviewers = configuredReviewersOf(task)
  const { running } = work
  const busy = running !== null
  const create = facts.how === "create"
  const steps = stepsOf(facts)
  const canGo = !busy && draft.ready
  const again = () => {
    work.forget()
    void work.read()
  }
  const go = async () => {
    if (!canGo) return
    const outcome = await work.run({
      message: fields.message,
      branch: draft.branch,
      title: draft.title,
      body: clean,
      draft: route.draft,
      base: draft.target,
      reviewers,
    })
    if (!outcome?.created) return
    announce(outcome)
    close()
    reload?.()
  }
  return (
    <>
      <div className="cpr-body min-h-0 text-[13px]">
        {facts.why ? (
          <p className="cpr-why" data-testid="cpr-why">
            {facts.why}
          </p>
        ) : null}
        {facts.blocked ? (
          <BlockedChange blocked={facts.blocked} close={close} reload={reload} again={again}>
            {facts.blocked.since && api ? (
              <SinceApproval
                since={facts.blocked.since}
                task={task}
                api={api}
                again={again}
                approved={() => {
                  again()
                  reload?.()
                }}
              />
            ) : null}
          </BlockedChange>
        ) : null}
        <Route
          facts={facts}
          choice={route}
          targets={targetsOf(task, facts)}
          locked={fields.locked}
          disabled={busy}
          onChange={(next) => fields.setRoute((was) => ({ ...was, ...next }))}
        />
        <CommitBlock
          facts={facts}
          message={fields.message}
          onMessage={fields.setMessage}
          disabled={busy}
        />
        <div className="cpr-row">
          <label htmlFor={titleId}>Title</label>
          <input
            id={titleId}
            className="cpr-input"
            value={title}
            disabled={busy}
            onChange={(event) => fields.setTitle(event.target.value)}
          />
        </div>
        <Description
          body={body}
          clean={clean}
          sources={sources}
          onBody={fields.setBody}
          disabled={busy}
        />
        {facts.pictured ? (
          <Screenshots
            pictures={facts.pictured.pictures.filter(({ file }) => named.includes(file))}
            sources={sources}
            place={facts.pushTo.join(" and ")}
            included={fields.screenshots}
            onInclude={fields.setScreenshots}
            disabled={busy}
          />
        ) : null}
        {draft.privateText ? (
          <p role="alert" className="cpr-alert">
            The text holds QualityLayer's private Ship section.{" "}
            <Button variant="outline" size="sm" onClick={() => fields.setBody(clean)}>
              Remove it
            </Button>
          </p>
        ) : null}
        {create && !clean ? <p role="status">Write a description first.</p> : null}
        <WritingRules task={task} title={title} body={body} />
        {create && reviewers.length > 0 ? (
          <p className="text-muted-foreground" data-testid="cpr-reviewers">
            Asks for a review: {reviewers.join(", ")}
          </p>
        ) : null}
      </div>
      {facts.blocked && work.done.length === 0 ? null : (
        <Progress steps={steps} done={work.done} running={running} failure={work.failure} />
      )}
      <SheetFoot
        facts={facts}
        busy={busy}
        canGo={canGo}
        again={work.failure !== null}
        handOver={!create || work.failure?.step === "create"}
        words={clickWords(steps, route.draft)}
        draft={`${draft.title}\n\n${withoutPictures(clean)}`}
        close={close}
        go={() => void go()}
      />
    </>
  )
}
