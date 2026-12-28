// What the task's agent does now, one click away wherever the agent stands: in its panel's head, and
// beside the button that opens the panel. Its helpers, running checks, a refusal, the way to stop an
// automatic start and the line that resumes it elsewhere are in here.

import { ChevronDownIcon } from "lucide-react"
import { useState } from "react"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import type { Api, TaskDetail } from "../api.ts"
import { StatusPanel } from "./StatusPanel.tsx"
import { type ObservedRun, useAgentStatus } from "./use-agent-status.ts"
import "./task-bar.css"

export function AgentChip({
  task,
  api,
  onCopy,
  observedRun,
}: {
  task: TaskDetail
  api?: Api
  onCopy: (text: string, note: string) => void
  observedRun?: ObservedRun
}) {
  const [open, setOpen] = useState(false)
  const { now, shell, nobody, words, name } = useAgentStatus(task, {
    api,
    observedRun,
    watched: open,
  })
  const said = nobody ? words : `${name} · ${words}`
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={
          <button
            type="button"
            className="tb-agent-status"
            data-testid="interaction-agent-chip"
            data-state={nobody ? "nobody" : shell.status?.state}
            aria-label={`Agent status · ${said}`}
            title={`${said}. What it does now`}
          />
        }
      >
        <ChevronDownIcon size={13} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent
        className="ir-status-popover"
        align="end"
        collisionPadding={12}
        aria-label="Agent status"
        data-testid="interaction-status-panel"
      >
        <StatusPanel
          task={task}
          shell={shell}
          now={now}
          nobody={nobody}
          onClose={() => setOpen(false)}
          onCopy={onCopy}
          observedRun={observedRun}
        />
      </PopoverContent>
    </Popover>
  )
}
