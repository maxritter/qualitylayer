import { useState } from "react"
import { toast } from "sonner"
import { writeClipboardText } from "../../../clipboard.ts"

/** The title and description for a request the person opens: on the clipboard, then with its page. */
export function useTakeAlong(text: string, footSays: boolean) {
  const [copied, setCopied] = useState(false)
  const copy = async () => {
    const went = await writeClipboardText(text)
    setCopied(went)
    if (!went)
      toast.error("Not copied", {
        description: "Select the text and copy it yourself.",
        duration: 15_000,
      })
    else if (!footSays) toast.success("Copied the title and description")
  }
  /** The text first, since the App's window is behind the browser afterwards; the page also without it. */
  const takeAlong = async (page: string | null) => {
    await copy()
    if (page !== null) window.open(page, "_blank", "noopener,noreferrer")
  }
  return { copied, copy, takeAlong }
}
