// New factory (Section C): repository → name → the exact folder it writes, with a collision check,
// then one of three starts (FactoryStarts.tsx). use-new-factory.ts checks and writes it.
import { CheckIcon, PlusIcon, ShieldCheckIcon } from "lucide-react"
import { type ReactElement, useRef } from "react"
import { Button } from "../components/ui/button.tsx"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../components/ui/dialog.tsx"
import { FactoryAlert } from "./FactoryAlert.tsx"
import { FactoryRepoSelect } from "./FactoryRepoSelect.tsx"
import { AgentStart, BuiltinStart, StartChoice } from "./FactoryStarts.tsx"
import { FactoryTarget } from "./factory-target.tsx"
import { analyzePrompt, resetNewFactoryForm } from "./new-factory-form.ts"
import { type NewFactoryProps, useNewFactory } from "./use-new-factory.ts"

type NewFactory = ReturnType<typeof useNewFactory>

/** The next step of the chosen start; an agent's draft is started by copying its prompt. */
function PrimaryAction({ factory }: { factory: NewFactory }) {
  const { form, project, busy, checking, problem, receipt, create, validate } = factory
  const blocked = Boolean(problem) || checking || !form.projectId || busy !== null
  if (form.path === "analyze") return null
  if (form.path === "template" && !receipt?.valid)
    return (
      <Button size="sm" disabled={blocked} onClick={() => void validate()}>
        <ShieldCheckIcon size={13} aria-hidden="true" />
        <span>{busy === "validate" ? "Validating…" : "Validate"}</span>
      </Button>
    )
  const words = form.path === "copy" ? "Create copy" : `Save to ${project?.name ?? "repository"}`
  return (
    <Button size="sm" className="fac-save-to" disabled={blocked} onClick={() => void create()}>
      <CheckIcon size={13} aria-hidden="true" />
      <span title={words}>{busy === "create" ? "Writing…" : words}</span>
    </Button>
  )
}

export function FactoryNewDrawer(props: NewFactoryProps): ReactElement {
  const { projects, onClose } = props
  const factory = useNewFactory(props)
  const { form, update, project, templates, problem, checking, receipt, error, setError } = factory
  const nameRef = useRef<HTMLInputElement | null>(null)

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent
        className="fac-sheet sm:max-w-[640px]"
        data-testid="factory-new-drawer"
        initialFocus={nameRef}
      >
        <DialogHeader>
          <DialogTitle className="fac-dlg-title">
            <PlusIcon size={16} />
            New factory
          </DialogTitle>
          <DialogDescription className="sr-only">
            Choose a repository, a name and how to start.
          </DialogDescription>
        </DialogHeader>
        <div className="fac-dlg-body">
          <div className="fac-f2">
            <FactoryRepoSelect
              projects={projects}
              value={form.projectId}
              onChange={(projectId) => update({ projectId })}
            />
            <label className="fac-fld">
              <span>Name</span>
              <input
                id="fac-new-name"
                ref={nameRef}
                className="fac-input"
                value={form.name}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => update({ name: e.target.value })}
              />
            </label>
          </div>
          <FactoryTarget
            name={form.name}
            checking={checking}
            problem={problem}
            testId="factory-new-target"
          />

          <StartChoice path={form.path} onPath={(path) => update({ path })} />

          {form.path === "analyze" ? (
            <AgentStart
              prompt={analyzePrompt(form.name, project?.name ?? "repository")}
              disabled={Boolean(problem)}
              onError={setError}
            />
          ) : (
            <BuiltinStart
              path={form.path}
              templates={templates}
              chosen={form.template}
              receipt={receipt}
              onTemplate={(template) => update({ template })}
            />
          )}

          <FactoryAlert message={error} />
        </div>
        <div className="fac-sheet-go">
          <p>
            Files are written only after you confirm. Teammates get the factory once you commit it.
          </p>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              resetNewFactoryForm()
              onClose()
            }}
          >
            Discard
          </Button>
          <PrimaryAction factory={factory} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
