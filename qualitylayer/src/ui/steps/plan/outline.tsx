// The Plan's parts of a factory's page: the ones the Standard page draws, from the same text and
// records, under the title and in the place the outline gives them.

import { FlaskConicalIcon, ListIcon } from "lucide-react"
import type { ReactNode } from "react"
import { titleKey } from "../../../core/factory/page-outline.ts"
import type { DocSection } from "../../api.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { Quiet } from "../../step-page/bands/Fold.tsx"
import { SummaryPart } from "../../step-page/bands/SummaryPart.tsx"
import type { StepLive } from "../../step-page/live.ts"
import type { OutlinePart } from "../../step-page/page/OutlinePage.tsx"
import type { SectionCtx, SectionRenderer } from "../../step-page/StepPage.tsx"
import { bodyOf } from "../../step-page/sections.ts"
import type { ItemCard, Mode, StepState } from "../../step-page/state.ts"
import {
  byYouRows,
  type InterfaceItem,
  reasonRowsOf,
  reviewOf,
  summaryBullets,
} from "./plan-model.ts"
import { DecidedWithYou, MadeForYou, Reviews, TECHNICAL, TechnicalFold } from "./Technical.tsx"
import { doneMeansView, NoDoneMeansPart } from "./views.tsx"

export type PlanPartsInput = {
  /** By the heading in the file, which stays Standard's whatever the page's title is. */
  sectionOf: (title: string) => DocSection | undefined
  state: StepState
  taskId: string
  /** What follows the Summary's bullets: its example in code. */
  summaryAfter?: ReactNode
  bug?: boolean
  interfaceItems?: InterfaceItem[]
  intakeRow?: ReactNode
  commenting?: StepLive | undefined
  reopen?: ((card: ItemCard) => void) | undefined
  reviewsOpen?: boolean
  reviewRunning?: boolean
  plannerWorking?: boolean
  /** The planner still writes: what is not there yet is not missing. */
  writing?: boolean
}

const notWritten = (title: string): OutlinePart => ({
  node: (
    <Quiet title={title} icon={ListIcon}>
      not written
    </Quiet>
  ),
})

export function planParts(input: PlanPartsInput) {
  const { sectionOf, state, taskId, writing = false } = input
  const drawn: Record<string, (title: string) => OutlinePart | null> = {
    summary: (title) => {
      const bullets = summaryBullets(sectionOf("Summary")?.markdown ?? "")
      if (bullets.length === 0) return writing ? null : notWritten(title)
      return {
        node: (
          <SummaryPart
            title={title}
            icon={ListIcon}
            bullets={bullets.map((bullet) => <InlineMarkdown key={bullet} text={bullet} />)}
          >
            {input.summaryAfter}
          </SummaryPart>
        ),
      }
    },
    "done means": (title) => {
      const section = sectionOf("Done means")
      if (section === undefined || bodyOf(section.markdown) === "")
        return writing ? null : { node: <NoDoneMeansPart title={title} /> }
      return {
        node: doneMeansView(
          { section, state, draw: () => null },
          {
            bug: input.bug === true,
            commenting: input.commenting,
            interfaceItems: input.interfaceItems ?? [],
            intakeRow: input.intakeRow ?? null,
          },
          title,
        ),
      }
    },
    "decided with you": (title) => {
      const section = sectionOf("Decided with you")
      if (section === undefined || byYouRows(bodyOf(section.markdown)) === null) return null
      return {
        fold: true,
        node: (
          <DecidedWithYou title={title} section={section} state={state} reopen={input.reopen} />
        ),
      }
    },
    reviews: (title) => {
      const section = sectionOf("Reviews")
      if (section === undefined || reviewOf(bodyOf(section.markdown)) === null) return null
      return {
        fold: true,
        node: (
          <Reviews
            title={title}
            section={section}
            taskId={taskId}
            open={input.reviewsOpen === true}
            working={input.plannerWorking}
            running={input.reviewRunning}
          />
        ),
      }
    },
  }
  return (id: string, title: string): OutlinePart | null => drawn[id]?.(title) ?? null
}

const OPEN = ["Diagrams", "Interface", "What breaks", "Why", "Approach", "Scope"]
const FOLDS = [...TECHNICAL, { title: "Prerequisites", icon: FlaskConicalIcon }]

/** A section under a Standard heading, as Standard's page draws it; null for every other one. */
export function standardPlanSection(
  views: Record<string, SectionRenderer>,
  ctx: SectionCtx,
  where: { mode: Mode; live: StepLive | undefined; taskId: string },
): OutlinePart | null {
  const { section, state } = ctx
  const named = (title: string) => titleKey(title) === titleKey(section.title)
  const open = OPEN.find(named)
  if (open !== undefined) return { node: views[open]?.(ctx) as ReactNode }
  const fold = FOLDS.find((each) => named(each.title))
  if (fold !== undefined)
    return {
      fold: true,
      node: <TechnicalFold section={section} icon={fold.icon} state={state} {...where} />,
    }
  if (!named("Decisions made for you") || (reasonRowsOf(section.markdown) ?? []).length === 0)
    return null
  return {
    fold: true,
    node: <MadeForYou section={section} taskId={where.taskId} active={where.mode === "live"} />,
  }
}
