import {
  AppWindowIcon,
  ArrowLeftIcon,
  ArrowUpRightIcon,
  SquareTerminalIcon,
  XIcon,
} from "lucide-react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import { OUTSIDE_TITLE } from "./AgentTab.tsx"

/** What the Agent tab shows: the built-in agent, or a plain terminal in its folder. */
export type AgentTabMode = "agent" | "shell"

/**
 * The Agent tab's rows in its session menu. Beside the agent: open (or return to) the plain terminal, and run
 * outside QualityLayer while no App session runs. Beside a plain terminal: back to the agent, and close it.
 */
export function AgentTabMenu({
  mode,
  live,
  shellLive,
  canClose,
  onShell,
  onBack,
  onClose,
  onOutside,
  onContinueHere,
  approvalReady = false,
}: {
  mode: AgentTabMode
  /** An App session is shown and running in the tab. */
  live: boolean
  /** A plain terminal still runs for this task or artifact. */
  shellLive: boolean
  /** This window may end the plain terminal. */
  canClose: boolean
  onShell: () => void
  onBack: () => void
  onClose: () => void
  /** Absent while the launch card that holds the request is not drawn. */
  onOutside?: () => void
  /** The task's lead runs outside the App: take it into the App instead of running outside. */
  onContinueHere?: () => void
  approvalReady?: boolean
}) {
  if (mode === "shell")
    return (
      <>
        <DropdownMenuItem onClick={onBack}>
          <ArrowLeftIcon size={14} aria-hidden="true" />
          Back to the agent
        </DropdownMenuItem>
        {shellLive && canClose ? (
          <DropdownMenuItem onClick={onClose}>
            <XIcon size={14} aria-hidden="true" />
            Close terminal
          </DropdownMenuItem>
        ) : null}
      </>
    )
  return (
    <>
      {onContinueHere && !approvalReady ? (
        <DropdownMenuItem onClick={onContinueHere}>
          <AppWindowIcon size={14} aria-hidden="true" />
          Continue it here
        </DropdownMenuItem>
      ) : null}
      <DropdownMenuItem onClick={onShell}>
        <SquareTerminalIcon size={14} aria-hidden="true" />
        {shellLive ? "Return to the plain terminal" : "Open a plain terminal"}
        {shellLive ? <span className="q-menu-hint">Running</span> : null}
      </DropdownMenuItem>
      {!live && onOutside && !onContinueHere && !approvalReady ? (
        <DropdownMenuItem onClick={onOutside}>
          <ArrowUpRightIcon size={14} aria-hidden="true" />
          {`${OUTSIDE_TITLE}…`}
        </DropdownMenuItem>
      ) : null}
    </>
  )
}
