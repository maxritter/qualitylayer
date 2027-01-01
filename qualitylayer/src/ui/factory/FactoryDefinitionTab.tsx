// Definition tab: 2-pane `my-factory/` + `.qualitylayer/components/` explorer.
// Supports Copy to project (`ql/standard`), Eject (`extends`), Reveal in Blueprint,
// and example-data live preview (Light & Dark) using injected WS4 `renderPreview`.
import {
  BlocksIcon,
  BotIcon,
  CheckIcon,
  CopyIcon,
  LockIcon,
  type LucideIcon,
  WorkflowIcon,
} from "lucide-react"
import { type ReactElement, useState } from "react"
import type {
  ComponentBrowserApi,
  ComponentDescriptor,
  ComponentScope,
  ComponentSectionView,
  FactorySpec,
} from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import { FactoryComponentView, type PreviewTheme } from "./FactoryComponentView.tsx"
import { stageIdForFile } from "./factory-helpers.ts"
import { definitionFileIcon } from "./factory-icons.ts"

export type FactoryDefinitionTabProps = {
  scope: ComponentScope
  spec: FactorySpec
  files: readonly string[]
  selectedFile: string
  fileContent: string
  fileLoading: boolean
  /** The person's own text of this file, until it is saved. */
  edited: string | undefined
  saving: boolean
  /** Null takes the text back. */
  onEdit: (text: string | null) => void
  onSave: () => Promise<void>
  components: readonly ComponentDescriptor[]
  componentsApi: ComponentBrowserApi
  renderComponent?: (section: ComponentSectionView) => ReactElement | null
  onSelectFile: (relPath: string) => void
  onRevealInBlueprint: (stageId: string) => void
  onCopyOrEject: (mode: "copy" | "eject") => Promise<void>
  onNewComponent: () => void
  onAsk: () => void
}

const directoryOf = (spec: FactorySpec): string =>
  spec.builtIn ? spec.id : (spec.relDir ?? spec.name)

function TreeItem({
  Icon,
  label,
  title,
  current,
  onOpen,
}: {
  Icon: LucideIcon
  label: string
  title: string
  current: boolean
  onOpen: () => void
}) {
  return (
    <button
      type="button"
      className="fac-def-item"
      aria-current={current ? "true" : undefined}
      onClick={onOpen}
    >
      <Icon size={13} aria-hidden="true" />
      <span title={title}>{label}</span>
    </button>
  )
}

function EmptyGroup({ children }: { children: string }) {
  return (
    <span className="fac-note" style={{ padding: "4px 8px" }}>
      {children}
    </span>
  )
}

type FileTreeProps = Pick<
  FactoryDefinitionTabProps,
  "spec" | "files" | "selectedFile" | "components" | "onSelectFile" | "onNewComponent"
> & {
  /** The component picked instead of a file. */
  selectedCompRef: string | null
  onSelectComponent: (ref: string) => void
}

function FileTree({
  spec,
  files,
  selectedFile,
  components,
  selectedCompRef,
  onSelectFile,
  onSelectComponent,
  onNewComponent,
}: FileTreeProps) {
  const localComponents = components.filter((c) => c.origin === "local")
  return (
    <nav className="fac-def-tree" aria-label="Factory and component files">
      <div className="fac-def-group">{directoryOf(spec)}/</div>
      {files.length === 0 ? <EmptyGroup>No files loaded.</EmptyGroup> : null}
      {files.map((relPath) => (
        <TreeItem
          key={relPath}
          Icon={definitionFileIcon(relPath)}
          label={relPath}
          title={relPath}
          current={selectedCompRef === null && selectedFile === relPath}
          onOpen={() => onSelectFile(relPath)}
        />
      ))}

      <div className="fac-def-group" style={{ marginTop: 14 }}>
        .qualitylayer/components/
      </div>
      {localComponents.length === 0 ? <EmptyGroup>None yet.</EmptyGroup> : null}
      {localComponents.map((comp) => (
        <TreeItem
          key={comp.ref}
          Icon={BlocksIcon}
          label={comp.name}
          title={comp.ref}
          current={selectedCompRef === comp.ref}
          onOpen={() => onSelectComponent(comp.ref)}
        />
      ))}

      <div
        style={{
          marginTop: "auto",
          padding: "10px 6px 4px",
          borderTop: "1px solid var(--ql-line)",
          display: "grid",
          gap: 6,
        }}
      >
        <span className="fac-note" style={{ fontSize: 11.5 }}>
          Built-in <code>ql/*</code> blocks come from open-source <code>factory/</code>.
        </span>
        <Button size="xs" variant="outline" onClick={onNewComponent}>
          <BlocksIcon size={12} aria-hidden="true" />
          <span>New component</span>
        </Button>
      </div>
    </nav>
  )
}

function EjectButton({ onEject }: { onEject: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  return (
    <Button
      size="xs"
      variant="outline"
      disabled={busy}
      onClick={async () => {
        setBusy(true)
        try {
          await onEject()
        } finally {
          setBusy(false)
        }
      }}
    >
      <CopyIcon size={12} aria-hidden="true" />
      <span>{busy ? "Ejecting…" : "Eject"}</span>
    </Button>
  )
}

type FileViewProps = Pick<
  FactoryDefinitionTabProps,
  | "spec"
  | "selectedFile"
  | "fileContent"
  | "fileLoading"
  | "edited"
  | "saving"
  | "onEdit"
  | "onSave"
  | "onRevealInBlueprint"
  | "onCopyOrEject"
  | "onAsk"
>

function FileView({
  spec,
  selectedFile,
  fileContent,
  fileLoading,
  edited,
  saving,
  onEdit,
  onSave,
  onRevealInBlueprint,
  onCopyOrEject,
  onAsk,
}: FileViewProps) {
  const revealTarget = stageIdForFile(spec, selectedFile)
  // factory.yaml has its own editor, which checks it, beside the drawing.
  const editable = !spec.builtIn && selectedFile !== "factory.yaml"
  return (
    <>
      <div className="fac-yaml-bar">
        <code>
          {directoryOf(spec)}/{selectedFile}
        </code>
        {spec.builtIn ? (
          <span className="fac-src-chip">
            <LockIcon size={11} aria-hidden="true" />
            <span>Read-only</span>
          </span>
        ) : null}
        <div className="fac-card-end">
          {revealTarget ? (
            <Button size="xs" variant="ghost" onClick={() => onRevealInBlueprint(revealTarget)}>
              <WorkflowIcon size={13} aria-hidden="true" />
              <span>Reveal in Blueprint</span>
            </Button>
          ) : null}
          {spec.extendsRef && !spec.builtIn ? (
            <EjectButton onEject={() => onCopyOrEject("eject")} />
          ) : null}
          <Button size="xs" variant="outline" onClick={onAsk}>
            <BotIcon size={12} aria-hidden="true" />
            <span>{spec.builtIn ? "Adapt with agent" : "Refine with agent"}</span>
          </Button>
          {edited === undefined ? null : (
            <>
              <Button size="xs" variant="outline" disabled={saving} onClick={() => onEdit(null)}>
                Discard
              </Button>
              <Button size="xs" disabled={saving} onClick={() => void onSave()}>
                <CheckIcon size={13} aria-hidden="true" />
                <span>{saving ? "Saving…" : "Save"}</span>
              </Button>
            </>
          )}
        </div>
      </div>

      {fileLoading ? (
        <div className="fac-empty">Loading {selectedFile}…</div>
      ) : (
        // A text field is natively focusable, so keyboard users scroll and select a read-only file too.
        <textarea
          className="fac-def-code"
          aria-label={selectedFile}
          tabIndex={0}
          readOnly={!editable || saving}
          spellCheck={false}
          value={edited ?? (fileContent || (editable ? "" : "(empty file)"))}
          onChange={(event) => onEdit(event.target.value)}
        />
      )}
    </>
  )
}

export function FactoryDefinitionTab({
  scope,
  components,
  componentsApi,
  renderComponent,
  onSelectFile,
  onNewComponent,
  ...file
}: FactoryDefinitionTabProps): ReactElement {
  const [selectedCompRef, setSelectedCompRef] = useState<string | null>(null)
  const [previewTheme, setPreviewTheme] = useState<PreviewTheme>({ shown: "light", picked: false })
  const selectedComponent = selectedCompRef
    ? (components.find((c) => c.ref === selectedCompRef) ?? null)
    : null

  return (
    <div className="fac-def-explorer" data-testid="factory-definition-tab">
      <FileTree
        spec={file.spec}
        files={file.files}
        selectedFile={file.selectedFile}
        components={components}
        selectedCompRef={selectedCompRef}
        onSelectFile={(relPath) => {
          setSelectedCompRef(null)
          onSelectFile(relPath)
        }}
        onSelectComponent={setSelectedCompRef}
        onNewComponent={onNewComponent}
      />
      <div className="fac-def-main">
        {selectedComponent ? (
          <FactoryComponentView
            component={selectedComponent}
            scope={scope}
            componentsApi={componentsApi}
            renderComponent={renderComponent}
            theme={previewTheme}
            onTheme={setPreviewTheme}
          />
        ) : (
          <FileView {...file} />
        )}
      </div>
    </div>
  )
}
