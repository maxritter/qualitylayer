import { chooseWindowView } from "./agent-window/conversation/view-choice.ts"
import type { useTerminalLayout } from "./agent-window/layout.tsx"
import { StartupPromptCard } from "./run/StartupPromptCard.tsx"
import type { RunWindow } from "./run-context.tsx"
import type { SidebarTab } from "./sidebar/RightSidebar.tsx"

/** What the agent's own program asks before it starts, while its window is not in view. */
export function StartupPromptSlot({
  startupRun,
  startupAgent,
  railOpen,
  terminalLayout,
  showSidebar,
}: {
  startupRun: RunWindow | undefined
  startupAgent: string
  railOpen: boolean
  terminalLayout: ReturnType<typeof useTerminalLayout>
  showSidebar: (tab: SidebarTab | "comments") => void
}) {
  if (startupRun?.startupPrompt === undefined || (railOpen && terminalLayout?.panel === "terminal"))
    return null
  return (
    <div className="q-body pb-0" data-testid="startup-prompt-slot">
      <StartupPromptCard
        agent={startupAgent}
        kind={startupRun.startupPrompt}
        onOpen={() => {
          chooseWindowView(startupRun.id, "terminal")
          showSidebar("files")
          terminalLayout?.setPanel("terminal")
        }}
      />
    </div>
  )
}
