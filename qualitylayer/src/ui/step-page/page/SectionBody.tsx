// One section of a factory's page in its format. The format draws what fits it; whatever else the
// agent wrote (a sentence, a diagram, an artifact) follows as the document draws it.

import { Fragment, type ReactNode } from "react"
import type { PageFormat } from "../../../core/factory/page-formats.ts"
import { InlineMarkdown } from "../../reader/DocReader.tsx"
import { KeyRows } from "../../steps/plan/Approach.tsx"
import { DiagramTabs, InterfaceTabs } from "../../steps/plan/Pictures.tsx"
import { cutItems, diagramsOf, interfaceOf } from "../../steps/plan/plan-model.ts"
import { CommentBlock, DocMarkdown } from "../DocMarkdown.tsx"
import { LeadBullets } from "../kit/LeadBullets.tsx"
import { NumberedRows } from "../kit/NumberedRows.tsx"
import type { StepLive } from "../live.ts"
import { artifactsOf, type Mode, type StepState } from "../state.ts"
import { Diff, FileList, type OpenFile, Snippet } from "./Code.tsx"
import { Numbers, Timeline } from "./Figures.tsx"
import {
  checksOf,
  codeOf,
  columnsOf,
  type Fitted,
  factsOf,
  filesOf,
  listOf,
  picturesOf,
  piecesOf,
  stepOf,
} from "./formats.ts"
import { ListColumns } from "./ListColumns.tsx"
import { Callout, Checklist } from "./Marked.tsx"
import { Cards, Options, PieceTabs } from "./Pieces.tsx"
import { BeforeAfter, Gallery } from "./Shots.tsx"

type Where = { state: StepState; mode: Mode; live: StepLive | undefined }

function Artifacts({ markdown, where }: { markdown: string; where: Where }) {
  const items = interfaceOf(markdown, (name) => artifactsOf(where.state)[name]?.title).filter(
    (item) => item.artifact !== null,
  )
  return items.length === 0 ? null : <InterfaceTabs items={items} {...where} />
}

/** The section without the diagrams, or the artifacts, that are drawn as tabs with their captions. */
const besideDiagrams = (markdown: string) =>
  cutItems(markdown, ({ fence }) => fence?.lang === "mermaid").rest
const besideArtifacts = (markdown: string) =>
  cutItems(markdown, ({ artifact }) => artifact !== undefined).rest
const hasArtifact = (markdown: string) => /<!--\s*ql:artifact\b/.test(markdown)

/** Formats whose pieces draw their own artifacts and take their own comments. */
const WHOLE: ReadonlySet<PageFormat> = new Set([
  "note",
  "warning",
  "tabs",
  "cards",
  "options",
  "artifact",
])

/** What the format drew, and the Markdown it leaves for the document's own drawing. */
type Drawn = { drawn: ReactNode; rest: string }

type Asked = { title: string; markdown: string; where: Where; openFile: OpenFile | undefined }

const bodyLeft = (markdown: string) => markdown.replace(/^## .*\n?/, "")
const asWritten = ({ markdown }: Asked): Drawn => ({ drawn: null, rest: bodyLeft(markdown) })

/** A format's own drawing of the items that fit it; without one the section stays as written. */
function fitted<T>({ items, rest }: Fitted<T>, draw: (items: readonly T[]) => ReactNode): Drawn {
  return { drawn: items.length === 0 ? null : draw(items), rest }
}

/** A piece's Markdown, as a text section draws it. */
const drawPiece = (where: Where) => (markdown: string) => (
  <SectionBody format="text" title="" markdown={markdown} {...where} />
)

const each = <T,>(items: readonly T[], draw: (item: T) => ReactNode) =>
  // biome-ignore lint/suspicious/noArrayIndexKey: a section's fences in order
  items.map((item, at) => <Fragment key={at}>{draw(item)}</Fragment>)

const callout =
  (tone: "note" | "warning") =>
  ({ markdown, where }: Asked): Drawn => ({
    drawn: <Callout tone={tone}>{drawPiece(where)(bodyLeft(markdown))}</Callout>,
    rest: "",
  })

const drawFormat: Record<PageFormat, (asked: Asked) => Drawn> = {
  text: asWritten,
  table: asWritten,
  note: callout("note"),
  warning: callout("warning"),
  bullets: ({ markdown }) =>
    fitted(listOf(markdown, false), (items) => (
      <LeadBullets items={items.map((text) => ({ text }))} />
    )),
  steps: ({ markdown }) =>
    fitted(listOf(markdown, true), (items) => (
      <NumberedRows
        rows={items.map((item, at) => {
          const { title, body } = stepOf(item)
          return {
            key: `${at}:${title}`,
            n: at + 1,
            title: <InlineMarkdown text={title} />,
            ...(body === "" ? {} : { body: <InlineMarkdown text={body} /> }),
          }
        })}
      />
    )),
  checklist: ({ markdown }) => fitted(checksOf(markdown), (items) => <Checklist items={items} />),
  columns: ({ markdown }) =>
    fitted(columnsOf(markdown), (items) => <ListColumns columns={items} />),
  facts: ({ markdown }) => fitted(factsOf(markdown), (items) => <KeyRows rows={[...items]} />),
  numbers: ({ markdown }) => fitted(factsOf(markdown), (items) => <Numbers items={items} />),
  timeline: ({ markdown }) => fitted(factsOf(markdown), (items) => <Timeline items={items} />),
  cards: ({ markdown, where }) =>
    fitted(piecesOf(markdown), (items) => (
      <Cards pieces={items} live={where.live} draw={drawPiece(where)} />
    )),
  options: ({ markdown, where }) =>
    fitted(piecesOf(markdown), (items) => <Options pieces={items} draw={drawPiece(where)} />),
  tabs: ({ title, markdown, where }) =>
    fitted(piecesOf(markdown), (items) => (
      <PieceTabs title={title} pieces={items} draw={drawPiece(where)} />
    )),
  pictures: ({ title, markdown, where }) =>
    fitted(picturesOf(markdown), (items) => (
      <Gallery title={title} pictures={items} live={where.live} />
    )),
  compare: ({ title, markdown, where }) => {
    const found = picturesOf(markdown)
    const [before, after, ...more] = found.items
    return before === undefined || after === undefined || more.length > 0
      ? fitted(found, (items) => <Gallery title={title} pictures={items} live={where.live} />)
      : {
          drawn: <BeforeAfter title={title} before={before} after={after} live={where.live} />,
          rest: found.rest,
        }
  },
  snippet: ({ markdown }) =>
    fitted(codeOf(markdown), (items) => each(items, (code) => <Snippet code={code} />)),
  diff: ({ markdown }) =>
    fitted(codeOf(markdown), (items) => each(items, (code) => <Diff code={code} />)),
  files: ({ markdown, openFile }) =>
    fitted(filesOf(markdown), (items) => <FileList files={items} openFile={openFile} />),
  diagram: ({ markdown, where }) =>
    fitted({ items: diagramsOf(markdown), rest: besideDiagrams(markdown) }, (items) => (
      <DiagramTabs items={items} {...where} />
    )),
  artifact: ({ markdown, where }) => ({
    drawn: <Artifacts markdown={markdown} where={where} />,
    rest: besideArtifacts(markdown),
  }),
}

export function SectionBody({
  format,
  title,
  markdown,
  openFile,
  ...where
}: { format: PageFormat; title: string; markdown: string; openFile?: OpenFile } & Where) {
  const whole = WHOLE.has(format)
  const beside = !whole && hasArtifact(markdown) ? besideArtifacts(markdown) : markdown
  const { drawn, rest } = drawFormat[format]({ title, markdown: beside, where, openFile })
  // An artifact in a section of another format is drawn live here too.
  const left = whole ? rest : markdown
  const words = (whole && hasArtifact(rest) ? besideArtifacts(rest) : rest)
    .replace(/<!--\s*\/?ql:[^>]*-->\n?/g, "")
    .trim()
  return (
    <>
      {drawn === null || whole ? (
        drawn
      ) : (
        <CommentBlock raw={bodyLeft(markdown)} live={where.live}>
          {drawn}
        </CommentBlock>
      )}
      {words === "" ? null : (
        <div className="pl-plain pg-prose">
          <DocMarkdown markdown={words} state={where.state} first={false} live={where.live} bare />
        </div>
      )}
      {hasArtifact(left) ? <Artifacts markdown={left} where={where} /> : null}
    </>
  )
}
