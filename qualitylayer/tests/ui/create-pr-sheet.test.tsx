// The Create pull request sheet: what it shows before its click, the steps the click takes, and what a
// step that stopped leaves on screen. Git and gh are the server's (tests/core/publish-commit.test.ts).

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { StepResult } from "../../src/core/ship/publish.ts"
import type { PublishFacts } from "../../src/core/ship/publish-facts.ts"
import type { Api, TaskDetail } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { CreatePrSheet, canCreatePullRequest } = await import(
  "../../src/ui/steps/verify/CreatePrSheet.tsx"
)
const { clickWords, stepsOf } = await import("../../src/ui/steps/verify/create-pr/use-publish.ts")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const HEAD = "7d2c1e0b4a9f3c58e1d62a07b9c4f8e3d5a1b2c6"

const facts = (patch: Partial<PublishFacts> = {}): PublishFacts => ({
  revision: "r1",
  destination: {
    provider: "github",
    host: "github.com",
    project: "acme/calc",
    web: "https://github.com/acme/calc",
  },
  pushTo: ["github.com/acme/calc"],
  to: "d1",
  how: "create",
  branch: "ql/add-mean",
  base: "main",
  newBranch: false,
  remote: true,
  pushed: false,
  commits: [],
  files: [
    { path: "src/calc.py", status: "changed" },
    { path: "tests/test_calc.py", status: "added" },
  ],
  others: ["notes.txt"],
  message: "Add mean",
  ...patch,
})

const committed = () =>
  facts({ revision: "r2", files: [], commits: [{ sha: HEAD, subject: "Add mean" }] })

const task = (patch: Partial<TaskDetail> = {}): TaskDetail =>
  detail({
    id: "p~mean",
    title: "Add mean",
    stage: "shipped",
    branch: "ql/add-mean",
    prDescription: "## Why\n\nA list needs its average.",
    landing: {
      state: "landing",
      approvedHead: HEAD,
      branch: "ql/add-mean",
      base: "main",
      since: [],
    },
    ...patch,
  })

const OK: Record<string, StepResult> = {
  commit: { done: true, commit: HEAD, subject: "Add mean", branch: "ql/add-mean" },
  push: { done: true, branch: "ql/add-mean", commit: HEAD },
  create: { done: true, url: "https://github.com/acme/calc/pull/7", number: 7 },
}

/** The sheet over a server that answers with these facts, one reading after the other, and these steps. */
function sheet(
  readings: PublishFacts[],
  answers: Record<string, StepResult> = {},
  patch: Partial<TaskDetail> = {},
) {
  const steps: { step: string; input: Record<string, unknown> }[] = []
  let read = 0
  const approvals: unknown[][] = []
  const api = {
    approveChange: async (...args: unknown[]) => void approvals.push(args),
    landingDiff: async () => ({
      from: HEAD,
      to: "b".repeat(40),
      files: [{ path: "notes.txt", added: 1, removed: 1 }],
      patch: "diff --git a/notes.txt b/notes.txt\n@@ -1 +1 @@\n-notes\n+theirs\n",
      truncated: false,
    }),
    publishFacts: async () => readings[Math.min(read++, readings.length - 1)] as PublishFacts,
    publishStep: async (_id: string, step: string, input: Record<string, unknown>) => {
      steps.push({ step, input })
      return answers[step] ?? (OK[step] as StepResult)
    },
  } as unknown as Api
  const onOpenChange = mock(() => {})
  const reload = mock(() => {})
  const view = rtl.render(
    <CreatePrSheet open onOpenChange={onOpenChange} task={task(patch)} api={api} reload={reload} />,
  )
  return { view, steps, onOpenChange, reload, answers, approvals }
}

test("the button says every step the click takes, and leaves out what is done", () => {
  expect(clickWords(stepsOf(facts()), false)).toBe("Commit, push and create PR")
  expect(clickWords(stepsOf(facts()), true)).toBe("Commit, push and create draft PR")
  expect(clickWords(stepsOf(committed()), false)).toBe("Push and create PR")
  expect(clickWords(stepsOf({ ...committed(), pushed: true }), false)).toBe("Create PR")
  expect(clickWords(stepsOf(facts({ how: "copy" })), false)).toBe("Commit and push")
  expect(clickWords(stepsOf(facts({ how: "copy", remote: false })), false)).toBe("Commit")
  expect(stepsOf({ ...committed(), how: "copy", remote: false })).toEqual([])
})

test("shows the files, the ones it leaves alone and the message; nothing happens before the click", async () => {
  const { view, steps, onOpenChange, reload } = sheet([facts()])
  const block = await view.findByTestId("cpr-commit")
  expect(block.textContent).toContain("2 files to commit")
  expect(view.getByTestId("cpr-files").textContent).toBe("src/calc.pychangedtests/test_calc.pynew")
  expect(view.getByTestId("cpr-others").textContent).toContain(
    "1 other changed file stays as it is",
  )
  expect(view.getByTestId("cpr-others").textContent).toContain("notes.txt")
  expect(steps).toEqual([])

  rtl.fireEvent.change(view.getByTestId("cpr-message"), { target: { value: "feat: mean" } })
  rtl.fireEvent.click(view.getByText("Ready"))
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  await rtl.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(steps.map(({ step }) => step)).toEqual(["commit", "push", "create"])
  expect(steps[0]?.input).toMatchObject({ revision: "r1", message: "feat: mean" })
  expect(steps[2]?.input).toMatchObject({
    title: "Add mean",
    body: "## Why\n\nA list needs its average.",
    base: "main",
    draft: false,
  })
  expect(reload).toHaveBeenCalled()
})

test("a hook that stops the commit shows its output and the state, and takes no further step", async () => {
  const { view, steps, onOpenChange } = sheet([facts()], {
    commit: {
      done: false,
      why: "The pre-commit hook stopped the commit",
      state: "Nothing was committed or pushed. The files and the index are as they were.",
      output: "calc.py:3 trailing whitespace",
    },
  })
  await view.findByTestId("cpr-commit")
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  const failed = await view.findByTestId("cpr-failed")
  expect(failed.textContent).toContain("calc.py:3 trailing whitespace")
  expect(failed.textContent).toContain("as they were")
  expect(view.getByTestId("cpr-progress").textContent).toContain("The pre-commit hook stopped")
  expect(steps.map(({ step }) => step)).toEqual(["commit"])
  expect(onOpenChange).not.toHaveBeenCalled()
})

test("after a failed push the commit stays done and trying again only pushes and creates", async () => {
  const answers: Record<string, StepResult> = {
    push: { done: false, why: "The push of ql/add-mean failed", state: "Commit 7d2c1e0 is here." },
  }
  const { view, steps, onOpenChange } = sheet([facts(), committed()], answers)
  await view.findByTestId("cpr-commit")
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  await view.findByTestId("cpr-failed")
  expect(view.getByTestId("cpr-progress").textContent).toContain("Committed 7d2c1e0 on ql/add-mean")
  const again = view.getByTestId("push-and-create-pr")
  await rtl.waitFor(() => expect(again.textContent).toBe("Push and create draft PR"))
  expect(view.queryByTestId("cpr-commit")).toBeNull()
  answers.push = OK.push as StepResult
  rtl.fireEvent.click(again)
  await rtl.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(steps.map(({ step }) => step)).toEqual(["commit", "push", "push", "create"])
})

test("on the base branch the new branch is named and editable, and a target of its own is refused", async () => {
  const { view, steps } = sheet([facts({ newBranch: true })])
  const name = (await view.findByTestId("cpr-new-branch")) as HTMLInputElement
  expect(name.value).toBe("ql/add-mean")
  rtl.fireEvent.change(name, { target: { value: "main" } })
  const go = view.getByTestId("push-and-create-pr") as HTMLButtonElement
  expect(go.disabled).toBe(true)
  expect(view.getByRole("alert").textContent).toContain("The branch would target itself.")
  rtl.fireEvent.change(name, { target: { value: "feat/mean" } })
  rtl.fireEvent.click(go)
  await rtl.waitFor(() => expect(steps).toHaveLength(3))
  expect(steps[0]?.input.branch).toBe("feat/mean")
})

test("approved files that changed cannot be committed: the sheet offers the way back to review", async () => {
  const { view, steps, onOpenChange, reload } = sheet([
    facts({ blocked: { why: "src/calc.py changed after you approved.", review: true } }),
  ])
  expect((await view.findByTestId("cpr-blocked")).textContent).toContain(
    "changed after you approved",
  )
  expect((view.getByTestId("push-and-create-pr") as HTMLButtonElement).disabled).toBe(true)
  rtl.fireEvent.click(view.getByTestId("cpr-back-to-review"))
  expect(onOpenChange).toHaveBeenCalledWith(false)
  expect(reload).not.toHaveBeenCalledTimes(0)
  expect(steps).toEqual([])
})

test("commits made after the approval are shown and approved in the sheet, then the click works", async () => {
  const since = {
    head: "b".repeat(40),
    scope: "s1",
    commits: [{ sha: "b".repeat(40), subject: "other task" }],
  }
  const { view, steps, approvals, onOpenChange } = sheet([
    facts({ blocked: { why: "1 commit was made here after you approved.", since } }),
    facts({ revision: "r2", commits: since.commits }),
  ])
  expect((await view.findByTestId("cpr-since")).textContent).toContain("other task")
  const go = view.getByTestId("push-and-create-pr") as HTMLButtonElement
  expect(go.disabled).toBe(true)
  rtl.fireEvent.click(view.getByText("View the change"))
  expect((await view.findByTestId("landing-diff-patch")).textContent).toContain("+theirs")
  rtl.fireEvent.click(view.getByTestId("cpr-approve-since"))
  await rtl.waitFor(() => expect(view.queryByTestId("cpr-blocked")).toBeNull())
  expect(approvals).toEqual([["p~mean", since.head, "s1"]])
  // What goes out below the files is named beside them.
  expect(view.getByTestId("cpr-below").textContent).toContain("1 commit goes out with them")
  expect(onOpenChange).not.toHaveBeenCalled()
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  await rtl.waitFor(() => expect(steps).toHaveLength(3))
  expect(steps[0]?.input).toMatchObject({ revision: "r2", to: "d1" })
})

test("the wrong branch: switched back outside, checking again goes on in the sheet", async () => {
  const { view } = sheet([
    facts({ blocked: { why: "The checkout is on main. Switch back to ql/add-mean first." } }),
    facts(),
  ])
  rtl.fireEvent.click(await view.findByTestId("cpr-check-again"))
  await rtl.waitFor(() => expect(view.queryByTestId("cpr-blocked")).toBeNull())
  expect((view.getByTestId("push-and-create-pr") as HTMLButtonElement).disabled).toBe(false)
})

test("every place the push goes is named, and each step is bound to it and to this click's commit", async () => {
  const { view, steps } = sheet([facts({ pushTo: ["github.com/me/calc", "/srv/mirror.git"] })])
  const places = await view.findByTestId("cpr-push-to")
  expect(places.textContent).toBe("Pushes togithub.com/me/calc/srv/mirror.git")
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  await rtl.waitFor(() => expect(steps).toHaveLength(3))
  expect(steps.map(({ input }) => [input.to, input.commit])).toEqual([
    ["d1", ""],
    ["d1", HEAD],
    ["d1", HEAD],
  ])
})

test("a request that cannot be created leaves the draft to take along", async () => {
  const { view } = sheet([committed(), { ...committed(), pushed: true }], {
    create: { done: false, why: "GitHub did not create it", state: "ql/add-mean is pushed." },
  })
  rtl.fireEvent.click(await view.findByTestId("push-and-create-pr"))
  await view.findByTestId("cpr-failed")
  expect(view.getByTestId("cpr-copy")).toBeTruthy()
})

test("where the App cannot create it, it says why, commits and pushes, and hands over the draft", async () => {
  const gitlab = {
    provider: "gitlab" as const,
    host: "gitlab.com",
    project: "acme/calc",
    web: "https://gitlab.com/acme/calc",
  }
  const copy = {
    destination: gitlab,
    how: "copy" as const,
    why: "On gitlab.com, paste this draft.",
  }
  const { view, steps, onOpenChange } = sheet([
    facts(copy),
    { ...committed(), ...copy, pushed: true },
  ])
  expect((await view.findByTestId("cpr-why")).textContent).toBe("On gitlab.com, paste this draft.")
  expect(view.getByTestId("cpr-open-host").getAttribute("href")).toBe(
    "https://gitlab.com/acme/calc",
  )
  expect(view.getByTestId("cpr-copy")).toBeTruthy()
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  // It stays open with the draft: opening the request is still to do, there.
  await rtl.waitFor(() => expect(view.queryByTestId("push-and-create-pr")).toBeNull())
  expect(steps.map(({ step }) => step)).toEqual(["commit", "push"])
  expect(view.getByTestId("cpr-progress").textContent).toContain("Pushed ql/add-mean")
  expect(onOpenChange).not.toHaveBeenCalled()
})

test("the header offers the sheet only while there is a change to publish", () => {
  const now = task().landing as NonNullable<TaskDetail["landing"]>
  const landing = (patch: Partial<typeof now>) =>
    canCreatePullRequest(task({ landing: { ...now, ...patch } }))
  expect(landing({})).toBe(true)
  expect(landing({ uncommitted: { files: ["a"], gone: false } })).toBe(true)
  expect(landing({ uncommitted: { files: ["a"], gone: true } })).toBe(false)
  expect(landing({ unchanged: true })).toBe(false)
  // On the base: an uncommitted change gets a branch of its own, a commit made there has none.
  expect(landing({ branch: "main", uncommitted: { files: ["a"], gone: false } })).toBe(true)
  expect(landing({ branch: "main", pushTo: "origin/main" })).toBe(false)
  expect(landing({ state: "landed" })).toBe(false)
  expect(canCreatePullRequest(task({ pullRequest: { state: "open" } as never }))).toBe(false)
})

test("a request GitHub made without saying where closes the sheet as created", async () => {
  const { view, steps, onOpenChange, reload } = sheet([{ ...committed(), pushed: true }], {
    create: { done: true, url: null, number: null },
  })
  rtl.fireEvent.click(await view.findByTestId("push-and-create-pr"))
  await rtl.waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false))
  expect(steps.map(({ step }) => step)).toEqual(["create"])
  expect(reload).toHaveBeenCalled()
  expect(view.queryByTestId("cpr-failed")).toBeNull()
})

const SHOTS = {
  body: "A list has an average.\n\n![The average](evidence/screen-a.png)\n\nEmpty lists say so.\n\n![Empty](evidence/screen-b.png)",
  pictures: [
    { file: "evidence/screen-a.png", label: "The average" },
    { file: "evidence/screen-b.png", label: "Empty" },
  ],
}

test("the page's screenshots stand in the text and are shown with the place they go to", async () => {
  const { view, steps } = sheet([facts({ pictured: SHOTS })])
  const block = await view.findByTestId("cpr-screenshots")
  expect([...block.querySelectorAll("img")].map((img) => img.alt)).toEqual(["The average", "Empty"])
  expect(block.textContent).toContain("a branch of their own in github.com/acme/calc, pr-assets/…")
  expect(block.textContent).toContain("Everyone who can read that repository can see them.")
  // A picture taken out of the text is not sent, so it is not shown either.
  const text = view.getByLabelText("Description") as HTMLTextAreaElement
  rtl.fireEvent.change(text, {
    target: { value: SHOTS.body.replace("![Empty](evidence/screen-b.png)", "") },
  })
  expect(block.querySelectorAll("img")).toHaveLength(1)
  rtl.fireEvent.click(view.getByRole("button", { name: "Commit, push and create draft PR" }))
  await rtl.waitFor(() => expect(steps).toHaveLength(3))
  for (const { input } of steps) {
    expect(input.body).toContain("![The average](evidence/screen-a.png)")
    expect(input.body).not.toContain("screen-b")
  }
})

test("Leave out sends the text without them, and choosing again brings them back", async () => {
  const { view, steps } = sheet([facts({ pictured: SHOTS })])
  const block = await view.findByTestId("cpr-screenshots")
  rtl.fireEvent.click(rtl.within(block).getByRole("radio", { name: "Leave out" }))
  expect(block.querySelector("img")).toBeNull()
  rtl.fireEvent.click(rtl.within(block).getByRole("radio", { name: "Include" }))
  expect(block.querySelectorAll("img")).toHaveLength(2)
  rtl.fireEvent.click(rtl.within(block).getByRole("radio", { name: "Leave out" }))
  rtl.fireEvent.click(view.getByRole("button", { name: "Commit, push and create draft PR" }))
  await rtl.waitFor(() => expect(steps).toHaveLength(3))
  expect(steps.at(-1)?.input.body).toBe("A list has an average.\n\nEmpty lists say so.")
})

test("a page without screenshots says nothing about them", async () => {
  const { view } = sheet([facts()])
  await view.findByTestId("cpr-commit")
  expect(view.queryByTestId("cpr-screenshots")).toBeNull()
})
