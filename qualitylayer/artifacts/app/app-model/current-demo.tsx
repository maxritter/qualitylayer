// The mounted views use the App component and the same fixtures as /app-demo/.
import "../../../src/ui/globals.css"
import { createRoot, type Root } from "react-dom/client"
import { App } from "../../../src/ui/App.tsx"
import { createDemoApi } from "../../../src/ui/demo/api.ts"
import { withDemoConfig } from "../../../src/ui/demo/config.ts"
import { demoAnswers } from "../../../src/ui/demo/fetch.ts"
import { galleryConversation } from "../../../src/ui/demo/gallery-conversation.ts"
import { homeDayFrom, withHomeDay } from "../../../src/ui/demo/home-day.ts"
import { demoTaskHash } from "../../../src/ui/demo/identity.ts"
import { BUG_STATES, calmFrom } from "../../../src/ui/demo/items.ts"
import { createDemoRunAdapter } from "../../../src/ui/demo/main-setup.ts"
import { openFromAddress } from "../../../src/ui/demo/open-steps.ts"
import { MOMENT_IDS, type Moment } from "../../../src/ui/demo/task/moments.ts"
import { refreshMakekitAvailability } from "../../../src/ui/makekit-availability.ts"
import { loadMermaidFrom } from "../../../src/ui/reader/MermaidBlock.tsx"
import { loadFragmentsFrom } from "../../../src/ui/reader/fragments.ts"
import { loadDiffsFrom } from "../../../src/ui/review-workspace/load.ts"
import { asNativeShell } from "../../../src/ui/native-shell.ts"
import { tourExampleApi } from "../../../src/ui/tour/example.ts"
import { withStopState } from "./stop-states.ts"

// The artifact frame has an opaque origin. Resolve local demo paths without using the parent App.
loadMermaidFrom(() => import("mermaid"))
loadFragmentsFrom(() => import("../../../src/ui/reader/fragments-entry.ts"))
loadDiffsFrom(() => import("../../../src/ui/review-workspace/diffs-entry.ts"), null)
const fixtureBase = "https://app-model.invalid/"
let answer = demoAnswers("", undefined, { base: fixtureBase })
window.fetch = async (input, init) =>
  (await answer(input, init)) ??
  new Response("Unavailable in the App Model fixture", { status: 503 })

/** The viewer hands a page its query beside the address, which a sandboxed frame does not have. */
const previewQuery = () =>
  new URLSearchParams(
    String((window as { QL_PREVIEW_QUERY?: string }).QL_PREVIEW_QUERY ?? window.location.search),
  )

function singleView(view: "appearance" | "board" | "product" | "canvas" | "factory" | "home") {
  const shell = document.getElementById("current-demo-root")
  if (!shell) throw new Error("Missing App Model preview")
  if(view==="canvas")window.location.hash=demoTaskHash("#/task/demo/artifacts%2Fbilling-mode.html")
  else if (view === "appearance") window.location.hash = "#/settings/appearance"
  else if (view === "factory") window.location.hash = "#/factories/platform/acme-delivery"
  else if (view === "home") window.location.hash = "#/"
  else if (!window.location.hash || window.location.hash === "#/")
    window.location.hash = view === "product" ? "#/product" : "#/board"
  // ?home=running and ?home=new show the other quiet days; ?home=busy the demo's own Home.
  const asked = previewQuery()
  const demo = withHomeDay(
    createDemoApi(
      () => window.dispatchEvent(new Event("focus")),
      "plan",
      view !== "appearance" ? calmFrom("") : undefined,
    ),
    view !== "home" || asked.get("home") === "busy" ? undefined : (homeDayFrom(`?${asked}`) ?? "quiet"),
  )
  answer = demoAnswers("", demo.board, { base: fixtureBase, product: view !== "appearance", pages: demo.api })
  if (view !== "appearance") void refreshMakekitAvailability()
  const api = asNativeShell(tourExampleApi(demo.api))
  const theme = document.documentElement.dataset.theme
  if (theme === "light" || theme === "dark") void api.putConfig({ theme })
  window.addEventListener("ql:artifact-mode", (event) => {
    void api.putConfig({ theme: (event as CustomEvent).detail.theme })
  })
  // The Studio starts an agent, so its page needs the demo's launch support too.
  const runs = view === "factory" || view === "home" ? createDemoRunAdapter(demo.runs) : demo.runs
  createRoot(shell).render(<App api={api} look={demo.look} runAdapter={runs} events={false} />)
}

/**
 * One moment of the demo, for the pages that show one part of the App: `data-moment` names it, `data-run`
 * another state of its session than ready, `data-route` another place than the demo's task, `data-open` what is clicked open first (the demo's `?open=` steps).
 * `?state=<name>` shows another state of the page: its moment from `data-states` (`name=moment` pairs), its
 * place from `data-route-<name>`, its steps from `data-open-<name>`, a state of the demo's bug from
 * `data-bug-<name>`, what no moment shows from `data-with-<name>` (stop-states.ts), and what the server
 * would answer from `data-answers-<name>` (the demo's own query, such as `?sharing=key-3`).
 */
function taskView(page: HTMLElement) {
  const shell = document.getElementById("current-demo-root")
  if (!shell) throw new Error("Missing App Model preview")
  const { states = "", conversation: formatted } = page.dataset
  const state = previewQuery().get("state")
  const own = (name: string) => page.getAttribute(`data-${name}-${state}`) ?? undefined
  const route = own("route") ?? page.dataset.route ?? "#/task/demo"
  const bug = BUG_STATES.find((id) => id === own("bug"))
  const open = page.getAttribute(`data-open-${state}`) ?? page.dataset.open ?? ""
  const asked = states.split(" ").find((pair) => pair.startsWith(`${state}=`))?.split("=")[1]
  const moment = MOMENT_IDS.find((id) => id === (asked ?? page.dataset.moment))
  if (moment === undefined) throw new Error("This page names no moment of the demo")
  window.location.hash = demoTaskHash(route)
  const demo = createDemoApi(
    () => window.dispatchEvent(new Event("focus")),
    "plan",
    { ...calmFrom(`?moment=${moment}`), ...(bug ? { state: bug } : {}) },
    moment,
    (page.dataset.run ?? "plan-ready") as Parameters<typeof createDemoApi>[4],
  )
  answer = demoAnswers(own("answers") ?? "", demo.board, { base: fixtureBase, pages: demo.api })
  const theme = document.documentElement.dataset.theme
  const answers = withStopState(demo.api, own("with")) as typeof demo.api
  const api = asNativeShell(withDemoConfig(tourExampleApi(answers), `?theme=${theme ?? ""}`))
  window.addEventListener("ql:artifact-mode", (event) => {
    void api.putConfig({ theme: (event as CustomEvent).detail.theme })
  })
  const runs = createDemoRunAdapter(demo.runs)
  const gallery = formatted === undefined ? undefined : galleryConversation(formatted)
  if (gallery) {
    const read = runs.conversation
    runs.conversation = async (...args: Parameters<NonNullable<typeof read>>) => {
      const snapshot = await read?.(...args)
      return snapshot ? { ...snapshot, ...gallery } : snapshot
    }
  }
  createRoot(shell).render(<App api={api} look={demo.look} runAdapter={runs} events={false} />)
  if (open !== "") void openFromAddress(`?open=${open}`)
}

const taskPage = document.getElementById("current-task")
if (taskPage) taskView(taskPage)
else if(document.getElementById("current-canvas"))singleView("canvas")
else if (document.getElementById("current-board")) singleView("board")
else if (document.getElementById("current-factory")) singleView("factory")
else if (document.getElementById("current-home")) singleView("home")
else if (document.getElementById("current-product")) singleView("product")
else if (document.getElementById("appearance")) singleView("appearance")
else workflow()

function workflow() {
  const catalog = document.getElementById("current-moments")
  const preview = document.getElementById("current-moment-view")
  const shell = document.getElementById("current-demo-root")
  const back = document.getElementById("current-demo-back")
  const title = document.getElementById("current-demo-title")
  if (!catalog || !preview || !shell || !back || !title)
    throw new Error("Missing App Model preview")
  let root: Root | undefined

  function momentOf(id: string | undefined): Moment | undefined {
    return MOMENT_IDS.find((value) => value === id)
  }

  function show(moment: Moment, caption: string): void {
    root?.unmount()
    catalog!.hidden = true
    preview!.hidden = false
    title!.textContent = caption
    shell!.dataset.moment = moment
    // The artifact owns the selector; the real App still owns navigation inside the fixture.
    window.location.hash = demoTaskHash("#/task/demo")
    const demo = createDemoApi(
      () => window.dispatchEvent(new Event("focus")),
      "plan",
      calmFrom(`?moment=${moment}`),
      moment,
    )
    answer = demoAnswers("", demo.board, { base: fixtureBase, pages: demo.api })
    const theme = document.documentElement.dataset.theme
    const api = asNativeShell(
      withDemoConfig(tourExampleApi(demo.api), `?theme=${theme ?? ""}`),
    )
    root = createRoot(shell!)
    root.render(<App api={api} look={demo.look} runAdapter={demo.runs} events={false} />)
  }

  function showCatalog(): void {
    root?.unmount()
    root = undefined
    answer = demoAnswers("", undefined, { base: fixtureBase })
    preview!.hidden = true
    catalog!.hidden = false
    delete shell!.dataset.moment
  }

  for (const link of catalog.querySelectorAll<HTMLAnchorElement>("a[data-demo-moment]")) {
    const moment = momentOf(link.dataset.demoMoment)
    if (moment === undefined) continue
    link.addEventListener("click", (event) => {
      event.preventDefault()
      show(moment, link.textContent ?? moment)
    })
    // A standalone export can also open with the fixture's own fragment.
    if (window.location.hash === `#moment-${moment}`) show(moment, link.textContent ?? moment)
  }

  back.addEventListener("click", (event) => {
    event.preventDefault()
    showCatalog()
    window.location.hash = "current-moments"
  })
}
