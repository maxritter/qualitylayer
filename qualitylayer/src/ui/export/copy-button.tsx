// The copy buttons of a shared link: which of its texts was copied is said for a moment.

import { CheckIcon, CopyIcon, type LucideIcon } from "lucide-react"
import { useEffect, useState } from "react"
import { Button } from "@/components/ui/button"
import { type ClipboardText, writeClipboardText } from "../clipboard.ts"
import { Hint } from "../sidebar/Hint.tsx"

const COPIED_MS = 1800

/** Copies, and says for a moment which of the texts it was. */
export function useCopied() {
  const [copied, setCopied] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    if (copied === null) return
    const timer = setTimeout(() => setCopied(null), COPIED_MS)
    return () => clearTimeout(timer)
  }, [copied])
  const copy = async (what: string, text: ClipboardText) => {
    const done = await writeClipboardText(text).catch(() => false)
    setFailed(!done)
    setCopied(done ? what : null)
    return done
  }
  return { copied, failed, copy }
}

export type Copied = ReturnType<typeof useCopied>

export function CopyIconButton({
  what,
  text,
  clip,
  icon: Icon = CopyIcon,
  onFailed,
}: {
  what: string
  /** Read at the click, for a text that is fetched then. */
  text: () => ClipboardText
  clip: Copied
  icon?: LucideIcon
  onFailed?: () => void
}) {
  const done = clip.copied === what
  return (
    <Hint label={done ? "Copied" : `Copy ${what}`}>
      <Button
        variant="ghost"
        size="icon-sm"
        aria-label={`Copy ${what}`}
        onClick={() => void clip.copy(what, text()).then((copied) => copied || onFailed?.())}
      >
        {done ? (
          <CheckIcon className="q-share-ok" aria-hidden="true" />
        ) : (
          <Icon aria-hidden="true" />
        )}
      </Button>
    </Hint>
  )
}
