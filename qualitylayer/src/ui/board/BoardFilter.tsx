// The Board's one filter: what needs the person, what waits, a label, an agent, a machine or the archive.

import {
  Archive,
  Check,
  ChevronDown,
  Flag,
  Layers,
  LockKeyhole,
  Monitor,
  SlidersHorizontal,
  Sparkles,
  Tag,
  UserRound,
} from "lucide-react"
import type { ReactNode } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { AGENT_DISPLAY_ORDER } from "../../core/agents/ids.ts"
import type { BoardCard } from "../../core/board/types.ts"
import { AgentMark } from "../kit/marks/AgentMark.tsx"
import type { BoardView } from "./BoardHeader.tsx"
import { labelsInUse } from "./card-draft.ts"
import { MenuChoice } from "./MenuChoice.tsx"
import { agentName, type BoardMachine, cardMachine, visibleCards } from "./presentation.ts"

type Choice = { id: string; name: string; icon: ReactNode; counted?: boolean }
type Group = { name: string; titled?: boolean; choices: Choice[] }

const ALL: Choice = { id: "all", name: "All cards", icon: <Layers size={14} aria-hidden="true" /> }
const CARDS: Choice[] = [
  ALL,
  {
    id: "needs-you",
    name: "Needs you",
    icon: <UserRound size={14} aria-hidden="true" />,
    counted: true,
  },
  {
    id: "blocked",
    name: "Waiting for another card",
    icon: <LockKeyhole size={14} aria-hidden="true" />,
    counted: true,
  },
  { id: "high", name: "High priority", icon: <Flag size={14} aria-hidden="true" />, counted: true },
]
const ARCHIVED: Choice = {
  id: "archived",
  name: "Archived",
  icon: <Archive size={14} aria-hidden="true" />,
  counted: true,
}

const labelChoice = (name: string): Choice => ({
  id: `label:${name}`,
  name,
  icon: <Tag size={14} aria-hidden="true" />,
  counted: true,
})
const agentChoice = (id: string): Choice => ({
  id,
  name: agentName(id),
  icon: <AgentMark agent={id} />,
})
const machineChoice = (id: string, name: string): Choice => ({
  id: `machine:${id}`,
  name,
  icon: <Monitor size={14} aria-hidden="true" />,
})

/** The labels, agents and machines some card uses; the chosen one stays listed when its last card left. */
function filterGroups(cards: BoardCard[], filter: string, machines?: BoardMachine[]): Group[] {
  const [kind, value = ""] = filter.split(/:(.*)/s)
  const agents = AGENT_DISPLAY_ORDER.filter(
    (id) => id === filter || cards.some((card) => card.agent === id),
  )
  const chosenMachine = kind === "machine" && value !== "local" ? [value] : []
  const elsewhere = [...new Set([...cards.map(cardMachine), ...chosenMachine])].filter(
    (id): id is string => !!id,
  )
  const named = elsewhere.map((id) =>
    machineChoice(id, machines?.find((machine) => machine.id === id)?.name ?? id),
  )
  return [
    { name: "Cards", choices: CARDS },
    {
      name: "Label",
      titled: true,
      choices: labelsInUse(cards, kind === "label" ? value : undefined).map(labelChoice),
    },
    { name: "Agent", titled: true, choices: agents.map(agentChoice) },
    {
      name: "Machine",
      titled: true,
      choices:
        named.length || kind === "machine" ? [machineChoice("local", "This Mac"), ...named] : [],
    },
    { name: "Archive", choices: [ARCHIVED] },
  ].filter(({ choices }) => choices.length > 0)
}

/** The Board's one switch: whether an agent reads each idea the person adds. */
function SortNew({ sorting }: { sorting?: BoardView["sorting"] }) {
  if (!sorting) return null
  return (
    <DropdownMenuGroup aria-label="New ideas">
      <DropdownMenuSeparator />
      <DropdownMenuItem role="menuitemcheckbox" aria-checked={sorting.on} onClick={sorting.toggle}>
        <Sparkles size={14} aria-hidden="true" />
        <span className="bb-menu-two">
          Sort new ideas
          <small>An agent reads each one. Uses agent time.</small>
        </span>
        <span className="bb-menu-end">{sorting.on && <Check size={14} aria-hidden="true" />}</span>
      </DropdownMenuItem>
    </DropdownMenuGroup>
  )
}

export function BoardFilter({ view: { filters, owners, machines, sorting } }: { view: BoardView }) {
  const { filter, setFilter } = filters
  const cards = owners.flatMap(({ board }) => board.cards.filter((c) => c.state !== "archived"))
  const groups = filterGroups(cards, filter, machines)
  const chosen = groups.flatMap(({ choices }) => choices).find(({ id }) => id === filter) ?? ALL
  const active = chosen !== ALL
  // As many as choosing it shows.
  const count = (id: string) =>
    owners.reduce((sum, { board }) => sum + visibleCards(board, "", id).length, 0)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className={`q-btn sm ${active ? "bb-filter-on" : ""}`}
        aria-label={active ? `Filter: ${chosen.name}` : "Filter"}
        title={active ? chosen.name : "Filter cards"}
      >
        {active ? chosen.icon : <SlidersHorizontal size={14} aria-hidden="true" />}
        <span className="bb-status-text">{active ? chosen.name : "Filter"}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[210px]">
        {groups.map(({ name, titled, choices }, at) => (
          <DropdownMenuGroup key={name} aria-label={name}>
            {at > 0 && <DropdownMenuSeparator />}
            {titled && (
              <p className="bb-menu-name" aria-hidden="true">
                {name}
              </p>
            )}
            {choices.map(({ id, name: label, icon, counted }) => (
              <MenuChoice
                key={id}
                icon={icon}
                name={label}
                count={counted ? count(id) : undefined}
                on={id === chosen.id}
                pick={() => setFilter(id)}
              />
            ))}
          </DropdownMenuGroup>
        ))}
        <SortNew sorting={sorting} />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
