// Copy a factory into a repository, or eject an overlay to a full copy (P1-16).
// Nothing is written until the person confirms a name, a destination and what the copy keeps.
// The server builds and validates the files and refuses to overwrite an existing folder.
import { CopyIcon, LayersIcon } from "lucide-react"
import { type ReactElement, useState } from "react"
import { type FactoryBrowserApi, STANDARD_FACTORY_ID } from "../../factory-contracts.ts"
import { Button } from "../components/ui/button.tsx"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx"
import { FactoryAlert } from "./FactoryAlert.tsx"
import { blueprintName } from "./FactoryCards.tsx"
import { FactoryRepoSelect } from "./FactoryRepoSelect.tsx"
import { errorWords } from "./factory-format.ts"
import { FactoryTarget, isNameTaken, NAME_TAKEN, useTakenNames } from "./factory-target.tsx"

export type CopyRequest = {
  mode: "copy" | "eject"
  /** Source factory: a built-in (`ql/…`) or a repository factory. */
  factoryId: string
  factoryName: string
  /** The repository a repository factory lives in; built-ins may go to any repository. */
  sourceProjectId?: string
  extendsRef?: string
  /** The copy is the first step of a change by asking: its agent opens once it is there. */
  ask?: { seed?: string }
}

export const FACTORY_NAME = /^[a-z][a-z0-9-]{0,62}$/

export function suggestedName(request: CopyRequest): string {
  const base = blueprintName(request.factoryId).replace(/^local\//, "")
  if (request.mode === "eject") return `${base}-full`
  return request.factoryId === STANDARD_FACTORY_ID ? "my-standard" : `${base}-copy`
}

export function nameProblem(name: string, taken: ReadonlySet<string>): string | null {
  if (!FACTORY_NAME.test(name)) return "Use lowercase letters, digits and dashes"
  if (taken.has(name)) return "Already exists · choose another name"
  return null
}

/** What the copy keeps of its source, before anything is written. */
function keepsWords({ mode, factoryId, extendsRef }: CopyRequest): string {
  if (mode === "eject")
    return `A full copy: it stops following ${extendsRef ?? "its base"} and keeps today's values.`
  if (factoryId === STANDARD_FACTORY_ID)
    return "A full copy with your current defaults, for you to change. Later updates to Standard do not reach it."
  return "A full copy of every stage, prompt and check, for you to change."
}

function confirmWords({ ask, mode }: CopyRequest): string {
  if (ask) return "Copy and continue"
  return mode === "eject" ? "Eject to full copy" : "Create copy"
}

function CopyTitle({ request: { mode, factoryName } }: { request: CopyRequest }) {
  const [Icon, words] =
    mode === "eject"
      ? ([LayersIcon, `Eject ${factoryName}`] as const)
      : ([CopyIcon, `Copy ${factoryName} to a repository`] as const)
  return (
    <DialogTitle className="fac-dlg-title">
      <Icon size={16} />
      {words}
    </DialogTitle>
  )
}

export function FactoryCopyDialog({
  request,
  projects,
  api,
  onClose,
  onDone,
}: {
  request: CopyRequest
  projects: ReadonlyArray<{ id: string; name: string; checkoutId?: string }>
  api: FactoryBrowserApi
  onClose: () => void
  onDone: (projectId: string, factoryId: string) => void
}): ReactElement {
  const fixedProject = request.sourceProjectId
  const [projectId, setProjectId] = useState(fixedProject ?? projects[0]?.id ?? "")
  const [name, setName] = useState(suggestedName(request))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const project = projects.find((p) => p.id === projectId)
  const { taken, checking, markTaken } = useTakenNames(api, projectId, project?.checkoutId)
  const problem = nameProblem(name, taken)
  const blocked = Boolean(problem) || checking || busy || !projectId

  async function confirm() {
    if (problem || !projectId) return
    setBusy(true)
    setError(null)
    try {
      const res = await api.copyOrEjectToProject(
        { projectId, checkoutId: project?.checkoutId ?? "", factoryId: request.factoryId },
        name,
        request.mode,
      )
      onDone(projectId, res.factoryId)
    } catch (err) {
      if (isNameTaken(err)) {
        markTaken(name)
        setError(NAME_TAKEN)
      } else {
        setError(errorWords(err, "Could not copy the factory."))
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className="fac-dlg sm:max-w-[520px]" data-testid="factory-copy-dialog">
        <DialogHeader>
          <CopyTitle request={request} />
          <DialogDescription>{keepsWords(request)}</DialogDescription>
        </DialogHeader>
        <div className="fac-dlg-body">
          <FactoryRepoSelect
            projects={projects}
            value={projectId}
            disabled={Boolean(fixedProject) || busy}
            onChange={setProjectId}
          />
          <label className="fac-fld">
            <span>Name</span>
            <input
              className="fac-input"
              value={name}
              spellCheck={false}
              autoComplete="off"
              disabled={busy}
              onChange={(e) => {
                setName(e.target.value)
                setError(null)
              }}
            />
          </label>
          <FactoryTarget
            name={name}
            checking={checking}
            problem={problem}
            testId="factory-copy-target"
          />
          <p className="fac-note">
            {request.ask ? "Your agent then changes the copy. " : ""}
            Written in {project?.name ?? "the repository"} only after you confirm. Teammates get it
            once you commit it.
          </p>
          <FactoryAlert message={error} />
        </div>
        <DialogFooter>
          <Button variant="outline" size="sm" onClick={onClose}>
            Cancel
          </Button>
          <Button size="sm" disabled={blocked} onClick={() => void confirm()}>
            <CopyIcon size={13} aria-hidden="true" />
            <span>{busy ? "Writing…" : confirmWords(request)}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
