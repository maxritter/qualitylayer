// The sections of a page in the factory's order: QualityLayer's parts as the page hands them over,
// every other section in its own format or its building block. A section the agent left out draws
// nothing; one the outline asks for that is not written says so in one quiet line. Two halves in a row
// stand side by side, folds that follow each other share one frame, and a group has a heading of its own.

import { LockIcon } from "lucide-react"
import { Fragment, type ReactNode } from "react"
import { type OutlineGroup, type PageEntry, sectionAt } from "../../../core/factory/page-outline.ts"
import type { DocSection } from "../../api.ts"
import { resolvePrimitiveIcon } from "../../components-protocol/primitives/icons.tsx"
import { Fold, Part, Quiet } from "../bands/Fold.tsx"
import { FoldedGroup, foldGroupOf } from "../bands/FoldedGroup.tsx"
import { PartHead } from "../bands/part-head.ts"
import type { StepLive } from "../live.ts"
import { foldFacts, quietLine, sectionId, writtenSection } from "../sections.ts"
import type { Mode, StepState } from "../state.ts"
import type { OpenFile } from "./Code.tsx"
import { sectionIcon } from "./formats.ts"
import { SectionBody } from "./SectionBody.tsx"

type SectionEntry = PageEntry & { anchor?: string | undefined }

export type OutlinePart = { node: ReactNode; fold?: boolean }

type Where = {
  state: StepState
  mode: Mode
  live: StepLive | undefined
  openFile?: OpenFile
}

/** Whether one of the section's decisions waits for the person, who decides it on Standard's card. */
const asks = (markdown: string, { plan }: StepState): boolean =>
  [...markdown.matchAll(/<!--\s*ql:decide\s+(\S+)/g)].some(
    ([, id = ""]) => plan?.asking[id]?.state === "open",
  )

/** What the agent wrote around a building block's data; without a fence the words are the data. */
export const besideData = (markdown: string): string => {
  const words = markdown.replace(/^```ql-data\b[\s\S]*?^```[^\S\n]*$/gm, "")
  return words === markdown ? "" : words
}

function OwnSection({
  entry,
  markdown,
  block,
  ...where
}: {
  entry: SectionEntry
  markdown: string | undefined
  block: ReactNode
} & Where) {
  const section = entry.section
  if (section === null) return null
  const icon = sectionIcon(section)
  if (markdown === undefined)
    return section.onlyIf !== null ? null : (
      <Quiet title={entry.title} icon={icon}>
        not written
      </Quiet>
    )
  const quiet = quietLine(markdown)
  if (quiet !== null)
    return (
      <Quiet title={entry.title} icon={icon}>
        {quiet}.
      </Quiet>
    )
  const body =
    block === null ? (
      <SectionBody format={section.format} title={entry.title} markdown={markdown} {...where} />
    ) : (
      <>
        {block}
        <SectionBody format="text" title="" markdown={besideData(markdown)} {...where} />
      </>
    )
  if (!section.folded)
    return (
      <Part id={`${sectionId(entry.title, entry.anchor)}-h`} title={entry.title} icon={icon}>
        {body}
      </Part>
    )
  const facts = foldFacts(markdown)
  return (
    <Fold
      id={sectionId(entry.title, entry.anchor)}
      title={entry.title}
      icon={icon}
      count={facts.count}
      takeaway={facts.takeaway}
    >
      {body}
    </Fold>
  )
}

export type OutlineSectionsProps = {
  entries: readonly SectionEntry[]
  /** QualityLayer's parts by id, under the title the outline gives them; null draws nothing. */
  part: (id: string, title: string) => OutlinePart | null
  /** A section under a Standard heading without a format of its own, as Standard's page draws it. */
  standard?: (title: string) => OutlinePart | null
  /** The agent still writes this page: a section it has not reached is not missing. */
  writing?: boolean
  /** A building block with the data its section holds; null while the data does not fit it. */
  block?: (ref: string, title: string) => ReactNode
  /** The section as the agent wrote it; undefined when the file has none. */
  markdownOf: (title: string) => string | undefined
  /** Folds of the page that follow the outline: they join its last ones in one frame. */
  tail?: ReactNode
  /** The Studio's preview: the parts that always stay wear a lock, and a pointed-at section is lit. */
  preview?: { lit: string | null; onLight: (title: string | null) => void }
} & Where

/** The section's heading in the file: a part keeps Standard's under any title. */
const fileTitle = ({ part, title }: PageEntry) => part?.title ?? title

function Wrapped({
  entry,
  anchored,
  preview,
  children,
}: {
  entry: SectionEntry
  /** The section's own heading carries the anchor already, as a fold's does. */
  anchored: boolean
  preview: OutlineSectionsProps["preview"]
  children: ReactNode
}) {
  if (preview === undefined)
    return (
      <div
        className="bd-sec"
        data-section={entry.title}
        {...(anchored ? {} : { id: sectionId(fileTitle(entry), entry.anchor) })}
      >
        {children}
      </div>
    )
  return (
    <div
      className="bd-sec pg-sec"
      data-section={entry.title}
      data-lit={preview.lit === entry.title || undefined}
      // Moved, not entered: a menu that closes over the page puts a section under a resting pointer.
      onPointerMove={() => {
        if (preview.lit !== entry.title) preview.onLight(entry.title)
      }}
      onPointerLeave={() => preview.onLight(null)}
    >
      {entry.part?.always ? (
        <span className="pg-lock" title="Always there">
          <LockIcon className="size-3" aria-hidden="true" />
          <span className="sr-only">Always there: </span>
        </span>
      ) : null}
      {children}
    </div>
  )
}

/** Sections beyond the page's own, each a closed fold. */
export const addedFolds = (added: readonly DocSection[], where: Where): ReactNode[] =>
  added.flatMap(({ title, markdown }) => {
    const written = writtenSection(markdown)
    const entry = { title, part: null, section: { ...sectionAt(title, 0), folded: true } }
    return written === undefined
      ? []
      : [<OwnSection key={title} entry={entry} markdown={written} block={null} {...where} />]
  })

/** What the agent wrote beyond the outline. */
export function beyondOutline(
  sections: readonly DocSection[],
  entries: readonly PageEntry[],
): DocSection[] {
  const held = new Set(entries.map(fileTitle))
  return sections.filter(
    ({ title, show, writer }) => !held.has(title) && show !== "detail" && writer === "agent",
  )
}

/** The same in one frame of folds after the page's sections. */
export const AddedSections = ({
  sections,
  entries,
  ...where
}: { sections: readonly DocSection[]; entries: readonly PageEntry[] } & Where) =>
  foldGroupOf(addedFolds(beyondOutline(sections, entries), where))

type Drawn = { key: string; shape: "whole" | "half" | "fold"; node: ReactNode }

/** Folds that follow each other share one frame, two halves in a row one line. */
function laidOut(drawn: readonly Drawn[]): ReactNode[] {
  const runs: Drawn[][] = []
  for (const each of drawn) {
    const last = runs.at(-1)
    const joins =
      last?.[0]?.shape === each.shape &&
      (each.shape === "fold" || (each.shape === "half" && last.length === 1))
    if (joins) last.push(each)
    else runs.push([each])
  }
  return runs.map((run) => {
    const key = run[0]?.key
    const nodes = run.map((each) => each.node)
    if (run[0]?.shape === "fold") return <FoldedGroup key={key}>{nodes}</FoldedGroup>
    return run.length === 2 ? (
      <div key={key} className="pg-halves">
        {nodes}
      </div>
    ) : (
      <Fragment key={key}>{nodes}</Fragment>
    )
  })
}

function groupNode(group: OutlineGroup, drawn: readonly Drawn[], titles: readonly string[]): Drawn {
  const Icon = resolvePrimitiveIcon(group.icon ?? undefined)
  const key = `group:${group.line}`
  if (group.folded)
    return {
      key,
      shape: "fold",
      node: (
        <Fold
          key={key}
          id={sectionId(group.title)}
          title={group.title}
          {...(Icon === null ? {} : { icon: Icon })}
          count={titles.length}
          takeaway={titles.join(" · ")}
        >
          <div className="pg-group">{laidOut(drawn)}</div>
        </Fold>
      ),
    }
  return {
    key,
    shape: "whole",
    node: (
      <section key={key} className="pg-group" aria-label={group.title}>
        <h2 className="pg-group-h">
          {Icon === null ? null : <Icon className="size-4" aria-hidden="true" />}
          {group.title}
        </h2>
        {laidOut(drawn)}
      </section>
    ),
  }
}

export function OutlineSections({
  entries,
  part,
  standard,
  writing = false,
  block,
  markdownOf,
  preview,
  tail,
  ...where
}: OutlineSectionsProps) {
  const draw = (entry: SectionEntry): Drawn[] => {
    const { section } = entry
    const own = entry.part === null
    const markdown = own ? markdownOf(entry.title) : undefined
    const holds = markdown !== undefined && quietLine(markdown) === null
    const plain = section?.formatWritten === false && !section.block && !section.folded
    const asStandard = own && holds && (plain || asks(markdown, where.state))
    const made =
      entry.part !== null
        ? part(entry.part.id, entry.title)
        : asStandard
          ? (standard?.(entry.title) ?? null)
          : null
    const leftOut = own
      ? markdown === undefined && (writing || section?.onlyIf != null)
      : made === null
    if (leftOut) return []
    const written = !own || holds
    const folded = made === null ? section?.folded === true : made.fold === true
    const icon = resolvePrimitiveIcon(section?.icon ?? undefined)
    return [
      {
        key: entry.title,
        shape: !written ? "whole" : folded ? "fold" : section?.half ? "half" : "whole",
        node: (
          <Wrapped
            key={entry.title}
            entry={entry}
            anchored={written && folded && fileTitle(entry) === entry.title}
            preview={preview}
          >
            <PartHead
              value={{
                anchor: entry.anchor,
                ...(fileTitle(entry) === entry.title ? {} : { file: fileTitle(entry) }),
                ...(icon === null ? {} : { icon }),
              }}
            >
              {made === null ? (
                <OwnSection
                  entry={entry}
                  markdown={markdown}
                  block={section?.block ? (block?.(section.block, entry.title) ?? null) : null}
                  {...where}
                />
              ) : (
                made.node
              )}
            </PartHead>
          </Wrapped>
        ),
      },
    ]
  }
  const groups = [...new Set(entries.map((entry) => entry.section?.group ?? null))]
  return laidOut([
    ...groups.flatMap((group) => {
      const inside = entries.filter((entry) => (entry.section?.group ?? null) === group)
      const drawn = inside.flatMap(draw)
      if (group === null) return drawn
      return drawn.length === 0
        ? []
        : [
            groupNode(
              group,
              drawn,
              drawn.map((each) => each.key),
            ),
          ]
    }),
    ...(tail == null ? [] : [{ key: "tail", shape: "fold" as const, node: tail }]),
  ])
}
