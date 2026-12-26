// A browser paired without the key may read, never decide. Its buttons say so before a click.
import type { ReactNode } from "react"
import { WATCH_ONLY } from "../../core/watch-only.ts"
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "../components/ui/tooltip.tsx"
import { useOptionalRuns } from "../run-context.tsx"

/** Whether this browser may only watch; false until the App has said. */
export const useWatchOnly = (): boolean => useOptionalRuns()?.support?.canConfigure === false

/** Disabled buttons with their reason on hover and focus. */
export function WatchOnlyHint({ on, children }: { on: boolean; children: ReactNode }) {
  if (!on) return children
  return (
    <TooltipProvider>
      <Tooltip>
        {/* A disabled button takes no focus, so the trigger around it does: a Tab reads the reason. */}
        <TooltipTrigger
          tabIndex={0}
          render={<fieldset className="ir-plan-approve-target" aria-label={WATCH_ONLY} />}
        >
          {children}
        </TooltipTrigger>
        <TooltipContent>{WATCH_ONLY}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  )
}
