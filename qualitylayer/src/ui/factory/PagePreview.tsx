// A stage's page with sample content, drawn by the parts a task's page uses. It loads with the editor.

import { type ReactNode, useEffect, useMemo, useState } from "react"
import { splitSections } from "../../core/docs/sections.ts"
import type { PageEntry, PageOutline, PageSurface } from "../../core/factory/page-outline.ts"
import { PAGE_STEP } from "../../core/factory/page-schema.ts"
import type { Walkthrough } from "../../core/review/walkthrough.ts"
import type {
  ComponentBrowserApi,
  ComponentRef,
  ComponentScope,
  ComponentSectionView,
} from "../../factory-contracts.ts"
import type { DocSection } from "../api.ts"
import { ArtifactHostProvider, type ArtifactHostValue } from "../artifact/ArtifactPreview.tsx"
import { LiveComponent } from "../components-protocol/index.ts"
import type { Query } from "../hooks.ts"
import { usePageTheme } from "../reader/MermaidBlock.tsx"
import { Bands } from "../step-page/bands/Bands.tsx"
import type { StepLive } from "../step-page/live.ts"
import { OutlineSections } from "../step-page/page/OutlinePage.tsx"
import type { SectionCtx } from "../step-page/StepPage.tsx"
import type { StepState } from "../step-page/state.ts"
import { sectionDocument } from "../step-page/step-page-segments.ts"
import { buildParts } from "../steps/implement/parts.tsx"
import { planParts, standardPlanSection } from "../steps/plan/outline.tsx"
import { interfaceOf } from "../steps/plan/plan-model.ts"
import { planViews } from "../steps/plan/views.tsx"
import { stageHeading } from "../steps/stage-title.tsx"
import { verifyParts } from "../steps/verify/review-parts.tsx"
import type { PreviewLight } from "./factory-pages.ts"
import {
  SAMPLE_ARTIFACT,
  SAMPLE_BUILD,
  SAMPLE_CHECKS,
  SAMPLE_PLAN,
  SAMPLE_SCREEN,
  SAMPLE_WALK,
  sampleOf,
} from "./page-sample.ts"

const FILE = `artifacts/${SAMPLE_SCREEN}.html`
const nothing = () => {}
const live = (theme: string): StepLive => ({
  answer: nothing,
  decide: nothing,
  question: {} as StepLive["question"],
  setNeed: async () => false,
  copy: (async () => false) as StepLive["copy"],
  open: nothing,
  dir: "",
  loadArtifact: async () => SAMPLE_ARTIFACT.html,
  loadEvidence: () => Promise.reject(new Error("Not in the sample")),
  loadRecord: async () => "",
  theme,
  busy: false,
})
const STATE: StepState = {
  step: "plan",
  mode: "live",
  title: "",
  agent: "",
  at: 0,
  needs: { entries: [] } as unknown as StepState["needs"],
  headings: {},
  closed: true,
  artifacts: {
    [SAMPLE_SCREEN]: { name: SAMPLE_SCREEN, title: SAMPLE_ARTIFACT.title, file: FILE },
  },
}
const host = (theme: "light" | "dark"): ArtifactHostValue => ({
  artifacts: [],
  load: async () => SAMPLE_ARTIFACT.html,
  open: nothing,
  identity: "sample",
  theme,
})
const walk: Query<Walkthrough | null> = {
  data: SAMPLE_WALK,
  error: null,
  loading: false,
  reload: nothing,
}

const cut = (markdown: string): DocSection | undefined => splitSections(markdown, []).sections[0]

/** A building block with the example it ships with. */
function BlockSample({
  componentRef,
  scope,
  components,
  theme,
}: {
  componentRef: ComponentRef
  scope: ComponentScope
  components: ComponentBrowserApi
  theme: "light" | "dark"
}) {
  const [view, setView] = useState<ComponentSectionView | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let shown = true
    setMissing(false)
    components
      .get(scope, componentRef)
      .then(({ example }) => components.preview(scope, componentRef, example ?? {}))
      .then(
        (found) => shown && setView(found),
        () => shown && setMissing(true),
      )
    return () => {
      shown = false
    }
  }, [components, scope, componentRef])
  if (missing) return <p className="bd-quiet">{componentRef} has no example here.</p>
  return view === null ? null : <LiveComponent section={view} theme={theme} staticOnly />
}

/** Where the page stands, in its header; the facts beside it belong to a task. */
const META: Record<PageSurface, string> = {
  plan: "ready to approve",
  build: "Building",
  verify: "ready for your review",
}

export default function PagePreview({
  stageName,
  surface,
  outline,
  entries,
  light,
  scope,
  components,
}: {
  stageName: string
  surface: PageSurface
  outline: PageOutline
  entries: readonly PageEntry[]
  light: PreviewLight
  scope: ComponentScope
  components: ComponentBrowserApi
}) {
  const step = PAGE_STEP[surface]
  const theme = usePageTheme()
  const where = useMemo(() => ({ state: STATE, mode: "live" as const, live: live(theme) }), [theme])
  const artifacts = useMemo(() => host(theme), [theme])
  const sampled = new Map(
    entries.flatMap(({ title, section }) =>
      section === null ? [] : [[title, sampleOf(section)] as const],
    ),
  )
  const parts = {
    plan: () =>
      planParts({
        sectionOf: (title) => cut(SAMPLE_PLAN[title] ?? ""),
        state: STATE,
        taskId: "sample",
      }),
    build: () => buildParts({ ...SAMPLE_BUILD, live: undefined }),
    verify: () =>
      verifyParts({
        why: SAMPLE_WALK.why.sentence,
        code: walk,
        diagrams: [],
        screens: SAMPLE_WALK.screens ?? [],
        acceptance: SAMPLE_WALK.acceptance,
        points: SAMPLE_WALK.points.length,
        passed: SAMPLE_WALK.points.length,
        checks: SAMPLE_CHECKS,
        onReload: undefined,
        screensTask: undefined,
        task: { id: "sample", type: "feature" },
        api: undefined,
        ...where,
      }),
  }[surface]()
  const standard = (title: string) => {
    const section = cut(sampled.get(title) ?? "")
    if (surface !== "plan" || section === undefined) return null
    const views = planViews({
      taskId: "sample",
      bug: false,
      sectionOf: () => undefined,
      where,
      commenting: undefined,
      interfaceItems: interfaceOf(section.markdown, () => SAMPLE_ARTIFACT.title),
      intakeRow: null,
    })
    const doc = { step: surface, file: "", markdown: "", markers: [], blocks: [] }
    const ctx: SectionCtx = {
      ...where,
      section,
      doc: sectionDocument(doc, section.markdown),
      draw: () => null,
      show: nothing,
    }
    return standardPlanSection(views, ctx, { ...where, taskId: "sample" })
  }
  const block = (ref: string): ReactNode => (
    <BlockSample
      key={ref}
      componentRef={ref as ComponentRef}
      scope={scope}
      components={components}
      theme={theme}
    />
  )
  return (
    <ArtifactHostProvider value={artifacts}>
      <div
        className="sp-page"
        data-step={step}
        data-wide={outline.wide || undefined}
        data-compact={outline.compact || undefined}
      >
        <Bands
          gist={{ title: stageHeading(step, stageName), meta: META[surface] }}
          core={
            <OutlineSections
              entries={entries}
              part={parts}
              standard={standard}
              block={block}
              markdownOf={(title) => sampled.get(title)}
              preview={light}
              {...where}
            />
          }
        />
      </div>
    </ArtifactHostProvider>
  )
}
