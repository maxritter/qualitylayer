// Copy and Share at the end of a stage's title row, for whatever the person reads there: the drawn
// page (its words for Jira or Confluence, the page itself as HTML, PDF or picture), else the document.

import { type ReactNode, useEffect, useMemo, useState } from "react"
import type { Artifact } from "../../../core/artifact/format.ts"
import type { ProofRow, StopView } from "../../../core/stop/types.ts"
import type { Api, DocSections, TaskDetail } from "../../api.ts"
import type { SharePlace } from "../../api-share.ts"
import type { ArtifactHostValue } from "../../artifact/ArtifactPreview.tsx"
import { ArtifactExport } from "../../export/ArtifactExport.tsx"
import { pageFormatted } from "../../export/page-copy.ts"
import { ShareCard } from "../../export/ShareCard.tsx"
import { workflowExport, workflowFormatted } from "../../export/workflow-export.ts"
import { CopyMenu } from "../../reader/CopyMenu.tsx"
import { copyPictureBody } from "../../reader/copy-out.ts"
import { toBlocks } from "../../reader/doc-blocks.ts"
import { renderWithMermaid } from "../../reader/MermaidBlock.tsx"
import { browserRasterise } from "../../reader/rasterise.ts"
import type { StepDocument } from "../../step-page/document.ts"
import type { StepLive } from "../../step-page/live.ts"
import { StepTools } from "../../step-page/StepTools.tsx"
import type { StageView } from "../stage-view.ts"
import { headingOf } from "./ProofRows.tsx"
import { pageWithRows } from "./page-with-rows.ts"
import { IN_LINES, plainDocument } from "./plain-document.ts"

const noArtifact = () => Promise.reject(new Error("This text has no artifacts to load"))

/** Text the App holds as Markdown: a stage's own words, a saved review, the words of a drawn page. */
function TextCopy({
  body,
  live,
  path,
  page,
}: {
  body: string
  live: StepLive
  path?: string
  /** The drawn page these words are from: its formatted copy also holds pictures of what it draws. */
  page?: { title: string; html: string; width: number }
}) {
  const blocks = useMemo(() => toBlocks(body), [body])
  const { exportFile, loadArtifact, loadEvidence } = live
  return (
    <CopyMenu
      labelled
      body={body}
      blocks={blocks}
      theme={live.theme}
      renderMermaid={renderWithMermaid}
      loadArtifact={loadArtifact ?? noArtifact}
      rasterise={browserRasterise}
      prepareFormatted={
        exportFile
          ? () =>
              page
                ? pageFormatted(page, exportFile)
                : workflowFormatted({ body, write: exportFile, loadArtifact, loadEvidence }).then(
                    (made) => made.formatted,
                  )
          : undefined
      }
      prepareBlocks={async () => toBlocks(await copyPictureBody(body, loadEvidence))}
      {...(path !== undefined
        ? {
            pathHint: path,
            copyPath: () => void live.copy(`${live.dir}/${path}`, "Copied the path"),
          }
        : {})}
      {...(live.copyDoc?.branch
        ? {
            branch: {
              name: live.copyDoc.branch,
              copy: () => void live.copy(live.copyDoc?.branch ?? "", "Copied the branch name"),
            },
          }
        : {})}
    />
  )
}

/** The plain document in one text, with the headings the page shows. */
const documentText = (markdown: string, proof: readonly ProofRow[]) =>
  plainDocument(markdown, {
    leaveOut: IN_LINES,
    proof: false,
    proofHeading: headingOf(proof),
  }).before

/** The drawn page on the screen: the version the person reads, absent until it is there. */
export type ShownPage = {
  file: string
  html: string | undefined
  /** A newer version waits while this one is read. */
  held?: boolean
}

type Proven = Pick<StopView, "proof" | "facts">

const signalOf = ({ proof, facts }: Proven) =>
  [facts?.words, ...proof.map(({ point, state, words }) => `${point}${state}${words}`)].join()

/**
 * The page on the screen as it leaves the App, with the facts and proof rows the App draws around it,
 * and its words. The parser loads with the first.
 */
function usePageText(shown: string | undefined, stop: Proven) {
  const [read, setRead] = useState<{ html: string; words: string } | null>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: the page shown and its rows are what is read
  useEffect(() => {
    if (shown === undefined) return
    let live = true
    void Promise.all([pageWithRows(shown, stop), import("../../../core/stop/markdown.ts")]).then(
      ([html, { pageMarkdown }]) => {
        if (live) setRead({ html, words: pageMarkdown(html) })
      },
      () => undefined,
    )
    return () => {
      live = false
    }
  }, [shown, signalOf(stop)])
  return shown === undefined ? null : read
}

/** The two apart, because other tools stand between them in the row; a document's come as one. */
export type StopToolParts = { copy: ReactNode; share: ReactNode }
export type DrawTools = (parts: StopToolParts) => ReactNode

function PageTools({
  title,
  page,
  stop,
  host,
  live,
  api,
  place,
  draw,
}: {
  title: string
  page: ShownPage
  stop: Proven
  host: ArtifactHostValue
  live: StepLive
  api: Api | undefined
  place: SharePlace
  draw: DrawTools
}) {
  const read = usePageText(page.html, stop)
  const artifact: Artifact | null = host.artifacts.find((each) => each.file === page.file) ?? null
  return draw({
    copy:
      read !== null && read.words !== "" ? (
        <TextCopy
          body={read.words}
          live={live}
          path={page.file}
          page={{ title, html: read.html, width: artifact?.width ?? 1280 }}
        />
      ) : null,
    share: (
      <ArtifactExport
        api={api}
        artifact={artifact}
        title={title}
        html={read?.html ?? null}
        pages={[]}
        currentFile={page.file}
        place={place}
        held={page.held === true}
      />
    ),
  })
}

export function StopTools({
  shown,
  task,
  view,
  title,
  markdown,
  document,
  sections,
  host,
  live,
  api,
  draw,
}: {
  /** Null where the document stands on the screen, also in place of a page that did not open. */
  shown: ShownPage | null
  task: TaskDetail
  view: StageView
  /** The stage's name, for the exported file. */
  title: string
  markdown: string
  document: StepDocument | null
  sections: DocSections | null
  host: ArtifactHostValue
  live: StepLive | undefined
  api: Api | undefined
  draw: DrawTools
}) {
  if (live === undefined) return draw({ copy: null, share: null })
  const name = `${task.title} · ${title}`
  if (shown !== null && view.stop !== null)
    return (
      <PageTools
        key={shown.file}
        title={name}
        page={shown}
        stop={view.stop}
        host={host}
        live={live}
        api={api}
        place={{ task: task.id, step: view.key }}
        draw={draw}
      />
    )
  if (document !== null && document.markdown.trim() !== "")
    return draw({
      copy: null,
      share: (
        <StepTools
          doc={document}
          cut={sections}
          live={live}
          place={{ task: task.id, step: document.step }}
          outline={
            view.body === "list"
              ? undefined
              : documentText(document.markdown, view.stop?.proof ?? [])
          }
        />
      ),
    })
  if (markdown.trim() === "") return draw({ copy: null, share: null })
  const write = live.exportFile
  return draw({
    copy: <TextCopy body={markdown} live={live} />,
    share: (
      <ShareCard
        kind="document"
        title={name}
        write={write}
        prepare={async (format, _scope, signal) => {
          if (!write) throw new Error("Export is available in the App.")
          return workflowExport({
            body: markdown,
            title: name,
            format,
            signal,
            state: live.exportContext?.recordedDecision,
            write,
            loadArtifact: live.loadArtifact,
            loadEvidence: live.loadEvidence,
          })
        }}
      />
    ),
  })
}
