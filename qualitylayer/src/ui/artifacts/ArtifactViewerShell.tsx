import { type ReactNode, useEffect, useState } from "react"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useTerminalLayout } from "../agent-window/layout.tsx"
import { ArtifactBar } from "../artifact/ArtifactBar.tsx"
import { Resizer } from "../Resizer.tsx"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import type { ArtifactRouteProps } from "./ArtifactRoute.tsx"

/** The bar while the artifact is on its way, or was not found: its project, its name and the way back. */
export function ArtifactOpeningBar({
  host,
  name,
  facts,
  onBack,
}: {
  host: HTMLElement | null
  name: string
  facts: ProjectFacts
  onBack(): void
}) {
  if (!host) return null
  const back = { label: "Artifacts", onClick: onBack }
  return <ArtifactBar title={name} project={facts} back={back} tools={null} host={host} />
}

export function useArtifactSide(identity: string, fullScreen: boolean) {
  const [opened, setOpened] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState(0)
  useEffect(() => setOpened((current) => (current === identity ? current : null)), [identity])
  const show = (on: boolean) => {
    if (on) setFocusKey((n) => n + 1)
    setOpened(on ? identity : null)
  }
  return { open: !fullScreen && opened === identity, show, focusKey }
}

export function ArtifactViewerShell({
  props,
  open,
  show,
  toolbar,
  sidebar,
  children,
}: {
  props: ArtifactRouteProps
  open: boolean
  show(on: boolean): void
  toolbar(host: HTMLDivElement | null): void
  sidebar: ReactNode
  children: ReactNode
}) {
  const layout = useTerminalLayout()
  return (
    <>
      <div className="ds-viewer-layout flex min-h-0 min-w-0 flex-1 flex-col">
        <div ref={toolbar} className="ds-toolbar-host" />
        <div
          className="ds-shell grid min-h-0 flex-1 transition-[grid-template-columns] duration-200 ease-ql"
          style={{
            gridTemplateColumns:
              open && !props.compact
                ? `minmax(0,1fr) ${layout?.rightActive ? layout.width : props.railSize.width}px`
                : "minmax(0,1fr) 0px",
            transitionProperty: props.resizing ? "none" : undefined,
          }}
          data-testid="artifact-shell"
          data-side={open ? "open" : "closed"}
        >
          <div className="relative flex min-h-0 min-w-0 flex-col">{children}</div>
          <div
            className={`relative flex min-h-0 min-w-0 [&>aside]:flex-1 ${open ? "" : "overflow-hidden"}`}
          >
            {open && !props.compact && !layout?.rightActive ? (
              <Resizer
                side="left"
                label="Resize the sidebar"
                width={props.railSize.width}
                min={props.railSize.min}
                max={props.railSize.max}
                onResize={props.railSize.setWidth}
                onReset={props.railSize.reset}
                onDragging={props.onResizing}
                onCollapse={() => show(false)}
              />
            ) : null}
            {!props.compact ? sidebar : null}
          </div>
        </div>
      </div>
      {props.compact ? (
        <Dialog open={open} onOpenChange={show}>
          <DialogContent
            className="top-0 right-0 left-auto flex h-full w-[min(100%,400px)] max-w-none translate-x-0 translate-y-0 flex-col gap-0 overflow-hidden rounded-none p-0 sm:max-w-none [&>aside]:flex-1"
            showCloseButton={false}
          >
            <DialogTitle className="sr-only">Artifact sidebar</DialogTitle>
            <DialogDescription className="sr-only">
              Conversation, Terminal and Files for this artifact.
            </DialogDescription>
            {sidebar}
          </DialogContent>
        </Dialog>
      ) : null}
    </>
  )
}
