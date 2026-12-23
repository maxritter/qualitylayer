import { EyeIcon } from "lucide-react"
import { useContext } from "react"
import { stopSections } from "../../core/factory/page-schema.ts"
import { stopOf } from "../../core/stop/names.ts"
import type { FactorySpec, FactoryStageDef } from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx"
import { PageList } from "./FactoryPageSections.tsx"
import { type FactoryPages, FactoryPagesContext } from "./factory-pages.ts"

function withPages(spec: FactorySpec, pages: FactoryPages | null) {
  const stages = { ...spec.blueprint.stages }
  for (const stage of Object.values(stages)) {
    const file = pages?.page(stage.id)
    if (file && file.from !== "standard" && file.saved !== null)
      stages[stage.id] = { ...stage, page: { file: file.file, from: file.from, text: file.saved } }
  }
  return { ...spec, blueprint: { ...spec.blueprint, stages } }
}

export function FactoryStagePreviewModal({
  stage,
  spec,
  onClose,
}: {
  stage: FactoryStageDef
  spec?: FactorySpec
  onClose: () => void
}) {
  const pages = useContext(FactoryPagesContext)
  const stop = stopOf(stage)
  const pinnedSpec = spec && withPages(spec, pages)
  const page = stop && stopSections(pinnedSpec?.blueprint.stages[stage.id] ?? stage, { pinnedSpec })
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        className="fac-sheet sm:max-w-[600px]"
        data-testid="factory-stage-preview-modal"
      >
        <DialogHeader>
          <DialogTitle className="fac-dlg-title">
            <EyeIcon size={16} />
            {stage.displayName}
          </DialogTitle>
          <DialogDescription>
            {stop
              ? stop.prompt
                  .replace(/each Done means point/gi, "each agreed result")
                  .replace(/Done means/g, "How we prove it") || "Review this stage’s page."
              : "A live list shows what the agents are working on."}
          </DialogDescription>
        </DialogHeader>
        {page && (
          <div className="fac-dlg-body" data-testid="stage-outline">
            {page.intro && <p>{page.intro}</p>}
            {page.sections.length ? (
              <PageList
                sections={page.sections}
                surface={stage.surface === "plan" ? "plan" : "verify"}
              />
            ) : (
              <p className="fac-note">The agent chooses the sections.</p>
            )}
          </div>
        )}
        <div className="fac-sheet-go">
          <Button size="sm" variant="outline" onClick={onClose}>
            Done
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
