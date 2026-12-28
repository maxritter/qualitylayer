// New task from what somebody shared: chosen in Open shared, pasted as a link or given as the HTML file,
// the page is filled in, the words beside it stay, and Start sends the page with them.

import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import {
  SHARED_DESIGN_FILE,
  SHARED_PLAN_FILE,
} from "../../src/core/interaction-docs/attachment-rules.ts"
import { BUNDLE_TYPE } from "../../src/core/share/link.ts"
import type { SharePreview } from "../../src/core/share/types.ts"
import type { SubagentModels } from "../../src/ui/api.ts"
import type { NewTaskDraft } from "../../src/ui/new-task-state.ts"
import type { OpenSharedStart } from "../../src/ui/open-shared/OpenSharedDialog.tsx"
import type { SharedPage } from "../../src/ui/open-shared/shared-page.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { NewTask } = await import("../../src/ui/NewTask.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { openSharedApi } = await import("../../src/ui/api-share.ts")
const { ApiError } = await import("../../src/ui/http.ts")
const { useNewTaskControls } = await import("../../src/ui/app-workspace.ts")
const { useState } = await import("react")

const LINK = "https://quiet-harbour-1a2b3c4.shipstatic.com/"
const PLAN: SharePreview = {
  ...{ ticket: "t1", kind: "plan", type: "bugfix", title: "Delivery notes", purpose: "" },
  ...{ round: 1, sharedAt: null, bytes: 1, omitted: [], comments: [], known: [] },
  contents: {
    ...{ pages: ["Delivery notes"], files: 1, designs: [] },
    ...{ variations: 0, notes: 0, comments: 0 },
  },
  ways: ["plan", "page"],
}
const FILE = new File(["<p>plan</p>"], SHARED_PLAN_FILE, { type: "text/html" })
const DESIGN: SharePreview = {
  ...PLAN,
  ...{ ticket: "t2", kind: "artifact", design: true, title: "Checkout with saved cards" },
  ways: ["page"],
}
const filled = (preview: SharePreview): SharedPage => ({
  file: FILE,
  preview,
  source: { link: LINK },
})
const INSTALLED = [
  {
    ...{ agent: "claude-code", label: "Claude Code", file: "/fixture/settings", models: [] },
    ...{ current: null, recommended: "", effort: null, efforts: [], runnable: true },
    fastModeModels: [],
  },
] as unknown as SubagentModels[]

const look = spyOn(openSharedApi, "lookAtLink")
const lookFile = spyOn(openSharedApi, "lookAtFile")
const pageFile = spyOn(openSharedApi, "pageFile")
beforeEach(() => {
  look.mockReset().mockResolvedValue(PLAN)
  lookFile.mockReset().mockResolvedValue(PLAN)
  pageFile.mockReset().mockResolvedValue(FILE)
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  for (const spy of [look, lookFile, pageFile]) spy.mockRestore()
  unmountDom(rtl)
})

function card(
  options: {
    prompt?: string
    shared?: SharedPage
    back?: () => void
    draft?: NewTaskDraft | null
  } = {},
) {
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const copy = mock(() => {})
  const onDraft = mock((_draft: NewTaskDraft | null) => {})
  const onOpenShared = mock((_start: OpenSharedStart) => {})
  function Card() {
    const [prompt, setPrompt] = useState(options.prompt ?? "")
    return (
      <NewTask
        config={DEFAULT_CONFIG}
        installed={INSTALLED}
        projects={[{ id: "demo", name: "Demo", paths: ["/tmp/demo"], lastSeen: 1 }]}
        project="demo"
        prompt={prompt}
        onPrompt={setPrompt}
        onCopy={copy}
        onDraft={onDraft}
        draft={options.draft ?? null}
        onClose={() => {}}
        onOpenShared={onOpenShared}
        {...(options.shared ? { initialShared: options.shared } : {})}
        {...(options.back ? { onBackToShared: options.back } : {})}
        runSupport={{ supported: true, canStart: true, canConfigure: true }}
      />
    )
  }
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <Card />
    </RunProvider>,
  )
  return { view, start, onOpenShared, copy, onDraft }
}

const never = <T,>() => new Promise<T>(() => {})
const startButton = (view: ReturnType<typeof card>["view"], name = "Start planning") =>
  view.getByRole("button", { name }) as HTMLButtonElement

const go = (view: ReturnType<typeof card>["view"]) =>
  rtl.fireEvent.click(view.getByRole("button", { name: "Start from this plan" }))

const attachTo = (view: ReturnType<typeof card>["view"], file: File) =>
  rtl.fireEvent.change(
    view.getByTestId("new-task").querySelector('input[type="file"]') as HTMLInputElement,
    { target: { files: [file] } },
  )

test("a plan chosen in Open shared is filled in and starts as it came", async () => {
  const { view, start } = card({ shared: filled(PLAN) })
  expect((await view.findByTestId("shared-facts")).textContent).toContain("Delivery notes")
  const field = view.getByTestId("new-task-field") as HTMLTextAreaElement
  rtl.fireEvent.change(field, { target: { value: "Keep the old layout." } })
  go(view)
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  const [request, files] = start.mock.calls[0] ?? []
  expect(request?.purpose).toMatchObject({ fromPlan: SHARED_PLAN_FILE })
  expect(files?.map((file) => file.name)).toEqual([SHARED_PLAN_FILE])
  expect(JSON.stringify(request)).toContain("Keep the old layout.")
})

test("a pasted link becomes the plan, with its password, and the words around it stay", async () => {
  const { view } = card({ prompt: `Keep the old layout.\n${LINK}\nPassword: harbour-moon` })
  await view.findByTestId("shared-facts")
  expect(look.mock.calls[0]?.slice(0, 2)).toEqual([LINK, "harbour-moon"])
  expect(pageFile).toHaveBeenCalledWith("t1", SHARED_PLAN_FILE)
  await rtl.waitFor(() =>
    expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe(
      "Keep the old layout.",
    ),
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Remove this plan" }))
  expect(view.queryByTestId("shared-facts")).toBeNull()
  expect((view.getByTestId("new-task-field") as HTMLTextAreaElement).value).toBe(
    "Keep the old layout.",
  )
})

const html = (name: string) => new File(["<p>a page</p>"], name, { type: "text/html" })

test("a pasted link to a design fills it in, and the task builds from it with the words beside it", async () => {
  look.mockResolvedValue(DESIGN)
  const { view, start } = card({ prompt: `On the checkout page. ${LINK}` })
  await view.findByTestId("shared-facts")
  expect(pageFile).toHaveBeenCalledWith("t2", SHARED_DESIGN_FILE)
  view.getByText("Where and how should this be applied?")
  expect(view.queryByRole("radio", { name: /Existing plan/ })).toBeNull()
  await rtl.waitFor(() => expect(startButton(view).disabled).toBe(false))
  rtl.fireEvent.click(startButton(view))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  const request = start.mock.calls[0]?.[0]
  expect(request?.purpose).toMatchObject({ design: SHARED_DESIGN_FILE })
  expect(request?.purpose).not.toHaveProperty("fromPlan")
  expect(JSON.stringify(request)).toContain("On the checkout page.")
})

test("a design needs no words: the task is named after the page", async () => {
  const { view, start } = card({ shared: filled(DESIGN) })
  rtl.fireEvent.click(startButton(view))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[0]?.purpose).toMatchObject({
    ...{ title: "Checkout with saved cards", design: SHARED_DESIGN_FILE },
  })
})

test("an attached page is what the task starts from; a second one asks which of the two it is", async () => {
  lookFile.mockResolvedValue(DESIGN)
  const { view, start } = card()
  attachTo(view, html("checkout.html"))
  await view.findByTestId("shared-facts")
  attachTo(view, html("notes.html"))
  const asks = await view.findByTestId("second-page")
  expect(asks.textContent).toContain("What is notes.html for?")
  expect(startButton(view).disabled).toBe(true)
  rtl.fireEvent.click(view.getByRole("button", { name: "Attach as a reference" }))
  expect(view.queryByTestId("second-page")).toBeNull()
  expect(lookFile).toHaveBeenCalledTimes(1)
  lookFile.mockResolvedValue({ ...DESIGN, ticket: "t3", title: "Invoice" })
  attachTo(view, html("invoice.html"))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Replace the page" }))
  await rtl.waitFor(() => expect(view.getByTestId("shared-facts").textContent).toContain("Invoice"))
  await rtl.waitFor(() => expect(startButton(view).disabled).toBe(false))
  rtl.fireEvent.click(startButton(view))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(start.mock.calls[0]?.[1]?.map((file) => file.name)).toEqual([
    SHARED_DESIGN_FILE,
    "notes.html",
  ])
})

test("Copy waits for the answer about a second page exactly like Start, and says why", async () => {
  const { view, copy } = card({ shared: filled(DESIGN) })
  rtl.fireEvent.click(view.getByRole("radio", { name: "In my own agent" }))
  const button = () => view.getByRole("button", { name: "Copy this prompt" }) as HTMLButtonElement
  expect(button().disabled).toBe(false)
  attachTo(view, html("notes.html"))
  await view.findByTestId("second-page")
  expect(button().disabled).toBe(true)
  expect(view.getByTestId("new-task-note").textContent).toBe("Say what notes.html is for.")
  rtl.fireEvent.click(button())
  expect(copy).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByRole("button", { name: "Attach as a reference" }))
  expect(button().disabled).toBe(false)
  expect(view.queryByTestId("new-task-note")).toBeNull()
  expect(view.getByTestId("new-task-command").textContent).toContain("notes.html")
})

test("a second page still waits when the first one is taken out: nothing starts without it", async () => {
  lookFile.mockResolvedValue({ ...DESIGN, ticket: "t3", title: "Invoice" })
  const { view, start } = card({ shared: filled(DESIGN), prompt: "Use this." })
  attachTo(view, html("notes.html"))
  await view.findByTestId("second-page")
  rtl.fireEvent.click(view.getByRole("button", { name: "Remove this page" }))
  expect(startButton(view).disabled).toBe(true)
  rtl.fireEvent.click(view.getByRole("button", { name: "Start from this page" }))
  await rtl.waitFor(() => expect(view.getByTestId("shared-facts").textContent).toContain("Invoice"))
  await rtl.waitFor(() => expect(startButton(view).disabled).toBe(false))
  expect(start).not.toHaveBeenCalled()
})

test("a page picked while another is read waits for its turn", async () => {
  let tell: (preview: SharePreview) => void = () => {}
  lookFile.mockReturnValue(new Promise((resolve) => (tell = resolve)))
  const { view } = card()
  attachTo(view, html("checkout.html"))
  attachTo(view, html("notes.html"))
  expect(lookFile).toHaveBeenCalledTimes(1)
  tell(DESIGN)
  await view.findByTestId("shared-facts")
  expect((await view.findByTestId("second-page")).textContent).toContain("notes.html")
})

test("the question goes along to another card and back: the full card, or Open shared", async () => {
  const first = card({ shared: filled(DESIGN) })
  attachTo(first.view, html("notes.html"))
  await first.view.findByTestId("second-page")
  const draft = first.onDraft.mock.calls.at(-1)?.[0] ?? null
  first.view.unmount()
  const { view } = card({ draft })
  expect((await view.findByTestId("second-page")).textContent).toContain("notes.html")
  expect(startButton(view).disabled).toBe(true)
})

test("a returning design names its task, which can take it instead", async () => {
  look.mockResolvedValue({
    ...DESIGN,
    known: [
      {
        ...{ kind: "artifact", project: "demo", projectName: "Demo", title: "Checkout" },
        ...{ file: "artifacts/checkout.html", task: "demo~cards", taskTitle: "Pay with a card" },
        ...{ round: 1, relation: "newer", changedHere: false, earlier: "history" },
      },
    ],
  })
  const { view, onOpenShared } = card({ prompt: LINK })
  const belongs = await view.findByTestId("shared-belongs")
  expect(belongs.textContent).toContain("It belongs to “Pay with a card” in Demo.")
  rtl.fireEvent.click(view.getByRole("button", { name: "Update that task" }))
  expect(onOpenShared.mock.calls[0]?.[0]).toMatchObject({
    ...{ purpose: "update", task: expect.stringContaining("demo~cards") },
  })
})

test("a card that came from Open shared leads back to it, without telling of the task again", () => {
  const back = mock(() => {})
  const { view } = card({ shared: filled(DESIGN), back })
  expect(view.queryByTestId("shared-belongs")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: "Open shared" }))
  expect(back).toHaveBeenCalledTimes(1)
})

test("under Existing plan an HTML file that Share made is that plan; any other page stays a page", async () => {
  const { view } = card()
  rtl.fireEvent.click(view.getByRole("radio", { name: /Existing plan/ }))
  const attach = (file: File) => attachTo(view, file)
  attach(new File(["<p>a page</p>"], "page.html", { type: "text/html" }))
  await view.findByText("page.html")
  expect(lookFile).not.toHaveBeenCalled()
  attach(new File([`<script type="${BUNDLE_TYPE}">x</script>`], "checkout.html"))
  await view.findByTestId("shared-facts")
  expect(lookFile).toHaveBeenCalledTimes(1)
})

test("Start waits from the paste until the plan's file is there", async () => {
  let give: (file: File) => void = () => {}
  pageFile.mockReturnValue(new Promise((resolve) => (give = resolve)))
  let tell: (preview: SharePreview) => void = () => {}
  look.mockReturnValue(new Promise((resolve) => (tell = resolve)))
  const { view, start } = card({ prompt: `${LINK}\nPassword: harbour-moon` })
  expect(startButton(view).disabled).toBe(true)
  await rtl.waitFor(() => expect(look).toHaveBeenCalledTimes(1))
  expect(startButton(view).disabled).toBe(true)
  view.getByText("The shared page is still being read.")
  tell(PLAN)
  await rtl.waitFor(() => expect(pageFile).toHaveBeenCalledTimes(1))
  expect(startButton(view).disabled).toBe(true)
  give(FILE)
  await view.findByTestId("shared-facts")
  go(view)
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(JSON.stringify(start.mock.calls[0]?.[0])).not.toContain("harbour-moon")
})

test("a locked link is unlocked or taken out before Start", async () => {
  look.mockRejectedValue(
    new ApiError("Locked", 422, "share_refused", undefined, { reason: "password" }),
  )
  const { view } = card({ prompt: `Keep the old layout. ${LINK}` })
  await view.findByTestId("shared-password")
  expect(startButton(view).disabled).toBe(true)
  view.getByText("Unlock the shared page, or take its link out.")
  rtl.fireEvent.change(view.getByTestId("new-task-field"), { target: { value: "Keep it." } })
  expect(startButton(view).disabled).toBe(false)
})

test("a link that could not be read starts only with words beside it", async () => {
  look.mockRejectedValue(new Error("This page has ended."))
  const { view } = card({ prompt: LINK })
  await view.findByTestId("shared-problem")
  expect(startButton(view).disabled).toBe(true)
  view.getByText("Write what you want beside the link to start anyway.")
  rtl.fireEvent.change(view.getByTestId("new-task-field"), {
    target: { value: `Make a page like ${LINK}` },
  })
  expect(startButton(view).disabled).toBe(false)
})

test("Start waits while an attached page is looked at", async () => {
  lookFile.mockReturnValue(never())
  const { view } = card()
  rtl.fireEvent.click(view.getByRole("radio", { name: /Existing plan/ }))
  attachTo(view, new File([`<script type="${BUNDLE_TYPE}">x</script>`], "checkout.html"))
  await rtl.waitFor(() => expect(lookFile).toHaveBeenCalledTimes(1))
  expect(startButton(view, "Start from this plan").disabled).toBe(true)
  attachTo(view, new File(["# Notes"], "notes.md"))
  await rtl.waitFor(() => expect(lookFile).toHaveBeenCalledTimes(2))
  expect(startButton(view, "Start from this plan").disabled).toBe(true)
})

test("a link pasted after removing the plan is read and takes its place", async () => {
  look.mockResolvedValue({ ...PLAN, title: "Invoices" })
  const { view } = card({ shared: filled(PLAN) })
  rtl.fireEvent.click(view.getByRole("button", { name: "Remove this plan" }))
  rtl.fireEvent.change(view.getByTestId("new-task-field"), { target: { value: LINK } })
  expect((await view.findByTestId("shared-facts")).textContent).toContain("Invoices")
})

test("a plan handed to New task is not handed over again after Open shared", () => {
  const { result } = rtl.renderHook(() =>
    useNewTaskControls({ compact: false, nav: "auto", setNav: () => {} }),
  )
  rtl.act(() => result.current.openNewTaskFromShared(filled(PLAN), null))
  expect(result.current.newTaskShared?.preview.title).toBe("Delivery notes")
  rtl.act(() => result.current.openShared(null, { start: { text: LINK } }))
  rtl.act(() => result.current.closeShared())
  rtl.act(() => result.current.openNewTask(document.createElement("button")))
  expect(result.current.newTaskShared).toBeNull()
})
