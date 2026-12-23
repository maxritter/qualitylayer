// Home before the first task, once an agent is signed in and a project is known (App Model:
// home-quiet.html?state=new): the New task card open, and the sessions the person's agents already have.
// Until then FirstRun leads to the agent.
import { CompassIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { isNativeAgent, type NativeAgent } from "../../core/agents/ids.ts"
import { keepFirstDraft, readFirstDraft } from "../first-draft.ts"
import { PageHead } from "../kit/PageHead.tsx"
import type { NewTaskCard } from "../new-task-card.ts"
import { availableLaunchAgents } from "../run/AgentLaunchFields.tsx"
import type { PausedTour } from "../tour/session.ts"
import { Sessions } from "./PickUp.tsx"
import { QuickTask, QuickTaskWaiting } from "./QuickTask.tsx"
import "../shell/home.css"

export function FreshHome({
  card,
  ready,
  open,
  agent,
  checking,
  paused = null,
  onFull,
  onTour,
}: {
  card: NewTaskCard | null
  /** Off while what the card needs is read: its place stands empty. */
  ready: boolean
  /** Off while the full card is open: one card holds the request at a time. */
  open: boolean
  agent: NativeAgent | null
  checking: boolean
  paused?: PausedTour | null
  onFull: (button: HTMLElement) => void
  onTour?: (at: number) => void
}) {
  const [problem, setProblem] = useState(false)
  // A request begun before the tour comes back once, with the agent picked for it.
  const [begun] = useState(readFirstDraft)
  const restored = useRef(false)
  useEffect(() => {
    if (restored.current || card === null) return
    restored.current = true
    if (!begun?.request || card.prompt !== "") return
    card.onPrompt(begun.request)
    keepFirstDraft({ ...begun, request: "" })
  }, [card, begun])
  const picked = isNativeAgent(begun?.agent) ? begun.agent : null
  const startable = availableLaunchAgents(card?.installed ?? [])
  const lead = picked !== null && startable.includes(picked) ? picked : agent
  const tour = () => {
    const request = card?.prompt ?? ""
    const kept = keepFirstDraft({ request, agent: card?.draft?.agent ?? lead ?? "other" })
    setProblem(!kept)
    if (kept) onTour?.(paused?.at ?? 0)
  }
  return (
    <main
      className="@container hf-home min-h-0 flex-1 overflow-auto"
      data-testid="fresh-home"
      data-scroll-root
    >
      <PageHead
        title="Home"
        actions={
          onTour ? (
            <button type="button" className="q-btn quiet sm" onClick={tour}>
              <CompassIcon size={14} aria-hidden="true" />
              {paused === null
                ? "Show me around"
                : `Continue the tour · ${paused.at + 1} of ${paused.total}`}
            </button>
          ) : null
        }
      />
      <div className="hf-grid">
        <div className="hf-main">
          {problem ? (
            <p role="alert" className="q-run-error">
              Could not keep your request for the tour. Start a task to keep it, or try again.
            </p>
          ) : null}
          {card !== null && ready ? (
            <QuickTask
              card={card}
              held={!open}
              project={card.selectedTarget?.project.id ?? card.projects[0]?.id}
              agent={lead}
              checking={checking}
              onFull={onFull}
            />
          ) : (
            <QuickTaskWaiting />
          )}
          {card !== null && ready ? <Sessions card={card} /> : null}
        </div>
      </div>
    </main>
  )
}
