import { useEffect, useRef } from "react"
import type { TaskViewProps } from "./task-view-types.ts"

/** Opens what a focus link names (an OS notification click), once per task and surface. */
export function useTaskFocusSurface(opts: {
  taskId: string
  focusSurface: TaskViewProps["focusSurface"]
  setPanel?: (panel: "terminal") => void
  onRail: (open: boolean) => void
  showConversation: () => void
  open: (step: string, replace?: boolean) => void
  revealQuestion: (origin?: HTMLElement, replace?: boolean) => void
}) {
  const { taskId, focusSurface, setPanel, onRail, showConversation, open, revealQuestion } = opts
  const focused = useRef<string | null>(null)
  useEffect(() => {
    if (!focusSurface) {
      focused.current = null
      return
    }
    const key = `${taskId}:${focusSurface}`
    if (focused.current === key) return
    focused.current = key
    if (focusSurface === "terminal") {
      setPanel?.("terminal")
      onRail(true)
    } else if (focusSurface === "conversation") {
      showConversation()
    } else if (focusSurface === "verify") {
      // A focus link only redirects: replacing it keeps Back on the page that linked here.
      open("verify", true)
    } else if (focusSurface === "plan") {
      revealQuestion(undefined, true)
    }
  }, [focusSurface, onRail, open, revealQuestion, setPanel, showConversation, taskId])
}
