// factory.yaml beside the drawing or on its own: the text, its checks and saves, and what stands on
// disk when it changed there. The state of a check lives with the page (use-yaml-check.ts), so it
// stays when the person moves between Split and YAML.
import { AlertTriangleIcon, SaveIcon } from "lucide-react"
import { type RefObject, useEffect, useRef } from "react"
import type { FactoryDiagnostic, FactorySpec } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { computeLineDiff, findStageAtLine, findStageLineRange, plural } from "../factory-helpers.ts"
import type { YamlCheck, YamlConflict } from "./use-yaml-check.ts"

type LineRange = ReturnType<typeof findStageLineRange>

export type BlueprintYamlProps = {
  spec: FactorySpec
  selectedStageId: string | null
  /** Split view: the cursor's stage is the selected one. */
  followsCursor: boolean
  onSelectStage: (stageId: string) => void
  content: string
  digest: string | null
  loading: boolean
  readOnly: boolean
  /** The editor holds an unsaved draft of this factory. */
  dirty: boolean
  onChange: (next: string) => void
  onDiscard: (() => void) | undefined
  onOpenDefinition: () => void
  check: YamlCheck
}

function YamlActions({
  dirty,
  loading,
  check,
  onDiscard,
}: Pick<BlueprintYamlProps, "dirty" | "loading" | "check" | "onDiscard">) {
  return (
    <>
      {dirty && onDiscard ? (
        <Button
          size="xs"
          variant="ghost"
          onClick={() => {
            check.forget()
            onDiscard()
          }}
        >
          Discard
        </Button>
      ) : null}
      <Button size="xs" variant="outline" disabled={check.validating} onClick={check.validate}>
        {check.validating ? "Validating…" : "Validate"}
      </Button>
      <Button size="xs" variant="default" disabled={check.saving || loading} onClick={check.save}>
        <SaveIcon size={12} aria-hidden="true" />
        <span>{check.saving ? "Saving…" : "Save"}</span>
      </Button>
    </>
  )
}

function YamlBar(props: BlueprintYamlProps) {
  const { spec, digest, dirty, selectedStageId, readOnly, onOpenDefinition } = props
  return (
    <div className="fac-yaml-bar">
      <code title={digest ? `Digest ${digest.slice(0, 12)}` : undefined}>
        {spec.builtIn ? `${spec.id}/factory.yaml` : `${spec.relDir}/factory.yaml`}
      </code>
      {dirty ? (
        <span className="fac-src-chip" data-tone="warn" data-testid="yaml-unsaved">
          Unsaved
        </span>
      ) : null}
      {selectedStageId ? (
        <span className="fac-src-chip">
          <span>Selected:</span>
          <code>{selectedStageId}</code>
        </span>
      ) : null}
      <div className="fac-card-end">
        <Button size="xs" variant="ghost" onClick={onOpenDefinition}>
          Open in Definition
        </Button>
        {readOnly ? <span className="fac-src-chip">Read-only</span> : <YamlActions {...props} />}
      </div>
    </div>
  )
}

const inRange = (range: LineRange, line: number): boolean =>
  range !== null && line >= range.startLine && line <= range.endLine

function YamlEditor({
  content,
  readOnly,
  range,
  editorRef,
  gutterRef,
  onChange,
  onCursor,
}: Pick<BlueprintYamlProps, "content" | "readOnly" | "onChange"> & {
  range: LineRange
  editorRef: RefObject<HTMLDivElement | null>
  gutterRef: RefObject<HTMLDivElement | null>
  onCursor: (textarea: HTMLTextAreaElement) => void
}) {
  return (
    <div className="fac-yaml-editor" ref={editorRef}>
      <div className="fac-yaml-gutter" aria-hidden="true" ref={gutterRef}>
        {content.split(/\r?\n/).map((text, idx) => {
          const lineNum = idx + 1
          return (
            <span
              key={`ln-${lineNum}-${text.length}`}
              className="fac-yaml-lnum"
              data-active={inRange(range, lineNum) ? "true" : undefined}
            >
              {lineNum}
            </span>
          )
        })}
      </div>
      <textarea
        className="fac-yaml-textarea"
        aria-label="factory.yaml editor"
        spellCheck={false}
        readOnly={readOnly}
        value={content}
        onChange={(e) => onChange(e.target.value)}
        onClick={(e) => onCursor(e.currentTarget)}
        onKeyUp={(e) => onCursor(e.currentTarget)}
      />
    </div>
  )
}

function Diagnostics({ diagnostics }: { diagnostics: readonly FactoryDiagnostic[] }) {
  if (diagnostics.length === 0) return null
  return (
    <div style={{ padding: "8px 12px", borderTop: "1px solid var(--ql-line)" }}>
      <ul className="fac-diag-list">
        {diagnostics.map((d) => (
          <li
            key={`${d.code}-${d.file}-${d.line ?? 0}-${d.message}`}
            className="fac-diag-item"
            data-severity={d.severity}
          >
            <AlertTriangleIcon size={14} aria-hidden="true" />
            <span>
              <code>
                {d.file}
                {d.line ? `:${d.line}` : ""}
              </code>{" "}
              — {d.message}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}

const DIFF_SIGNS = { add: "+ ", del: "- ", same: "  " } as const

function ConflictDiff({ conflict, content }: { conflict: YamlConflict; content: string }) {
  const diff = computeLineDiff(conflict.diskContent, content).slice(0, 60)
  return (
    <div>
      <div className="fac-note" style={{ marginBottom: 4 }}>
        <code>{conflict.relPath}</code> on disk, and what your editor changes:
      </div>
      <pre className="fac-diff-pre">
        {diff.map((row, idx) => {
          const key = `${conflict.relPath}-${row.kind}-${idx}-${row.line.slice(0, 12)}`
          return (
            <span key={key} className="fac-diff-line" data-kind={row.kind}>
              {DIFF_SIGNS[row.kind]}
              {row.line}
            </span>
          )
        })}
      </pre>
    </div>
  )
}

function Conflicts({ check, content }: Pick<BlueprintYamlProps, "check" | "content">) {
  const { conflicts, reload } = check
  if (!conflicts || conflicts.length === 0) return null
  return (
    <div className="fac-conflict-box" role="alert" data-testid="factory-yaml-conflict">
      <div className="fac-conflict-head">
        <AlertTriangleIcon size={14} aria-hidden="true" />
        <span>{plural(conflicts.length, "file")} changed on disk since you opened it</span>
        <Button size="xs" variant="outline" style={{ marginLeft: "auto" }} onClick={reload}>
          Load disk version
        </Button>
      </div>
      {conflicts.map((conflict) => (
        <ConflictDiff key={conflict.relPath} conflict={conflict} content={content} />
      ))}
    </div>
  )
}

/** Selecting a stage scrolls the editor viewport (gutter and text together) to its YAML (P1-20). */
function useScrollToStage(selectedStageId: string | null, rangeStart: number | null) {
  const editorRef = useRef<HTMLDivElement | null>(null)
  const gutterRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!selectedStageId || rangeStart === null) return
    const editor = editorRef.current
    const gutter = gutterRef.current
    if (!editor || !gutter) return
    const target = gutter.children[Math.max(0, rangeStart - 3)] as HTMLElement | undefined
    const top = target ? target.offsetTop - gutter.offsetTop : 0
    if (typeof editor.scrollTo === "function") editor.scrollTo({ top, behavior: "auto" })
    else editor.scrollTop = top
  }, [rangeStart, selectedStageId])

  return { editorRef, gutterRef }
}

export function BlueprintYaml(props: BlueprintYamlProps) {
  const { spec, selectedStageId, content, loading, check } = props
  const range = selectedStageId ? findStageLineRange(content, selectedStageId, spec) : null
  const { editorRef, gutterRef } = useScrollToStage(selectedStageId, range?.startLine ?? null)

  function selectStageAtCursor({ value, selectionStart }: HTMLTextAreaElement) {
    if (!props.followsCursor) return
    const lineNum = value.slice(0, selectionStart).split("\n").length
    const hit = findStageAtLine(content, lineNum, spec)
    if (hit && hit !== selectedStageId) props.onSelectStage(hit)
  }

  return (
    <div className="fac-yaml-pane" data-testid="factory-yaml-pane">
      <YamlBar {...props} />
      {loading ? (
        <div className="fac-empty">Loading factory.yaml…</div>
      ) : (
        <YamlEditor
          content={content}
          readOnly={props.readOnly}
          range={range}
          editorRef={editorRef}
          gutterRef={gutterRef}
          onChange={props.onChange}
          onCursor={selectStageAtCursor}
        />
      )}
      {check.message ? (
        <div className="fac-yaml-bar" role="status" data-testid="yaml-check-result">
          <span>{check.message}</span>
        </div>
      ) : null}
      <Diagnostics diagnostics={check.diagnostics} />
      <Conflicts check={check} content={content} />
    </div>
  )
}
