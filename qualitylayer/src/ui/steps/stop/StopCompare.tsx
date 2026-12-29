// The page as the person saw or approved it beside the page as it is now. Both at their full length in
// one scroller, so the same part of the two stands at about the same height.

import { ColumnsIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { StopPage, StopView } from "../../../core/stop/types.ts"
import type { Api } from "../../api.ts"
import { type ArtifactLayout, ArtifactPageFrame } from "../../artifact/ArtifactPageFrame.tsx"
import { scrollAsAsked } from "../../artifact/artifact-page-keys.ts"
import { useViewportRoom } from "../../artifact/artifact-preview-hooks.ts"
import { LoadingState } from "../../kit/LoadingState.tsx"
import { FullscreenDialog } from "../../reader/VisualParts.tsx"
import { pageWithRows } from "./page-with-rows.ts"

/** The narrowest a page is laid out here: below it, both are drawn smaller instead. */
const PAGE_WIDTH = 900

/** A page with the words for which one it is; `note` where it is not the one the person asked for. */
type Version = { label: string; html: string; note?: string }
/** `label`: what stands over it until it is read. */
type Side = { label: string; load: () => Promise<Version> }

function ComparedPage({ side, title, theme }: { side: Side; title: string; theme: Theme }) {
  const box = useRef<HTMLDivElement | null>(null)
  const room = useViewportRoom(box)
  const [version, setVersion] = useState<Version | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [layout, setLayout] = useState<ArtifactLayout | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: each side is read once when it opens
  useEffect(() => {
    let live = true
    side.load().then(
      (read) => live && setVersion(read),
      (cause: unknown) =>
        live &&
        setError(cause instanceof Error ? cause.message : "This version could not be read."),
    )
    return () => {
      live = false
    }
  }, [])
  const width = Math.max(PAGE_WIDTH, room)
  const scale = room > 0 ? Math.min(1, room / width) : 1
  const height = layout?.height ?? 800
  const label = version?.label ?? side.label
  return (
    <section className="stop-compare-side" aria-label={label}>
      <h3>
        {label}
        {version?.note ? <small>{version.note}</small> : null}
      </h3>
      <div ref={box} className="stop-compare-page" style={{ height: Math.ceil(height * scale) }}>
        {error !== null || version === null ? (
          <LoadingState
            kind="artifact"
            what="Opening this version"
            {...(error !== null
              ? { error: new Error(error), failedTitle: "This version didn't open" }
              : {})}
          />
        ) : room > 0 ? (
          <ArtifactPageFrame
            full
            html={version.html}
            title={`${title}, ${label}`}
            width={width}
            height={height}
            scale={scale}
            theme={theme}
            onLayout={setLayout}
            onScroll={(scroll) =>
              scrollAsAsked(box.current?.closest(".stop-compare")?.parentElement, scroll, scale)
            }
          />
        ) : null}
      </div>
    </section>
  )
}

type Theme = "light" | "dark" | undefined

type KeptPages = Pick<Api, "artifactPage" | "artifactRevision">
type Where = { scope: "task"; id: string }

const LABEL = { approved: "As you approved it", seen: "As you sent it back" } as const

/**
 * What an approval covers comes first; a page never approved is compared with the one sent back. The
 * words are always those of the copy that was read, never of the one asked for.
 */
function earlierSide(api: KeptPages, where: Where, page: StopPage): Side {
  const kept = async (copy: keyof typeof LABEL): Promise<Version> => {
    if (!api.artifactRevision) throw new Error("Earlier versions are read in the App.")
    return { label: LABEL[copy], html: await api.artifactRevision(where, page.file, copy) }
  }
  if (!page.changedSinceApproval)
    return { label: "Earlier", load: () => kept("seen").catch(() => kept("approved")) }
  const note = "The version you approved could not be read."
  return {
    label: "Earlier",
    load: () => kept("approved").catch(async () => ({ ...(await kept("seen")), note })),
  }
}

export function StopCompare({
  open,
  page,
  stop,
  title,
  taskId,
  api,
  theme,
  onClose,
}: {
  open: boolean
  page: StopPage
  stop: Pick<StopView, "proof" | "facts">
  title: string
  taskId: string
  api: KeptPages
  theme: Theme
  onClose: () => void
}) {
  const where = { scope: "task" as const, id: taskId }
  const now: Side = {
    label: "Now",
    // The kept copy holds its proof rows, so today's page gets its own to stand beside them.
    load: async () => ({
      label: "Now",
      html: await pageWithRows(await api.artifactPage(where, page.file), stop),
    }),
  }
  return (
    <FullscreenDialog
      open={open}
      onClose={onClose}
      title={`Compare ${title}`}
      testId="stop-compare"
      bar={
        <>
          <ColumnsIcon className="size-3.5" aria-hidden="true" />
          <b>Compare {title}</b>
        </>
      }
    >
      <div className="stop-compare">
        <ComparedPage side={earlierSide(api, where, page)} title={title} theme={theme} />
        <ComparedPage side={now} title={title} theme={theme} />
      </div>
    </FullscreenDialog>
  )
}
