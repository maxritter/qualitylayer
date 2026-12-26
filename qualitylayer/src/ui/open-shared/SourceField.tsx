// Where a shared page comes from: a link, pasted alone or with its password, or an HTML file.

import { FileUpIcon } from "lucide-react"
import { useRef } from "react"
import { Button } from "@/components/ui/button"
import { sharedIn } from "../../core/share/link.ts"

export function SourceField({
  text,
  fileName,
  onText,
  onFile,
}: {
  text: string
  fileName: string | null
  onText: (text: string) => void
  onFile: (file: File) => void
}) {
  const picker = useRef<HTMLInputElement | null>(null)
  return (
    <div className="os-field">
      <input
        type="text"
        className="os-mono"
        aria-label="Link"
        placeholder={fileName ?? "Paste a link"}
        data-file={fileName !== null || undefined}
        // Pasted together with its password, the link stands here alone.
        value={(text.includes("\n") ? sharedIn(text)?.link : undefined) ?? text}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => onText(event.target.value)}
        onPaste={(event) => {
          // Share copies the link and its password on two lines; a field keeps one.
          const pasted = event.clipboardData.getData("text/plain")
          if (!pasted.includes("\n")) return
          event.preventDefault()
          onText(pasted.trim())
        }}
      />
      <Button variant="outline" size="sm" onClick={() => picker.current?.click()}>
        <FileUpIcon aria-hidden="true" />
        Choose HTML file
      </Button>
      <input
        ref={picker}
        type="file"
        accept=".html,.htm,text/html"
        hidden
        data-testid="shared-file"
        onChange={(event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (file) onFile(file)
        }}
      />
    </div>
  )
}
