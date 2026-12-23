// The card of an approved task whose pull request waits on the person: the threads, the failing check
// and the command, and the two clicks it has, Leave them for now and Push the fix. Nothing waits, no card.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { fixWords, type PrFix, type PullRequestLife } from "../../src/core/ship/pr-words.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { PullRequestTurn, waitingTitle } = await import("../../src/ui/turn/PullRequestTurn.tsx")

import type { Api, TaskDetail } from "../../src/ui/api.ts"

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const NOTHING = {
  threads: 0,
  threadIds: [] as string[],
  failing: 0,
  changes: false,
  fixReady: false,
  left: false,
  since: null,
}

const FIX: PrFix = {
  head: "3f2a1b0".padEnd(40, "0"),
  commits: [{ sha: "3f2a1b0".padEnd(40, "0"), subject: "fix: read the version once" }],
  places: ["github.com/acme/web"],
  to: "d1",
}

const life = (over: Partial<PullRequestLife> = {}): PullRequestLife => ({
  url: "https://github.com/acme/web/pull/412",
  number: 412,
  state: "open",
  head: "abc",
  base: "main",
  branch: "feature/version",
  checks: [{ name: "CI · Linux", result: "passed", detail: "success" }],
  threads: [],
  changesRequested: false,
  reviewers: [],
  stats: null,
  readAt: 1,
  followed: true,
  waiting: NOTHING,
  ...over,
})

const waiting = life({
  checks: [
    { name: "CI · Linux", result: "passed", detail: "success" },
    { name: "CI · macOS", result: "failed", detail: "https://ci.example/run/9" },
  ],
  threads: [
    {
      id: "T1",
      path: "src/core/wait.ts",
      line: 7,
      by: "anna",
      text: "Why a second one?",
      via: "github",
      url: "https://github.com/acme/web/pull/412#discussion_r1",
      latest: null,
    },
    {
      id: "T2",
      path: "src/core/checks.ts",
      line: 142,
      by: "ben",
      text: "Intended?",
      via: "github",
      url: "",
      latest: null,
    },
  ],
  waiting: { ...NOTHING, threads: 2, threadIds: ["T1", "T2"], failing: 1 },
})

const task = (pullRequest: PullRequestLife | undefined, over: Partial<TaskDetail> = {}) =>
  detail({
    id: "p~t",
    slug: "2026-10-09-version",
    projectName: "acme/web",
    stage: "shipped",
    session: {
      agent: "claude-code",
      phase: "review",
      state: "busy",
      heartbeat: 1,
      since: 1,
      checkout: "/repo",
    },
    shipped: {
      approvedAt: 1,
      choice: "pull-request",
      pr: null,
      prError: null,
      decided: { planItems: 1, answered: 0, fixes: 0 },
      cost: { usd: 12.5, minutes: 95 },
    },
    ...(pullRequest !== undefined ? { pullRequest } : {}),
    ...over,
  })

const api = (over: Partial<Pick<Api, "pushFix" | "leavePullRequest">> = {}) =>
  ({
    pushFix: mock(async () => ({
      pushed: true as const,
      branch: "feature/version",
      pullRequest: null,
    })),
    leavePullRequest: mock(async () => ({ left: true as const, pullRequest: null })),
    ...over,
  }) as unknown as Api & {
    pushFix: ReturnType<typeof mock>
    leavePullRequest: ReturnType<typeof mock>
  }

describe("the title says what waits", () => {
  test("counts, the verb and the words of each part", () => {
    expect(waitingTitle(waiting)).toBe("2 threads and 1 failing check wait on you")
    expect(waitingTitle(life({ waiting: { ...NOTHING, threads: 1, threadIds: ["T1"] } }))).toBe(
      "1 thread waits on you",
    )
    expect(waitingTitle(life({ waiting: { ...NOTHING, changes: true } }))).toBe(
      "A request for changes waits on you",
    )
    expect(
      waitingTitle(life({ waiting: { ...NOTHING, threads: 2, failing: 1, changes: true } })),
    ).toBe("2 threads, 1 failing check and a request for changes wait on you")
    expect(waitingTitle(life({ waiting: { ...NOTHING, fixReady: true } }))).toBe(
      "A fix is ready to push",
    )
  })
})

test("nothing waits, no card: open, merged, closed, left for now, or a page that cannot act", () => {
  const left = { ...waiting, waiting: { ...NOTHING, left: true } }
  for (const [each, can] of [
    [task(undefined), true],
    [task(life()), true],
    [task(life({ state: "merged" })), true],
    [task(life({ state: "closed" })), true],
    [task(left), true],
    [task(waiting), false],
  ] as const) {
    const view = rtl.render(
      <PullRequestTurn task={each} api={can ? api() : undefined} reload={() => {}} />,
    )
    expect(view.container.textContent).toBe("")
    view.unmount()
  }
})

describe("the Your turn card", () => {
  test("its label is the card's first line, inside it, drawn as Start the build draws it", async () => {
    const view = rtl.render(<PullRequestTurn task={task(waiting)} api={api()} reload={() => {}} />)
    const card = view.getByTestId("pull-request-turn")
    const label = card.firstElementChild as HTMLElement
    expect(label.className).toBe("ir-step-label")
    expect(label.textContent).toBe("Your turn · pull request #412")
    expect(label.querySelector("[data-who=you]")).not.toBeNull()
    // One space before the dot, none doubled.
    expect(label.textContent).not.toContain("  ")
    const css = await Bun.file(`${import.meta.dir}/../../src/ui/steps/steps.css`).text()
    const rule = /\.ir-step-label \{([^}]*)\}/.exec(css)?.[1] ?? ""
    expect(rule).not.toContain("position: absolute")
  })
  test("names each thread's author and place, the failing check with its log, and the command for the agent", () => {
    const view = rtl.render(<PullRequestTurn task={task(waiting)} api={api()} reload={() => {}} />)
    const card = view.getByTestId("pull-request-turn")
    expect(card.querySelector("h2")?.textContent).toBe("2 threads and 1 failing check wait on you")
    const said = card.querySelectorAll(".pr-said")
    expect(said).toHaveLength(3)
    expect(said[0]?.textContent).toContain("anna")
    expect(said[0]?.textContent).toContain("core/wait.ts:7")
    expect(said[0]?.textContent).toContain("Why a second one?")
    expect(said[2]?.textContent).toContain("CI · macOS")
    expect(view.getByRole("link", { name: "Read the log" }).getAttribute("href")).toBe(
      "https://ci.example/run/9",
    )
    expect(view.getByTestId("review-command").textContent).toContain(
      "Using QualityLayer, continue verification of task 2026-10-09-version",
    )
    expect(view.queryByRole("button", { name: "Push the fix" })).toBeNull()
  })

  test("Codex uses the same natural-language verification request", () => {
    const view = rtl.render(
      <PullRequestTurn
        task={task(waiting, {
          session: {
            agent: "codex",
            phase: "review",
            state: "busy",
            heartbeat: 1,
            since: 1,
            checkout: "/r",
          },
        })}
        api={api()}
        reload={() => {}}
      />,
    )
    expect(view.getByTestId("review-command").textContent).toContain(
      "Using QualityLayer, continue verification of task 2026-10-09-version",
    )
  })

  test("Leave them for now asks the server, then the page reads again", async () => {
    const calls = api()
    const reload = mock(() => {})
    const view = rtl.render(<PullRequestTurn task={task(waiting)} api={calls} reload={reload} />)
    rtl.fireEvent.click(view.getByRole("button", { name: "Leave them for now" }))
    await rtl.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(calls.leavePullRequest).toHaveBeenCalledWith("p~t")
  })

  test("with a fix committed the card offers Push the fix: one click, one push, then the page reads again", async () => {
    const fixed = life({ waiting: { ...NOTHING, fixReady: true }, fix: FIX })
    const calls = api()
    const reload = mock(() => {})
    const view = rtl.render(<PullRequestTurn task={task(fixed)} api={calls} reload={reload} />)
    expect(view.getByRole("heading", { level: 2 }).textContent).toBe("A fix is ready to push")
    // Nothing waits besides the fix: no command, no Leave.
    expect(view.queryByTestId("review-command")).toBeNull()
    expect(view.queryByRole("button", { name: "Leave them for now" })).toBeNull()
    expect(calls.pushFix).not.toHaveBeenCalled()
    expect(view.getByTestId("push-fix-sends").textContent).toBe(
      "Sends 3f2a1b0 fix: read the version once to github.com/acme/web",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Push the fix" }))
    await rtl.waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(calls.pushFix).toHaveBeenCalledTimes(1)
    expect(calls.pushFix).toHaveBeenCalledWith("p~t", { head: FIX.head, to: "d1" })
  })

  test("several commits are counted and named by id, the first three of them", () => {
    const commits = ["1111111a", "2222222b", "3333333c", "4444444d"].map((sha) => ({
      sha,
      subject: "s",
    }))
    expect(fixWords({ ...FIX, commits, places: ["github.com/me/web", "/srv/mirror.git"] })).toBe(
      "Sends 4 commits (1111111, 2222222, 3333333 and 1 more) to github.com/me/web and /srv/mirror.git",
    )
  })

  test("a push that fails says why, keeps the button, and reads the page again for what it would send now", async () => {
    const calls = api({
      pushFix: mock(async () => {
        throw new Error("This task was started on feature/version; the checkout is on elsewhere")
      }) as never,
    })
    const reload = mock(() => {})
    const view = rtl.render(
      <PullRequestTurn
        task={task(life({ waiting: { ...NOTHING, fixReady: true }, fix: FIX }))}
        api={calls}
        reload={reload}
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Push the fix" }))
    const alert = await view.findByRole("alert")
    expect(alert.textContent).toContain("started on feature/version")
    expect(view.getByRole("button", { name: "Push the fix" }).hasAttribute("disabled")).toBe(false)
    expect(reload).toHaveBeenCalledTimes(1)
  })
})

describe("the Your turn card's details", () => {
  test("a thread opens its own line on GitHub; one without an address opens the pull request", () => {
    const view = rtl.render(<PullRequestTurn task={task(waiting)} api={api()} reload={() => {}} />)
    const said = view.getByTestId("pull-request-turn").querySelectorAll(".pr-said")
    const own = said[0]?.querySelector("a")
    expect(own?.textContent).toBe("Open the line")
    expect(own?.getAttribute("href")).toBe("https://github.com/acme/web/pull/412#discussion_r1")
    const general = said[1]?.querySelector("a")
    expect(general?.textContent).toBe("Open on GitHub")
    expect(general?.getAttribute("href")).toBe("https://github.com/acme/web/pull/412")
  })

  test("the failed check says what its run says; without it the card keeps its general line", () => {
    const withRun = life({
      ...waiting,
      checks: [
        {
          name: "CI · macOS",
          result: "failed",
          detail: "https://ci.example/run/9",
          summary: "1 test failed in tests/cli/wait.test.ts",
        },
      ],
    })
    const view = rtl.render(<PullRequestTurn task={task(withRun)} api={api()} reload={() => {}} />)
    const check = view.getByTestId("pull-request-turn").querySelector(".pr-said[data-kind=check]")
    expect(check?.querySelector("p")?.textContent).toBe("1 test failed in tests/cli/wait.test.ts")
    expect(check?.querySelector("a")?.getAttribute("href")).toBe("https://ci.example/run/9")
    rtl.cleanup()
    const bare = rtl.render(<PullRequestTurn task={task(waiting)} api={api()} reload={() => {}} />)
    expect(
      bare.getByTestId("pull-request-turn").querySelector(".pr-said[data-kind=check] p")
        ?.textContent,
    ).toContain("GitHub says this check failed")
  })
})
