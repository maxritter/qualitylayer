// New task from a link (App Model: new-task-link): a ticket link in the request shows the ticket the
// App read before Start, and Start sends the link with the choices; the server makes the task from it.
import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { TicketPreview } from "../../src/core/integrations/tickets.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { NewTask } = await import("../../src/ui/NewTask.tsx")
const { RunProvider } = await import("../../src/ui/run-context.tsx")
const { createDemoRunAdapter } = await import("../../src/ui/demo/agent-window.ts")
const { ticketIn, workName } = await import("../../src/ui/new-task-link.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const ISSUE = "https://github.com/acme/api/issues/241"
const INSTALLED = [
  {
    agent: "claude-code",
    label: "Claude Code",
    file: "/fixture/settings",
    models: [],
    current: null,
    recommended: "",
    effort: null,
    efforts: [],
    runnable: true,
    fastModeModels: [],
  },
] as unknown as import("../../src/ui/api.ts").SubagentModels[]

function card(prompt: string, preview: (url: string) => Promise<TicketPreview>) {
  const adapter = createDemoRunAdapter()
  const start = mock(adapter.start)
  const view = rtl.render(
    <RunProvider adapter={{ ...adapter, start }}>
      <NewTask
        config={DEFAULT_CONFIG}
        installed={INSTALLED}
        projects={[{ id: "demo", name: "Demo", paths: ["/tmp/demo"], lastSeen: 1 }]}
        project="demo"
        prompt={prompt}
        onPrompt={() => {}}
        onCopy={() => {}}
        onClose={() => {}}
        runSupport={{ supported: true, canStart: true, canConfigure: true }}
        tickets={{ preview: (url) => preview(url) }}
      />
    </RunProvider>,
  )
  return { view, start }
}

test("the first ticket link in the request, and the person's words beside it", () => {
  expect(ticketIn(`Fix it, see ${ISSUE}.`)).toMatchObject({
    link: { url: ISSUE },
    words: "Fix it, see",
  })
  expect(ticketIn("https://example.com/x and words")).toBeNull()
})

test("the empty field says links work; with one it shows the ticket read", async () => {
  const quiet = card("Fix the API", async () => {
    throw new Error("not asked")
  })
  expect(quiet.view.queryByTestId("ticket-card")).toBeNull()
  expect(quiet.view.getByTestId("new-task-field").getAttribute("placeholder")).toContain(
    "paste a GitHub, GitLab, Jira, Confluence or shared link",
  )
  rtl.cleanup()
  const { view, start } = card(ISSUE, async (url) => ({
    kind: "github-issue",
    url,
    label: "GitHub issue #241",
    title: "Windows quality setup fails",
    bug: true,
    comments: 3,
    attachments: 0,
  }))
  await rtl.waitFor(() =>
    expect(view.getByTestId("ticket-card").getAttribute("data-state")).toBe("read"),
  )
  expect(view.getByTestId("ticket-card").textContent).toContain("#241")
  expect(view.getByTestId("ticket-card").textContent).toContain("Windows quality setup fails")
  expect(view.getByTestId("ticket-card").textContent).toContain("read with gh")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  // One start carries the link, so the chosen factory, branch and worktree reach the task it makes.
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    purpose: {
      kind: "new-task",
      request: "",
      title: "Windows quality setup fails",
      from: ISSUE,
      type: "feature",
    },
    allocateTask: true,
    cwd: "/tmp/demo",
  })
})

test("a link gh cannot read says so and starts only with the person's words", async () => {
  const hidden = "https://github.com/acme/private/issues/7"
  const refusal = async () => {
    throw new Error("gh could not read https://github.com/acme/private/issues/7")
  }
  const bare = card(hidden, refusal)
  await rtl.waitFor(() =>
    expect(bare.view.getByTestId("ticket-card").getAttribute("data-state")).toBe("unread"),
  )
  rtl.fireEvent.click(bare.view.getByRole("button", { name: "Start planning" }))
  await bare.view.findByText(/Describe the work beside the link to start anyway\./)
  expect(bare.start).not.toHaveBeenCalled()
  rtl.cleanup()
  const worded = card(`Fix the export ${hidden}`, refusal)
  await rtl.waitFor(() =>
    expect(worded.view.getByTestId("ticket-card").getAttribute("data-state")).toBe("unread"),
  )
  rtl.fireEvent.click(worded.view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(worded.start).toHaveBeenCalledTimes(1))
  expect(worded.start.mock.calls[0]?.[0]).toMatchObject({
    purpose: { from: hidden, request: "Fix the export" },
  })
})

test("a Jira link is not read: the card shows the link and its site, and the agent reads it", async () => {
  const jira = "https://acme.atlassian.net/browse/OPS-7"
  const preview = mock(async () => {
    throw new Error("not asked")
  })
  const { view, start } = card(`Rotate the certificates ${jira}`, preview)
  const shown = await view.findByTestId("ticket-card")
  expect(shown.getAttribute("data-state")).toBe("link")
  expect(shown.textContent).toContain("OPS-7")
  expect(shown.textContent).toContain("acme.atlassian.net")
  expect(shown.textContent).toContain("your agent reads it with its own tools")
  rtl.fireEvent.click(view.getByRole("button", { name: "Start planning" }))
  await rtl.waitFor(() => expect(start).toHaveBeenCalledTimes(1))
  expect(preview).not.toHaveBeenCalled()
  expect(start.mock.calls[0]?.[0]).toMatchObject({
    purpose: { from: jira, request: "Rotate the certificates" },
  })
})

test("a branch for a linked task is named after the words or the ticket, never the address", () => {
  const link = { kind: "github-issue", url: ISSUE, ref: "#241" } as never
  expect(workName(ISSUE, { state: "read", link, ticket: { title: "Setup fails" } as never })).toBe(
    "Setup fails",
  )
  expect(workName(`Fix it ${ISSUE}`, { state: "unread", link, problem: "" })).toBe("Fix it")
  expect(workName(ISSUE, { state: "reading", link })).not.toContain("https")
  expect(workName("Add limits", { state: "none" })).toBe("Add limits")
})
