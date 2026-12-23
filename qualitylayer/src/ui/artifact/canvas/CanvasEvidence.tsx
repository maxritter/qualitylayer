import {
  ArrowLeftIcon,
  CircleCheckIcon,
  ClipboardIcon,
  CompassIcon,
  FilePlusIcon,
  MessageSquarePlusIcon,
  SearchIcon,
  XIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import type { Placement } from "../../../core/artifact/canvas-types.ts"
import { canvasEvidence, selectedDesign } from "../../api-artifacts.ts"
import { routeHash } from "../../hooks-route.ts"
import { ApiError } from "../../http.ts"
import { useMakekitAvailability } from "../../makekit-availability.ts"
import {
  type CanvasEvidenceHit,
  CanvasProductResults,
} from "../../product/CanvasProductResults.tsx"
import type { ArtifactManager } from "../ArtifactManage.tsx"
import { viewLabel } from "./canvas-view.ts"
import { InspectorRow } from "./InspectorParts.tsx"

type Props = {
  manager: ArtifactManager
  frame: Placement
  revision: string
  expected: string
  selectedText?: string
  ask?: (text: string, anchor: DOMRect) => void
  /** The action beside Use in Plan. */
  beside?: ReactNode
  /** Rows between those two and Product context. */
  children?: ReactNode
}
/** Product for the project this artifact is in; a task's id leads with its project's. */
const productLink = ({ where }: ArtifactManager) =>
  routeHash({ view: "product", project: where.id.split("~")[0] })

type Lookup = { query: string; related?: string }

function useCanvasProductSearch(manager: ArtifactManager, onMessage: (message: string) => void) {
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [lookup, setLookup] = useState<Lookup>()
  const [history, setHistory] = useState<Lookup[]>([])
  const [hits, setHits] = useState<CanvasEvidenceHit[]>([])
  const [busy, setBusy] = useState(false)
  const [noProduct, setNoProduct] = useState(false)
  const search = async (next: Lookup) => {
    setBusy(true)
    setOpen(true)
    onMessage("")
    setLookup(next)
    try {
      const response = await canvasEvidence(manager.where, manager.file, next.query, next.related)
      setHits(response.hits.map((hit) => ({ ...hit, query: next.query.trim() })))
      if (!response.hits.length) onMessage("No matching Product records. Try another name.")
    } catch (e) {
      setHits([])
      if (e instanceof ApiError && e.code === "no_task") setNoProduct(true)
      else onMessage(e instanceof Error ? e.message : "Open Product to reconnect this project.")
    } finally {
      setBusy(false)
    }
  }
  function startSearch(text: string) {
    setQuery(text)
    setHistory([])
    void search({ query: text })
  }
  function follow(related: string) {
    if (lookup) setHistory([...history, lookup])
    void search({ query: "", related })
  }
  function back() {
    const previous = history.at(-1)
    if (!previous) return
    setHistory(history.slice(0, -1))
    void search(previous)
  }
  return {
    open,
    setOpen,
    query,
    setQuery,
    history,
    hits,
    searching: busy,
    noProduct,
    startSearch,
    follow,
    back,
  }
}

function usePlanSelection({
  manager,
  frame,
  revision,
  expected,
  onMessage,
}: Pick<Props, "manager" | "frame" | "revision" | "expected"> & {
  onMessage: (message: string) => void
}) {
  const [pins, setPins] = useState<CanvasEvidenceHit[]>([])
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState<Awaited<ReturnType<typeof selectedDesign>>>()
  async function keep() {
    setSaving(true)
    onMessage("")
    try {
      const result = await selectedDesign(manager.where, manager.file, {
        frame: frame.id,
        revision,
        expected,
        state: frame.state,
        theme: frame.theme,
        evidence: pins.map(({ ref, revision, query }) => ({ ref, revision, query })),
      })
      setSaved(result)
    } catch (e) {
      onMessage(e instanceof Error ? e.message : "Refresh this frame before trying again.")
    } finally {
      setSaving(false)
    }
  }
  const toggle = (hit: CanvasEvidenceHit) => {
    setSaved(undefined)
    setPins((current) =>
      current.some((p) => p.ref === hit.ref)
        ? current.filter((p) => p.ref !== hit.ref)
        : [...current, hit],
    )
  }
  return { pins, saved, saving, toggle, keep }
}

/** Product records about the selected view: found here, pinned to the Plan or attached to a request. */
function ProductContext({
  product,
  busy,
  pins,
  toggle,
  frame,
  ask,
  link,
}: {
  product: ReturnType<typeof useCanvasProductSearch>
  busy: boolean
  pins: CanvasEvidenceHit[]
  toggle: (hit: CanvasEvidenceHit) => void
  frame: Placement
  ask: Props["ask"]
  link: string
}) {
  if (product.noProduct)
    return (
      <p role="status">
        This project has no product yet.{" "}
        <a className="q-link" href={link}>
          Open Product
        </a>
      </p>
    )
  return (
    <div className="av-product">
      <form
        className="av-find"
        onSubmit={(event) => {
          event.preventDefault()
          if (!busy) product.startSearch(product.query)
        }}
      >
        <input
          type="search"
          aria-label="Find related records"
          placeholder="Find related records"
          value={product.query}
          onChange={(event) => product.setQuery(event.target.value)}
        />
        <button
          type="submit"
          className="q-btn sm icon"
          aria-label="Search Product"
          title="Search Product"
          disabled={busy}
        >
          <SearchIcon aria-hidden="true" />
        </button>
      </form>
      {product.history.length ? (
        <InspectorRow Icon={ArrowLeftIcon} disabled={busy} onClick={product.back}>
          Back to Product results
        </InspectorRow>
      ) : null}
      <CanvasProductResults
        hits={product.hits}
        pins={pins}
        busy={busy}
        onPin={toggle}
        onFollow={product.follow}
        onAttach={
          ask
            ? (hit, anchor) =>
                ask(`${viewLabel(frame)} · ${hit.title} · ${hit.ref}\n${hit.matchedText}`, anchor)
            : undefined
        }
      />
    </div>
  )
}

export function CanvasEvidence({
  manager,
  frame,
  revision,
  expected,
  selectedText,
  ask,
  beside,
  children,
}: Props) {
  const installed = useMakekitAvailability()
  const [message, setMessage] = useState("")
  const product = useCanvasProductSearch(manager, setMessage)
  const { pins, saved, saving, toggle, keep } = usePlanSelection({
    manager,
    frame,
    revision,
    expected,
    onMessage: setMessage,
  })
  const busy = saving || product.searching
  const search = () =>
    product.open
      ? product.setOpen(false)
      : product.startSearch(selectedText?.trim() || product.query)
  return (
    <>
      <div className="av-pair">
        <button type="button" className="q-btn" disabled={busy} onClick={keep}>
          <FilePlusIcon aria-hidden="true" />
          {saving ? "Preparing…" : "Use in Plan"}
        </button>
        {beside}
      </div>
      {pins.map((hit) => (
        <InspectorRow
          key={hit.ref}
          Icon={XIcon}
          title="Remove from Plan"
          onClick={() => toggle(hit)}
        >
          {hit.title}
        </InspectorRow>
      ))}
      {saved ? (
        <SavedPlanSelection frame={frame} saved={saved} ask={ask} onMessage={setMessage} />
      ) : null}
      {message ? <p role="status">{message}</p> : null}
      {children}
      {installed ? (
        <InspectorRow Icon={CompassIcon} aria-expanded={product.open} onClick={search}>
          Product context
        </InspectorRow>
      ) : null}
      {product.open ? (
        <ProductContext
          product={product}
          busy={busy}
          pins={pins}
          toggle={toggle}
          frame={frame}
          ask={ask}
          link={productLink(manager)}
        />
      ) : null}
    </>
  )
}

function SavedPlanSelection({
  frame,
  saved,
  ask,
  onMessage,
}: Pick<Props, "frame" | "ask"> & {
  saved: Awaited<ReturnType<typeof selectedDesign>>
  onMessage: (message: string) => void
}) {
  const reference = saved.marker ?? saved.file
  return (
    <div className="av-saved">
      <p>
        <CircleCheckIcon aria-hidden="true" />
        <span>
          Saved {viewLabel(frame)} as a fixed selection.{" "}
          {saved.marker
            ? "Share the reference with your planner."
            : "Copy reference, then paste it into a new task."}
        </span>
      </p>
      <div className="av-pair">
        <button
          type="button"
          className="q-btn sm"
          onClick={async () => {
            try {
              await navigator.clipboard.writeText(reference)
              onMessage("Reference copied")
            } catch {
              onMessage(reference)
            }
          }}
        >
          <ClipboardIcon aria-hidden="true" />
          Copy reference
        </button>
        {ask && saved.marker ? (
          <button
            type="button"
            className="q-btn sm"
            onClick={(e) =>
              ask(
                `Include this selection in the Plan for review.\n${saved.marker}`,
                e.currentTarget.getBoundingClientRect(),
              )
            }
          >
            <MessageSquarePlusIcon aria-hidden="true" />
            Ask planner
          </button>
        ) : null}
      </div>
    </div>
  )
}
