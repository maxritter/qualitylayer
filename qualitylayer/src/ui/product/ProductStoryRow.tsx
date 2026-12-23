import { ArrowRightIcon, MonitorIcon, PlayIcon } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"
import type { MakeKitPrdRecord, PrdStory } from "../../core/product/schema.ts"
import type { StoryPatch } from "../../core/product/workspace-actions.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { StoryConnections, StoryEditor, type StoryLinks } from "./ProductStoryParts.tsx"

const RAW_SCREEN_ID = /^scr_/

function stageLabel(stage: string): string {
  if (stage === "plan") return "Plan"
  if (stage === "implement") return "In progress"
  if (stage === "verify") return "Verify"
  if (stage === "shipped") return "Shipped"
  return `In ${stage}`
}

function stageChipClass(stage: string): string {
  if (stage === "verify") return "verify"
  if (stage === "shipped") return "pass"
  if (stage === "plan") return "amber"
  return "accent"
}

/** Strip redundant `"<Epic name>: "` prefix when a story is already grouped under its epic. */
function cleanStoryTitle(title: string, epicName: string | undefined): string {
  if (!epicName) return title
  const prefix = `${epicName}: `
  if (title.startsWith(prefix) && title.length > prefix.length) {
    return title.slice(prefix.length)
  }
  return title
}

/** Resolve human screen labels without ever leaking raw ULIDs (`scr_01M7...`) into the UI. */
function resolveScreenChips(
  screenIds: readonly string[],
  screenNames: Record<string, string> | undefined,
): { key: string; label: string }[] {
  if (screenIds.length === 0) return []
  const named: { key: string; label: string }[] = []
  for (const id of screenIds) {
    const human = screenNames?.[id]?.trim()
    if (human) {
      named.push({ key: id, label: human })
    } else if (!RAW_SCREEN_ID.test(id)) {
      named.push({ key: id, label: id })
    } else {
      named.push({
        key: id,
        label: screenIds.length === 1 ? "1 screen" : `Screen ${named.length + 1}`,
      })
    }
  }
  return named
}

type StoryRowProps = {
  story: PrdStory
  active: boolean
  renderActions?: (story: PrdStory) => ReactNode
  saveStory?: (id: string, patch: StoryPatch) => Promise<void>
  onFocus?: () => void
  records: MakeKitPrdRecord[]
  missing: boolean
  epicName: string
  screenNames?: Record<string, string>
  defaultDesignArtifact?: string
  busyStory: string | null
  onOpenDesign?: (artifactName: string, section?: string, storyId?: string) => void
  onStartStory: (storyId: string) => void
  onOpenTask: (taskId: string) => void
} & StoryLinks

/** Opens a screen of the default design, when there is one and the page can open it. */
function screenOpener({ story, defaultDesignArtifact, onOpenDesign }: StoryRowProps) {
  if (!defaultDesignArtifact || !onOpenDesign) return undefined
  return (screen: string) => onOpenDesign(defaultDesignArtifact, `screen:${screen}`, story.id)
}

export function StoryRow(props: StoryRowProps) {
  const { story, active, renderActions } = props
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!active) return
    root.current?.scrollIntoView?.({ block: "nearest" })
    root.current?.focus({ preventScroll: true })
  }, [active])

  return (
    <div
      ref={root}
      tabIndex={active ? -1 : undefined}
      className="ql-prod-story-row"
      data-testid={`story-row-${story.id}`}
    >
      <div className="min-w-0">
        <StoryTop {...props} />
        <div className="ql-prod-story-sub">
          <p className="ql-prod-story-summary">{story.summary}</p>
          <LinkedDesignChip {...props} />
          <ScreenChips story={story} screenNames={props.screenNames} open={screenOpener(props)} />
        </div>
        {active ? <StoryDetails {...props} /> : null}
      </div>

      <div className="flex flex-wrap gap-2 justify-end self-start">
        {renderActions ? renderActions(story) : <StoryAction {...props} />}
      </div>
    </div>
  )
}

function StoryTop({ story, epicName, onFocus, missing }: StoryRowProps) {
  const linked = story.linkedTask
  const displayTitle = cleanStoryTitle(story.title, epicName)
  return (
    <div className="ql-prod-story-top">
      {!story.id.startsWith("itm_") ? <span className="ql-prod-story-id">{story.id}</span> : null}
      {onFocus ? (
        <button
          className="ql-prod-story-title text-left"
          type="button"
          data-product-focus={`story-${story.id}`}
          onClick={onFocus}
        >
          {displayTitle}
        </button>
      ) : (
        <span className="ql-prod-story-title">{displayTitle}</span>
      )}
      {story.removedFromFlow ? <span className="ql-prod-chip amber">Removed from flow</span> : null}
      {missing ? <span className="ql-prod-chip amber">Missing from MakeKit</span> : null}
      {linked ? (
        <span className={`ql-prod-chip ${stageChipClass(linked.stage)}`}>
          {stageLabel(linked.stage)}
        </span>
      ) : (
        <span className="ql-prod-chip">Not started</span>
      )}
    </div>
  )
}

function LinkedDesignChip({ story, designLinks, onOpenDesign }: StoryRowProps) {
  const link = designLinks?.[story.id]
  if (!link || !onOpenDesign) return null
  return (
    <button
      className="ql-prod-screen-chip"
      type="button"
      data-product-focus={`local-screen-${story.id}`}
      onClick={() => onOpenDesign(link.artifact, `screen:${link.screenId}`, story.id)}
    >
      {link.label}
    </button>
  )
}

function ScreenChips({
  story,
  screenNames,
  open,
}: {
  story: PrdStory
  screenNames?: Record<string, string>
  open?: (screen: string) => void
}) {
  return resolveScreenChips(story.screenIds, screenNames).map((chip) => {
    const content = (
      <>
        <MonitorIcon className="size-3 shrink-0" aria-hidden="true" />
        {chip.label}
      </>
    )
    return open ? (
      <button
        key={chip.key}
        type="button"
        className="ql-prod-screen-chip"
        title={`Open ${chip.label} in design preview`}
        data-product-focus={`screen-${story.id}-${chip.key}`}
        onClick={() => open(chip.key)}
      >
        {content}
      </button>
    ) : (
      <span key={chip.key} className="ql-prod-screen-chip">
        {content}
      </span>
    )
  })
}

/** The open story: its criteria, connections, source records and editor. */
function StoryDetails(props: StoryRowProps) {
  const { story, records, saveStory } = props
  return (
    <div className="flex flex-col gap-2">
      {story.userStory ? <p className="m-0 text-sm">{story.userStory}</p> : null}
      {story.acceptanceCriteria.length > 0 ? (
        <section>
          <h5 className="m-0">Acceptance criteria</h5>
          <ul className="m-0 list-disc pl-5 text-sm">
            {[...new Set(story.acceptanceCriteria)].map((criterion) => (
              <li key={criterion}>{criterion}</li>
            ))}
          </ul>
        </section>
      ) : null}
      <StoryConnections
        story={story}
        records={records}
        flows={props.flows}
        screenNames={props.screenNames}
        personas={props.personas}
        research={props.research}
        researchLinks={props.researchLinks}
        onEvidence={props.onEvidence}
        onPersona={props.onPersona}
        onLinkDesign={!props.designLinks?.[story.id] ? props.onLinkDesign : undefined}
        onOpenScreen={screenOpener(props)}
      />
      {records.length > 0 ? (
        <Disclosure head="Source details">
          <code className="text-xs">{story.id}</code>
          {records.map((item) => (
            <pre key={item.id} className="ql-prod-pre">
              {item.body}
            </pre>
          ))}
        </Disclosure>
      ) : null}
      {saveStory ? <StoryEditor key={story.id} story={story} save={saveStory} /> : null}
    </div>
  )
}

/** Opens the story's task, or starts one. */
function StoryAction({ story, busyStory, onStartStory, onOpenTask }: StoryRowProps) {
  const linked = story.linkedTask
  if (linked)
    return (
      <button type="button" className="q-btn sm" onClick={() => onOpenTask(linked.id)}>
        Open task
        <ArrowRightIcon className="size-3.5" aria-hidden="true" />
      </button>
    )
  const busy = busyStory === story.id
  return (
    <button
      type="button"
      className="q-btn sm"
      disabled={busy}
      data-testid={`start-story-${story.id}`}
      onClick={() => onStartStory(story.id)}
    >
      <PlayIcon className="size-3" aria-hidden="true" />
      {busy ? "Starting…" : "Start"}
    </button>
  )
}
