// The Plan page's parts, apart from the page that assembles them (Workflow model: Plan): the header's
// gist, the view of each section the page draws itself, and the group of folds, Technical and the file
// row it ends with. Page.tsx reads the task and hands each of these what it needs.

import {
  BadgeCheckIcon,
  BugIcon,
  FactoryIcon,
  FlagIcon,
  ImageIcon,
  LayersIcon,
  type LucideIcon,
  TargetIcon,
  TerminalIcon,
  WorkflowIcon,
} from "lucide-react"
import type { ReactNode } from "react"
import { headingSlug } from "../../../core/docs/anchor.ts"
import {
  type ComponentIntent,
  type ComponentScope,
  type ComponentSectionView,
  type PlanCustomSectionFormat,
  type PlanSectionEdit,
  type ResolvedPlanLayout,
  UNOMITTABLE_PLAN_SLOTS,
} from "../../../factory-contracts.ts"
import type { DocSection } from "../../api.ts"
import { LiveComponent } from "../../components-protocol/index.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { Fold } from "../../step-page/bands/Fold.tsx"
import { FoldedGroup } from "../../step-page/bands/FoldedGroup.tsx"
import type { GistProps } from "../../step-page/bands/Gist.tsx"
import { DocMarkdown } from "../../step-page/DocMarkdown.tsx"
import { FileRow } from "../../step-page/kit/FileRow.tsx"
import { readWholeFile } from "../../step-page/kit/read-file.ts"
import type { StepLive } from "../../step-page/live.ts"
import type { SectionCtx, SectionRenderer } from "../../step-page/StepPage.tsx"
import { bodyOf, wordsAndFences } from "../../step-page/sections.ts"
import type { ItemCard, Mode, StepState } from "../../step-page/state.ts"
import { NoStepNote } from "../NoStepNote.tsx"
import { PlanRequired } from "../required/parts.tsx"
import { ApproachPart, approachOf, KeyRows, keyRowsOf } from "./Approach.tsx"
import { PlanFacts, planFactsOf } from "./Facts.tsx"
import { AcceptanceList, DiagramTabs, InterfaceTabs, PlanPart, RunMark } from "./Pictures.tsx"
import {
  acceptanceOf,
  diagramsOf,
  type interfaceOf,
  reproductionOf,
  summaryBullets,
} from "./plan-model.ts"
import { ScopeColumns } from "./Scope.tsx"
import { scopeOf } from "./scope-model.ts"
import {
  BELOW,
  DecidedWithYou,
  DetailsToggle,
  MadeForYou,
  Prerequisites,
  Reviews,
  TechnicalFold,
  TechnicalPart,
} from "./Technical.tsx"

type Where = { state: StepState; mode: Mode; live: StepLive | undefined }
type Required = Parameters<typeof PlanRequired>[0]["view"]

/** The Success measure: the number that says it worked, one line under the Summary's bullets. */
function MeasureLine({ text }: { text: string }) {
  return (
    <p className="pl-measure" data-testid="success-measure" title="Success measure">
      <TargetIcon className="size-3.5" aria-hidden="true" />
      <span className="sr-only">Success measure: </span>
      <span>
        <InlineMarkdown text={text} />
      </span>
    </p>
  )
}

/** The header: the meta line, the facts strip, the Summary's bullets, Required and the Success measure. */
export function planGist(
  meta: string,
  sectionOf: (title: string) => DocSection | undefined,
  required: Required | undefined,
  state: StepState,
  points = 0,
): GistProps {
  const summary = sectionOf("Summary")
  const measure = bodyOf(sectionOf("Success measure")?.markdown ?? "")
    .replace(/\s+/g, " ")
    .trim()
  const bullets = summary !== undefined ? summaryBullets(summary.markdown) : []
  const code = summary !== undefined ? wordsAndFences(summary.markdown).fences : ""
  const facts = planFactsOf(summary?.markdown ?? "", points)
  return {
    meta,
    facts: [],
    ...(facts.length > 0 ? { factsView: <PlanFacts facts={facts} /> } : {}),
    bullets: bullets.map((bullet) => <InlineMarkdown key={bullet} text={bullet} />),
    ...(required !== undefined && required.lines.length > 0
      ? { required: <PlanRequired view={required} /> }
      : {}),
    // An example in code, then the Success measure's one line (Workflow model: Plan, Optional parts).
    ...(code !== "" || measure !== ""
      ? {
          summaryAfter: (
            <>
              {code !== "" ? (
                <div className="pl-plain">
                  <DocMarkdown markdown={code} state={state} first={false} live={undefined} bare />
                </div>
              ) : null}
              {measure !== "" ? <MeasureLine text={measure} /> : null}
            </>
          ),
        }
      : {}),
  }
}

/** The Plan's own parts and their icons, as the Workflow model draws them. */
const PARTS: Record<string, LucideIcon> = {
  Diagrams: WorkflowIcon,
  // A bug's Plan (Workflow model: bugfix.html): what breaks, and why it does.
  "What breaks": BugIcon,
  Why: WorkflowIcon,
  Interface: ImageIcon,
  "Done means": BadgeCheckIcon,
}

export type ViewsInput = {
  taskId: string
  bug: boolean
  sectionOf: (title: string) => DocSection | undefined
  where: Where
  /** Comments on the page's words, while the task is live and open. */
  commenting: StepLive | undefined
  interfaceItems: ReturnType<typeof interfaceOf>
  /** The quiet row that says how the task runs, before Done means while the choice is real. */
  intakeRow: ReactNode
  /** Optional custom plan section edits & component sections from v16 factories. */
  planEdits?: readonly PlanSectionEdit[]
  componentSections?: readonly ComponentSectionView[]
  componentScope?: ComponentScope
  factoryRunId?: string
  theme?: "light" | "dark"
  approvalActive?: boolean
  onComponentIntent?: (intent: ComponentIntent) => void
}

type PartCtx = Pick<SectionCtx, "section" | "state" | "draw">

/** A known part whose text has another shape still stands as that part, with its icon: never as bare text. */
function asPart(
  ctx: PartCtx,
  node: ReactNode,
  commenting: StepLive | undefined,
  title = ctx.section.title,
): ReactNode {
  if (node !== null) return node
  const own = PARTS[ctx.section.title]
  if (own === undefined) return ctx.draw()
  return (
    <PlanPart title={title} icon={own}>
      <div className="pl-plain">
        <DocMarkdown
          markdown={bodyOf(ctx.section.markdown)}
          state={ctx.state}
          first={false}
          live={commenting}
          bare
        />
      </div>
    </PlanPart>
  )
}

/** First release as a closed fold, beside Scope; nothing when the Plan has none. */
function FirstReleaseFold({ input }: { input: ViewsInput }) {
  const section = input.sectionOf("First release")
  if (section === undefined || bodyOf(section.markdown) === "") return null
  return (
    <div className="pl-beside" data-testid="first-release">
      <FoldedGroup>
        <TechnicalFold section={section} icon={FlagIcon} taskId={input.taskId} {...input.where} />
      </FoldedGroup>
    </div>
  )
}

function diagramsView(ctx: SectionCtx, input: ViewsInput): ReactNode {
  const items = diagramsOf(ctx.section.markdown)
  const node =
    items.length === 0 ? null : (
      <PlanPart title="Diagrams" icon={WorkflowIcon}>
        <DiagramTabs items={items} {...input.where} />
      </PlanPart>
    )
  return asPart(ctx, node, input.commenting)
}

function interfaceView(ctx: SectionCtx, input: ViewsInput): ReactNode {
  const node =
    input.interfaceItems.length === 0 ? null : (
      <PlanPart title="Interface" icon={ImageIcon}>
        <InterfaceTabs items={input.interfaceItems} {...input.where} />
      </PlanPart>
    )
  return asPart(ctx, node, input.commenting)
}

const NO_STEP_WRITTEN = "No step is written here, so Verify has nothing that proves this change."

/** Done means where the Plan writes no step: what it does say, and that nothing will prove it. */
export function NoDoneMeansPart({
  title = "Done means",
  children,
}: {
  title?: string
  children?: ReactNode
}) {
  return (
    <PlanPart title={title} icon={BadgeCheckIcon}>
      {children}
      <NoStepNote>{NO_STEP_WRITTEN}</NoStepNote>
    </PlanPart>
  )
}

/** Done means, under the title a factory's page may give it. */
export function doneMeansView(
  ctx: PartCtx,
  input: Pick<ViewsInput, "bug" | "commenting" | "interfaceItems" | "intakeRow">,
  title = "Done means",
): ReactNode {
  const view = acceptanceOf(ctx.section.markdown, input.interfaceItems)
  const unproven = view.tabs.length === 0
  if (unproven && view.points.length === 0)
    return (
      <>
        {input.intakeRow}
        <NoDoneMeansPart title={title}>
          {bodyOf(ctx.section.markdown) === "" ? null : (
            <div className="pl-plain">
              <DocMarkdown
                markdown={bodyOf(ctx.section.markdown)}
                state={ctx.state}
                first={false}
                live={input.commenting}
                bare
              />
            </div>
          )}
        </NoDoneMeansPart>
      </>
    )
  const node =
    view.points.length === 0 ? null : (
      <PlanPart
        title={title}
        icon={BadgeCheckIcon}
        action={
          <span className="pl-part-acts">
            <RunMark runs={view.runs} />
            <DetailsToggle />
          </span>
        }
      >
        <AcceptanceList view={view} bug={input.bug} />
        {unproven ? <NoStepNote>{NO_STEP_WRITTEN}</NoStepNote> : null}
      </PlanPart>
    )
  return (
    <>
      {input.intakeRow}
      {asPart(ctx, node, input.commenting, title)}
    </>
  )
}

function whatBreaksView(ctx: SectionCtx, input: ViewsInput): ReactNode {
  const rows = keyRowsOf(ctx.section.markdown)
  const node =
    rows === null ? null : (
      <PlanPart title="What breaks" icon={BugIcon}>
        <KeyRows rows={rows} />
      </PlanPart>
    )
  return asPart(ctx, node, input.commenting)
}

function whyView(ctx: SectionCtx, input: ViewsInput): ReactNode {
  const split = input.bug ? reproductionOf(bodyOf(ctx.section.markdown)) : null
  if (split === null) return asPart(ctx, null, input.commenting)

  return (
    <PlanPart title="Why" icon={WorkflowIcon}>
      <div className="pl-plain">
        <DocMarkdown
          markdown={split.diagnosis}
          state={ctx.state}
          first={false}
          live={input.commenting}
          bare
        />
        <FoldedGroup>
          <Fold
            id="bd-sec-reproduction"
            title="Reproduction"
            sectionTitle="Why"
            icon={TerminalIcon}
            testId="plan-reproduction"
          >
            <DocMarkdown
              markdown={split.reproduction}
              state={ctx.state}
              first={false}
              live={input.commenting}
              bare
            />
          </Fold>
        </FoldedGroup>
      </div>
    </PlanPart>
  )
}

function scopeView(ctx: SectionCtx, input: ViewsInput): ReactNode {
  const scope = scopeOf(ctx.section.markdown)
  const columns =
    scope.inScope.length + scope.outOfScope.length === 0 ? (
      ctx.draw()
    ) : (
      <ScopeColumns
        title="Scope"
        scope={scope}
        raw={ctx.section.markdown}
        live={input.commenting}
      />
    )
  return (
    <>
      {columns}
      <FirstReleaseFold input={input} />
    </>
  )
}

function approachView(ctx: SectionCtx, input: ViewsInput): ReactNode {
  return (
    <ApproachPart blocks={approachOf(ctx.doc.markdown)} state={ctx.state} live={input.commenting} />
  )
}

const VISUAL_FIRST_TITLES = ["Interface", "Diagrams"] as const
const PROTECTED_SLOT_SET = new Set<string>(UNOMITTABLE_PLAN_SLOTS)

/**
 * Apply browser-safe `resolvePlanLayout` BEFORE `prioritizePlanSections`:
 * - Untouched `ql/standard` (no edits) preserves 100% identical v15 ordering.
 * - Custom `x-qualitylayer.sections` (`add` / `component` / `move` / `omit`) are honored cleanly,
 *   never omitting protected slots (`UNOMITTABLE_PLAN_SLOTS`).
 */
export function applyFactoryPlanOrder<T extends { title: string }>(
  sections: readonly T[],
  layout: ResolvedPlanLayout | null,
  edits: readonly PlanSectionEdit[] | undefined,
): T[] {
  if (!edits || edits.length === 0) return prioritizePlanSections(sections)

  const omitted = new Set<string>()
  for (const edit of edits) {
    if (edit.op === "omit" && !PROTECTED_SLOT_SET.has(edit.target)) {
      omitted.add(edit.target)
    }
  }
  const filtered = sections.filter((section) => !omitted.has(headingSlug(section.title)))

  if (layout && layout.orderedSlots.length > 0) {
    const bySlug = new Map<string, T>()
    for (const section of filtered) bySlug.set(headingSlug(section.title), section)
    const ordered: T[] = []
    const used = new Set<string>()
    for (const slot of layout.orderedSlots) {
      if (slot.omittedFromPrompt && !PROTECTED_SLOT_SET.has(slot.id)) continue
      const match = bySlug.get(slot.id)
      if (match && !used.has(slot.id)) {
        ordered.push(match)
        used.add(slot.id)
      }
    }
    for (const section of filtered) {
      const slug = headingSlug(section.title)
      if (!used.has(slug)) ordered.push(section)
    }
    return ordered
  }

  // Fallback local ordering when core stub returned empty slots: start from prioritized order, then apply explicit move/add anchors.
  const out = prioritizePlanSections(filtered)
  for (const edit of edits) {
    if (edit.op !== "move") continue
    const fromIdx = out.findIndex((s) => headingSlug(s.title) === edit.target)
    if (fromIdx < 0) continue
    const [moved] = out.splice(fromIdx, 1)
    if (!moved) continue
    const anchorIdx = out.findIndex((s) => headingSlug(s.title) === edit.anchor.target)
    if (anchorIdx < 0) out.push(moved)
    else out.splice(edit.anchor.side === "before" ? anchorIdx : anchorIdx + 1, 0, moved)
  }
  return out
}

function CustomPlanSectionBody({
  format,
  section,
  ctx,
  commenting,
}: {
  format: PlanCustomSectionFormat
  section: DocSection
  ctx: SectionCtx
  commenting: StepLive | undefined
}) {
  if (format === "key-rows") {
    const rows = keyRowsOf(section.markdown)
    if (rows !== null) return <KeyRows rows={rows} />
  }
  if (format === "fold") {
    return (
      <FoldedGroup>
        <Fold
          id={`bd-sec-${headingSlug(section.title)}`}
          title={section.title}
          sectionTitle={section.title}
        >
          <DocMarkdown
            markdown={bodyOf(section.markdown)}
            state={ctx.state}
            first={false}
            live={commenting}
            bare
          />
        </Fold>
      </FoldedGroup>
    )
  }
  return (
    <div className="pl-plain" data-custom-format={format}>
      <DocMarkdown
        markdown={bodyOf(section.markdown)}
        state={ctx.state}
        first={false}
        live={commenting}
        bare
      />
    </div>
  )
}

/** Keep Summary (and optional Success measure) at the top, then surface Interface and Diagrams first. */
export function prioritizePlanSections<T extends { title: string }>(sections: readonly T[]): T[] {
  const visuals = VISUAL_FIRST_TITLES.flatMap((title) =>
    sections.filter((section) => section.title === title),
  )
  if (visuals.length === 0) return [...sections]
  const visualSet = new Set<string>(VISUAL_FIRST_TITLES)
  const rest = sections.filter((section) => !visualSet.has(section.title))
  const out: T[] = []
  let inserted = false
  for (const section of rest) {
    out.push(section)
    if (!inserted && (section.title === "Summary" || section.title === "Success measure")) {
      const next = rest[rest.indexOf(section) + 1]
      if (next?.title !== "Success measure") {
        out.push(...visuals)
        inserted = true
      }
    }
  }
  return inserted ? out : [...visuals, ...out]
}

/** Beside a factory's page: the Summary stands on it, and the folds below the core follow it. */
export const BESIDE_PAGE: Record<string, SectionRenderer> = Object.fromEntries(
  ["Summary", ...BELOW].map((title) => [title, () => null]),
)

/** The view of each section the Plan page draws itself; the others are the document's own drawing. */
export function planViews(input: ViewsInput): Record<string, SectionRenderer> {
  const customViews: Record<string, SectionRenderer> = {}
  const componentByTitle = new Map<string, ComponentSectionView>()
  for (const comp of input.componentSections ?? []) {
    componentByTitle.set(comp.title, comp)
    componentByTitle.set(headingSlug(comp.title), comp)
  }
  for (const edit of input.planEdits ?? []) {
    if (edit.op === "add") {
      customViews[edit.title] = (ctx) => (
        <PlanPart
          title={edit.title}
          icon={LayersIcon}
          action={
            edit.originFile ? (
              <span className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground">
                <FactoryIcon size={12} aria-hidden="true" />
                <code>{edit.originFile}</code>
              </span>
            ) : undefined
          }
        >
          <CustomPlanSectionBody
            format={edit.as}
            section={ctx.section}
            ctx={ctx}
            commenting={input.commenting}
          />
        </PlanPart>
      )
    } else if (edit.op === "component") {
      const title = edit.title ?? edit.component.split("/").pop() ?? edit.component
      const sectionView =
        componentByTitle.get(title) ??
        componentByTitle.get(headingSlug(title)) ??
        (input.componentSections ?? []).find((c) => c.component === edit.component)
      if (sectionView) {
        customViews[sectionView.title] = () => (
          <PlanPart title={sectionView.title} icon={LayersIcon}>
            <LiveComponent
              section={sectionView}
              theme={input.theme ?? "light"}
              approvalActive={input.approvalActive}
              onIntent={input.onComponentIntent}
              componentKind="plan-block"
              scope={input.componentScope}
              runId={input.factoryRunId}
            />
          </PlanPart>
        )
      }
    }
  }
  for (const comp of input.componentSections ?? []) {
    if (!(comp.title in customViews)) {
      customViews[comp.title] = () => (
        <PlanPart title={comp.title} icon={LayersIcon}>
          <LiveComponent
            section={comp}
            theme={input.theme ?? "light"}
            approvalActive={input.approvalActive}
            onIntent={input.onComponentIntent}
            componentKind="plan-block"
            scope={input.componentScope}
            runId={input.factoryRunId}
          />
        </PlanPart>
      )
    }
  }
  return {
    ...customViews,
    // The Summary stands in the header.
    Summary: () => null,
    Diagrams: (ctx) => diagramsView(ctx, input),
    Interface: (ctx) => interfaceView(ctx, input),
    "Done means": (ctx) => doneMeansView(ctx, input),
    "What breaks": (ctx) => whatBreaksView(ctx, input),
    Why: (ctx) => whyView(ctx, input),
    Approach: (ctx) => approachView(ctx, input),
    Scope: (ctx) => scopeView(ctx, input),
    // One line under the Summary; a fold beside Scope (or on its own without one).
    "Success measure": () => null,
    "First release": () =>
      input.sectionOf("Scope") === undefined ? <FirstReleaseFold input={input} /> : null,
    // The folds below the core are drawn after it, in the model's order.
    ...Object.fromEntries(BELOW.map((title): [string, SectionRenderer] => [title, () => null])),
  }
}

/**
 * What the page ends with: one group of folds (Decided with you, Decisions made for you,
 * Prerequisites, Reviews), the Technical part and the file row that opens the whole file.
 */
export function PlanBelow({
  sections,
  sectionOf,
  taskId,
  file,
  reopen,
  reviewsOpen,
  reviewRunning,
  plannerWorking,
  where,
}: {
  sections: readonly DocSection[]
  sectionOf: (title: string) => DocSection | undefined
  taskId: string
  file: string
  reopen: ((card: ItemCard) => void) | undefined
  reviewsOpen: boolean
  reviewRunning?: boolean
  plannerWorking?: boolean
  where: Where
}) {
  const decided = sectionOf("Decided with you")
  const madeForYou = sectionOf("Decisions made for you")
  const prerequisites = sectionOf("Prerequisites")
  const reviews = sectionOf("Reviews")
  return (
    <div className="pl-below" data-testid="plan-below">
      <FoldedGroup>
        {decided !== undefined ? (
          <DecidedWithYou section={decided} state={where.state} reopen={reopen} />
        ) : null}
        {madeForYou !== undefined ? (
          <MadeForYou section={madeForYou} taskId={taskId} active={where.mode === "live"} />
        ) : null}
        {prerequisites !== undefined ? (
          <Prerequisites section={prerequisites} taskId={taskId} {...where} />
        ) : null}
        {reviews !== undefined ? (
          <Reviews
            section={reviews}
            taskId={taskId}
            open={reviewsOpen}
            working={plannerWorking}
            running={reviewRunning}
          />
        ) : null}
      </FoldedGroup>
      <TechnicalPart sections={sections} taskId={taskId} {...where} />
      <FileRow
        file={file}
        label="Read the Plan"
        onRead={() => {
          readWholeFile(taskId, file)
        }}
      />
    </div>
  )
}
