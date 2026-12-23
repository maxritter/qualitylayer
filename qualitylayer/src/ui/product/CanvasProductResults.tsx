import { FilePlusIcon, ListPlusIcon, PinOffIcon, WaypointsIcon } from "lucide-react"
import type { ProductKnowledgeHit } from "../../core/product/knowledge.ts"
import { Disclosure } from "../kit/Fold.tsx"

export type CanvasEvidenceHit = ProductKnowledgeHit & { query: string }

type Props = {
  hits: CanvasEvidenceHit[]
  pins: CanvasEvidenceHit[]
  busy: boolean
  onPin: (hit: CanvasEvidenceHit) => void
  onFollow: (reference: string) => void
  onAttach?: (hit: CanvasEvidenceHit, anchor: DOMRect) => void
}

function ProductResult({
  hit,
  pinned,
  busy,
  onPin,
  onFollow,
  onAttach,
}: Omit<Props, "hits" | "pins"> & { hit: CanvasEvidenceHit; pinned: boolean }) {
  return (
    <Disclosure
      className="av-result"
      head={
        <span>
          {hit.title} · {hit.kind}
          {hit.fragment ? ` ${hit.fragment}` : ""}
        </span>
      }
    >
      <p>{hit.matchedText}</p>
      <div className="av-result-actions">
        <button type="button" className="q-btn xs" onClick={() => onPin(hit)}>
          {pinned ? <PinOffIcon aria-hidden="true" /> : <FilePlusIcon aria-hidden="true" />}
          {pinned ? "Unpin" : "Include in Plan"}
        </button>
        {onAttach ? (
          <button
            type="button"
            className="q-btn xs"
            onClick={(event) => onAttach(hit, event.currentTarget.getBoundingClientRect())}
          >
            <ListPlusIcon aria-hidden="true" />
            Attach to request
          </button>
        ) : null}
        {hit.backlinks.length + hit.related.length > 0 ? (
          <button
            type="button"
            className="q-btn xs"
            disabled={busy}
            onClick={() => onFollow(hit.ref)}
          >
            <WaypointsIcon aria-hidden="true" />
            Related records
          </button>
        ) : null}
      </div>
    </Disclosure>
  )
}

export function CanvasProductResults({ hits, pins, ...actions }: Props) {
  return hits.map((hit) => (
    <ProductResult
      key={hit.ref}
      hit={hit}
      pinned={pins.some((pin) => pin.ref === hit.ref)}
      {...actions}
    />
  ))
}
