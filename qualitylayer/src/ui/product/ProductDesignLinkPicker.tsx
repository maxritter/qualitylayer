import { useEffect, useState } from "react"
import type { DesignScreen } from "../../core/design/schema.ts"
import type { ProductDesignClient } from "../api-product.ts"
import { errorText } from "./error-text.ts"
import { ProductLibraryDialog } from "./ProductLibraryParts.tsx"
import { useProjectDesigns } from "./use-project-designs.ts"

type Choice = { value: string; label: string }

/** The project's designs, and the chosen one's screens; a failed read reports why. */
function useDesignChoices(
  client: ProductDesignClient,
  project: string,
  artifact: string,
  fail: (reason: string) => void,
) {
  const choices = useProjectDesigns(client, project, fail)
  const [screens, setScreens] = useState<DesignScreen[]>([])
  useEffect(() => {
    if (!artifact) return
    let current = true
    void client
      .getDesign(project, artifact)
      .then((result) => {
        if (current)
          setScreens(Object.values(result.model.screens).filter((screen) => !screen.master))
      })
      .catch((cause) => {
        if (current) fail(errorText(cause))
      })
    return () => {
      current = false
    }
  }, [artifact, client, project, fail])
  return { choices, screens, setScreens }
}

export function ProductDesignLinkPicker({
  client,
  project,
  name,
  onClose,
  onSave,
}: {
  client: ProductDesignClient
  project: string
  name: string
  onClose: () => void
  onSave: (artifact: string, screenId: string) => Promise<void>
}) {
  const [artifact, setArtifact] = useState("")
  const [screenId, setScreen] = useState("")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const { choices, screens, setScreens } = useDesignChoices(client, project, artifact, setError)
  return (
    <ProductLibraryDialog title="Link existing design" busy={busy} close={onClose}>
      <p>{name}</p>
      {choices?.length ? (
        <div className="ql-prod-kit-options">
          <ChoiceSelect
            label="Design"
            empty="Choose a design"
            value={artifact}
            options={choices.map((choice) => ({ value: choice.name, label: choice.title }))}
            choose={(value) => {
              setArtifact(value)
              setScreen("")
              setScreens([])
              setError("")
            }}
          />
          <ChoiceSelect
            label="Screen"
            empty="Choose a screen"
            value={screenId}
            options={screens.map((screen) => ({ value: screen.id, label: screen.name }))}
            choose={setScreen}
            disabled={!screens.length}
          />
        </div>
      ) : (
        <p>{choices ? "No local design artifacts." : "Loading designs…"}</p>
      )}
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        className="q-btn sm primary"
        disabled={!artifact || !screenId || busy}
        onClick={() => {
          setBusy(true)
          setError("")
          void onSave(artifact, screenId)
            .catch((cause) => setError(errorText(cause)))
            .finally(() => setBusy(false))
        }}
      >
        Link design
      </button>
    </ProductLibraryDialog>
  )
}

function ChoiceSelect({
  label,
  empty,
  value,
  options,
  choose,
  disabled,
}: {
  label: string
  empty: string
  value: string
  options: Choice[]
  choose: (value: string) => void
  disabled?: boolean
}) {
  return (
    <label>
      {label}{" "}
      <select value={value} onChange={(event) => choose(event.target.value)} disabled={disabled}>
        <option value="">{empty}</option>
        {options.map((option) => (
          <option value={option.value} key={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  )
}
