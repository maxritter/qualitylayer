import {
  CheckIcon,
  ChevronDownIcon,
  ClockIcon,
  FoldVerticalIcon,
  GitBranchIcon,
  HourglassIcon,
  LockIcon,
  MessagesSquareIcon,
  PlayIcon,
  SparklesIcon,
  SquarePlusIcon,
  SquareTerminalIcon,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import type { TaskSurfaceProps } from "../interaction/props.ts"
import { WhoMark } from "../kit/WhoMark.tsx"
import { ANOTHER_AGENT_LABEL, type DecisionRoute } from "./approve-card-state.ts"

function ApproveButtonIcon({
  waiting,
  terminal,
  notReady,
  here,
}: {
  waiting: string | undefined
  terminal: boolean
  notReady: boolean
  here: boolean
}) {
  if (waiting && !terminal) return <HourglassIcon size={14} aria-hidden="true" />
  if (notReady) return <LockIcon size={14} aria-hidden="true" />
  if (terminal) {
    return here ? (
      <SquareTerminalIcon size={14} aria-hidden="true" />
    ) : (
      <SquarePlusIcon size={14} aria-hidden="true" />
    )
  }
  return <CheckIcon size={14} aria-hidden="true" />
}

function TerminalWaysToBuild({
  disabled,
  second,
  buildHere,
  onBuild,
  onChoose,
}: {
  disabled: boolean
  second: boolean
  buildHere: NonNullable<TaskSurfaceProps["buildHere"]>
  onBuild: (compact: boolean) => void
  onChoose: () => void
}) {
  const free = buildHere.available
  const gone = `${(buildHere.reason ?? "Not available").replace(/\.$/, "")}`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={second ? "outline" : "default"}
            disabled={disabled}
            aria-label="Ways to build"
          />
        }
      >
        <ChevronDownIcon size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className="review-approval-menu min-w-72"
      >
        <DropdownMenuItem disabled={!free} onClick={() => onBuild(true)}>
          <FoldVerticalIcon size={14} aria-hidden="true" />
          <span className="review-approval-copy">
            Build here, from the Plan
            <small>
              {free ? "Starts building immediately; the Plan’s files carry everything" : gone}
            </small>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!free} onClick={() => onBuild(false)}>
          <SquareTerminalIcon size={14} aria-hidden="true" />
          <span className="review-approval-copy">
            Keep this conversation
            <small>{free ? "Every build call reads the planning talk again" : gone}</small>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onChoose}>
          <SquarePlusIcon size={14} aria-hidden="true" />
          <span className="review-approval-copy">
            {ANOTHER_AGENT_LABEL}
            <small>Any agent or model · prompt to paste</small>
          </span>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function PlanApprovalOptions({
  disabled,
  second,
  buildHere,
  onContinueHere,
  onFreshBuild,
  onChoose,
  onSchedule,
}: {
  disabled: boolean
  second: boolean
  buildHere: NonNullable<TaskSurfaceProps["buildHere"]>
  onContinueHere: () => void
  onFreshBuild: () => void
  onChoose: () => void
  onSchedule: () => void
}) {
  const freshDefault = buildHere.defaultMode === "fresh"
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant={second ? "outline" : "default"}
            disabled={disabled}
            aria-label="Other ways to build"
          />
        }
      >
        <ChevronDownIcon size={14} aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        collisionPadding={8}
        className="review-approval-menu min-w-72"
      >
        {freshDefault ? (
          buildHere.available ? (
            <DropdownMenuItem onClick={onContinueHere} data-testid="menu-continue-session">
              <PlayIcon size={14} aria-hidden="true" />
              <span className="review-approval-copy">
                Continue in this session
                <small>
                  Keep {buildHere.lead ?? "this planning session"} and its warm context.
                </small>
              </span>
            </DropdownMenuItem>
          ) : (
            <DropdownMenuItem disabled>
              <MessagesSquareIcon size={14} aria-hidden="true" />
              <span className="review-approval-copy">
                Continue in this session
                <small>{`${(buildHere.reason ?? "Not available").replace(/\.$/, "")}.`}</small>
              </span>
            </DropdownMenuItem>
          )
        ) : buildHere.available || buildHere.freshAvailable ? (
          <DropdownMenuItem onClick={onFreshBuild} data-testid="menu-fresh-build">
            <SparklesIcon size={14} aria-hidden="true" />
            <span className="review-approval-copy">
              Start a fresh build session
              <small>
                Wait for this turn to end, then launch a clean session with Build defaults.
              </small>
            </span>
          </DropdownMenuItem>
        ) : (
          <DropdownMenuItem disabled>
            <MessagesSquareIcon size={14} aria-hidden="true" />
            <span className="review-approval-copy">
              Approve and build here
              <small>{`${(buildHere.reason ?? "Not available").replace(/\.$/, "")}.`}</small>
            </span>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={onChoose}>
          <GitBranchIcon size={14} aria-hidden="true" />
          <span className="review-approval-copy">
            Choose where to build
            <small>
              Opens Start the build: another agent or model, a fresh session or your own agent. You
              approve there.
            </small>
          </span>
        </DropdownMenuItem>
        <DropdownMenuItem onClick={onSchedule} data-testid="menu-schedule-build">
          <ClockIcon size={14} aria-hidden="true" />
          <span className="review-approval-copy">
            Schedule build…
            <small>Approve now, start at a chosen time or next quota reset.</small>
          </span>
        </DropdownMenuItem>
        {!freshDefault && buildHere.available && buildHere.lead ? (
          <p className="max-w-72 px-2 pt-1 pb-1.5 text-xs text-muted-foreground" role="note">
            Build here continues {buildHere.lead} in-place with its history and settings.
          </p>
        ) : null}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export function ApproveStatusNotice({
  taskId,
  reviewPending,
  reviewRunning,
  reviewLabel,
  explanation,
  waiting,
  callsLeft,
  reason,
  locked,
}: {
  taskId: string
  reviewPending: boolean
  reviewRunning: boolean
  reviewLabel: string
  explanation: string
  waiting: string | undefined
  callsLeft: boolean
  reason: string | null
  locked: string | null | undefined
}) {
  if (reviewPending) {
    return (
      <TooltipProvider>
        <Tooltip>
          <TooltipTrigger
            className="ir-plan-review-status"
            aria-label={`Plan status: ${reviewLabel}`}
            type="button"
          >
            <WhoMark who="agent" running={reviewRunning} />
            <span role="status">{reviewLabel}</span>
          </TooltipTrigger>
          <TooltipContent>{explanation} No action needed.</TooltipContent>
        </Tooltip>
      </TooltipProvider>
    )
  }
  if (waiting) {
    return (
      <span className="ir-plan-lock" role="status" data-testid="build-here-waiting">
        {waiting}
      </span>
    )
  }
  if (!callsLeft && reason) {
    return (
      <span
        className="ir-plan-lock"
        id={`plan-approval-reason-${taskId}`}
        title={locked || undefined}
      >
        {reason}
      </span>
    )
  }
  return null
}

function ApproveSplitMenu({
  second,
  buildHere,
  changes,
  terminal,
  disabled,
  waiting,
  saving,
  onDecide,
}: {
  second: boolean
  buildHere: TaskSurfaceProps["buildHere"]
  changes: number
  terminal: boolean
  disabled: boolean
  waiting: string | undefined
  saving: boolean
  onDecide: (decision: "approved" | "changes", route?: DecisionRoute) => void
}) {
  if (!buildHere || changes > 0) return null
  if (terminal) {
    return (
      <TerminalWaysToBuild
        second={second}
        disabled={disabled || saving}
        buildHere={buildHere}
        onBuild={(compact) => onDecide("approved", compact ? "compact" : "here")}
        onChoose={() => onDecide("approved", "choose")}
      />
    )
  }
  return (
    <PlanApprovalOptions
      second={second}
      disabled={(disabled && !waiting) || saving}
      buildHere={buildHere}
      onContinueHere={() => onDecide("approved", "here")}
      onFreshBuild={() => onDecide("approved", "fresh")}
      onChoose={() => onDecide("approved", "choose")}
      onSchedule={() => onDecide("approved", "schedule")}
    />
  )
}

/** The second opinion still out, said on the button that would approve without it. */
function ReviewBadge({ running, label }: { running: boolean; label: string }) {
  return (
    <span className="ir-approve-review-pill" data-testid="approve-review-badge">
      <WhoMark who="agent" running={running} />
      {label}
    </span>
  )
}

/** What a hover on Approve says: why it is locked, or what its review badge means. */
function approveTooltip({
  lockedButton,
  showReviewBadge,
  waiting,
  explanation,
}: {
  lockedButton: boolean
  showReviewBadge: boolean
  waiting: string | undefined
  explanation: string
}): string | null {
  if (lockedButton) return waiting ?? explanation
  return showReviewBadge ? explanation : null
}

export function ApprovePrimaryControl({
  taskId,
  disabled,
  saving,
  notReady,
  second,
  changes,
  reviewPending,
  reviewRunning,
  reviewLabel,
  reason,
  waiting,
  explanation,
  buildHere,
  terminal,
  here,
  approveLabel,
  onDecide,
}: {
  taskId: string
  disabled: boolean
  saving: boolean
  notReady: boolean
  /** Another move comes first: Approve stands beside it, plain. */
  second: boolean
  changes: number
  reviewPending: boolean
  reviewRunning: boolean
  reviewLabel: string
  reason: string | null
  waiting: string | undefined
  explanation: string
  buildHere: TaskSurfaceProps["buildHere"]
  terminal: boolean
  here: boolean
  approveLabel: string
  onDecide: (decision: "approved" | "changes", route?: DecisionRoute) => void
}) {
  const lockedButton = disabled || saving
  const split = Boolean(buildHere && !changes)
  const showReviewBadge = reviewPending && changes === 0 && !lockedButton
  const tooltipBody = approveTooltip({ lockedButton, showReviewBadge, waiting, explanation })
  return (
    <TooltipProvider>
      <Tooltip>
        {/* A disabled button takes no focus, so the trigger around it does: a Tab reads the reason. */}
        <TooltipTrigger
          tabIndex={lockedButton ? 0 : undefined}
          render={
            <fieldset
              className={`ir-plan-approve-target${split ? " review-approval-split" : ""}`}
              data-second={second ? "true" : undefined}
              data-review-pending={showReviewBadge ? "true" : undefined}
              aria-label={lockedButton ? "Why Approve Plan is unavailable" : undefined}
            />
          }
        >
          <Button
            variant={lockedButton || second ? "outline" : "default"}
            disabled={lockedButton}
            aria-describedby={reason ? `plan-approval-reason-${taskId}` : undefined}
            onClick={() => {
              if (!lockedButton) onDecide(changes ? "changes" : "approved")
            }}
          >
            <ApproveButtonIcon
              waiting={waiting}
              terminal={terminal}
              notReady={notReady}
              here={here}
            />
            {approveLabel}
            {showReviewBadge ? <ReviewBadge running={reviewRunning} label={reviewLabel} /> : null}
          </Button>
          <ApproveSplitMenu
            second={second}
            buildHere={buildHere}
            changes={changes}
            terminal={terminal}
            disabled={disabled}
            waiting={waiting}
            saving={saving}
            onDecide={onDecide}
          />
        </TooltipTrigger>
        {tooltipBody ? <TooltipContent>{tooltipBody}</TooltipContent> : null}
      </Tooltip>
    </TooltipProvider>
  )
}
