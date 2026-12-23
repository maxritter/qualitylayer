// Request review on GitHub (App Model: get-approval-final; Max, 11 Nov 2026): the click pushes and opens
// GitHub's prefilled compare page in a tab; once the person created the request there the button names it;
// a push that cannot go says why in a toast with the fix; an approval on GitHub reloads the page.
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { OutsideState } from "../../src/core/integrations/approval-app.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { RequestReview } = await import("../../src/ui/steps/verify/RequestReview.tsx")
const { Toaster } = await import("sonner")
const realFetch = globalThis.fetch

afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = realFetch
})
afterAll(() => unmountDom(rtl))

const COMPARE = "https://github.com/acme/web/compare/main...feat%2Fversion?expand=1&title=Version"
const created = { url: "https://github.com/acme/web/pull/7", number: 7, compare: COMPARE, at: 1 }
const send = { head: "a".repeat(40), commits: [], places: ["github.com/acme/web"], to: "place" }

/** The tab the click opens at once, before the push answers; where it is sent afterwards. */
function tabs() {
  const tab = {
    opener: {} as unknown,
    closed: false,
    location: { href: "" },
    close: mock(() => {}),
  }
  const open = mock(() => tab)
  window.open = open as unknown as typeof window.open
  return { tab, open }
}

function render(first: OutsideState, after: object = first) {
  let now: object = first
  const posted: unknown[] = []
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toBe("/api/tasks/p~t/outside-approval")
    if (init?.method === "POST") {
      posted.push(JSON.parse(String(init.body)))
      if ("error" in after) return Response.json({ ok: false, ...after })
      now = after
    }
    return Response.json({ ok: true, ...now })
  }) as unknown as typeof fetch
  const reload = mock(() => {})
  const task = {
    id: "p~t",
    title: "Version",
    projectName: "web",
    branch: "feat/version",
  } as unknown as TaskDetail
  const view = rtl.render(
    <>
      <Toaster />
      <RequestReview task={task} disabled={false} reload={reload} />
    </>,
  )
  return { view, posted, reload, body: rtl.within(document.body) }
}

test("the click pushes what the dialog showed and opens GitHub's prefilled page in a tab", async () => {
  const { tab, open } = tabs()
  const { view, posted, body } = render(
    { sent: null, state: "none", send },
    { sent: { compare: COMPARE, at: 2 }, state: "pushed", send, open: COMPARE },
  )
  rtl.fireEvent.click(await view.findByRole("button", { name: "Request review on GitHub…" }))
  rtl.fireEvent.click(await body.findByRole("button", { name: "Push branch and open GitHub" }))
  // The tab opens within the click, so no popup blocker stops it.
  expect(open).toHaveBeenCalledWith("", "_blank")
  await rtl.waitFor(() => expect(tab.location.href).toBe(COMPARE))
  expect(posted).toEqual([{ head: send.head, to: send.to }])
  expect(tab.opener).toBeNull()
  await body.findByText("Pushed · create the pull request on GitHub")
})

test("once created on GitHub the button names it, and its menu opens it", async () => {
  const { view, body } = render({ sent: created, state: "waiting", send })
  rtl.fireEvent.click(await view.findByRole("button", { name: /#7 on GitHub, open/ }))
  expect((await body.findByTestId("request-review-open")).textContent).toBe("#7 on GitHub")
  expect(body.queryByTestId("pull-request-update")).toBeNull()
})

test("a moved change reads update; its menu pushes again without opening a tab", async () => {
  const { open } = tabs()
  const { view, posted, body } = render(
    { sent: created, state: "stale", send },
    { sent: created, state: "waiting", send, open: created.url },
  )
  rtl.fireEvent.click(await view.findByRole("button", { name: /#7 on GitHub/ }))
  expect(view.getByText("#7 · update")).toBeTruthy()
  rtl.fireEvent.click(await body.findByTestId("pull-request-update"))
  rtl.fireEvent.click(await body.findByRole("button", { name: "Push branch and update PR" }))
  await rtl.waitFor(() => expect(posted).toHaveLength(1))
  expect(open).not.toHaveBeenCalledWith("", "_blank")
  await view.findByText("#7 · open")
})

test("a push that cannot go says why in a toast with the fix, and closes the tab", async () => {
  const { tab } = tabs()
  const { view, body } = render(
    { sent: null, state: "none", send },
    {
      error: {
        message: "gh is not signed in, so the change cannot go to GitHub.",
        missing: [{ what: "a gh login", move: "gh auth login" }],
      },
    },
  )
  rtl.fireEvent.click(await view.findByRole("button", { name: "Request review on GitHub…" }))
  rtl.fireEvent.click(await body.findByRole("button", { name: "Push branch and open GitHub" }))
  await body.findByText("Not pushed")
  expect(body.getByText(/gh is not signed in.*Fix: gh auth login/)).toBeTruthy()
  expect(tab.close).toHaveBeenCalled()
})

test("an approval on GitHub reloads the page and draws nothing here", async () => {
  const { view, reload } = render({
    sent: created,
    state: "approved",
    approvedBy: { login: "klee", url: `${created.url}#pullrequestreview-1`, via: "github" },
  })
  await rtl.waitFor(() => expect(reload).toHaveBeenCalled())
  expect(view.queryByTestId("pull-request")).toBeNull()
})
