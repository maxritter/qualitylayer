import { ChevronRightIcon } from "lucide-react"
import { useState } from "react"
import { scrollStop } from "@/components/ui/scroll-stop"
import { askedIn } from "../../core/integrations/ticket-request.ts"
import type { TaskSummary } from "../api.ts"

type Ticket = TaskSummary["ticket"]

/** The words with the ticket by its name and title where only its address stands. */
function Words({ text, name, ticket }: { text: string; name: string; ticket: Ticket }) {
  if (ticket === undefined) return text
  const at = text.indexOf(ticket.url)
  const link = (
    <a href={ticket.url} target="_blank" rel="noreferrer">
      {name}
    </a>
  )
  if (text === "") return link
  if (at < 0) return text
  return (
    <>
      {text.slice(0, at)}
      {link}
      {text.slice(at + ticket.url.length)}
    </>
  )
}

/** About three lines: one as long stands here whole, and there is nothing to open. */
const SHORT = 320

export function OriginalRequest({ request, ticket }: { request: string; ticket?: Ticket }) {
  const [open, setOpen] = useState(false)
  const asked = ticket ? askedIn(request) : { words: request, title: "" }
  const text = asked.words.trim()
  const name = [ticket?.label, asked.title].filter(Boolean).join(": ")
  if (request === "") return null
  const words = <Words text={text} name={name} ticket={ticket} />
  const whole = text.length <= SHORT && !/[\r\n]/.test(text)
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
          <span>{words}</span>
        </p>
      ) : (
        <details onToggle={(event) => setOpen(event.currentTarget.open)}>
          <summary aria-label={open ? "Collapse original request" : "Read full original request"}>
            <ChevronRightIcon size={13} aria-hidden="true" />
            <b>Original request</b>
            <span className="sp-original-action">{open ? "Collapse" : "Read full request"}</span>
            {!open ? (
              <span className="sp-original-excerpt">{text.split(/\r?\n/, 1)[0]}</span>
            ) : null}
          </summary>
          <section className="sp-original-body" ref={scrollStop} aria-label="Full original request">
            <pre>{words}</pre>
          </section>
        </details>
      )}
    </section>
  )
}
