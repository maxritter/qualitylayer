// Open shared: a link or an HTML file somebody sent is read first and said in plain words; only then does
// it start a task through New task, or become an artifact, of its own or over the copy that is here.

import { afterAll, afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import type { KnownShare, SharePreview, ShareReason } from "../../src/core/share/types.ts"
import type { OpenSharedProps } from "../../src/ui/open-shared/OpenSharedDialog.tsx"
import type { OpenSharedApi } from "../../src/ui/open-shared/use-reading.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { OpenSharedDialog } = await import("../../src/ui/open-shared/OpenSharedDialog.tsx")
const { openSharedApi } = await import("../../src/ui/api-share.ts")
const { ApiError } = await import("../../src/ui/http.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const LINK = "https://quiet-harbour-1a2b3c4.shipstatic.com/"
const HTML = new File(["<p>shared</p>"], "checkout.html", { type: "text/html" })
const PLAN_FILE = new File(["<p>plan</p>"], "shared-plan.html", { type: "text/html" })
const PLAN: SharePreview = {
  ticket: "t1",
  kind: "plan",
  type: "feature",
  title: "Delivery notes on the invoice",
  purpose: "",
  round: 2,
  sharedAt: Date.UTC(2026, 11, 24, 12),
  bytes: 1000,
  contents: {
    pages: ["Delivery notes"],
    files: 1,
    designs: ["invoice.html"],
    variations: 0,
    notes: 0,
    comments: 1,
  },
  omitted: [],
  comments: [{ remark: "On the reminder too?", section: "What changes" }],
  ways: ["plan", "page"],
  known: [],
}
const PAGE: SharePreview = {
  ...PLAN,
  ...{ kind: "artifact", ways: ["page"], round: 3 },
  contents: { ...PLAN.contents, designs: [], pages: ["One", "Two"], variations: 2 },
}
const HERE = {
  kind: "artifact",
  project: "two",
  projectName: "Website",
  title: "Delivery notes",
  file: "delivery.html",
  round: 2,
  relation: "newer",
  changedHere: false,
  earlier: "history",
} satisfies KnownShare
const refused = (reason: ShareReason, message: string) =>
  new ApiError(message, 422, "share_refused", undefined, { reason })

function open(props: Partial<OpenSharedProps> = {}, api: Partial<OpenSharedApi> = {}) {
  const calls = {
    lookAtLink: mock(api.lookAtLink ?? (async () => PLAN)),
    lookAtFile: mock(api.lookAtFile ?? (async () => PLAN)),
    open: mock(
      api.open ??
        (async () => ({
          ...{ kind: "artifact" as const, project: "one", name: "a", file: "a.html" },
          ...{ title: "A", replaced: false },
        })),
    ),
    planFile: mock(api.planFile ?? (async () => PLAN_FILE)),
  }
  const onPlan = mock((..._given: Parameters<OpenSharedProps["onPlan"]>) => {})
  const onOpened = mock((..._given: Parameters<OpenSharedProps["onOpened"]>) => {})
  const onClose = mock(() => {})
  rtl.render(
    <OpenSharedDialog
      projects={[
        { id: "one", name: "Shop", paths: ["/r/one"], lastSeen: 2 },
        { id: "two", name: "Website", paths: ["/r/two"], lastSeen: 1 },
      ]}
      project="one"
      canChoose={false}
      anchor={{ current: null }}
      {...{ api: { ...openSharedApi, ...calls }, onPlan, onOpened, onClose }}
      {...props}
    />,
  )
  return { view: rtl.within(document.body), ...calls, onPlan, onOpened, onClose }
}

const paste = ({ view }: ReturnType<typeof open>, text: string) =>
  rtl.fireEvent.change(view.getByRole("textbox", { name: "Link" }), { target: { value: text } })

describe("what it is", () => {
  test("a link is read once the typing pauses, and what it holds is said", async () => {
    let answer: () => void = () => {}
    const waits = new Promise<SharePreview>((done) => {
      answer = () => done(PLAN)
    })
    const shared = open({}, { lookAtLink: () => waits })
    paste(shared, LINK)
    expect(await shared.view.findByTestId("shared-reading")).toBeTruthy()
    answer()
    const facts = await shared.view.findByTestId("shared-facts")
    for (const words of [
      "Delivery notes on the invoice",
      "Plan, version 2",
      "The Plan page, its text and 1 design",
      "Shared 24 December",
      "1 open comment",
      "On the reminder too?",
    ])
      expect(facts.textContent).toContain(words)
    expect(shared.lookAtLink.mock.calls[0]?.slice(0, 2)).toEqual([LINK, undefined])
  })

  test("the link and its password as Share copies them need no second step", async () => {
    const shared = open()
    rtl.fireEvent.paste(shared.view.getByRole("textbox", { name: "Link" }), {
      clipboardData: { getData: () => `${LINK}\nPassword: harbour-moon` },
    })
    await shared.view.findByTestId("shared-facts")
    expect(shared.lookAtLink.mock.calls[0]?.slice(0, 2)).toEqual([LINK, "harbour-moon"])
    expect((shared.view.getByRole("textbox", { name: "Link" }) as HTMLInputElement).value).toBe(
      LINK,
    )
  })

  test("a chosen file is read, and stays when the field is empty", async () => {
    const shared = open()
    rtl.fireEvent.change(shared.view.getByTestId("shared-file"), { target: { files: [HTML] } })
    await shared.view.findByTestId("shared-facts")
    expect(shared.lookAtFile.mock.calls[0]?.[0]).toBe(HTML)
    expect(shared.view.getByRole("textbox", { name: "Link" }).getAttribute("placeholder")).toBe(
      "checkout.html",
    )
  })

  test("a file can be dropped on the dialog, and one dropped on the page behind is read at once", async () => {
    const shared = open()
    const dialog = shared.view.getByTestId("open-shared")
    const dataTransfer = { types: ["Files"], files: [HTML] }
    rtl.fireEvent.dragOver(dialog, { dataTransfer })
    expect(dialog.hasAttribute("data-drop")).toBe(true)
    rtl.fireEvent.drop(dialog, { dataTransfer })
    await shared.view.findByTestId("shared-facts")
    expect(dialog.hasAttribute("data-drop")).toBe(false)
    rtl.cleanup()
    const dropped = open({ start: { file: HTML } })
    await dropped.view.findByTestId("shared-facts")
    expect(dropped.lookAtFile).toHaveBeenCalledTimes(1)
  })

  test("the page itself can be seen before anything is written", async () => {
    const page = spyOn(openSharedApi, "page").mockResolvedValue("<p>the page</p>")
    const shared = open()
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("button", { name: "See the page" }))
    await rtl.waitFor(() => expect(page).toHaveBeenCalledWith("t1"))
    page.mockRestore()
    await rtl.waitFor(() => expect(document.querySelector("iframe")).not.toBeNull())
    expect(shared.open).not.toHaveBeenCalled()
  })

  test("a plain page says that its source did not come along", async () => {
    const plain = { ...PAGE, kind: "page" as const, round: null, sharedAt: null }
    const shared = open({}, { lookAtLink: async () => plain })
    paste(shared, LINK)
    const facts = await shared.view.findByTestId("shared-facts")
    expect(facts.textContent).toContain("Plain page")
    expect(facts.textContent).toContain("One page, without its source")
  })
})

describe("what can go wrong", () => {
  test("the password is asked for, and a wrong one is said beside it", async () => {
    const shared = open(
      {},
      {
        lookAtLink: async (_link, password) => {
          if (password === undefined) throw refused("password", "This page asks for a password.")
          if (password !== "harbour-moon") throw refused("wrong_password", "Wrong.")
          return PLAN
        },
      },
    )
    paste(shared, LINK)
    const field = () => shared.view.findByLabelText("Password")
    rtl.fireEvent.change(await field(), { target: { value: "nope-nope" } })
    rtl.fireEvent.keyDown(await field(), { key: "Enter" })
    expect((await shared.view.findByRole("alert")).textContent).toContain(
      "That is not the password",
    )
    expect(((await field()) as HTMLInputElement).value).toBe("nope-nope")
    expect(((await field()) as HTMLInputElement).type).toBe("password")
    const show = shared.view.getByRole("button", { name: "Show password" })
    rtl.fireEvent.click(show)
    expect(show.getAttribute("aria-pressed")).toBe("true")
    expect(((await field()) as HTMLInputElement).type).toBe("text")
    rtl.fireEvent.change(await field(), { target: { value: "harbour-moon" } })
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Unlock" }))
    await shared.view.findByTestId("shared-facts")
  })

  for (const [reason, message, again] of [
    ["ended", "This link has ended. Ask for a new one.", false],
    ["damaged", "This page is damaged.", false],
    ["newer", "Update QualityLayer to open this page.", false],
    ["offline", "ShipStatic did not answer.", true],
    ["busy", "ShipStatic asks to wait. Try again in 3 minutes.", true],
  ] as const)
    test(`${reason}: the reason is said${again ? ", and it can be tried again" : ""}`, async () => {
      let first = true
      const shared = open(
        {},
        {
          lookAtLink: async () => {
            if (!first) return PLAN
            first = false
            throw refused(reason, message)
          },
        },
      )
      paste(shared, LINK)
      const problem = await shared.view.findByTestId("shared-problem")
      expect(problem.textContent).toContain(message)
      const retry = shared.view.queryByRole("button", { name: "Try again" })
      expect(retry !== null).toBe(again)
      if (retry === null) return
      rtl.fireEvent.click(retry)
      await shared.view.findByTestId("shared-facts")
    })

  test("a text that is no ShipStatic link is told so, and nothing is asked", async () => {
    const shared = open()
    paste(shared, "https://example.com/page")
    const problem = await shared.view.findByTestId("shared-problem", {}, { timeout: 2000 })
    expect(problem.textContent).toContain("not a ShipStatic link")
    expect(shared.lookAtLink).not.toHaveBeenCalled()
  })
})

describe("where it goes", () => {
  test("a plan goes on in New task, with its file and the project", async () => {
    const shared = open()
    paste(shared, LINK)
    expect(await shared.view.findByText("New task. You approve the Plan.")).toBeTruthy()
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Start from this plan" }))
    await rtl.waitFor(() => expect(shared.onPlan).toHaveBeenCalledTimes(1))
    const [plan, target] = shared.onPlan.mock.calls[0] ?? []
    expect(plan).toEqual({ file: PLAN_FILE, preview: PLAN })
    expect(target?.project.id).toBe("one")
    expect(shared.open).not.toHaveBeenCalled()
  })

  test("a plan can be kept as an artifact instead", async () => {
    const shared = open()
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("button", { name: "Save as artifact" }))
    await rtl.waitFor(() => expect(shared.onOpened).toHaveBeenCalledTimes(1))
    expect(shared.open).toHaveBeenCalledWith({ ticket: "t1", project: "one", as: "page" })
  })

  test("a copy that is here takes the new version by default, in the project it is in", async () => {
    const known = { ...PAGE, known: [HERE] }
    const shared = open({}, { lookAtLink: async () => known })
    paste(shared, LINK)
    const versions = await shared.view.findByTestId("shared-version")
    expect(versions.textContent).toContain(
      "Version 3 replaces version 2. Version 2 is kept in History.",
    )
    expect(shared.view.queryByRole("button", { name: "Start from this plan" })).toBeNull()
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Save as new version" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open).toHaveBeenCalledWith({
      ...{ ticket: "t1", project: "two", as: "page" },
      over: { artifact: "delivery.html" },
    })
  })

  test("a separate copy leaves the one that is here alone", async () => {
    const known = { ...PAGE, known: [HERE] }
    const shared = open({}, { lookAtLink: async () => known })
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("radio", { name: "Separate copy" }))
    expect(shared.view.getByTestId("shared-version").textContent).toContain("It stays as it is.")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Save as artifact" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({ ticket: "t1", project: "two", as: "page" })
  })

  test("an older version never goes over a newer one on its own", async () => {
    const known: KnownShare[] = [{ ...HERE, round: 4, relation: "older", changedHere: true }]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, known }) })
    paste(shared, LINK)
    const versions = await shared.view.findByTestId("shared-version")
    expect(versions.textContent).toContain("Version 4 is here, newer than this one, changed since.")
    const copy = shared.view.getByRole("radio", { name: "Separate copy" })
    expect(copy.getAttribute("aria-checked")).toBe("true")
  })

  test("a page History cannot hold is kept beside the new one, and that is said first", async () => {
    const known: KnownShare[] = [{ ...HERE, earlier: "copy" }]
    const shared = open({}, { lookAtLink: async () => ({ ...PAGE, known }) })
    paste(shared, LINK)
    expect((await shared.view.findByTestId("shared-version")).textContent).toContain(
      "Version 2 is kept as an artifact beside it.",
    )
  })

  test("the task that plans it takes the next version of its plan", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const known: KnownShare[] = [{ ...rest, kind: "task", task: "t~two", replace: true }]
    const shared = open({}, { lookAtLink: async () => ({ ...PLAN, known }) })
    paste(shared, LINK)
    rtl.fireEvent.click(await shared.view.findByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({
      ...{ ticket: "t1", project: "two", as: "plan" },
      over: { plan: "t~two" },
    })
    expect(shared.onPlan).not.toHaveBeenCalled()
  })

  test("a Plan that came back goes into the task it was shared from, or stays beside it", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const mine = { ...rest, kind: "task" as const, task: "t~two", replace: true, page: "plan" }
    const known: KnownShare[] = [{ ...mine, changedHere: true }]
    const shared = open({}, { lookAtLink: async () => ({ ...PLAN, known }) })
    paste(shared, LINK)
    const choice = await shared.view.findByTestId("shared-version")
    expect(choice.textContent).toContain("New version of Delivery notes")
    expect(choice.textContent).toContain(
      "Version 2 is here, and you changed it since. Your page is kept in History.",
    )
    expect(shared.view.getByTestId("open-shared").textContent).toContain(
      "Its agent updates the Plan. You approve it.",
    )
    rtl.fireEvent.click(shared.view.getByRole("radio", { name: "Separate copy" }))
    expect(choice.textContent).toContain("It stays as it is.")
    expect(shared.view.getByRole("button", { name: "Start from this plan" })).toBeTruthy()
    rtl.fireEvent.click(shared.view.getByRole("radio", { name: /New version of/ }))
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Update the task" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toEqual({
      ...{ ticket: "t1", project: "two", as: "plan" },
      over: { page: "plan", task: "t~two" },
    })
  })

  test("a result that came back goes into its task, and nothing is approved by it", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const mine = { ...rest, kind: "task" as const, task: "t~two", replace: true, page: "verify" }
    const result = { ...PAGE, kind: "verify" as const, known: [HERE, mine] }
    const shared = open({}, { lookAtLink: async () => result })
    paste(shared, LINK)
    await shared.view.findByTestId("shared-version")
    expect(shared.view.getByTestId("open-shared").textContent).toContain("Nothing is approved.")
    rtl.fireEvent.click(shared.view.getByRole("button", { name: "Save as new version" }))
    await rtl.waitFor(() => expect(shared.open).toHaveBeenCalledTimes(1))
    expect(shared.open.mock.calls[0]?.[0]).toMatchObject({
      ...{ as: "page", over: { page: "verify", task: "t~two" } },
    })
  })

  test("a task that takes no other version is named, and this one starts a task of its own", async () => {
    const { file: _file, earlier: _earlier, ...rest } = HERE
    const why = "That Plan is approved already."
    const known: KnownShare[] = [{ ...rest, kind: "task", task: "t~two", replace: false, why }]
    const shared = open({}, { lookAtLink: async () => ({ ...PLAN, known }) })
    paste(shared, LINK)
    expect((await shared.view.findByTestId("shared-beside")).textContent).toBe(
      "Version 2 is here, in “Delivery notes”. That Plan is approved already.",
    )
    expect(shared.view.queryByTestId("shared-version")).toBeNull()
    expect(shared.view.getByRole("button", { name: "Start from this plan" })).toBeTruthy()
  })

  test("opening that fails is said, and can be done again", async () => {
    let first = true
    const shared = open(
      {},
      {
        open: async () => {
          if (first) {
            first = false
            throw refused("refused", "The page here changed a moment ago. Read it again.")
          }
          return {
            ...{ kind: "artifact" as const, project: "one", name: "a", file: "a.html" },
            ...{ title: "A", replaced: false },
          }
        },
      },
    )
    paste(shared, LINK)
    const save = await shared.view.findByRole("button", { name: "Save as artifact" })
    rtl.fireEvent.click(save)
    expect((await shared.view.findByRole("alert")).textContent).toContain("changed a moment ago")
    rtl.fireEvent.click(save)
    await rtl.waitFor(() => expect(shared.onOpened).toHaveBeenCalledTimes(1))
  })

  test("without a project it says to choose one, and waits", async () => {
    const shared = open({ projects: [], project: undefined })
    paste(shared, LINK)
    expect(await shared.view.findByText("Choose the project it goes to.")).toBeTruthy()
    const start = shared.view.getByRole("button", { name: "Start from this plan" })
    expect(start.getAttribute("aria-disabled")).toBe("true")
    rtl.fireEvent.click(start)
    expect(shared.planFile).not.toHaveBeenCalled()
  })
})
