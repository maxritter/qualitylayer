import { Clock3, Layers, MessageSquareText, Plus } from "lucide-react"
import { recentFirst } from "../../core/board/order.ts"
import type { ProjectBoard } from "../../core/board/types.ts"
import type { Route } from "../hooks-route.ts"
import { BoardLine } from "./BoardLists.tsx"
import { BoardButton, type BoardTab } from "./BoardParts.tsx"
import { agentName, cardStatus } from "./presentation.ts"

export function AllLists({
  groups,
  tab,
  open,
  go,
  add,
}: {
  groups: ProjectBoard[]
  tab: BoardTab
  open: (id: string, project: string) => void
  go: (route: Route) => void
  add: () => void
}) {
  if (tab === "Inbox") {
    const reports = groups.flatMap((g) => g.board.inbox.map((item) => ({ g, item })))
    return (
      <section aria-label="Feedback inbox">
        <div className="bb-row bb-tools">
          <BoardButton icon={Plus} onClick={add}>
            Add feedback
          </BoardButton>
        </div>
        {reports.map(({ g, item }) => (
          <BoardLine
            key={`${g.project}:${item.id}`}
            icon={MessageSquareText}
            title={item.text}
            note={`${g.name} · ${item.source}`}
            onClick={() => go({ view: "board", project: g.project, inbox: true })}
          />
        ))}
        {!reports.length && <p className="bb-empty">No feedback yet.</p>}
      </section>
    )
  }
  if (tab === "Activity") {
    const events = groups
      .flatMap((g) => g.board.activity.map((item, index) => ({ g, item, index })))
      .sort((a, b) => b.item.at - a.item.at)
    return (
      <section aria-label="Activity">
        {events.map(({ g, item, index }) => (
          <BoardLine
            key={`${g.project}:${index}`}
            icon={Clock3}
            title={item.text}
            note={[g.name, agentName(item.actor), new Date(item.at).toLocaleString()].join(" · ")}
            onClick={
              item.card && g.board.cards.some((entry) => entry.id === item.card)
                ? () => open(item.card ?? "", g.project)
                : undefined
            }
          />
        ))}
        {!events.length && <p className="bb-empty">No activity yet.</p>}
      </section>
    )
  }
  const history = groups
    .flatMap((g) =>
      g.board.cards
        .filter((c) => c.state === "archived" || c.state === "shipped")
        .map((card) => ({ g, card })),
    )
    .sort((a, b) => recentFirst(a.card, b.card))
  return (
    <section aria-label="History">
      {history.map(({ g, card }) => (
        <BoardLine
          key={`${g.project}:${card.id}`}
          icon={Layers}
          title={card.title}
          note={[g.name, card.id, cardStatus(card) || "Archived"].join(" · ")}
          onClick={() => open(card.id, g.project)}
        />
      ))}
      {!history.length && <p className="bb-empty">No shipped or archived ideas yet.</p>}
    </section>
  )
}
