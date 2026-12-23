// The open pull request on the task's last page: the card that asks above, the closed rows below. A
// comment of someone who cannot write to the repository stays with the person until they hand it over.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { PullRequestLife } from "../../src/core/ship/pr-words.ts"
import type { Api } from "../../src/ui/api.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { PullRequestList } = await import("../../src/ui/steps/verify/PullRequestList.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const thread = (id: string, over: object = {}) => ({
  id,
  path: "src/metering/dedupe.ts",
  line: 57,
  by: "dana-k",
  text: `Words of ${id}`,
  via: "github",
  url: `https://github.com/acme/web/pull/412#${id}`,
  latest: null,
  ...over,
})

const life = (over: object = {}) =>
  ({
    url: "https://github.com/acme/web/pull/412",
    number: 412,
    state: "open",
    base: "main",
    branch: "feat/usage",
    checks: [{ name: "CI · Linux", result: "passed", detail: "success" }],
    threads: [],
    reviewers: [],
    changesRequested: false,
    followed: true,
    waiting: {
      threads: 0,
      threadIds: [],
      failing: 0,
      changes: false,
      fixReady: false,
      left: false,
    },
    ...over,
  }) as unknown as PullRequestLife

const render = (pullRequest: PullRequestLife, api?: Partial<Api>, reload = () => {}) =>
  rtl.render(
    <PullRequestList
      task={detail({ id: "p~t", stage: "shipped", pullRequest })}
      api={api as Api | undefined}
      reload={reload}
    />,
  )

test("what waits stands in the card alone; the rows are closed", () => {
  const threads = [thread("T1"), thread("T2")]
  const waiting = { ...life().waiting, threads: 1, threadIds: ["T1"] }
  const view = render(life({ threads, waiting }), {})
  expect(view.getByTestId("pull-request-turn").textContent).toContain("Words of T1")
  const rows = view.getAllByTestId("stage-item")
  expect(rows.map((row) => row.textContent)).toEqual([
    "CI · Linux, done",
    "dana-k on metering/dedupe.ts:57, donesettled with your agent",
  ])
  expect(rows.every((row) => row.getAttribute("data-open") === "false")).toBe(true)
})

test("a held comment opens to why, the way to its line and Hand to agent", async () => {
  const held = thread("T3", { outside: true, heldBy: "0xmallory" })
  const hand = mock(async () => ({ handed: true as const, pullRequest: null }))
  const reload = mock()
  const view = render(life({ threads: [held] }), { handPullRequestThread: hand } as never, reload)
  expect(view.queryByTestId("pull-request-turn")).toBeNull()
  rtl.fireEvent.click(view.getByRole("button", { name: /dana-k on/ }))
  expect(view.container.textContent).toContain(
    "0xmallory cannot write to this repository, so your agent has not read this.",
  )
  expect(view.getByRole("link", { name: "Open the line" }).getAttribute("href")).toBe(held.url)
  rtl.fireEvent.click(view.getByRole("button", { name: "Hand to agent" }))
  await rtl.waitFor(() => expect(reload).toHaveBeenCalled())
  expect(hand).toHaveBeenCalledWith("p~t", "T3")
})

test("no checks yet and no gh each say so; a merged pull request has no list", () => {
  expect(render(life({ checks: [] })).container.textContent).toBe(
    "GitHub has reported no checks yet.",
  )
  rtl.cleanup()
  expect(render(life({ followed: false })).container.textContent).toContain(
    "The pull request is not followed here: gh is not installed.",
  )
  rtl.cleanup()
  expect(render(life({ state: "merged" })).container.textContent).toBe("")
})
