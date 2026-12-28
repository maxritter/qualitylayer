import { ArrowLeftIcon, RotateCcwIcon, SaveIcon } from "lucide-react"
import { useState } from "react"
import { parsePageOutline } from "../../core/factory/page-outline.ts"
import { PAGE_TOPICS } from "../../core/factory/page-topics.ts"
import { Button } from "../components/ui/button.tsx"
import type { FactoryPageFile, PageBlock, PageNotice } from "./factory-pages.ts"
import { SectionList } from "./SectionList.tsx"
import { TopicList } from "./TopicList.tsx"

export function FactoryPageEditor({
  page,
  stageName,
  standard,
  notice,
  blocks,
  onChange,
  onSave,
  onClose,
}: {
  page: FactoryPageFile
  stageName: string
  standard: string
  notice: PageNotice | null
  blocks: readonly PageBlock[]
  onChange: (text: string) => void
  onSave: () => void
  onClose: () => void
}) {
  const { problems: found, intro, sections } = parsePageOutline(page.text, page.surface)
  // Nothing settled yet is where a page starts, not a mistake; it cannot be saved like that either.
  const empty = sections.length === 0 && found.length === 1
  const problems = empty ? [] : found
  const [source, setSource] = useState(problems.length > 0)
  if (!source && /^##[ \t]*$/m.test(page.text))
    problems.push({
      line: page.text.split("\n").findIndex((line) => line.trim() === "##") + 1,
      message: "Give the section a title.",
    })
  const [replaced, setReplaced] = useState<string | null>(null)
  const undo = page.text === standard ? replaced : null
  const dirty = page.text !== page.saved
  return (
    <section
      className="fac-pge"
      data-testid="factory-page-editor"
      aria-label={`${stageName} sections`}
    >
      <div className="fac-yaml-bar">
        <Button size="icon-xs" variant="ghost" aria-label="Back to Blueprint" onClick={onClose}>
          <ArrowLeftIcon aria-hidden="true" />
        </Button>
        <code>{page.file}</code>
        {dirty && !empty && <span className="fac-src-chip">Unsaved</span>}
        <div className="fac-card-end">
          <Button size="xs" variant="ghost" onClick={() => setSource(!source)}>
            {source ? "Edit sections" : "Edit Markdown"}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            title={undo === null ? "Every topic on Auto, no sections of your own" : undefined}
            disabled={page.text === standard && undo === null}
            onClick={() => {
              setReplaced(undo === null ? page.text : null)
              onChange(undo ?? standard)
            }}
          >
            <RotateCcwIcon aria-hidden="true" />
            {undo === null ? "Reset" : "Undo"}
          </Button>
          <Button size="xs" disabled={!dirty || empty || problems.length > 0} onClick={onSave}>
            <SaveIcon aria-hidden="true" />
            Save
          </Button>
        </div>
      </div>
      {source ? (
        <textarea
          className="fac-yaml-textarea"
          aria-label={`Outline of the ${stageName} page`}
          spellCheck={false}
          value={page.text}
          onChange={(event) => onChange(event.target.value)}
        />
      ) : (
        <div className="fac-pge-scroll">
          <div className="fac-pge-content">
            <h2>{stageName} page</h2>
            <p className="fac-note">
              {page.surface === "build"
                ? "The agent includes your sections on the page it draws at the next stop."
                : "The agent draws the page to fit each change. Settle here what it must always or never show."}
            </p>
            {intro && <p className="fac-section-intro">{intro}</p>}
            {PAGE_TOPICS[page.surface].length > 0 && (
              <>
                <TopicList text={page.text} surface={page.surface} onChange={onChange} />
                <h3>Your own sections</h3>
              </>
            )}
            <SectionList page={page} blocks={blocks} onChange={onChange} />
          </div>
        </div>
      )}
      {notice && (
        <div className="fac-error" role="alert" data-testid="factory-page-notice">
          <span>{notice.text}</span>
          {notice.reload && (
            <Button size="xs" variant="outline" onClick={notice.reload}>
              Take the one on disk
            </Button>
          )}
          {notice.keep && (
            <Button size="xs" variant="outline" onClick={notice.keep}>
              Write mine over it
            </Button>
          )}
        </div>
      )}
      {problems.length > 0 && (
        <ul className="fac-diag-list fac-pge-problems" role="alert">
          {problems.map((problem) => (
            <li key={`${problem.line}:${problem.message}`} className="fac-diag-item">
              Line {problem.line}: {problem.message}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
