// What the person has filled in on the Create pull request sheet, and what of it would go out.

import { useState } from "react"
import { withoutPictures } from "../../../../core/ship/pr-picture-names.ts"
import {
  defaultTargetBranch,
  draftFirst,
  publicDescription,
  wordCount,
} from "../../../../core/ship/publish-choices.ts"
import type { PublishFacts } from "../../../../core/ship/publish-facts.ts"
import { titleInFull } from "../../../../core/task/store-title.ts"
import type { TaskDetail } from "../../../api.ts"
import { bare, type RouteChoice } from "./Route.tsx"

export function useFields(task: TaskDetail, facts: PublishFacts) {
  const first = draftFirst(task)
  const [route, setRoute] = useState<RouteChoice>(() => ({
    branch: facts.branch,
    target: defaultTargetBranch(task),
    draft: first.draft,
  }))
  const [title, setTitle] = useState(titleInFull(task.title, task.request ?? ""))
  const [body, setBody] = useState(() =>
    publicDescription(facts.pictured?.body ?? task.prDescription ?? ""),
  )
  const [screenshots, setScreenshots] = useState(facts.pictured !== undefined)
  const [message, setMessage] = useState(facts.message)
  return {
    route,
    setRoute,
    title,
    setTitle,
    body,
    setBody,
    screenshots,
    setScreenshots,
    message,
    setMessage,
    locked: first.locked,
  }
}

type Fields = Pick<
  ReturnType<typeof useFields>,
  "route" | "title" | "body" | "message" | "screenshots"
>

/** The draft as the click would send it, and the first thing it still lacks, or null. */
export function sheetDraft(task: TaskDetail, facts: PublishFacts, fields: Fields) {
  const branch = facts.newBranch ? bare(fields.route.branch) : facts.branch
  const target = bare(fields.route.target)
  const title = fields.title.trim()
  const shown = publicDescription(fields.body)
  const clean = fields.screenshots ? shown : withoutPictures(shown)
  const maxWords = task.prPolicy?.maxWords
  const create = facts.how === "create"
  const lacks: [boolean, string][] = [
    [branch === "", "Name the branch first."],
    [facts.files.length > 0 && fields.message.trim() === "", "Write a commit message first."],
    [create && target === "", "Choose a target branch first."],
    [create && target === branch, "The branch would target itself. Choose another target."],
    [create && title === "", "Write a title first."],
    [create && clean === "", "Write a description first."],
  ]
  const lacking = lacks.find(([open]) => open)?.[1] ?? null
  // Text the App sends itself: nothing private in it, and within the factory's limit, which its line says.
  const privateText = create && shown !== fields.body.trim()
  const tooLong =
    create && wordCount(withoutPictures(clean)) > (maxWords || Number.POSITIVE_INFINITY)
  return {
    branch,
    target,
    title,
    /** The text without what is private, and without the screenshots when they stay out. */
    shown,
    clean,
    privateText,
    lacks: lacking,
    ready: lacking === null && !privateText && !tooLong,
  }
}

/** The targets the sheet offers, each once. */
export function targetsOf(task: TaskDetail, facts: PublishFacts): string[] {
  const names = [defaultTargetBranch(task), facts.base, task.pullRequest?.base]
  return [...new Set(names.filter((name): name is string => Boolean(name)))]
}
