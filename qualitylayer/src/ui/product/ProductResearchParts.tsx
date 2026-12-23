import { BookOpen, ChevronRight, FileText, GitBranch, Lightbulb } from "lucide-react"
import type { ProductResearchEntry } from "../../core/product/schema.ts"
import type { ProductWorkspaceResponse } from "../api-product.ts"
import { matchesProductSearch } from "./ProductLibraryParts.tsx"

type Data = Extract<ProductWorkspaceResponse, { initialized: true }>
type Claim = NonNullable<ProductResearchEntry["claims"]>[number]

const KINDS = [
  { kind: "insight", Icon: Lightbulb, title: "Insights" },
  { kind: "analysis", Icon: FileText, title: "Analyses" },
  { kind: "journey", Icon: GitBranch, title: "Journey" },
  { kind: "source", Icon: BookOpen, title: "Sources" },
] as const

export const matchesResearch = (query: string, entry: ProductResearchEntry) =>
  matchesProductSearch(
    query,
    entry.id,
    entry.title,
    entry.description,
    ...(entry.claims?.map((claim) => claim.text) ?? []),
  )

export function ResearchKinds({
  research,
  query,
  open,
}: {
  research: ProductResearchEntry[]
  query: string
  open: (id?: string) => void
}) {
  return KINDS.map(({ kind, Icon, title }) => {
    const entries = research.filter((entry) => entry.kind === kind && matchesResearch(query, entry))
    if (!entries.length) return null
    return (
      <section className="ql-prod-card" key={kind}>
        <h4 className="m-0 flex items-center gap-2">
          <Icon size={16} />
          {title}
        </h4>
        <div className="flex flex-col gap-1">
          {entries.map((item) => (
            <button
              type="button"
              className="ql-prod-record-link"
              key={item.id}
              onClick={() => open(item.id)}
            >
              <span>{item.title}</span>
              <ChevronRight size={14} className="shrink-0" />
            </button>
          ))}
        </div>
      </section>
    )
  })
}

function findClaim(research: ProductResearchEntry[], reference: string) {
  const [id, claimId] = reference.split("#")
  const parent = research.find((entry) => entry.id === id)
  const claim = parent?.claims?.find((item) => item.id === claimId)
  return { parent, claim, found: Boolean(parent && (!claimId || claim)) }
}

function EvidenceLink({
  reference,
  research,
  open,
}: {
  reference: string
  research: ProductResearchEntry[]
  open: (id?: string) => void
}) {
  const { parent, claim, found } = findClaim(research, reference)
  if (!found || !parent)
    return <span className="text-muted-foreground text-sm">Source unavailable · {reference}</span>
  return (
    <button
      className="q-btn sm text-left whitespace-normal"
      type="button"
      onClick={() => open(reference)}
    >
      {claim?.text ?? parent.title}
    </button>
  )
}

function Evidence({
  references,
  research,
  open,
}: {
  references: string[]
  research: ProductResearchEntry[]
  open: (id?: string) => void
}) {
  if (!references.length) return null
  return (
    <div className="flex flex-col items-start gap-2">
      <h5 className="m-0">Evidence</h5>
      {references.map((reference) => (
        <EvidenceLink key={reference} reference={reference} research={research} open={open} />
      ))}
    </div>
  )
}

function Claims({
  selected,
  claim,
  open,
}: {
  selected: ProductResearchEntry
  claim?: Claim
  open: (id?: string) => void
}) {
  if (claim) return <p className="ql-prod-source-claim">{claim.text}</p>
  if (!selected.claims?.length) return null
  return (
    <ul className="m-0 pl-5 text-sm">
      {selected.claims.map((item) => (
        <li key={item.id}>
          <button
            type="button"
            className="ql-prod-record-link"
            onClick={() => open(`${selected.id}#${item.id}`)}
          >
            {item.text}
          </button>
        </li>
      ))}
    </ul>
  )
}

export function StoryLink({
  data,
  selected,
  story,
  setStory,
  onLink,
}: {
  data: Data
  selected: ProductResearchEntry
  story: string
  setStory: (story: string) => void
  onLink: (id: string, storyId: string, link: boolean) => void
}) {
  const linked = (data.researchLinks?.[story] ?? []).includes(selected.id)
  return (
    <>
      <select
        className="q-btn sm"
        aria-label="Choose a story"
        value={story}
        onChange={(event) => setStory(event.target.value)}
      >
        <option value="">Choose story</option>
        {data.prd.stories.map((item) => (
          <option key={item.id} value={item.id}>
            {item.title}
          </option>
        ))}
      </select>
      <button
        type="button"
        className="q-btn sm"
        disabled={!story}
        onClick={() => onLink(selected.id, story, !linked)}
      >
        {linked ? "Detach from story" : "Attach to story"}
      </button>
    </>
  )
}

function storyEvidence(data: Data, storyId: string) {
  const evidence = data.prd.records?.find(({ id }) => id === storyId)?.frontMatter.evidence
  return (Array.isArray(evidence) ? evidence : []).filter(
    (id): id is string => typeof id === "string",
  )
}

function citesClaim(research: ProductResearchEntry[], references: string[], record: string) {
  return (
    references.includes(record) ||
    references.some((id) => research.find((entry) => entry.id === id)?.references.includes(record))
  )
}

export function linkedStories(
  data: Data,
  selected: ProductResearchEntry,
  record: string | undefined,
  claimId: string | undefined,
) {
  const research = data.research ?? []
  return data.prd.stories.filter((item) => {
    const references = storyEvidence(data, item.id)
    if (claimId) return citesClaim(research, references, record ?? "")
    return (
      Boolean(data.researchLinks?.[item.id]?.includes(selected.id)) ||
      references.some((id) => id.split("#")[0] === selected.id)
    )
  })
}

export function ResearchBody({
  selected,
  claim,
  research,
  open,
}: {
  selected: ProductResearchEntry
  claim?: Claim
  research: ProductResearchEntry[]
  open: (id?: string) => void
}) {
  return (
    <>
      <h4 className="m-0">{selected.title}</h4>
      {selected.description && selected.description !== selected.title ? (
        <p className="m-0">{selected.description}</p>
      ) : null}
      <Evidence
        references={claim ? [...claim.sources, ...claim.journey] : selected.references}
        research={research}
        open={open}
      />
      <Claims selected={selected} claim={claim} open={open} />
    </>
  )
}
