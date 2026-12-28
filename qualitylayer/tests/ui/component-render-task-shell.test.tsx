import { afterAll, afterEach, describe, expect, spyOn, test } from "bun:test"
import type { PublishFacts } from "../../src/core/ship/publish-facts.ts"
import type { ResolvedFactoryRun } from "../../src/factory-contracts.ts"
import type { MemoryApi } from "../../src/memory-contracts.ts"
import type { Api, TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ApiError, call } = await import("../../src/ui/http.ts")
const { parseRoute, routeHash } = await import("../../src/ui/hooks-route.ts")
const { StepTrack } = await import("../../src/ui/shell/StepTrack.tsx")
const { loadTaskBars } = await import("../helpers/task-bars.tsx")
const TaskBars = await loadTaskBars()
const { TaskMoreMenu } = await import("../../src/ui/shell/TaskMoreMenu.tsx")
const { MemoryRecord } = await import("../../src/ui/docs/MemoryRecord.tsx")
const { ReviewApproval } = await import("../../src/ui/steps/verify/ReviewApproval.tsx")
const { CreatePrSheet } = await import("../../src/ui/steps/verify/CreatePrSheet.tsx")
const { PageBoundary } = await import("../../src/ui/kit/PageBoundary.tsx")

const originalFetch = globalThis.fetch

afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = originalFetch
})
afterAll(() => unmountDom(rtl))

function sampleTask(overrides: Partial<TaskDetail> = {}): TaskDetail {
  return {
    id: "task-1",
    slug: "sfr-filter",
    project: "proj-1",
    projectName: "acme",
    title: "Harmonize enrollment filter",
    type: "feature",
    stage: "verify",
    verifyMode: "yours",
    answers: "app",
    overrides: [],
    iterations: 1,
    created: 1_700_000_000_000,
    dir: "/tmp/proj-1/.qualitylayer/tasks/sfr-filter",
    files: [{ name: "01-plan.md", role: "plan", step: "plan", path: "01-plan.md", exists: true }],
    gate: {
      id: "gate-final",
      target: "final",
      revision: "rev-2",
      opened: 1_700_000_001_000,
      decision: "pending",
      settled: false,
    },
    session: null,
    progress: null,
    helpers: [],
    archived: false,
    branch: "feat/sfr-filter",
    action: "final",
    waitingSince: 1_700_000_001_000,
    closing: null,
    slices: [],
    timeline: null,
    buildLog: null,
    quality: [],
    flow: null,
    implementStart: null,
    docs: [],
    comments: [],
    events: [],
    prDescription: "I aligned the cohort filter and verified counts locally.",
    verification: [],
    showMe: [],
    evidence: [],
    review: null,
    me: { name: "Max", email: "max@example.com" },
    ...overrides,
  }
}

type SentStep = { step: string; input: Record<string, unknown> }

/** A server that takes the Create pull request sheet's steps for a change committed on its branch. */
function publishingApi(
  sent: SentStep[],
  destination: PublishFacts["destination"] = {
    provider: "github",
    host: "github.com",
    project: "acme/project",
    web: "https://github.com/acme/project",
  },
): Api {
  const facts: PublishFacts = {
    revision: "r1",
    destination,
    pushTo: ["github.com/acme/project"],
    to: "d1",
    how: "create",
    branch: "feat/sfr-filter",
    base: "develop",
    newBranch: false,
    remote: true,
    pushed: false,
    commits: [{ sha: "abcdef1234567", subject: "Filter" }],
    files: [],
    others: [],
    message: "Filter",
  }
  return {
    publishFacts: async () => facts,
    publishStep: async (_id: string, step: string, input: Record<string, unknown>) => {
      sent.push({ step, input })
      return step === "create"
        ? { done: true, url: "https://github.com/acme/project/pull/42", number: 42 }
        : { done: true, branch: facts.branch, commit: "abcdef1234567" }
    },
  } as unknown as Api
}

describe("http.ts 409 payload preservation & factory routing", () => {
  test("preserves full HTTP 409 payload on ApiError.detail", async () => {
    globalThis.fetch = (async () =>
      new Response(
        JSON.stringify({
          ok: false,
          conflict: true,
          conflicts: [{ relPath: "factory.yaml", diskDigest: "sha256:disk", diskContent: "x" }],
          error: { code: "conflict", message: "Changed on disk" },
        }),
        { status: 409, headers: { "content-type": "application/json" } },
      )) as unknown as typeof fetch

    let caught: unknown = null
    try {
      await call("/api/factories/commit", { method: "POST", body: "{}" })
    } catch (err) {
      caught = err
    }
    expect(caught).toBeInstanceOf(ApiError)
    const apiErr = caught as InstanceType<typeof ApiError>
    expect(apiErr.status).toBe(409)
    expect((apiErr.detail as { conflict?: boolean; conflicts?: unknown[] })?.conflict).toBe(true)
    expect((apiErr.detail as { conflicts?: unknown[] })?.conflicts?.length).toBe(1)
  })

  test("round-trips #/factories, #/factories/:id, and task viewedStageId/viewedAttemptId", () => {
    expect(parseRoute("#/factories")).toEqual({ view: "factories" })
    expect(routeHash({ view: "factories" })).toBe("#/factories")

    const facRoute = parseRoute("#/factories/ql%2Fstandard?project=proj-1")
    expect(facRoute).toEqual({ view: "factories", factoryId: "ql/standard", project: "proj-1" })
    expect(routeHash(facRoute)).toBe("#/factories/ql%2Fstandard?project=proj-1")

    // Unencoded slashes in built-in ql/standard links must still resolve to factoryId="ql/standard".
    expect(parseRoute("#/factories/ql/standard")).toEqual({
      view: "factories",
      factoryId: "ql/standard",
    })
    expect(parseRoute("#/factories/proj-1/ql/standard")).toEqual({
      view: "factories",
      project: "proj-1",
      factoryId: "ql/standard",
    })

    const taskRoute = parseRoute("#/task/t1/01-plan.md?stage=pre-pr-checks&attempt=att-2")
    expect(taskRoute).toEqual({
      view: "task",
      id: "t1",
      doc: "01-plan.md",
      stageId: "pre-pr-checks",
      attemptId: "att-2",
    })
    expect(routeHash(taskRoute)).toBe("#/task/t1/01-plan.md?stage=pre-pr-checks&attempt=att-2")
  })
})

describe("the steps of a factory with its own stages", () => {
  test("every stage keeps its name, the round says itself, and Live leads back to what runs", () => {
    let jumped = false
    const view = rtl.render(
      <StepTrack
        step="plan"
        activeKey="stage:plan"
        onOpen={() => {}}
        tabs={[
          {
            key: "01-plan.md",
            step: "plan",
            stageId: "plan",
            label: "Plan",
            state: "",
            tone: "done",
            enabled: true,
            title: "Plan",
            added: 0,
            hasHumanGate: true,
          },
          {
            key: "checkpoint",
            step: "implement",
            stageId: "implement",
            label: "Implement",
            state: "",
            tone: "done",
            enabled: true,
            title: "Implement",
            added: 0,
          },
          {
            key: "stage:simplify",
            step: "verify",
            stageId: "simplify",
            label: "Simplify",
            state: "",
            tone: "done",
            enabled: true,
            title: "Simplify",
            added: 0,
          },
          {
            key: "stage:checks",
            step: "verify",
            stageId: "checks",
            label: "Pre-PR Checks",
            state: "running",
            tone: "live",
            enabled: true,
            title: "Pre-PR Checks",
            added: 0,
            round: 2,
            executing: true,
          },
          {
            key: "verify",
            step: "verify",
            stageId: "verify",
            label: "Verify",
            state: "",
            tone: "todo",
            enabled: false,
            title: "Verify",
            added: 0,
            hasHumanGate: true,
          },
        ]}
        live={{
          stageLabel: "Pre-PR Checks",
          round: 2,
          onJump: () => {
            jumped = true
          },
        }}
      />,
    )

    const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
    expect(steps.getAllByRole("button").map((step) => step.textContent)).toEqual([
      "Plan",
      "Implement",
      "Simplify",
      "Pre-PR Checksround 2",
      "Verify",
    ])
    const running = steps.getByRole("button", { name: "Pre-PR Checks, round 2, running" })
    expect(running.getAttribute("title")).toBe("Pre-PR Checks · running")
    expect(steps.getByRole("button", { name: /^Plan/ }).getAttribute("aria-current")).toBe("step")
    expect(steps.getByRole("button", { name: /^Verify/ }).getAttribute("title")).toContain(
      "You approve here",
    )
    const livePill = view.getByTestId("live-stage-pill")
    expect(livePill.textContent).toContain("Live · Pre-PR Checks R2")
    rtl.fireEvent.click(livePill)
    expect(jumped).toBe(true)
  })
})

describe("Generalized MemoryRecord for hyphenated stages & repeated attempts", () => {
  test("renders hyphenated custom stages and multiple attempts without hardcoded FLOW_STEPS filtering", async () => {
    const mockMemoryApi = {
      activity: async () => ({
        reads: 2,
        saves: 1,
        lastAt: Date.now(),
        steps: {
          "pre-pr-checks": {
            used: [{ id: "mem-1", title: "Keep Sonar local port at 9019" }],
            saved: [],
          },
        },
        attempts: [
          {
            attemptId: "att-1",
            runId: "run-1",
            stageId: "pre-pr-checks",
            stageLabel: "Pre-PR Checks",
            round: 1,
            canMaintain: false,
            recordedAt: 1,
            used: ["mem-1"],
            saved: [],
          },
          {
            attemptId: "att-2",
            runId: "run-1",
            stageId: "parallel-reviews",
            stageLabel: "Parallel Reviews",
            round: 2,
            canMaintain: true,
            recordedAt: 2,
            used: ["mem-1"],
            saved: ["mem-2"],
            kept: {
              revised: [{ id: "mem-1", reason: "Updated to reflect new runner port" }],
            },
          },
        ],
      }),
    } as unknown as MemoryApi

    const view = rtl.render(
      <MemoryRecord
        api={mockMemoryApi}
        project="proj-1"
        task="sfr-filter"
        onOpenLesson={() => {}}
      />,
    )

    await rtl.waitFor(() => {
      expect(view.getByText("Pre-PR Checks")).toBeTruthy()
      expect(view.getByText("Parallel Reviews")).toBeTruthy()
      expect(view.getByText("Round 2")).toBeTruthy()
      expect(view.getByText("Kept at Parallel Reviews")).toBeTruthy()
      expect(view.getAllByText("Keep Sonar local port at 9019").length).toBeGreaterThanOrEqual(2)
    })
  })
})

describe("Verify Approve vs CreatePrSheet separation", () => {
  test("ReviewApproval calls gate with 'only' and never pushes", async () => {
    const calls: Array<{ decision: string; ship?: string }> = []
    const task = sampleTask()
    const surface = {
      task,
      api: {
        gate: async (
          _id: string,
          decision: string,
          _remark?: string,
          _gateId?: string,
          ship?: string,
        ) => {
          calls.push({ decision, ship })
          return { target: "final", decision }
        },
      },
      live: { busy: false },
      reload: () => {},
    } as unknown as Parameters<typeof ReviewApproval>[0]["surface"]

    const view = rtl.render(<ReviewApproval surface={surface} />)
    rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
    await rtl.waitFor(() => {
      expect(calls).toEqual([{ decision: "approved", ship: "only" }])
    })
  })

  test("CreatePrSheet previews the forge, branch, target and the reviewers without the author before its click", async () => {
    const submitted: SentStep[] = []
    const task = sampleTask({
      stage: "shipped",
      landing: {
        state: "landing",
        approvedHead: "abc123",
        branch: "feat/sfr-filter",
        base: "develop",
        since: [],
      },
      factoryRun: {
        pinnedSpec: {
          baseBranch: "develop",
          pr: {
            forge: "bitbucket",
            target: "develop",
            draft: false,
            reviewers: { assign: ["Max", "alice", "bob"], excludeAuthor: true, min: 1 },
            merge: "never",
          },
        },
      } as unknown as ResolvedFactoryRun,
    })

    const view = rtl.render(
      <CreatePrSheet
        open={true}
        onOpenChange={() => {}}
        task={task}
        api={publishingApi(submitted, {
          provider: "bitbucket",
          host: "bitbucket.org",
          project: "acme/app",
          web: "https://bitbucket.org/acme/app",
        })}
      />,
    )

    expect((await view.findByTestId("cpr-branches")).textContent).toContain("feat/sfr-filter")
    expect(view.getByTestId("cpr-forge").querySelector("[data-provider=bitbucket]")).toBeTruthy()
    expect(view.getByLabelText("Target branch").getAttribute("value")).toBe("develop")
    // Author ("Max") must be excluded from verified reviewers!
    expect(view.getByTestId("cpr-reviewers").textContent).toContain("alice, bob")
    expect(view.getByTestId("cpr-reviewers").textContent).not.toContain("Max")

    rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
    await rtl.waitFor(() => {
      expect(submitted.map(({ step }) => step)).toEqual(["push", "create"])
    })
    expect(submitted[1]?.input).toMatchObject({ reviewers: ["alice", "bob"], base: "develop" })
  })
})

describe("Custom factory stage surfaces & Plan section ordering", () => {
  test("a page that cannot be drawn says so and draws again; the page around it stays", () => {
    let broken = true
    const Page = () => {
      if (broken) throw new Error("findings is not iterable")
      return <p>Drawn</p>
    }
    const quiet = console.error
    console.error = () => {}
    const view = rtl.render(
      <main>
        <h1>Shell</h1>
        <PageBoundary kind="task" title="This page could not be shown" page="a">
          <Page />
        </PageBoundary>
      </main>,
    )
    console.error = quiet
    expect(view.container.textContent).toContain("Shell")
    expect(view.getByRole("alert").textContent).toContain("This page could not be shown")
    broken = false
    rtl.fireEvent.click(view.getByRole("button", { name: "Try again" }))
    expect(view.container.textContent).toContain("Drawn")
  })
})

test("PR preview excludes private notes, blocks self-targeting and applies only declared writing rules", async () => {
  const outgoing: SentStep[] = []
  const api = publishingApi(outgoing)
  const task = sampleTask({
    stage: "shipped",
    title: "A".repeat(90),
    landing: {
      state: "landing",
      approvedHead: "a".repeat(40),
      branch: "feat/sfr-filter",
      base: "feat/sfr-filter",
      since: [],
    },
    prDescription:
      "## Why\n\n**Public**\n<!-- ql:ship -->internal<!-- /ql:ship -->\n## Ship\nPrivate",
  })
  const renderSheet = () => <CreatePrSheet open onOpenChange={() => {}} task={task} api={api} />
  const view = rtl.render(renderSheet())
  expect((await view.findByText("Public")).tagName).toBe("STRONG")
  expect(view.queryByLabelText("Factory writing rules")).toBeNull()
  expect(view.getByTestId("push-and-create-pr").hasAttribute("disabled")).toBe(true)
  expect(view.getByLabelText("Title").getAttribute("value")).toBe(task.title)
  rtl.fireEvent.click(view.getByText("Write"))
  const field = view.getByLabelText("Description") as HTMLTextAreaElement
  expect(field.value).not.toMatch(/internal|ql:ship|## Ship|Private/)
  task.prPolicy = { maxWords: 4, firstPerson: true, noEmDash: true }
  view.rerender(renderSheet())
  rtl.fireEvent.click(view.getByText("Split"))
  rtl.fireEvent.change(field, { target: { value: "I **checked** this" } })
  expect(view.getByText("checked").tagName).toBe("STRONG")
  expect(view.getByText("3 of 4 words").getAttribute("data-ok")).toBe("true")
  rtl.fireEvent.change(view.getByLabelText("Target branch"), { target: { value: "develop" } })
  rtl.fireEvent.click(view.getByText("Ready"))
  rtl.fireEvent.click(view.getByTestId("push-and-create-pr"))
  await rtl.waitFor(() => expect(outgoing).toHaveLength(2))
  expect(outgoing[1]?.input).toMatchObject({
    title: task.title,
    body: "I **checked** this",
    draft: false,
    base: "develop",
  })
})

async function factoryRow(task: TaskDetail) {
  const nothing = () => {}
  const view = rtl.render(
    <TaskMoreMenu
      task={task}
      api={{} as Api}
      busy={false}
      triggerRef={{ current: null }}
      onCopy={nothing}
      onPanel={nothing}
      onArchive={nothing}
    />,
  )
  rtl.fireEvent.click(view.getByTestId("task-more"))
  await rtl.screen.findByRole("menuitem", { name: "Delete…" })
  return rtl.screen.queryByTestId("task-factory")
}

test("the menu names the factory with its pinned version, for Standard, repository and Classic tasks", async () => {
  for (const [id, label, note, stageCount] of [
    ["ql/standard", "Standard", "Standard", 3],
    ["delivery", "delivery", "delivery, 6 stages", 6],
    [null, "Classic", "Classic", 3],
  ] as const) {
    const row = await factoryRow(
      sampleTask({
        isClassic: !id,
        factoryId: id,
        displayName: label,
        stageCount,
        pinDigest: id ? "abcdef" : null,
      }),
    )
    if (row === null) throw new Error("no factory row")
    expect(row.textContent).toBe(`Factory${note}`)
    rtl.fireEvent.click(row)
    const open = await rtl.screen.findByRole("menuitem", {
      name: id ? "Open factory" : "Browse factories",
    })
    const said = open.closest('[role="menu"]')?.textContent
    expect(said).toContain(label)
    expect(said).toContain(
      id ? `${stageCount} stages` : "made before version 16, or started as a chat",
    )
    if (id) expect(said).toContain("abcdef")
    rtl.fireEvent.click(open)
    expect(window.location.hash).toContain("#/factories")
    window.location.hash = ""
    rtl.cleanup()
  }
})

test("a review on its own names no factory", async () => {
  expect(
    await factoryRow(sampleTask({ type: "review", isClassic: true, factoryId: null })),
  ).toBeNull()
})

/** The review is asked for from the ⋯ menu, once the page knows where the code lives. */
async function askReview(surface: Parameters<typeof ReviewApproval>[0]["surface"]) {
  const view = rtl.render(<ReviewApproval surface={surface} />, { wrapper: TaskBars })
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByTestId("pull-request"))
  return view
}

test("request review waits for a separate publishing click", async () => {
  let pushes = 0
  globalThis.fetch = (async (_url, init) => {
    if (init?.method === "POST") pushes++
    return Response.json({ ok: true, state: "none", sent: null })
  }) as typeof fetch
  const task = sampleTask()
  const surface = {
    task,
    api: {},
    live: { busy: false },
    reload: () => {},
  } as unknown as Parameters<typeof ReviewApproval>[0]["surface"]
  const view = await askReview(surface)
  expect(pushes).toBe(0)
  expect(view.getByText("Push branch and open GitHub")).toBeTruthy()
  rtl.fireEvent.click(view.getByText("Cancel"))
  expect(pushes).toBe(0)
})

test("request review names what it sends and where, and its click carries exactly that", async () => {
  const posted: unknown[] = []
  const opened = spyOn(window, "open").mockReturnValue(null)
  const send = {
    head: "3f2a1b0".padEnd(40, "0"),
    commits: [{ sha: "3f2a1b0".padEnd(40, "0"), subject: "fix: read it once" }],
    places: ["github.com/acme/web"],
    to: "place-1",
  }
  globalThis.fetch = (async (_url, init) => {
    if (init?.method !== "POST") return Response.json({ ok: true, state: "none", sent: null, send })
    posted.push(JSON.parse(String(init.body)))
    return Response.json({ ok: false, error: { message: "It moved." } }, { status: 409 })
  }) as typeof fetch
  const surface = {
    task: sampleTask({ branch: "feature/x" }),
    api: {},
    live: { busy: false },
    reload: () => {},
  } as unknown as Parameters<typeof ReviewApproval>[0]["surface"]
  const view = await askReview(surface)
  expect((await view.findByTestId("request-review-sends")).textContent).toBe(
    "Sends 3f2a1b0 fix: read it once to github.com/acme/web",
  )
  rtl.fireEvent.click(view.getByText("Push branch and open GitHub"))
  await rtl.waitFor(() => expect(posted).toEqual([{ head: send.head, to: "place-1" }]))
  // Refused: the dialog stays, and the click can be given again for what it names then.
  await rtl.waitFor(() => expect(view.getByText("Push branch and open GitHub")).toBeTruthy())
  opened.mockRestore()
})

test("the public description respects fenced Ship examples and omits the private section", async () => {
  const { publicDescription, canCreatePullRequest } = await import(
    "../../src/ui/steps/verify/CreatePrSheet.tsx"
  )
  expect(publicDescription("Example\n```md\n## Ship\n```\nPublic\n## Ship\nHidden")).toBe(
    "Example\n```md\n## Ship\n```\nPublic",
  )
  const task = sampleTask()
  expect(
    canCreatePullRequest({
      ...task,
      pullRequest: { state: "merged" } as TaskDetail["pullRequest"],
    }),
  ).toBe(false)
})
