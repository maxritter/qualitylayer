// The request a person takes along to their own agent, with its Copy button.
import { BotIcon, ClipboardIcon } from "lucide-react"
import { useState } from "react"
import { Button } from "../components/ui/button.tsx"

/** Copies the prompt and says so for a moment; `onError` gets the words when the browser refuses. */
export function FactoryPrompt({
  prompt,
  disabled,
  testId,
  onCopy,
  onError,
}: {
  prompt: string
  disabled?: boolean
  testId?: string
  onCopy?: () => void
  onError: (message: string) => void
}) {
  const [copied, setCopied] = useState(false)

  async function copyPrompt() {
    onCopy?.()
    try {
      await navigator.clipboard.writeText(prompt)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      onError("Could not copy. Select the prompt text and copy it.")
    }
  }

  return (
    <div className="fac-prompt">
      <div className="fac-prompt-h">
        <BotIcon size={13} aria-hidden="true" />
        <span>Prompt for your agent</span>
        <Button size="xs" variant="outline" disabled={disabled} onClick={() => void copyPrompt()}>
          <ClipboardIcon size={12} aria-hidden="true" />
          <span>{copied ? "Copied" : "Copy prompt"}</span>
        </Button>
      </div>
      <pre data-testid={testId}>{prompt}</pre>
    </div>
  )
}
