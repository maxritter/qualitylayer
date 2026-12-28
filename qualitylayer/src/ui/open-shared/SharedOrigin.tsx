// Where a task's request came from: the page somebody shared, named in the task's first row on its Plan.
// A click shows it as it came, with the comments that are still open.

import { EyeIcon, ImportIcon } from "lucide-react"
import { type SharedNoun, sharedNoun } from "../../core/share/page-nouns.ts"
import type { Api, TaskDetail } from "../api.ts"
import { routeHash } from "../hooks-route-hash.ts"
import { dayWords, kindWords } from "../share-words.ts"
import { BarFact } from "../shell/bar-slots.tsx"
import type { StageView } from "../steps/stage-view.ts"
import { CommentList, KIND_ICONS } from "./SharedParts.tsx"
import { SharedPicture, usePageLook } from "./SharedPicture.tsx"

const NAMES: Record<SharedNoun, string> = {
  design: "Design",
  plan: "Plan",
  review: "Review",
  result: "Result",
  page: "Page",
}
/** The row holds a name of this many letters beside the step's other facts. */
const NAME_MAX = 40
const short = (title: string) =>
  title.length > NAME_MAX ? `${title.slice(0, NAME_MAX - 1).trimEnd()}…` : title

type Design = NonNullable<TaskDetail["sharedDesign"]>

function OriginCard({ task, api, design }: { task: string; api: Api; design: Design }) {
  const { kind, title, round, at, comments, file } = design
  const look = usePageLook(() => api.artifactPage({ scope: "task", id: task }, file), true)
  const Icon = KIND_ICONS[kind]
  const page = routeHash({ view: "task", id: task, doc: file })
  return (
    <section className="os-facts os-origin" aria-label="What was shared">
      <SharedPicture
        html={look.html}
        title={title}
        onOpen={() => {
          location.hash = page
        }}
      />
      <div className="os-said">
        <div className="os-title">
          <Icon aria-hidden="true" />
          <b title={title}>{title}</b>
        </div>
        <p className="os-line">{kindWords(kind, round, design.design)}</p>
        {at > 0 ? <p className="os-line">Shared with you on {dayWords(at)}</p> : null}
        <div className="os-more">
          <CommentList comments={comments} />
          <a className="q-btn ghost sm" href={page}>
            <EyeIcon aria-hidden="true" />
            See the page
          </a>
        </div>
      </div>
    </section>
  )
}

export function SharedOrigin({
  task,
  surface,
  api,
}: {
  task: TaskDetail
  /** The page it stands on: only the Plan says where it came from. */
  surface: StageView["surface"]
  api: Api | undefined
}) {
  const design = task.sharedDesign
  if (surface !== "plan" || !design || !api) return null
  return (
    <BarFact
      id="shared-origin"
      rank={70}
      icon={ImportIcon}
      strong={NAMES[sharedNoun(design)]}
      words={short(design.title)}
      title={`Builds from “${design.title}”`}
    >
      <OriginCard task={task.id} api={api} design={design} />
    </BarFact>
  )
}
