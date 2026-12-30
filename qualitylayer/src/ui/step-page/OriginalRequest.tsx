import { ChevronRightIcon } from "lucide-react"
import { useState } from "react"
import { scrollStop } from "@/components/ui/scroll-stop"

export function OriginalRequest({ request }: { request: string }) {
  const [open, setOpen] = useState(false)
  if (request === "") return null
  // A short one stands here whole: there is nothing to open.
  const whole = request.length <= 110 && !/[\r\n]/.test(request.trim())
  return (
    <section
      id="original-request"
      className="sp-original-request"
      aria-label="Original request"
      data-testid="original-request"
    >
      {whole ? (
        <p className="sp-original-whole">
          <b>Original request</b>
          <span>{request}</span>
        </p>
      ) : (
        <details onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary aria-label={open ? "Collapse original request" : "Read full original request"}>
            <ChevronRightIcon size={13} aria-hidden="true" />
            <b>Original request</b>
            <span className="sp-original-action">{open ? "Collapse" : "Read full request"}</span>
            {!open ? (
              <span className="sp-original-excerpt">{request.split(/\r?\n/, 1)[0]}</span>
            ) : null}
          </summary>
          <section className="sp-original-body" ref={scrollStop} aria-label="Full original request">
            <pre>{request}</pre>
          </section>
        </details>
      )}
    </section>
  )
}
