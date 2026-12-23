// The sidebar's foot: the update line, the trial's last days, then two rows. Row one is the avatar (its
// tooltip and menu say the name and the plan; the menu leads to the licence and the plans) beside the usage block (Plan limits for agents on
// a plan, Usage for agents billed by use). Row two is Settings, Docs, Theme and Report.

import { cn } from "cn"
import {
  BookOpenIcon,
  ExternalLinkIcon,
  HourglassIcon,
  KeyRoundIcon,
  MessageSquarePlusIcon,
  MoonIcon,
  SettingsIcon,
  SunIcon,
} from "lucide-react"
import type { ReactElement, ReactNode } from "react"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { BUY_URL } from "../../core/licensing-client/links.ts"
import type { Identity, Licence } from "../api.ts"
import type { Route } from "../hooks.ts"
import { appShortcut, CHORD } from "../kit/command-keys.ts"
import { daysWords, planLine, TRIAL_ENDING_DAYS } from "../licence-words.ts"
import { initialsOf } from "../model.ts"
import { UsageFoot } from "./UsageFoot.tsx"

/** The docs start page opens with the explainer videos. */
const DOCS_URL = "https://qualitylayer.dev/docs/"

/** One icon button of the foot: 30 px, a 16 px icon, an aria-label and the same words as a tooltip. */
function FootIcon({ label, children }: { label: string; children: ReactElement }) {
  return (
    <Tooltip>
      <TooltipTrigger render={children} />
      <TooltipContent side="top">{label}</TooltipContent>
    </Tooltip>
  )
}

const AUTHOR_URL = "https://maxritter.net"

/** The trial's last days, and that it ended (Home's card says that itself); a plan shows nothing here. */
function TrialLine({ licence, onHome }: { licence: Licence | null; onHome: boolean }) {
  const ended = licence?.state === "trial_expired" && !onHome
  const days = licence?.daysLeft ?? 0
  const ending =
    licence?.state === "active" && licence.tier === "trial" && days <= TRIAL_ENDING_DAYS
  if (!ended && !ending) return null
  let says = daysWords(days)
  if (ended) says = "Trial ended"
  else if (days < 1) says = "Trial ends today"
  return (
    <a
      className="q-up q-update"
      href={licence.buy || BUY_URL}
      target="_blank"
      rel="noopener noreferrer"
      data-testid="trial-line"
    >
      <HourglassIcon className="size-3.5 shrink-0" aria-hidden="true" />
      <b>{says}</b>
      <span className="q-update-go">Choose a plan</span>
    </a>
  )
}

function Account({
  identity,
  licence,
  go,
}: {
  identity: Identity | null
  licence: Licence | null
  go: (route: Route) => void
}) {
  const called = identity?.name?.trim() ?? ""
  const who = called !== "" ? called : "You"
  const plan = licence === null ? "" : planLine(licence)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <button
            type="button"
            className="q-me"
            aria-label="Account"
            title={plan === "" ? who : `${who} · ${plan}`}
            data-testid="account"
          />
        }
      >
        <span className="q-av">{called !== "" ? initialsOf(called) : "ME"}</span>
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" className="w-60">
        <div className="min-w-0 px-2 py-1.5" data-testid="account-who">
          <span className="block truncate text-sm">{who}</span>
          {plan === "" ? null : (
            <small className="block truncate text-xs text-muted-foreground">{plan}</small>
          )}
        </div>
        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={() => go({ view: "settings", tab: "licence" })}>
          <KeyRoundIcon className="size-3.5" aria-hidden="true" />
          Licence and billing
        </DropdownMenuItem>
        <DropdownMenuItem
          render={<a href={licence?.buy || BUY_URL} target="_blank" rel="noopener noreferrer" />}
        >
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          Plans and pricing
        </DropdownMenuItem>
        <DropdownMenuItem
          render={<a href={AUTHOR_URL} target="_blank" rel="noopener noreferrer" />}
        >
          <ExternalLinkIcon className="size-3.5" aria-hidden="true" />
          Made by Max Ritter
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        <div className="px-2 py-1.5 text-xs text-muted-foreground" data-testid="version">
          QualityLayer {identity?.version ?? ""}
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function SidebarFoot({
  update,
  identity,
  licence,
  route,
  go,
  now,
  theme,
  onToggleTheme,
  feedbackOpen,
  onFeedback,
}: {
  /** The "Update ready" line, above the rest. */
  update?: ReactNode
  /** The running version and the name the person set. */
  identity: Identity | null
  licence: Licence | null
  route: Route
  go: (route: Route) => void
  now: number
  theme: "light" | "dark"
  onToggleTheme: () => void
  feedbackOpen?: boolean
  onFeedback?: () => void
}) {
  const nextTheme = theme === "dark" ? "Light theme" : "Dark theme"
  return (
    <div className="q-foot">
      {update}
      <TrialLine licence={licence} onHome={route.view === "home"} />
      <div className="q-footid">
        <Account identity={identity} licence={licence} go={go} />
        <UsageFoot go={go} now={now} />
      </div>
      <TooltipProvider delay={300}>
        <div className="q-footrow">
          <FootIcon label={appShortcut("Settings", CHORD.settings)}>
            <button
              type="button"
              className={cn("q-ic", route.view === "settings" && "on")}
              aria-label="Settings"
              aria-current={route.view === "settings" ? "page" : undefined}
              onClick={() => go({ view: "settings" })}
            >
              <SettingsIcon className="size-4" aria-hidden="true" />
            </button>
          </FootIcon>
          <FootIcon label="Docs">
            <a
              className="q-ic"
              href={DOCS_URL}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Docs"
            >
              <BookOpenIcon className="size-4" aria-hidden="true" />
            </a>
          </FootIcon>
          <FootIcon label={nextTheme}>
            <button
              type="button"
              className="q-ic"
              aria-label={nextTheme}
              onClick={onToggleTheme}
              data-testid="theme-toggle"
            >
              {theme === "dark" ? (
                <SunIcon className="size-4" aria-hidden="true" />
              ) : (
                <MoonIcon className="size-4" aria-hidden="true" />
              )}
            </button>
          </FootIcon>
          <FootIcon label="Report a bug or suggest an improvement">
            <button
              type="button"
              className={cn("q-fbtn q-public-report", feedbackOpen === true && "on")}
              aria-expanded={feedbackOpen === true}
              aria-haspopup="dialog"
              onClick={onFeedback}
              data-testid="feedback-button"
              aria-label="Report a bug or suggest an improvement"
              title="Report a bug or suggest an improvement"
            >
              <MessageSquarePlusIcon className="size-4" aria-hidden="true" />
              <span className="q-report-full">Report bug / idea</span>
              <span className="q-report-medium">Bug / idea</span>
              <span className="q-report-compact">Report</span>
            </button>
          </FootIcon>
        </div>
      </TooltipProvider>
    </div>
  )
}
