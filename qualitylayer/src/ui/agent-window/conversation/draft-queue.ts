// What becomes of the messages its agent has not got: all of them wait in the one queue of their session,
// which is stored with it, also those a stopped session continues for. One that will not be sent goes back: a
// comment to its page, other words into the composer.

import { isLiveRun } from "../../app-runs.ts"
import { letGo, settle, stillWaiting } from "../../quick-ask/received.ts"
import type { RunWindow } from "../../run-context.tsx"
import { stored } from "../../stored-files.ts"
import { emptyMessageDraft, type MessageDraft } from "./context-draft.ts"
import {
  allDrafts,
  changeDrafts,
  mergeDrafts,
  prependDrafts,
  type RetainedDrafts,
  type RetainedQueue,
  retainedDrafts,
  STORED,
} from "./draft-handoff.ts"
import { type Held, sameQueue } from "./queue.ts"

/** Held messages put back in front of the draft, so its words come first and nothing typed since is lost. */
export function restoreHeld(draft: MessageDraft, items: readonly MessageDraft[]): RetainedDrafts {
  if (draft.context || draft.nativeQuestionId || items.some((item) => item.context))
    return items.reduceRight<RetainedDrafts>(
      (before, item) => prependDrafts(before, { current: item, previous: [] }),
      { current: draft, previous: [] },
    )
  const words = [...items.map((item) => item.text.trim()), draft.text.trim()].filter(Boolean)
  return {
    current: {
      ...draft,
      text: words.join("\n"),
      files: [...items.flatMap((item) => item.files), ...draft.files],
    },
    previous: [],
  }
}

const withQueue = (entry: RetainedDrafts, queue: RetainedQueue): RetainedDrafts => {
  const { queue: _, ...rest } = entry
  return queue.items.length > 0 ? { ...rest, queue } : rest
}

/** Without what only the queue knows of it. */
const asDraft = ({ key: _, resumes: __, ...draft }: Held): MessageDraft => draft

/** Into the composer again as one draft, or beside it where one cannot hold all of their files. */
function bringBack(run: string, entry: RetainedDrafts, items: readonly Held[]): void {
  // `rest` is what stays queued; it is put back last, so nothing merged here replaces it.
  const { current, previous, ...rest } = entry
  const [first, ...others] = letGo(items).map(asDraft)
  if (first === undefined) return void changeDrafts(run, entry)
  const joined = restoreHeld(current, [first, ...others])
  if (changeDrafts(run, { ...joined, previous: [...joined.previous, ...previous], ...rest })) return
  changeDrafts(run, {
    ...mergeDrafts({ current: first, previous: others }, { current, previous }),
    ...rest,
  })
}

type Session = Pick<RunWindow, "id" | "generation" | "nativeSession" | "status">

/** What waits follows its session: it stays, goes along into the one that continues, or goes back. */
export function followSession(run: Session): void {
  const entry = retainedDrafts(run.id)
  const queue = entry?.queue
  if (!entry || !queue) return
  const [live, same] = [isLiveRun(run), sameQueue(queue, run)]
  const stays = ({ resumes, recorded }: Held) =>
    same ? live || resumes || !recorded : live && resumes
  const [items, ended] = [queue.items.filter(stays), queue.items.filter((item) => !stays(item))]
  if (same) {
    if (ended.length > 0) changeDrafts(run.id, withQueue(entry, { ...queue, items }))
    letGo(ended)
    return
  }
  const { generation, nativeSession } = run
  const next = items.map((item) => ({ ...asDraft(item), key: item.key }))
  const back = { current: emptyMessageDraft(), previous: letGo(ended).map(asDraft) }
  changeDrafts(
    run.id,
    withQueue(mergeDrafts({ ...entry, queue: undefined }, back), {
      ...{ generation, nativeSession },
      items: next,
    }),
  )
}

export function followSessions(runs: readonly Session[]): void {
  for (const [id] of allDrafts())
    followSession(runs.find((run) => run.id === id) ?? { id, generation: -1, status: "stopped" })
}

/** A session that does not continue: what was sent to it goes back. */
export function followResume(run: string, resumed: Promise<boolean | undefined> | undefined): void {
  void resumed?.then((went) => {
    if (went === false) giveBack(run)
  })
}

function giveBack(run: string): void {
  const entry = retainedDrafts(run)
  if (!entry?.queue) return
  const { queue } = entry
  const items = queue.items.filter(({ resumes }) => !resumes)
  bringBack(
    run,
    withQueue(entry, { ...queue, items }),
    queue.items.filter(({ resumes }) => resumes),
  )
}

/** The words are wanted again where they were written, before the agent got them. */
export async function takeBack(id: string): Promise<void> {
  if (!(await stillWaiting(id))) return
  settle(id, false)
  for (const [run, entry] of allDrafts()) {
    const items = entry.queue?.items ?? []
    const left = items.filter((item) => item.id !== id)
    if (entry.queue && left.length < items.length)
      changeDrafts(run, withQueue(entry, { ...entry.queue, items: left }))
  }
}

// Loaded again, nobody knows any more what a queue waited for: its words come back into the composer.
for (const [run, { queue, ...entry }] of stored<RetainedDrafts>(STORED))
  bringBack(run, entry, queue?.items ?? [])
