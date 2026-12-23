import { useState } from "react"
import type { DesignFlow } from "../../core/design/schema.ts"
import type {
  MakeKitPrdRecord,
  PrdStory,
  ProductPersona,
  ProductResearchEntry,
} from "../../core/product/schema.ts"
import type { StoryPatch } from "../../core/product/workspace-actions.ts"
import type { ProductDesignLink } from "../../server/serve-product-design-links.ts"
import { errorText } from "./error-text.ts"

export type StoryLinks = {
  designLinks?: Record<string, ProductDesignLink>
  research?: ProductResearchEntry[]
  researchLinks?: Record<string, string[]>
  flows?: Record<string, DesignFlow>
  personas?: ProductPersona[]
  onEvidence?: (reference: string) => void
  onPersona?: (id: string) => void
  onLinkDesign?: (story: PrdStory) => void
}

export function StoryConnections({
  story,
  records,
  flows,
  personas,
  onEvidence,
  onPersona,
  onLinkDesign,
  onOpenScreen,
  screenNames,
  research,
  researchLinks,
}: StoryLinks & {
  story: PrdStory
  records: MakeKitPrdRecord[]
  screenNames?: Record<string, string>
  onOpenScreen?: (screen: string) => void
}) {
  const front = records.find(({ id }) => id === story.id)?.frontMatter
  const authored = Array.isArray(front?.evidence)
    ? front.evidence.filter((value): value is string => typeof value === "string")
    : []
  const storyEvidence = [...new Set([...authored, ...(researchLinks?.[story.id] ?? [])])]
  const flow = story.flowId ? flows?.[story.flowId] : undefined
  return (
    <div className="ql-prod-connections">
      {flow?.steps.length && onOpenScreen ? (
        <section>
          <h5>{flow.name}</h5>
          <div className="flex flex-wrap gap-2">
            {flow.steps.map((step, index) => (
              <button
                type="button"
                className="q-btn sm"
                key={step.id}
                data-product-focus={`flow-${story.id}-${step.id}`}
                onClick={() => onOpenScreen(step.screenId)}
              >
                {step.label ?? screenNames?.[step.screenId] ?? `Screen ${index + 1}`}
              </button>
            ))}
          </div>
        </section>
      ) : null}
      {!story.screenIds.length && !flow && onLinkDesign && (
        <button type="button" className="q-btn sm" onClick={() => onLinkDesign(story)}>
          Link existing design
        </button>
      )}
      {storyEvidence.length > 0 && (onEvidence || onPersona) ? (
        <section>
          <h5>Evidence</h5>
          <div className="flex flex-wrap gap-2">
            {storyEvidence.map((reference) => {
              const persona = personas?.find(({ id }) => id === reference)
              const [id, fragment] = reference.split("#")
              const entry = research?.find((item) => item.id === id)
              const title = fragment
                ? entry?.claims?.find((claim) => claim.id === fragment)?.text
                : entry?.title
              return (
                <button
                  type="button"
                  className="q-btn sm"
                  key={reference}
                  data-product-focus={`evidence-${story.id}-${reference}`}
                  onClick={() => (persona ? onPersona?.(persona.id) : onEvidence?.(reference))}
                >
                  {persona?.name ?? title ?? `Unavailable evidence · ${reference}`}
                </button>
              )
            })}
          </div>
        </section>
      ) : null}
    </div>
  )
}

export function StoryEditor({
  story,
  save,
}: {
  story: PrdStory
  save: (id: string, patch: StoryPatch) => Promise<void>
}) {
  const [editing, setEditing] = useState(false)
  const [title, setTitle] = useState(story.title)
  const [summary, setSummary] = useState(story.summary)
  const [criteria, setCriteria] = useState(story.acceptanceCriteria.join("\n"))
  const [error, setError] = useState("")
  const [saving, setSaving] = useState(false)
  return editing ? (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault()
        setSaving(true)
        setError("")
        void save(story.id, {
          title,
          summary,
          acceptanceCriteria: criteria
            .split("\n")
            .map((line) => line.trim())
            .filter(Boolean),
        })
          .then(() => setEditing(false))
          .catch((cause) => setError(errorText(cause)))
          .finally(() => setSaving(false))
      }}
    >
      <label className="flex flex-col">
        Title
        <input
          className="ql-prod-textarea"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          required
        />
      </label>
      <label className="flex flex-col">
        Summary
        <textarea
          className="ql-prod-textarea"
          value={summary}
          onChange={(event) => setSummary(event.target.value)}
        />
      </label>
      <label className="flex flex-col">
        Acceptance criteria, one per line
        <textarea
          className="ql-prod-textarea"
          value={criteria}
          onChange={(event) => setCriteria(event.target.value)}
        />
      </label>
      {error ? <p role="alert">{error}</p> : null}
      <div className="flex gap-2">
        <button className="q-btn sm primary" type="submit" disabled={saving}>
          Save story
        </button>
        <button
          className="q-btn sm"
          type="button"
          disabled={saving}
          onClick={() => setEditing(false)}
        >
          Cancel
        </button>
      </div>
    </form>
  ) : (
    <button
      className="q-btn sm self-start"
      type="button"
      onClick={() => {
        setTitle(story.title)
        setSummary(story.summary)
        setCriteria(story.acceptanceCriteria.join("\n"))
        setEditing(true)
      }}
    >
      Edit story
    </button>
  )
}
