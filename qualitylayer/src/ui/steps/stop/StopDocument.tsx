// A stop without a drawn page: the same content as a plain document. An old task, an agent that cannot
// draw, and a page that is still being drawn all read here; the decision is the same.

import { type ReactNode, useRef } from "react"
import { personalDir } from "../../../core/factory/personal-dir.ts"
import type { ProofRow } from "../../../core/stop/types.ts"
import type { ComponentSectionView, ResolvedFactoryRun } from "../../../factory-contracts.ts"
import { LiveComponent } from "../../components-protocol/index.ts"
import { DocReader } from "../../reader/DocReader.tsx"
import type { StepLive } from "../../step-page/live.ts"
import { sectionId } from "../../step-page/sections.ts"
import { type ComponentHost, followIntent } from "./component-intent.ts"
import { headingOf, ProofSection } from "./ProofRows.tsx"
import { plainDocument } from "./plain-document.ts"

function StopComponent({
  section,
  kind,
  run,
  theme,
  approvalActive,
  host,
}: Omit<Parameters<typeof StopComponents>[0], "sections"> & { section: ComponentSectionView }) {
  const panel = useRef<HTMLElement | null>(null)
  const { title } = section
  return (
    <section ref={panel} className="stop-component" aria-label={title} data-testid="stop-component">
      <h2 id={sectionId(title)}>{title}</h2>
      <LiveComponent
        section={section}
        theme={theme}
        approvalActive={approvalActive}
        componentKind={kind}
        onIntent={(intent) => {
          if (panel.current !== null) followIntent(host, intent, { panel: panel.current, title })
        }}
        {...(run === null
          ? {}
          : {
              scope: {
                projectId: run.projectId,
                checkoutId: run.checkoutId,
                personal: personalDir(run.pinnedSpec.relDir),
              },
              runId: run.runId,
            })}
      />
    </section>
  )
}

/** The panels a factory's component draws from the data the agent wrote; the plain document only. */
export function StopComponents({
  sections,
  ...shown
}: {
  sections: readonly ComponentSectionView[]
  kind: "plan-block" | "stage"
  run: ResolvedFactoryRun | null
  theme: "light" | "dark"
  approvalActive?: boolean | undefined
  /** What a panel's own requests act on: a file, a section, words for the agent. */
  host: ComponentHost
}): ReactNode {
  return sections.map((section) => (
    <StopComponent
      key={`${section.component}:${section.componentDigest}`}
      section={section}
      {...shown}
    />
  ))
}

export function StopDocument({
  markdown,
  leaveOut,
  proof,
  onProof,
  live,
  children,
}: {
  markdown: string
  leaveOut: readonly string[]
  proof: readonly ProofRow[]
  onProof: (point: number) => void
  live: StepLive | undefined
  /** A factory's component panels, after the words. */
  children?: ReactNode
}) {
  const { before, after } = plainDocument(markdown, {
    leaveOut,
    proof: proof.length > 0,
    proofHeading: headingOf(proof),
  })
  const mark = live?.mark
  const source = live?.markSource
  const text = (part: string) =>
    part === "" ? null : (
      <DocReader
        bare
        unfolded
        markdown={part}
        theme={live?.theme ?? "light"}
        loadArtifact={live?.loadArtifact ?? (() => Promise.reject(new Error("Not available")))}
        artifacts={{ open: live?.openArtifact, stills: true }}
        {...(live ? { loadEvidence: live.loadEvidence } : {})}
        {...(mark !== undefined
          ? { onMark: (said) => mark({ ...said, source: source ?? markdown }) }
          : {})}
      />
    )
  return (
    <div className="stop-document" data-testid="stop-document">
      {text(before)}
      <ProofSection rows={proof} onOpen={onProof} />
      {text(after)}
      {children}
    </div>
  )
}
