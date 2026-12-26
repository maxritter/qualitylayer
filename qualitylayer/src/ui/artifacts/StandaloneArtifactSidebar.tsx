import { FilesIcon, XIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import { TerminalResizer } from "../agent-window/TerminalResizer.tsx"
import { openTabForKey } from "../kit/tab-keys.ts"

export function StandaloneArtifactSidebar({
  title,
  open,
  sheet,
  focusKey,
  onClose,
  agent,
  children,
}: {
  title: string
  open: boolean
  sheet: boolean
  focusKey: number
  onClose(): void
  agent?: ReactNode
  children: ReactNode
}) {
  const layout = useTerminalLayout()
  const side = useRef<HTMLElement>(null)
  const native = layout?.rightActive === true
  const files = !native || layout.panel !== "terminal"
  useEffect(() => {
    if (open && focusKey > 0 && !side.current?.contains(document.activeElement))
      side.current?.focus({ preventScroll: true })
  }, [open, focusKey])
  return (
    <>
      {open && native && layout.sidebarTabId ? (
        <TerminalResizer sidebar onCollapse={onClose} />
      ) : null}
      <aside
        ref={side}
        tabIndex={-1}
        className="rs-side ds-side"
        aria-label={`${title}: Conversation, Terminal and Files`}
        data-testid="artifact-side"
        data-tab={files ? "files" : "terminal"}
        data-task-agent={native ? "true" : undefined}
        inert={!open}
      >
        <div className="rs-top">
          <div className="rs-seg rs-view-tabs" role="tablist" aria-label="Artifact views">
            <span className="rs-agent-view-tabs" ref={open ? layout?.views : undefined} />
            <button
              type="button"
              role="tab"
              id="artifact-tab-files"
              aria-controls="artifact-sidebar-panel"
              aria-selected={files}
              tabIndex={files ? 0 : -1}
              onClick={() => layout?.setPanel("files")}
              onKeyDown={openTabForKey}
            >
              <FilesIcon className="tab-ic" aria-hidden="true" />
              <span className="rs-tab-label">Files</span>
            </button>
          </div>
          {!files ? <span ref={open ? layout?.controls : undefined} /> : null}
          {sheet ? (
            <button
              type="button"
              className="rs-ib"
              aria-label="Close the sidebar"
              onClick={onClose}
            >
              <XIcon className="size-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>
        <div
          className="rs-body"
          ref={open ? layout?.sidebarBody : undefined}
          id="artifact-sidebar-panel"
          role="tabpanel"
          aria-labelledby={files ? "artifact-tab-files" : layout?.sidebarTabId}
          data-terminal-tab="artifact-tab-terminal"
          aria-hidden={!files && native ? true : undefined}
        >
          <div className="rs-preserved-panel" hidden={!files}>
            {children}
          </div>
          {agent}
        </div>
      </aside>
    </>
  )
}
