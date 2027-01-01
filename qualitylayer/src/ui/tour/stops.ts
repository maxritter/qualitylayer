// The tour's stops (App Model: onboarding-tour-next): Home's Needs you first, the Board where ideas
// wait, then one task followed from request to approval, Chat, Artifacts, Factories and Settings; one
// real control and a few words per stop. Short plays the main moments and is the default; Full plays
// every stop. Icons follow the model's meaning map: the sidebar's places (Home, Board, Artifacts,
// Factories), the header's three step marks (Plan, Implement, Verify), the build, Files, Report
// and Settings.

import {
  BadgeCheckIcon,
  CodeXmlIcon,
  Columns3Icon,
  FactoryIcon,
  FlagIcon,
  FolderIcon,
  GaugeIcon,
  HouseIcon,
  ListTreeIcon,
  type LucideIcon,
  Maximize2Icon,
  MessageCircleQuestionMarkIcon,
  MessageSquareIcon,
  NetworkIcon,
  PlusIcon,
  SettingsIcon,
  ShapesIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { type TourHost, tourBuildChoiceOpen } from "./dom.ts"
import type { CardSide } from "./geometry.ts"

export { type Box, type CardSide, placeCard } from "./geometry.ts"

/** Under this window width the task list and the right sidebar take turns in one slot (App.tsx `SLOT_MIN`). */
const SHARED_SLOT_BELOW = 1100

/** Which part of the App the stop shows; the connected example opens it. */
export type TourPlace =
  | "new-task"
  | "board"
  | "chat"
  | "artifacts"
  | "artifact-viewer"
  | "factories"
  | "settings"
  | "usage"
  | "questions"
  | "plan"
  | "build"
  | "conversation"
  | "terminal"
  | "files"
  | "report"
  | "verify"
  | "review"
  | "home"

export type TourStop = {
  id: string
  place: TourPlace
  /** What the card names the stop. */
  label: string
  icon: LucideIcon
  /** The person's own approval: the card says "You approve". */
  you?: boolean
  /** The part the ring goes around: the whole unit a person acts on. */
  sel: string
  /** A second part the ring takes in as well, when it is there; the ring is one rectangle round both. */
  also?: string
  /** One sentence. */
  text: string
  /**
   * The card tries this side of the ring first, where the page or a dialog makes room for it (the launch
   * dialog moves right, Review's and Settings' pages keep their right edge free, the Plan's summary starts
   * at the left); else below, above, right, left.
   */
  card?: CardSide
  /**
   * The App's own state this stop shows in the background (the sidebars, a tab, the Conversation or
   * Terminal view). It is applied when the stop opens and again as the page changes for a moment, since
   * the App resets its sidebars on a change of route; it must press a control only when the state is
   * wrong. `leave` runs when the tour moves on or ends. Neither writes to anything but the example, and
   * the page and preferences the tour started from are restored when it ends.
   */
  enter?: (host: TourHost) => void
  leave?: (host: TourHost) => void
}

/** What a stop keeps open behind the card. */
export type Hold = {
  /** The task list on the left. */
  nav?: boolean
  /** The right sidebar. */
  rail?: boolean
  /** Its tab: `terminal` is the Agent tab. */
  tab?: "terminal" | "files"
  /** The Agent tab's Conversation / Terminal switch. */
  view?: "Conversation" | "Terminal"
  /** A fold on the page that is shown open, so the part inside it can be seen. */
  fold?: string
}

function syncNav(host: TourHost, nav: boolean | undefined): boolean {
  if (nav === undefined || host.has("[data-testid=shell][data-nav=open]") === nav) return false
  return host.press(
    nav
      ? '[aria-label^="Show the task list"], [aria-label="Expand the task list"], [aria-label^="Menu"]'
      : '[aria-label="Hide the task list"]',
  )
}

function syncRail(host: TourHost, rail: boolean | undefined): boolean {
  if (rail === undefined || host.has("[data-rail=open]") === rail) return false
  return host.press("[data-testid=sidebar-button]")
}

function syncTab(host: TourHost, tab: Hold["tab"]): boolean {
  if (tab === undefined) return false
  const activeSelector =
    tab === "terminal"
      ? "#rs-tab-terminal[aria-selected=true], #rs-tab-conversation[aria-selected=true]"
      : `#rs-tab-${tab}[aria-selected=true]`
  return !host.has(activeSelector) && host.press(`#rs-tab-${tab}`)
}

function syncView(host: TourHost, view: Hold["view"]): boolean {
  return (
    view !== undefined &&
    !host.has("[role=radio][aria-checked=true]", view) &&
    host.press("[role=radio]", view)
  )
}

/** Press a control only when the App is not already in the wanted state. */
export const hold =
  (want: Hold) =>
  (host: TourHost): void => {
    if (syncNav(host, want.nav) || syncRail(host, want.rail) || want.rail === false) return
    if (syncTab(host, want.tab) || syncView(host, want.view)) return
    if (want.fold !== undefined) host.open(want.fold)
  }

const RAIL = "[data-testid=right-sidebar]"
/** The slices of the build, with what the agent does now at the open task. */
const BUILD_NOW = "[data-testid=build-steps]"
/** The list of a working stage: Verify's checks and reviewers with where each stands. */
const PROOF = "[data-testid=stage-list]"

export const STOPS: TourStop[] = [
  {
    id: "status",
    place: "home",
    label: "Needs you",
    icon: HouseIcon,
    // Needs you alone: the ring stops above Running.
    sel: "[data-testid=needs-you]",
    text: "Anything that needs you shows up here first, so you can step away while agents work.",
    enter: hold({ nav: true }),
  },
  {
    id: "new",
    place: "new-task",
    label: "New task",
    icon: PlusIcon,
    sel: "[data-testid=new-task]",
    card: "right",
    text: "The + starts a Task to plan a feature or fix, run by Standard or a factory you pick, or a free-form Chat.",
    // The + is in the task list: Back from Questions, which hides it, must bring it back to open the card.
    // Below 900 px the list is a sheet that closes as the card opens: it stays closed then, or the two
    // would take turns for ever (the Report stop does the same).
    enter: (host) =>
      hold({
        nav:
          window.innerWidth >= 900 ||
          !host.has("[data-testid=new-task], [data-testid=new-task-button][data-card-open]"),
      })(host),
  },
  {
    id: "board",
    place: "board",
    label: "Board",
    icon: Columns3Icon,
    // The four columns; their last ones leave the lower right corner empty for the card.
    sel: ".bb-columns",
    card: "inside",
    text: "Rank ideas, press Start on one, and follow it until it ships.",
    enter: hold({ nav: true, rail: false }),
  },
  {
    id: "questions",
    place: "questions",
    label: "Questions",
    icon: MessageCircleQuestionMarkIcon,
    sel: "[data-testid=focus-card]",
    // Its lower right corner: the question and its first choices stay readable.
    card: "inside",
    text: "For a planned change, answer your agent's first few questions right here.",
    // No agent runs in the example yet: the sidebar would stand empty beside the questions.
    enter: hold({ nav: false, rail: false }),
  },
  {
    id: "plan",
    place: "plan",
    label: "Plan",
    icon: NetworkIcon,
    you: true,
    // The task's two rows, from its name to Approve Plan, with Edit under it.
    sel: "[data-testid=interaction-topbar]",
    // Under Approve Plan, clear of the page's heading, which starts at the left.
    card: "end",
    text: "See what happens when the bank stays silent, today and after the fix, and break it yourself. Choose Edit to rewrite the page or tell the agent what to change, then approve.",
    enter: hold({ nav: false, rail: false }),
  },
  {
    id: "build",
    place: "build",
    label: "Start the build",
    icon: CodeXmlIcon,
    sel: "[role=dialog]:not(.q-tour-tip)",
    text: "Choose the lead, its helpers and workspace, then start the build.",
    card: "left",
    enter: (host) =>
      hold({ nav: false, rail: window.innerWidth >= 900 || !tourBuildChoiceOpen() })(host),
  },
  {
    id: "session",
    place: "conversation",
    label: "Follow the build",
    icon: ListTreeIcon,
    // The agent stays beside its list, and the card on the last rows.
    sel: BUILD_NOW,
    card: "right",
    text: "See each slice with its tasks, what the agent does now and which files it changed, with its conversation and Terminal beside it.",
    enter: hold({ nav: false, rail: true, tab: "terminal" }),
  },
  {
    id: "files",
    place: "files",
    label: "Agent and files",
    icon: FolderIcon,
    sel: RAIL,
    text: "Talk to your agent, switch to Terminal, or open the Plan, artifacts, reviews and changed files of this task.",
    enter: hold({ nav: false, rail: true, tab: "files" }),
  },
  {
    id: "report",
    place: "report",
    label: "Report",
    icon: FlagIcon,
    // The whole sheet, with the card beside it rather than over its fields.
    sel: "[data-testid=feedback-sheet]",
    card: "right",
    text: "Preview your bug or idea as a public GitHub issue before you send it.",
    enter: (host) =>
      hold({
        nav: window.innerWidth >= 900 || !host.has("[data-testid=feedback-sheet]"),
        // Below 1100 px the task list and the right sidebar share one slot (App.tsx `SLOT_MIN`): the list stays,
        // since the Report button lives in it, and asking for the sidebar as well would close it again.
        ...(window.innerWidth >= SHARED_SLOT_BELOW ? { rail: true, tab: "terminal" as const } : {}),
      })(host),
  },
  {
    id: "verify",
    place: "verify",
    label: "Verify",
    icon: ShieldCheckIcon,
    sel: PROOF,
    text: "Checks, security scans and independent reviewers go through the change. Open a row to see what it found.",
    // The agent's session in its Terminal stays beside the checks, the same on Next and on Back from
    // Approve the change (its Conversation tab would offer to start a verification agent instead).
    enter: (host) => {
      hold({ nav: false, rail: true })(host)
      if (host.has("[data-rail=open]") && !host.has("#rs-tab-terminal[aria-selected=true]"))
        host.press("#rs-tab-terminal")
    },
  },
  {
    id: "review",
    place: "review",
    label: "Approve the change",
    icon: BadgeCheckIcon,
    you: true,
    // The task's two rows: what was proven, the decision, and the change under Code.
    sel: "[data-testid=interaction-topbar]",
    text: "See a month of payments replayed, the failures caused on purpose and the real screens. Open Code for the change, then approve. A pull request comes after.",
    // Under Approve result, clear of the page's heading, which starts at the left.
    card: "end",
    enter: hold({ nav: false, rail: false }),
  },
  {
    id: "chat",
    place: "chat",
    label: "Chat",
    icon: MessageSquareIcon,
    // The Chat's bar: its Conversation and Terminal switch and Convert to task. The card sits under
    // Convert to task, clear of the conversation, whose text starts at the left.
    sel: "[data-testid=chat-header]",
    card: "end",
    text: "Work in full-screen Chat, follow the agent's task list, or convert it to a task when you want a planned change.",
    enter: hold({ nav: false, rail: false }),
  },
  {
    id: "artifacts",
    place: "artifacts",
    label: "Artifacts",
    icon: ShapesIcon,
    // The library's bar and its projects down to the last one; the card goes under them.
    sel: "[data-testid=artifacts-page] .lib-head",
    also: "[data-testid=artifacts-page] [data-testid=artifacts-group]:last-of-type",
    text: "Designs and documents by project, sorted with View. Open shared keeps what somebody sent you or starts a task from it.",
    enter: hold({ nav: true, rail: false }),
  },
  {
    id: "artifact-viewer",
    place: "artifact-viewer",
    label: "Open an artifact",
    icon: Maximize2Icon,
    sel: "[data-testid=artifact-header]",
    // Under the bar's right end, clear of the page's heading at the left.
    card: "end",
    text: "Choose Edit to rewrite an artifact or tell the agent what to change, and Share to send it as a link or a file.",
    enter: hold({ nav: false, rail: false }),
  },
  {
    id: "factories",
    place: "factories",
    label: "Factories",
    icon: FactoryIcon,
    // The sidebar's entry; the card goes under it, so the factories themselves stay in view.
    sel: "[data-testid=factories-place]",
    text: "The workflows your tasks run on. Open one to see its stages, set its checks and where you approve, or make your own.",
    enter: hold({ nav: true, rail: false }),
  },
  {
    id: "settings",
    place: "settings",
    label: "Settings",
    icon: SettingsIcon,
    // The agents on this computer; Settings keeps the right of its page free for the card.
    sel: "[data-testid=agent-health]",
    card: "right",
    text: "Turn agents on, check their sign-in and pick models; Machines and Memory live here too. Workflow settings are under Factories.",
  },
  {
    id: "usage",
    place: "usage",
    label: "Usage",
    icon: GaugeIcon,
    sel: "[data-testid=plan-limits]",
    card: "right",
    text: "See how much of each agent's plan is used and when its limits reset.",
  },
]

/** How much of the tour plays: the main moments (the default), or every stop. */
export type TourLength = "short" | "full"

/** The Short tour's stops, in the full tour's order. */
const SHORT_STOPS = new Set([
  "status",
  "new",
  "board",
  "questions",
  "plan",
  "build",
  "session",
  "verify",
  "review",
  "chat",
  "artifacts",
  "factories",
])

/** Every stop of the full tour. */
export const TOUR_STOPS: TourStop[] = STOPS

export const tourStops = (length: TourLength = "full"): TourStop[] =>
  length === "short" ? STOPS.filter((stop) => SHORT_STOPS.has(stop.id)) : TOUR_STOPS

/**
 * Where a tour of another length picks up: the same stop, else the closest stop before it, else its
 * first stop.
 */
export function stopInLength(from: TourStop[], at: number, to: TourStop[]): number {
  for (let index = Math.min(at, from.length - 1); index >= 0; index--) {
    const found = to.findIndex((stop) => stop.id === from[index]?.id)
    if (found >= 0) return found
  }
  return 0
}

/** The index of a place's stop. */
export const stopAt = (place: TourPlace, stops: TourStop[] = TOUR_STOPS): number =>
  stops.findIndex((stop) => stop.place === place)
