// New task from a plan somebody shared: chosen in Open shared, pasted as a link or attached as the HTML
// file, the plan is filled in, the words beside it stay, and Start sends the plan with them.

import { afterAll, afterEach, beforeEach, expect, mock, spyOn, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { SHARED_PLAN_FILE } from "../../src/core/interaction-docs/attachment-rules.ts"
import { BUNDLE_TYPE } from "../../src/core/share/link.ts"
import type { SharePreview } from "../../src/core/share/types.ts"
import type { SubagentModels } from "../../src/ui/api.ts"
import type { SharedPlan } from "../../src/ui/open-shared/OpenSharedDialog.tsx"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { NewTask } = await import("../../src/ui/NewTask.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { openSharedApi } = await import("../../src/ui/api-share.ts")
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
const INSTALLED = [
  {
    ...{ agent: "claude-code", label: "Claude Code", file: "/fixture/settings", models: [] },
    ...{ current: null, recommended: "", effort: null, efforts: [], runnable: true },
    fastModeModels: [],
  },
] as unknown as SubagentModels[]

const look = spyOn(openSharedApi, "lookAtLink")
const lookFile = spyOn(openSharedApi, "lookAtFile")
const planFile = spyOn(openSharedApi, "planFile")
beforeEach(() => {
  look.mockReset().mockResolvedValue(PLAN)
  lookFile.mockReset().mockResolvedValue(PLAN)
  planFile.mockReset().mockResolvedValue(FILE)
})
afterEach(() => rtl.cleanup())
afterAll(() => {
  for (const spy of [look, lookFile, planFile]) spy.mockRestore()
  unmountDom(rtl)
})

function card(options: { prompt?: string; shared?: SharedPlan } = {}) {
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const onOpenShared = mock((_link: string) => {})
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
        onCopy={() => {}}
        onClose={() => {}}
        onOpenShared={onOpenShared}
        {...(options.shared ? { initialShared: options.shared } : {})}
        runSupport={{ supported: true, canStart: true, canConfigure: true }}
      />
    )
  }
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <Card />
    </RunProvider>,
  )
  return { view, start, onOpenShared }
}

const go = (view: ReturnType<typeof card>["view"]) =>
  rtl.fireEvent.click(view.getByRole("button", { name: "Start from this plan" }))

test("a plan chosen in Open shared is filled in and starts as it came", async () => {
  const { view, start } = card({ shared: { file: FILE, preview: PLAN } })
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
  expect(planFile).toHaveBeenCalledWith("t1")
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

test("a pasted link that holds no plan goes on in Open shared", async () => {
  look.mockResolvedValue({ ...PLAN, kind: "artifact", ways: ["page"] })
  const { view, onOpenShared } = card({ prompt: `See ${LINK}` })
  rtl.fireEvent.click(await view.findByRole("button", { name: "Open shared" }))
  expect(onOpenShared).toHaveBeenCalledWith(LINK)
  expect(planFile).not.toHaveBeenCalled()
})

test("an attached HTML file that Share made is that plan; any other page stays a page", async () => {
  const { view } = card()
  rtl.fireEvent.click(view.getByRole("radio", { name: /Existing plan/ }))
  const attach = (file: File) =>
    rtl.fireEvent.change(
      view.getByTestId("new-task").querySelector('input[type="file"]') as HTMLInputElement,
      { target: { files: [file] } },
    )
  attach(new File(["<p>a page</p>"], "page.html", { type: "text/html" }))
  await view.findByText("page.html")
  expect(lookFile).not.toHaveBeenCalled()
  attach(new File([`<script type="${BUNDLE_TYPE}">x</script>`], "checkout.html"))
  await view.findByTestId("shared-facts")
  expect(lookFile).toHaveBeenCalledTimes(1)
})
