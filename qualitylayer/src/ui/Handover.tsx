// A link an agent printed opens in a browser; on a machine with the QualityLayer App that page hands
// over to it, unless this is the App's own window or the viewer clicks "Open it here instead". On a
// computer without the App the first open says why the browser is the App. A page with no key says
// how to get one.

import { type ReactNode, useEffect, useRef, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { ApiError, api } from "./api.ts"
import { Logo } from "./Logo.tsx"

/** What opens QualityLayer in a browser with its key: the App when installed, else this browser. */
const OPEN_COMMAND = "qualitylayer app"

export type Page = {
  /** The server found an App on this machine (the shell carries `data-app`). */
  app: boolean
  /** The App's own window adds `in=app` to its address, so it never hands over to itself. */
  inApp: boolean
  /** An explicit browser request stays here even when the native App is installed. */
  inBrowser?: boolean
  hash: string
}

export const pageOf = (doc: Document = document, where: Location = window.location): Page => ({
  app: doc.documentElement.dataset.app === "1",
  // A machine's page framed by another computer's App is in an App too: it never hands over to the
  // App of the machine it runs on, and it shows no browser welcome.
  inApp: ["app", "machine"].includes(new URLSearchParams(where.search).get("in") ?? ""),
  inBrowser: new URLSearchParams(where.search).get("in") === "browser",
  hash: where.hash,
})

/** The App link for the place this page was opened at, or null where the page stays the page. */
const targetOf = (page: Page): string | null =>
  page.app && !page.inApp && !page.inBrowser
    ? `qualitylayer://${page.hash.replace(/^#\/?/, "")}`
    : null

const openLink = (link: string) => {
  window.location.href = link
}

/** A choice kept for this tab (stay) or this browser (the welcome was seen); storage may be blocked. */
const kept = {
  get: (store: "session" | "local", key: string): boolean => {
    try {
      return (store === "session" ? sessionStorage : localStorage).getItem(key) === "1"
    } catch {
      return false
    }
  },
  set: (store: "session" | "local", key: string): void => {
    try {
      ;(store === "session" ? sessionStorage : localStorage).setItem(key, "1")
    } catch {
      // The choice then lasts until the page reloads.
    }
  },
}

const STAY = "ql-stay-in-browser"
const WELCOMED = "ql-browser-welcome"

const Card = ({
  title,
  centred = false,
  children,
}: {
  title: string
  centred?: boolean
  children: ReactNode
}) => (
  <div className="q-onb" data-testid="blocked">
    <div className={`q-onb-card ${centred ? "centred" : "narrow"}`}>
      <h1>
        <Logo className="size-6" />
        {title}
      </h1>
      {children}
    </div>
  </div>
)

/** The first open on a computer without the App: why the browser is the App, and keeping it signed in. */
function BrowserWelcome({
  remember,
  onOpen,
  onNoKey,
}: {
  remember: () => Promise<void>
  onOpen: () => void
  /** The server does not know this browser: the page says how to get a key instead. */
  onNoKey: () => void
}) {
  const [keep, setKeep] = useState(true)
  const [working, setWorking] = useState(false)
  const [failed, setFailed] = useState(false)
  const go = async () => {
    setWorking(true)
    setFailed(false)
    try {
      if (keep) await remember()
      onOpen()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) return onNoKey()
      setFailed(true)
      setWorking(false)
    }
  }
  return (
    <Card title="QualityLayer in this browser">
      <p>QualityLayer runs in this browser for this computer.</p>
      <label
        htmlFor="remember-browser"
        className="flex items-center justify-between gap-4 rounded-xl border border-border px-4 py-3.5"
      >
        <span className="grid gap-0.5">
          <span className="text-[13.5px] font-medium">Remember this browser</span>
          <span className="text-[12.5px] text-muted-foreground">
            Links open here for the next 30 days.
          </span>
        </span>
        <Switch id="remember-browser" checked={keep} onCheckedChange={setKeep} />
      </label>
      {failed ? (
        <p role="alert" className="alert">
          Could not remember this browser. Try again, or turn Remember this browser off.
        </p>
      ) : null}
      <div className="foot">
        <button
          type="button"
          className="q-btn primary end"
          disabled={working}
          onClick={() => void go()}
        >
          Open QualityLayer
        </button>
      </div>
    </Card>
  )
}

export function Handover({
  page = pageOf(),
  open = openLink,
  remember = () => api.rememberBrowser(),
  children,
}: {
  page?: Page
  open?: (link: string) => void
  /** Keeps this browser signed in for 30 days; the welcome on a computer without the App offers it. */
  remember?: () => Promise<void>
  children: ReactNode
}) {
  const target = targetOf(page)
  // Staying is this tab's choice: it survives a reload, and no later change of address hands over again.
  const [state, setState] = useState<"handed" | "stay">(
    target === null || kept.get("session", STAY) ? "stay" : "handed",
  )
  const handed = useRef(false)
  useEffect(() => {
    if (target === null || state === "stay" || handed.current) return
    handed.current = true
    open(target)
  }, [target, open, state])

  // A computer without the App, opened at its front door for the first time.
  const atHome = page.hash === "" || page.hash === "#/" || page.hash === "#"
  const [welcomed, setWelcomed] = useState(
    page.app || page.inApp || !atHome || kept.get("local", WELCOMED),
  )
  const [noKey, setNoKey] = useState(false)

  if (noKey) return <NoKey />
  if (!welcomed)
    return (
      <BrowserWelcome
        remember={remember}
        onNoKey={() => setNoKey(true)}
        onOpen={() => {
          kept.set("local", WELCOMED)
          setWelcomed(true)
        }}
      />
    )
  if (state === "stay") return children
  return (
    <Card title="Opening the QualityLayer App" centred>
      <p>
        An opening was requested. If the App did not open, you can keep working in this browser.
      </p>
      <button
        type="button"
        className="q-link"
        onClick={() => {
          kept.set("session", STAY)
          setState("stay")
        }}
      >
        Open it here instead
      </button>
    </Card>
  )
}

/** The page of a browser the server does not know: the key is never in a link, so it has to be paired. */
export function NoKey() {
  const [copied, setCopied] = useState<"yes" | "failed" | null>(null)
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(OPEN_COMMAND)
      setCopied("yes")
    } catch {
      setCopied("failed")
    }
  }
  return (
    <Card title="This browser has no key for QualityLayer yet">
      <p>
        Run <code>{OPEN_COMMAND}</code> in a terminal where QualityLayer runs, or open the link it
        printed. QualityLayer then opens here.{" "}
        <button type="button" className="q-link" onClick={() => void copy()}>
          {copied === "yes" ? "Copied" : "Copy"}
        </button>
      </p>
      {copied === "failed" ? (
        <p role="alert" className="alert">
          Could not copy. Select the command to copy it, or try again.
        </p>
      ) : null}
      <div className="foot">
        <button type="button" className="q-btn" onClick={() => window.location.reload()}>
          Try again
        </button>
      </div>
    </Card>
  )
}
