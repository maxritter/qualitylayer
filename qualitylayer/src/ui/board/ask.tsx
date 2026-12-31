import { MessageSquareText, Send, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { focusOpened } from "@/components/ui/first-focus"
import { AGENT_NAMES, isNativeAgent } from "../../core/agents/ids.ts"
import { chatRequest } from "../../core/board/ask.ts"
import { routeHash } from "../hooks-route.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import { useOptionalRuns } from "../run-context.tsx"
import { runTaskId } from "../runs-api.ts"
import { useProjectLooks } from "../sidebar/look-context.tsx"
import { projectLabel } from "../sidebar/project-model.ts"
import { agentSetupNeed } from "./agent-words.ts"
import { useBoard } from "./api.ts"
import "./ask.css"
export function AskAgent({
  project,
  name,
}: {
  project: string
  /** The project's own name; the person's look label wins when they set one. */
  name?: string
}) {
  const ref = useRef<HTMLDialogElement>(null)
  const [opened, setOpen] = useState(false)
  return (
    <>
      <AskAgentButton
        onClick={() => {
          setOpen(true)
          ref.current?.showModal()
        }}
      />
      <dialog
        ref={ref}
        className="board-ask"
        onCancel={(event) => event.stopPropagation()}
        onClose={() => setOpen(false)}
        onMouseDown={(event) => {
          // A click on the backdrop closes Ask agent only, never the card dialog beneath it.
          event.stopPropagation()
          if (event.target === event.currentTarget) ref.current?.close()
        }}
        aria-label="Ask agent"
      >
        {opened && (
          <AgentRequest
            project={project}
            name={name}
            scope="Board"
            close={() => ref.current?.close()}
          />
        )}
      </dialog>
    </>
  )
}
/** The Ask agent button; an open card shows the request in its own dialog instead of a second one. */
export function AskAgentButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      className="q-btn sm"
      aria-label="Ask agent"
      title="Ask agent"
      onClick={onClick}
    >
      <MessageSquareText size={15} />
      <span className="bb-fold">Ask agent</span>
    </button>
  )
}
function suggestionsFor(scope: string) {
  if (scope === "Board")
    return [
      "Start the next idea that is ready.",
      "Split a request into ideas, in the order they depend on each other: ",
      "Which ideas are duplicates or already done? Tell me before you archive one.",
      "Plan the next version with me: which ideas go in?",
    ]
  return ["Summarise the evidence on this card.", "Move this idea to the top without starting it."]
}

const chatProblem = (e: unknown) =>
  e instanceof Error ? e.message : "Could not start Chat. Check the agent in Settings."

export function AgentRequest({
  project,
  name,
  scope,
  close,
}: {
  project: string
  name?: string
  scope: string
  close: () => void
}) {
  const { board, error } = useBoard(project, true)
  const looks = useProjectLooks()
  // The project as the sidebar names it, not the checkout's folder.
  const label = projectLabel(
    { id: project, name: name || board?.cwd?.split(/[\\/]/).at(-1) || project },
    looks,
  )
  const runs = useOptionalRuns()
  const [agent, setAgent] = useState("")
  const [text, setText] = useState("")
  const [working, setWorking] = useState(false)
  const [problem, setProblem] = useState("")
  const agents = board?.agents?.filter(isNativeAgent) ?? []
  const chosen = agent || agents[0] || ""
  const need = agent || !board ? undefined : agentSetupNeed(board)
  const field = useRef<HTMLTextAreaElement>(null)
  useEffect(() => focusOpened(field.current), [])
  const attempt = useRef({ key: "", id: "" })
  const suggestions = suggestionsFor(scope)
  const ready = Boolean(chosen && text.trim()) && !working
  async function send() {
    if (!runs || !board?.cwd || !ready) return
    setWorking(true)
    setProblem("")
    try {
      const key = JSON.stringify([chosen, scope, text])
      if (key !== attempt.current.key) attempt.current = { key, id: crypto.randomUUID() }
      const run = await runs.start(
        chatRequest({
          project,
          cwd: board.cwd,
          scope,
          request: text,
          agent: chosen,
          key: attempt.current.id,
        }),
      )
      const task = runTaskId(run)
      runs.select(run.id)
      close()
      if (task) location.hash = routeHash({ view: "task", id: task, doc: null })
    } catch (e) {
      setProblem(chatProblem(e))
    } finally {
      setWorking(false)
    }
  }
  return (
    <>
      <header>
        <MessageSquareText size={18} />
        <strong>Ask agent</strong>
        <button className="q-btn sm quiet" type="button" aria-label="Close" onClick={close}>
          <X size={15} />
        </button>
      </header>
      <p>
        {label} · {scope}
      </p>
      <label>
        Chat with <AgentMark agent={chosen} />
        <select value={chosen} onChange={(e) => setAgent(e.target.value)}>
          {agents.map((a) => (
            <option key={a} value={a}>
              {AGENT_NAMES[a]}
            </option>
          ))}
        </select>
      </label>
      <p>This Chat can read and update the board in this project. Starting Chat uses agent time.</p>
      <textarea
        ref={field}
        aria-label="Request"
        rows={4}
        value={text}
        placeholder="What should the agent do?"
        onChange={(e) => setText(e.target.value)}
      />
      {suggestions.map((s) => (
        <button
          type="button"
          className="q-link"
          key={s}
          onClick={() => {
            setText(s)
            // One of them ends where the person goes on typing.
            field.current?.focus()
          }}
        >
          {s}
        </button>
      ))}
      <p role="status">
        {problem || error || (need && `${need.text}. `)}
        {need && !problem && !error && (
          <a className="q-link" href={routeHash({ view: "setup" })}>
            {need.action}
          </a>
        )}
      </p>
      <button
        type="button"
        className="q-btn primary"
        disabled={!runs || !board?.cwd || !ready}
        onClick={() => void send()}
      >
        <Send size={14} />
        {working ? "Starting…" : "Start chat"}
      </button>
    </>
  )
}
