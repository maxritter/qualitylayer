import { useEffect } from "react"
import type { MakekitChange, MakekitComparison } from "../../core/product/import-makekit.ts"
import type { ProductDesignClient } from "../api-product.ts"
import { ApiError } from "../http.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { errorText } from "./error-text.ts"

const FOLDED_CHANGES = 24

/** A held or conflicting apply means the comparison no longer matches the folder. */
export function isStaleComparison(cause: unknown) {
  if (!(cause instanceof ApiError)) return false
  return cause.status === 409 || (cause.code === "held" && /\bchanged\b/i.test(cause.message))
}

const isConflict = (state: MakekitChange["state"]) => state === "conflict" || state === "local"

export const selectableChanges = (changes: MakekitChange[]) =>
  changes.filter(({ state }) => state === "new" || state === "changed").map(({ id }) => id)

export const sourceChoices = (changes: MakekitChange[], selected: string[]) =>
  changes.filter(({ id, state }) => selected.includes(id) && isConflict(state)).map(({ id }) => id)

function changeLabel(change: MakekitChange, chosen: boolean) {
  if (change.state === "missing") return "Missing from MakeKit"
  if (isConflict(change.state)) return chosen ? "Use MakeKit" : "Keep local edit"
  return change.state === "new" ? "New" : "Updated"
}

function ChangeReview({ change }: { change: MakekitChange }) {
  if (change.state === "new" || change.state === "missing") return null
  return (
    <Disclosure className="px-2 py-1 text-sm" head="Review changes">
      <div className="ql-prod-grid2">
        <div>
          <strong>Local</strong>
          <pre className="ql-prod-pre">{change.before ?? "Deleted locally"}</pre>
        </div>
        <div>
          <strong>MakeKit</strong>
          <pre className="ql-prod-pre">{change.after}</pre>
        </div>
      </div>
    </Disclosure>
  )
}

function ChangeRow({
  change,
  selected,
  busy,
  setSelected,
}: {
  change: MakekitChange
  selected: string[]
  busy: boolean
  setSelected: (selected: string[]) => void
}) {
  const chosen = selected.includes(change.id)
  return (
    <div>
      <label className="ql-prod-comparison-row">
        <input
          type="checkbox"
          checked={chosen}
          disabled={busy || change.state === "missing"}
          onChange={(event) =>
            setSelected(
              event.target.checked
                ? [...selected, change.id]
                : selected.filter((id) => id !== change.id),
            )
          }
        />
        <span>{change.title}</span>
        <small>{changeLabel(change, chosen)}</small>
      </label>
      <ChangeReview change={change} />
    </div>
  )
}

export function ChangeList({
  changes,
  selected,
  busy,
  showAll,
  setSelected,
  expand,
}: {
  changes: MakekitChange[]
  selected: string[]
  busy: boolean
  showAll: boolean
  setSelected: (selected: string[]) => void
  expand: () => void
}) {
  if (changes.length === 0) return <p className="m-0">No changes to apply.</p>
  return (
    <>
      <div className="ql-prod-comparison">
        {changes.slice(0, showAll ? undefined : FOLDED_CHANGES).map((change) => (
          <ChangeRow
            key={change.id}
            change={change}
            selected={selected}
            busy={busy}
            setSelected={setSelected}
          />
        ))}
      </div>
      {!showAll && changes.length > FOLDED_CHANGES && (
        <button type="button" className="q-btn sm self-start" onClick={expand}>
          Show all {changes.length} changes
        </button>
      )}
    </>
  )
}

export function ComparisonSummary({ comparison }: { comparison: MakekitComparison }) {
  return (
    <>
      <h4 className="m-0">{comparison.productName}</h4>
      <p className="m-0 text-muted-foreground text-sm">
        {comparison.stories} stories · {comparison.screens} screens
        {comparison.insights ? ` · ${comparison.insights} insights` : ""}
      </p>
    </>
  )
}

export function ApplyNote({ repository }: { repository?: string }) {
  return (
    <p className="text-sm text-muted-foreground">
      Changes apply to the product files in {repository ?? "this repository"}. A copy of the current
      product and its linked design will be saved on this Mac first. Board cards, tasks and the
      original MakeKit folder stay untouched.
    </p>
  )
}

export function Banners({
  error,
  notice,
  comparing,
}: {
  error: string
  notice: string
  comparing: boolean
}) {
  return (
    <>
      {error ? (
        <p role="alert" className="ql-prod-banner amber">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" className="ql-prod-banner pass">
          {notice}
        </p>
      ) : null}
      {comparing ? <p role="status">Comparing with MakeKit…</p> : null}
    </>
  )
}

export const changeCount = (count: number) => `${count} ${count === 1 ? "change" : "changes"}`

export function useInitialComparison({
  compare,
  project,
  initialFolder,
  showComparison,
  setBusy,
  setError,
}: {
  compare: ProductDesignClient["compareMakekit"]
  project: string
  initialFolder?: string
  showComparison: (next: MakekitComparison) => void
  setBusy: (busy: boolean) => void
  setError: (error: string) => void
}) {
  useEffect(() => {
    if (!initialFolder || !compare) return
    let cancelled = false
    setBusy(true)
    void compare(project, { sourceDir: initialFolder })
      .then(
        (next) => {
          if (!cancelled) showComparison(next)
        },
        (cause) => {
          if (!cancelled) setError(errorText(cause))
        },
      )
      .finally(() => {
        if (!cancelled) setBusy(false)
      })
    return () => {
      cancelled = true
    }
  }, [compare, initialFolder, project, showComparison, setBusy, setError])
}

export function MakekitHeading({ review }: { review?: { product: string; repository: string } }) {
  if (!review) return <h2 className="ql-prod-sec-title">Compare with MakeKit</h2>
  return (
    <p>
      <strong>{review.product}</strong> → {review.repository}
    </p>
  )
}

export function MakekitFolderForm({
  folder,
  busy,
  readOnly,
  canCompare,
  change,
  onCompare,
  onOpen,
}: {
  folder: string
  busy: boolean
  readOnly: boolean
  canCompare: boolean
  change: (folder: string) => void
  onCompare: () => void
  onOpen?: () => void
}) {
  const sourceDir = folder.trim()
  return (
    <form
      className="flex items-center gap-2 flex-wrap"
      onSubmit={(event) => {
        event.preventDefault()
        onCompare()
      }}
    >
      <input
        className="ql-prod-textarea flex-1"
        aria-label="MakeKit folder path"
        placeholder="/path/to/makekit-project"
        value={folder}
        readOnly={readOnly}
        disabled={busy}
        onChange={(event) => change(event.target.value)}
      />
      <button
        type="submit"
        className="q-btn sm primary"
        disabled={!sourceDir || busy || !canCompare}
      >
        Compare
      </button>
      {onOpen ? (
        <button type="button" className="q-btn sm" disabled={busy || !sourceDir} onClick={onOpen}>
          Open in MakeKit
        </button>
      ) : null}
    </form>
  )
}

export async function openFolder(
  open: NonNullable<ProductDesignClient["openInMakekit"]>,
  project: string,
  sourceDir: string,
) {
  const result = await open(project, sourceDir)
  if (!result.opened) throw new Error(result.reason ?? "Could not open MakeKit.")
}
