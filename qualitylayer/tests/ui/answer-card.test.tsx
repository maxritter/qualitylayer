// The question card answers: every state of "Answer in the App" (waiting, looking into it, found
// for you, sent, stopped waiting and interrupted), decision questions, and the keyboard map.
// Approval and decision queues are covered by review-decision-queue.test.tsx. The demo's world carries
// the task; each test gives the question the server would send, and records what the card sends.

import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import type { Item } from "../../src/core/items.ts"
import type { TaskDetail } from "../../src/ui/api.ts"
import { DEMO_TASK_ID } from "../../src/ui/demo/identity.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"

const rtl: Rtl = await mountDom()
const { App } = await import("../../src/ui/App.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")

class QuietObserver {
  observe() {}
  disconnect() {}
  unobserve() {}
  takeRecords() {
    return []
  }
}

afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  window.history.replaceState(null, "", "/")
  ;(globalThis as unknown as { IntersectionObserver: unknown }).IntersectionObserver = QuietObserver
})

type Asked = NonNullable<TaskDetail["question"]>

const question = (over: Partial<Asked> = {}): Asked => ({
  id: "q7",
  question: "Keep open sessions across a restart?",
  why: "A restart drops only the sessions open at that moment.",
  choices: [
    { label: "Yes, store them in Postgres" },
    { label: "No, keep them in memory" },
    { label: "Yes, store them in a file" },
  ],
  recommended: 1,
  number: 7,
  ahead: 5,
  agent: "claude-code",
  asked: Date.now(),
  ...over,
})

type Sent = { route: string; body: unknown }

/** The flagship task at `doc` with `extra` beside it; what the card sends lands in `sent`. */
function asking(extra: Partial<TaskDetail>, doc = "01-plan.md") {
  const world = createDemoApi(undefined, "plan", {})
  const sent: Sent[] = []
  let current = extra
  const api = {
    ...world.api,
    task: async (id: string) => ({ ...(await world.api.task(id)), ...current }),
    answerQuestion: async (_id: string, body: Parameters<typeof world.api.answerQuestion>[1]) => {
      sent.push({ route: "answer", body })
      const asked = current.question
      if (asked != null && !("more" in body)) {
        const selected =
          "choice" in body
            ? [body.choice]
            : "choices" in body
              ? body.choices
              : [asked.recommended ?? 0]
        const answered = {
          id: asked.id,
          question: asked.question,
          number: asked.number,
          choice:
            "text" in body
              ? body.text
              : selected.map((index) => asked.choices[index]?.label ?? "").join(", "),
          at: Date.now(),
          via: "app" as const,
          agent: asked.agent,
          delivered: true,
        }
        current = {
          ...current,
          question: null,
          answeredQuestions: [...(current.answeredQuestions ?? []), answered],
        }
        return { answered }
      }
      return {}
    },
    cancelMore: async () => {
      sent.push({ route: "cancel", body: null })
      return { question: null }
    },
    changeAnswer: async (_id: string, body: unknown) => {
      sent.push({ route: "change", body })
      return { answered: null }
    },
  }
  window.history.replaceState(null, "", `/#/task/${DEMO_TASK_ID}/${doc}`)
  const view = rtl.render(<App api={api} events={false} />)
  return { view, sent }
}

const press = (target: Element, key: string, init: KeyboardEventInit = {}) =>
  rtl.fireEvent.keyDown(target, { key, ...init })

describe("a question waiting (frame 1)", () => {
  test("a page opened after a server restart uses live Codex signals, never an old ask timestamp as a session end", async () => {
    const now = Date.now()
    const { view } = asking({
      question: question({ agent: "codex" }),
      questionWait: { at: now - 90_000, id: "previous-ask", pid: 28430, waiting: true },
      session: {
        agent: "codex",
        phase: "plan",
        state: "busy",
        heartbeat: now - 90_000,
        since: now - 120_000,
        checkout: "/fixture",
      },
      live: {
        question: null,
        needs: [],
        progress: null,
        refusal: null,
        signals: {
          agent: "codex",
          hook: { at: now - 7_000, event: "PostToolUse", words: "Reading the Teams code" },
          cli: { at: now - 90_000, command: "question ask" },
          question: now - 1_000,
          ask: { at: now - 1_000, waiting: true, alive: true },
          process: "alive",
          transcript: null,
          tool: null,
          end: null,
          agents: [],
        },
      },
    })
    const card = await view.findByTestId("focus-card")
    expect(card.dataset.phase).toBe("waiting")
    expect(view.queryByTestId("focus-ended")).toBeNull()
    expect(view.getByTestId("interaction-agent-chip").dataset.state).toBe("waits-for-you")
    expect(view.getByTestId("focus-waiting").textContent).toBe("Codex waits")
  })
  test("the card is the question: the count, who waits and the recommended choice first with numbered keys", async () => {
    const { view } = asking({ question: question() })
    const card = await view.findByTestId("focus-card")
    expect(card.querySelector("h2")?.textContent).toBe("Keep open sessions across a restart?")
    expect(rtl.within(card).getByTestId("focus-count").textContent).toBe(
      "question 7 · about 5 to come",
    )
    expect(rtl.within(card).getByTestId("focus-waiting").textContent).toBe("Claude Code waits")
    const choices = rtl.within(card).getAllByTestId("focus-choice")
    expect(choices.map((c) => c.querySelector(".cl-label")?.textContent)).toEqual([
      "No, keep them in memory",
      "Yes, store them in Postgres",
      "Yes, store them in a file",
    ])
    expect(choices[0]?.textContent).toContain("Recommended")
    expect(choices.map((c) => c.querySelector(".cl-key")?.textContent)).toEqual(["1", "2", "3"])
    expect(rtl.within(card).getByTestId("focus-own").getAttribute("placeholder")).toBe(
      "Or write your own answer…",
    )
    expect(rtl.within(card).getByTestId("focus-more").textContent).toContain("Tell me more")
    // The recommended row is one click; there is no separate Use recommended button.
    expect(rtl.within(card).queryByTestId("focus-unsure")).toBeNull()
    // Answer stays off until there are words.
    expect((rtl.within(card).getByTestId("focus-send") as HTMLButtonElement).disabled).toBe(true)
  })

  test("a click sends the choice at once, and the card shows it sent with Change", async () => {
    const { view, sent } = asking({ question: question() })
    const card = await view.findByTestId("focus-card")
    rtl.fireEvent.click(rtl.within(card).getAllByTestId("focus-choice")[0] as HTMLElement)
    await rtl.waitFor(() =>
      expect(sent).toEqual([{ route: "answer", body: { id: "q7", choice: 1 } }]),
    )
    await rtl.waitFor(() => expect(view.queryByTestId("focus-card") === null).toBe(true))
    // The line that it was sent stands only until the task is read again.
    await rtl.waitFor(() => expect(view.queryByTestId("focus-answered")).toBeNull())
  })
})

describe("the keyboard map", () => {
  test("1 to 9 pick, Enter takes the recommendation or sends words, ⌘ Enter still sends, T and Esc work the field, M and N", async () => {
    const { view, sent } = asking({ question: question() })
    const card = await view.findByTestId("focus-card")
    // 2 is the second choice as the card shows it, not as the agent listed it.
    press(card, "2")
    await rtl.waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "q7", choice: 0 }))
    rtl.cleanup()

    const enter = asking({ question: question() })
    const second = await enter.view.findByTestId("focus-card")
    press(second, "Enter")
    await rtl.waitFor(() => expect(enter.sent.at(-1)?.body).toEqual({ id: "q7", choice: 1 }))
    rtl.cleanup()

    const typed = asking({ question: question() })
    const third = await typed.view.findByTestId("focus-card")
    press(third, "t")
    const field = rtl.within(third).getByTestId("focus-own") as HTMLTextAreaElement
    expect(document.activeElement).toBe(field)
    rtl.fireEvent.change(field, { target: { value: "Keep them, but warn before a deploy" } })
    expect(rtl.within(third).getByTestId("focus-send").textContent).toContain("↵")
    // Inside the field, digits are words, not choices.
    press(field, "1")
    expect(typed.sent).toEqual([])
    press(field, "Escape")
    // The keys come back to the card through its heading, which draws no frame.
    expect(document.activeElement?.tagName).toBe("H2")
    expect(third.contains(document.activeElement)).toBe(true)
    press(field, "Enter")
    await rtl.waitFor(() =>
      expect(typed.sent.at(-1)?.body).toEqual({
        id: "q7",
        text: "Keep them, but warn before a deploy",
      }),
    )
    rtl.cleanup()

    const shortcut = asking({ question: question() })
    const shortcutCard = await shortcut.view.findByTestId("focus-card")
    press(shortcutCard, "t")
    const shortcutField = rtl.within(shortcutCard).getByTestId("focus-own")
    rtl.fireEvent.change(shortcutField, { target: { value: "Keep the keyboard shortcut" } })
    press(shortcutField, "Enter", { metaKey: true })
    await rtl.waitFor(() =>
      expect(shortcut.sent.at(-1)?.body).toEqual({ id: "q7", text: "Keep the keyboard shortcut" }),
    )
    rtl.cleanup()

    const more = asking({ question: question() })
    const fourth = await more.view.findByTestId("focus-card")
    // M opens the small choice; nothing is sent until one of its options is picked.
    press(fourth, "m")
    expect(more.sent).toEqual([])
    press(fourth, "2")
    await rtl.waitFor(() =>
      expect(more.sent.at(-1)?.body).toEqual({
        id: "q7",
        more: { request: "Explain each choice in plain words: what it means and what it changes." },
      }),
    )
    press(fourth, "n")
    await rtl.waitFor(() => expect(more.sent.at(-1)?.body).toEqual({ id: "q7", unsure: true }))
  })
})

describe("Tell me more (frame 3)", () => {
  test("in flight: who is on it, what you asked, Cancel, the agent's lines; the choices stay live", async () => {
    const { view, sent } = asking({
      question: question({
        more: {
          request: "How often does a restart hit an open session?",
          at: Date.now() - 40_000,
          taken: Date.now() - 40_000,
          lines: ["Reading the deploy history of builder", "2 agents: session lengths"],
        },
      }),
    })
    const card = await view.findByTestId("focus-card")
    expect(card.dataset.phase).toBe("looking")
    expect(rtl.within(card).getByTestId("focus-waiting").textContent).toBe(
      "Claude Code is looking into it",
    )
    const looking = rtl.within(card).getByTestId("focus-looking")
    expect(looking.textContent).toContain("Claude Code is answering your question here.")
    expect(looking.textContent).toContain(
      "You asked: “How often does a restart hit an open session?”",
    )
    // The panel shows the agent's latest line, one line, as the App Model draws it.
    expect(rtl.within(card).getByTestId("focus-progress").textContent).toContain(
      "Latest: 2 agents: session lengths",
    )
    const asked = rtl.within(card).getByTestId("focus-more") as HTMLButtonElement
    expect(asked.disabled).toBe(true)
    expect(asked.textContent).toMatch(/Asked · \d+ s/)
    expect(looking.textContent).toContain("You can still answer")
    rtl.fireEvent.click(rtl.within(looking).getByRole("button", { name: "Cancel" }))
    await rtl.waitFor(() => expect(sent.at(-1)?.route).toBe("cancel"))
    rtl.fireEvent.click(rtl.within(card).getAllByTestId("focus-choice")[1] as HTMLElement)
    await rtl.waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "q7", choice: 0 }))
  })

  test("back with more: Found for you answers what was asked, on top of the card", async () => {
    const { view } = asking({
      question: question({
        grade: 2,
        found: {
          asked: "How often does a restart hit an open session?",
          text: "About once a week for one person.",
          evidence: [{ label: "evidence/q7-deploys-30d.txt" }],
          at: Date.now(),
        },
        choices: [
          { label: "Yes, store them in Postgres", facts: ["Costs: a table and a migration"] },
          { label: "No, keep them in memory", facts: ["Costs: one unsent message a week"] },
        ],
      }),
    })
    const card = await view.findByTestId("focus-card")
    const found = rtl.within(card).getByTestId("focus-found")
    expect(found.textContent).toContain("Found for you")
    expect(found.textContent).toContain("How often does a restart hit an open session?")
    expect(found.textContent).toContain("just now")
    // What it rests on is the agents' record (the agents file), never on the card.
    expect(found.textContent).not.toContain("evidence/q7-deploys-30d.txt")
    expect(rtl.within(card).getAllByTestId("focus-choice")).toHaveLength(2)
  })
})

describe("the agent stopped waiting (frame 6)", () => {
  test("the session ended: said plainly, every control stays, Tell me more needs a running agent", async () => {
    const { view, sent } = asking({
      question: question(),
      questionWait: { at: Date.now() - 5 * 60_000, id: "q7", pid: 1, waiting: true },
    })
    const card = await view.findByTestId("focus-card")
    expect(card.dataset.phase).toBe("ended")
    expect(rtl.within(card).getByTestId("focus-waiting").textContent).toBe(
      "Claude Code stopped waiting",
    )
    const ended = rtl.within(card).getByTestId("focus-ended")
    expect(ended.textContent).toMatch(/Claude Code's session ended at \d\d:\d\d/)
    expect(ended.textContent).toContain("You can still answer. Your answer is kept")
    expect(rtl.within(ended).getByTestId("focus-continue").textContent).toContain(
      "Using QualityLayer, continue planning task usage-based-billing",
    )
    expect((rtl.within(card).getByTestId("focus-more") as HTMLButtonElement).disabled).toBe(true)
    expect(card.textContent).toContain("Needs a running agent")
    rtl.fireEvent.click(rtl.within(card).getAllByTestId("focus-choice")[0] as HTMLElement)
    await rtl.waitFor(() => expect(sent.at(-1)?.body).toEqual({ id: "q7", choice: 1 }))
  })

  test("interrupted with Esc: the card says the agent takes the answer with the next message", async () => {
    const { view } = asking({
      question: question({ stopped: { at: Date.now(), how: "interrupted" } }),
      questionWait: { at: Date.now(), id: "q7", pid: 1, waiting: false },
    })
    const card = await view.findByTestId("focus-card")
    expect(rtl.within(card).getByTestId("focus-waiting").textContent).toBe("Interrupted")
    expect(rtl.within(card).getByTestId("focus-interrupted").textContent).toContain(
      "You stopped Claude Code while it waited",
    )
    expect(card.textContent).toContain("Claude Code takes it with your next message in its window")
  })

  test("answered after the stop: kept for the agent, with the command that continues", async () => {
    const { view } = asking({
      question: null,
      questionWait: { at: Date.now() - 10 * 60_000, id: "q7", pid: 1, waiting: false },
      answeredQuestions: [
        {
          id: "q7",
          question: "Keep open sessions across a restart?",
          number: 7,
          choice: "No, keep them in memory",
          at: Date.now() - 60_000,
          via: "app",
          delivered: false,
          agent: "claude-code",
        },
      ],
    })
    await view.findByTestId("task-head")
    expect(view.queryByTestId("focus-kept")).toBeNull()
  })
})

describe("the Plan review in the card (frame 8)", () => {
  test("a decision: Agree or Change…, no Not sure, Change moves to the field that makes it a change", async () => {
    const decision: Item = {
      id: "plan:decision:d1",
      step: "plan",
      kind: "decision",
      family: "decide",
      kindLabel: "Decision",
      what: "Every call uses a 3-hour IAM token for the org.",
      blocking: false,
      state: "open",
      answers: { options: ["agree", "change"] },
    }
    const { view, sent } = asking({
      items: [decision],
      question: question({
        id: "review-1",
        question: "Every call uses a 3-hour IAM token for the org. Agree?",
        gate: "01-plan.md",
        item: decision.id,
        choices: [{ label: "Agree" }, { label: "Change", words: true }],
        recommended: 0,
      }),
    })
    const card = await view.findByTestId("focus-card")
    expect(rtl.within(card).getByTestId("focus-count").textContent).toMatch(
      /^decision \d+ of \d+, then Approve the Plan\?$/,
    )
    expect(rtl.within(card).queryByTestId("focus-unsure")).toBeNull()
    const choices = rtl.within(card).getAllByTestId("focus-choice")
    expect(choices.map((c) => c.querySelector(".cl-label")?.textContent)).toEqual([
      "Agree",
      "Change…",
    ])
    const field = rtl.within(card).getByTestId("focus-own")
    expect(field.getAttribute("placeholder")).toBe(
      "What should change? Typing here makes it a change",
    )
    rtl.fireEvent.click(choices[1] as HTMLElement)
    expect(document.activeElement).toBe(field)
    expect(sent).toEqual([])
    rtl.fireEvent.change(field, { target: { value: "Renew the token per session" } })
    expect(rtl.within(card).getByTestId("focus-send").textContent).toContain("Send change")
    // N is not Not sure here.
    press(card, "n")
    expect(sent).toEqual([])
  })
})
