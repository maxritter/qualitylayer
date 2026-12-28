// A Markdown record read in the Reader with its "On this page" outline, for a record that holds
// sections QualityLayer wrote itself: the pull request's body (records/pull-request-body.md) keeps the
// agent's sections as written and the ones generated from the records (Code, Done means, Checks, Ship).
// Those are tagged "generated" in the outline, so the reader knows which words no agent wrote.
// Props in, rendering out.

import { useMemo, useState } from "react"
import { parseMarkers } from "../../core/docs/markers.ts"
import {
  OUTLINE_MIN,
  OutlineButton,
  OutlineColumn,
  type OutlineEntry,
  outlineOf,
  useActiveSection,
} from "../reader/DocOutline.tsx"
import { DocReader } from "../reader/DocReader.tsx"

/** The markers whose section QualityLayer writes from the walkthrough of the change. */
const GENERATED_MARKERS: ReadonlySet<string> = new Set(["code", "acceptance", "stages", "ship"])

/** The titles of the document's sections that hold one of those markers. */
export function generatedSections(markdown: string): ReadonlySet<string> {
  const titles = new Set<string>()
  for (const marker of parseMarkers(markdown).markers)
    if (GENERATED_MARKERS.has(marker.name) && marker.section !== null)
      titles.add(marker.section.replace(/`|\*\*/g, "").trim())
  return titles
}

/** The outline with "generated" on each generated section and on the headings under it. */
function taggedOutline(markdown: string, generated: ReadonlySet<string>): OutlineEntry[] {
  let inside = false
  return outlineOf(markdown).map((entry) => {
    if (entry.level === 2) inside = generated.has(entry.text)
    return inside ? { ...entry, tag: "generated" } : entry
  })
}

/** The element the page scrolls in: the outline follows it, as it does in Files. */
const scrollRootOf = (el: HTMLElement | null) =>
  el?.closest<HTMLElement>("[data-scroll-root]") ?? null

export function RecordDocument({
  markdown,
  path,
  theme,
  loadArtifact,
}: {
  markdown: string
  /** What the Sections menu names as the record's path. */
  path: string
  theme: string
  loadArtifact: (name: string) => Promise<string>
}) {
  const outline = useMemo(() => {
    const entries = taggedOutline(markdown, generatedSections(markdown))
    return entries.length >= OUTLINE_MIN ? entries : []
  }, [markdown])
  const [host, setHost] = useState<HTMLDivElement | null>(null)
  const active = useActiveSection(scrollRootOf(host), outline)
  const [jump, setJump] = useState<{ at: string; n: number } | null>(null)
  const jumpTo = (slug: string) => setJump((was) => ({ at: slug, n: (was?.n ?? 0) + 1 }))
  return (
    <div
      ref={setHost}
      className={outline.length > 0 ? "doc-with-outline" : undefined}
      data-testid="record-document"
    >
      <div className={outline.length > 0 ? "doc-main" : undefined}>
        <DocReader
          markdown={markdown}
          unfolded
          inBar
          theme={theme}
          loadArtifact={loadArtifact}
          {...(outline.length > 0
            ? {
                tools: (
                  <OutlineButton entries={outline} active={active} onJump={jumpTo} path={path} />
                ),
              }
            : {})}
          at={jump?.at}
          jumpKey={jump?.n}
        />
      </div>
      {outline.length > 0 ? (
        <OutlineColumn entries={outline} active={active} onJump={jumpTo} />
      ) : null}
    </div>
  )
}
