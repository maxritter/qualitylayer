// The live demo's storyboard: one task, usage-based billing in acme/platform, from setup to the merged
// pull request, then artifacts, memory and settings around it. Every chapter opens the source
// App demo at one moment of that task (`?moment=`, see qualitylayer/src/ui/demo/task/moments.ts);
// every beat is one thing the presenter shows, run when they press the next key.
//
// A beat's `act(d)` uses the director in present.mjs: d.focus(locator) rings one element without dimming the page,
// d.click / d.type / d.hover move the drawn cursor first, d.page is the Playwright page.

/**
 * Chrome flags for every browser that plays these beats (present.mjs, its check, the video recorder).
 * An artifact is a sandboxed frame without allow-same-origin, which Chrome moves into its own process;
 * under a forced or emulated device scale that process lays the page out at the wrong viewport (4/3 or
 * 2x wider, or half), the page reports that size, the App widens the frame to it, and the frame runs
 * away to a black page or a thin strip. Kept in-process, the frame sees its real size. The website
 * screenshots launch with the same flag.
 */
export const DEMO_CHROME_ARGS = ["--disable-features=IsolateSandboxedIframes"]

const task = "#/task/platform~demo"
// `story` keeps one ordinary day's tasks and gives the billing task's session its work at each step (Plan, Implement, Verify);
// `run=plan-ready` opens that Claude Code session beside the page. `quiet` leaves the session out.
// `before`: the day before the billing task exists, so New task can create it.
// `also`: more of the address, such as `machines` (the Mac Mini is added).
const at = (moment, hash = task, { quiet = false, before = false, also = "", nav } = {}) => {
  const sidebar = nav ?? (hash === "#/" ? "open" : "closed")
  return `?moment=${moment}&story${before ? "&before" : ""}${quiet ? "" : "&run=plan-ready"}${sidebar === "closed" ? "&nav=closed" : ""}${also ? `&${also}` : ""}${hash}`
}

const REQUEST =
  "Bill API customers for usage while keeping seat customers on the invoices they know, and keep the gateway fast."

const button = (d, name) => d.page.getByRole("button", { name, exact: true }).first()
const testid = (d, id) => d.page.getByTestId(id).first()

/**
 * The part of a spotlight target that is on screen, or null until there is one. A line of a step page ("Second
 * opinion", "Decided with you", "Screens") is laid out by its parent and has no box of its own: the ring goes around
 * what it opens, once that is drawn, or around its button while it is closed.
 */
export function drawnPart(element) {
  const drawn = (part) => {
    const box = part.getBoundingClientRect()
    return box.width > 0 && box.height > 0
  }
  if (drawn(element)) return element
  const parts = [...element.children].filter(drawn)
  const opened = parts.find((part) => part.tagName !== "SUMMARY")
  return opened ?? (element.open ? null : (parts[0] ?? null))
}

/** Scroll the spotlight target, keeping the task header in frame for the storyboard's named beats. */
export function scrollSpotlight(element, { behavior, taskPane }) {
  const pane = taskPane ? element.closest('[data-testid="task-scroll"]') : null
  const workspace = pane?.closest(".q-terminal-workspace")
  if (pane && workspace) {
    workspace.scrollTop = 0
    const target = element.getBoundingClientRect()
    const view = pane.getBoundingClientRect()
    const offset = Math.max(0, (view.height - target.height) / 2)
    pane.scrollTo({ top: pane.scrollTop + target.top - view.top - offset, behavior })
    return
  }
  const tall = element.getBoundingClientRect().height > window.innerHeight * 0.8
  element.scrollIntoView({ block: tall ? "start" : "center", behavior })
}
/**
 * Opens a menu or dialog with `trigger`, lets it show for `ms`, and closes it: Escape, and when a menu is
 * still open (a select closes only on a choice or its trigger), the trigger once more.
 */
const peek = async (d, trigger, ms = 1600) => {
  await d.click(trigger)
  await d.wait(ms)
  await d.page.keyboard.press("Escape")
  await d.wait(300)
  if ((await d.page.locator('[role="menu"], [role="listbox"]').count()) > 0) await trigger.click().catch(() => {})
}
/** A closed line of a step page ("Second opinion", "Decided with you", "Screens") by its test id, opened or closed. */
const fold = async (d, id, open = true) => {
  const line = testid(d, id)
  await line.evaluate((element, wanted) => {
    const part = element.closest("details") ?? element.querySelector("details")
    if (part) part.open = wanted
  }, open)
  return line
}
// On a phone (the guided web demo opened on one) the App folds its navigation into Menu, the right sidebar
// behind its header button and the task's actions into More: below 900 px wide, as App.tsx's NAV_MIN.
// The beats reach those controls through them first; the presenter's window and the check are wider.
const phone = (d) => (typeof window === "undefined" ? (d.page.viewportSize()?.width ?? 1440) : window.innerWidth) < 900
/** A control of the App's navigation (task list, search, Settings sections), with Menu opened first on a phone. */
const nav = async (d, control) => {
  if (phone(d)) await d.click(d.page.getByTestId("top-bar").getByRole("button", { name: /^Menu(?:,|$)/ }).first())
  return control
}
/** The right sidebar, opened first where it is folded away. */
const side = async (d) => {
  // Its button says Show or Hide; right after a page change it may not be drawn yet.
  await testid(d, "sidebar-button").waitFor({ timeout: 4000 }).catch(() => {})
  const show = d.page.getByRole("button", { name: "Show the sidebar", exact: true })
  if ((await show.count()) > 0) await d.click(show.first())
  return d.page.getByTestId("right-sidebar")
}
/** A task action from the top bar; under More on a phone, where it can have a longer name. */
const action = async (d, name, phoneName = name) => {
  if (!phone(d)) return button(d, name)
  // The sidebar covers the whole phone screen: it closes first.
  const close = d.page.getByRole("button", { name: "Close the sidebar", exact: true })
  if ((await close.count()) > 0) await d.click(close.first())
  await d.click(testid(d, "task-more"))
  return d.page.getByRole("menuitem", { name: phoneName, exact: true }).first()
}

export const CHAPTERS = [
  {
    id: "setup",
    title: "Setup",
    line: "Finds your agents and projects",
    // `story` here too: Start on this screen opens the story's Home, not the full demo's.
    url: "?screen=setup&story",
    beats: [
      {
        note: "First start: QualityLayer finds the coding agents already on this Mac. It works with the subscriptions you have.",
        act: (d) => d.focus(testid(d, "agents-step")),
      },
      {
        note: "It also finds the projects you worked on recently, from your agents' history.",
        act: (d) => d.focus(testid(d, "projects-step")),
      },
    ],
  },
  {
    id: "welcome",
    title: "Welcome",
    line: "Plan, Implement, Verify",
    url: "?screen=first-run&story",
    beats: [
      {
        note: "Type what you want to build. You answer the questions and approve; agents do the work in between.",
        act: (d) => d.focus(testid(d, "quick-task")),
      },
    ],
  },
  {
    id: "factories",
    title: "Factories",
    line: "Your workflow as YAML in Git",
    url: at("plan-q", "#/factories", { quiet: true }),
    beats: [
      {
        // The directory across every repository: Standard, the built-in blueprints, each repository's own.
        note: "Every project starts with the Standard factory: Plan, Implement, Verify. Switch to a custom YAML factory in Git when a team needs extra stages or checks.",
        act: (d) => d.focus(testid(d, "directory-standard")),
      },
      {
        // Standard's Studio, its Config narrowed to one stage: Verify holds the scans, reviews and approval.
        note: "Open-source building blocks in factory/ snap into any stage: 0-token checks like secret scans, cross-family reviews, and human gates.",
        act: async (d) => {
          await d.click(testid(d, "directory-standard").getByRole("button", { name: "Configure", exact: true }))
          const config = testid(d, "standard-config")
          await config.waitFor({ timeout: 8000 })
          await d.click(config.getByRole("radio", { name: "Verify", exact: true }))
          await d.focus(config)
        },
      },
    ],
  },
  {
    id: "home",
    title: "Home",
    line: "Step away while agents work",
    // Sam's day before the billing task exists; New task starts from this same page.
    url: at("plan-q", "#/", { quiet: true, before: true }),
    beats: [
      {
        short: true,
        note: "Home puts what needs you first, across projects. Step away while the agents work.",
        act: (d) => d.focus(testid(d, "needs-you")),
      },
      {
        note: "The Running section shows the agent working on Webhook retries and its last update.",
        act: (d) => d.focus(testid(d, "in-progress")),
      },
      {
        short: true,
        note: "One search for everything: tasks, projects, files and actions, also with ⌘K.",
        act: async (d) => {
          await d.click(await nav(d, testid(d, "search-row")))
          await d.type(d.page.getByRole("combobox", { name: "Search or jump" }).first(), "billing")
          await d.wait(1600)
          await d.page.keyboard.press("Escape")
        },
      },
      {
        note: "The task list finds a task by name, shows each row the way I like it, and takes a new project folder.",
        act: async (d) => {
          await peek(d, await nav(d, d.page.getByRole("button", { name: "View options", exact: true }).first()))
          await peek(d, d.page.getByRole("button", { name: "Add a project", exact: true }).first())
        },
      },
      {
        note: "Each agent at work shows its state in the list, with its own task list and its helpers; one that needs me says so in amber.",
        act: async (d) => {
          const live = d.page.getByTestId("task-item-live")
          await d.click(await nav(d, live.first().getByRole("button", { name: /^Show tasks/ })))
          await d.focus(live.first())
        },
      },
      {
        note: "When something is off, or an idea comes up, this opens a GitHub issue.",
        act: async (d) => {
          // A bug or an idea, each a public issue the person previews before it is sent; no ring over the dialog.
          await d.click(await nav(d, d.page.getByRole("button", { name: "Report a bug or suggest an improvement", exact: true }).first()))
          await d.wait(1400)
          await d.click(d.page.getByRole("dialog").getByText("Suggest an improvement", { exact: true }).first())
        },
      },
    ],
  },
  {
    id: "new-task",
    title: "New task",
    line: "Feature, bugfix or chat",
    url: at("plan-q", "#/", { quiet: true, before: true }),
    beats: [
      {
        note: "The + starts new work: a Task, a feature or bug fix that gets a Plan first, or a Chat, free-form work with no Plan.",
        act: async (d) => {
          // Home's last beat leaves the Bug / idea dialog open.
          if ((await d.page.getByRole("dialog").count()) > 0) await d.page.keyboard.press("Escape")
          await d.click(testid(d, "new-task-button"))
          await d.wait(1600)
          // Task opens the card.
          await d.click(d.page.getByRole("menuitem", { name: /^Task/ }).first())
          await d.focus(d.page.getByRole("radiogroup").first())
        },
      },
      {
        short: true,
        note: "The request, in plain words. A real one: nine services, retries, invoices, and a gateway that must stay fast.",
        act: (d) => d.type(d.page.getByPlaceholder(/For example/), REQUEST),
      },
      {
        note: "Pick the project and a fresh branch.",
        act: async (d) => {
          await d.click(testid(d, "project-picker").getByRole("combobox").first())
          await d.click(d.page.getByRole("option", { name: /acme\/platform/ }).first())
          await d.click(testid(d, "launch-branch").getByRole("combobox").first())
          await d.click(d.page.getByRole("option", { name: /^New branch/ }).first())
          await d.type(d.page.getByRole("textbox", { name: "New task: branch name" }), "feat/usage-billing")
        },
      },
      {
        note: "Any agent you have: Claude Code, Codex, Cursor, OpenCode, Pi. It runs here in the App, or in your own terminal or IDE.",
        act: (d) => d.focus(d.page.getByRole("radiogroup", { name: "New task: where the agent runs" })),
      },
      {
        short: true,
        note: "Start planning: helpers read the code first, then the agent asks what only I can answer.",
        act: async (d) => {
          await d.click(d.page.getByRole("dialog").getByRole("button", { name: /^Start/ }).first())
          // The ring waits for the agent's first question rather than framing the page while it starts.
          const question = testid(d, "focus-card")
          const asked = await question.waitFor({ timeout: 8000 }).then(() => true, () => false)
          await d.focus(asked ? question : d.page.locator("main").first())
        },
      },
    ],
  },
  {
    id: "plan",
    title: "Plan",
    line: "Questions, then the Plan you approve",
    url: at("plan-q"),
    beats: [
      {
        short: true,
        note: "Plan. While helpers read the code in parallel, the agent asks only what the code cannot answer and only I can decide: the scope and the agreed result, starting with the 400 customers who pay by seat today.",
        act: (d) => d.focus(testid(d, "focus-card")),
      },
      {
        short: true,
        note: "Each question comes with a recommendation and its trade-off. I take it three times, and answer the last one in my own words.",
        act: async (d) => {
          // The card hands over the next question after each answer, and closes after the fourth.
          const card = testid(d, "focus-card")
          for (let answered = 0; answered < 3; answered++) {
            // A question with facts or a drawing opens its recommended choice; that one has Choose this.
            const choose = card.getByRole("button", { name: "Choose this", exact: true }).first()
            await d.click((await choose.isVisible()) ? choose : card.getByRole("button", { name: /^1 Recommended/ }))
            // Long enough to read the next question before it is answered.
            await d.wait(1800)
          }
          await d.type(card.getByPlaceholder("Or write your own answer…"), "A later task. Invoices stay in US dollars until Finance has the exchange rates.")
          await d.click(card.getByRole("button", { name: "Send", exact: true }))
          await d.wait(500)
        },
      },
      {
        note: "Beside the page, the Claude Code session that asked: what it read, what it wrote, and where I can talk to it.",
        act: async (d) => {
          await side(d)
          await d.focus(testid(d, "agent-window"))
        },
      },
      {
        short: true,
        note: "Next come the choices the code leaves open. Each rests on a finding the helpers wrote, with its facts, diagram and source.",
        act: async (d) => {
          await d.go(at("plan-choices"))
          await d.focus(testid(d, "focus-card"))
        },
      },
      {
        short: true,
        note: "One more choice is mine: past the limit, keep serving and bill the extra, or stop answering.",
        act: async (d) => {
          await d.go(at("plan-decide"))
          await d.focus(testid(d, "focus-card"))
        },
      },
      {
        short: true,
        note: "I keep customers running. Now the agent has everything it needs.",
        act: (d) => d.click(testid(d, "focus-card").getByTestId("focus-choice-choose").first()),
      },
      {
        short: true,
        note: "The Plan is one page: what changes and for whom, how it works, and every new screen to try. This is what I approve.",
        act: async (d) => {
          await d.go(at("plan-approve"))
          await d.focus(testid(d, "stop-page"), { taskPane: true })
        },
      },
      {
        short: true,
        note: "Its last part says how each result will be proven: a test, a load test or a screenshot. The same six rows come back when it is built.",
        act: (d) => d.focus(testid(d, "stop-proof"), { taskPane: true }),
      },
      {
        note: "A second agent from another vendor read it. Codex found nine points; seven changed the Plan.",
        act: async (d) => d.focus(await fold(d, "second-opinion"), { taskPane: true }),
      },
      {
        note: "What I decided stays beside the page. One click changes an answer.",
        act: async (d) => {
          await fold(d, "second-opinion", false)
          await d.focus(await fold(d, "decided-with-you"), { taskPane: true })
        },
      },
      {
        short: true,
        note: "Something is missing: an extra bill without an end. Annotate, click the place on the page, and say it there.",
        // The guided web demo cannot reach into the page's sandboxed frame: the visitor points at it.
        webNote: "Something is missing: an extra bill without an end. Annotate is on: click any part of the page and ask for a cap there.",
        web: async (d) => {
          await d.go(at("plan-approve"))
          await d.click(testid(d, "stop-annotate"))
          await d.focus(testid(d, "stop-page"), { taskPane: true })
          // The page takes the keyboard while Annotate is on; the guide's arrow keys need it back.
          await testid(d, "artifact-page-frame").evaluate((frame) => frame.blur())
        },
        act: async (d) => {
          await d.go(at("plan-approve"))
          await d.click(testid(d, "stop-annotate"))
          await d.focus(testid(d, "stop-page"), { taskPane: true })
          await d.clickSpot(d.page.frameLocator('[data-testid="artifact-page-frame"]').getByText("At the limit we keep serving and bill the extra.").first())
          const field = testid(d, "quick-ask")
          await field.waitFor({ state: "visible", timeout: 15000 })
          await d.type(field.getByRole("textbox").first(), "Put a cap on the extra. A script could run up any bill.")
          await d.focus(field)
        },
      },
      {
        short: true,
        note: "The agent draws the page again. Compare shows what I read before beside what it says now: the extra ends at 50 %.",
        act: async (d) => {
          await d.go(at("plan-capped"))
          await d.click(testid(d, "stop-compare-open"))
          await d.focus(d.page.getByRole("dialog").first())
        },
      },
      {
        note: "The agents work from Markdown files in my repository. Here is the Plan's.",
        act: async (d) => {
          await d.page.keyboard.press("Escape")
          const sidebar = await side(d)
          await d.click(sidebar.getByRole("tab", { name: /^Files/ }).first())
          await d.focus(sidebar.getByText("01-plan.md", { exact: true }).first())
        },
      },
      {
        short: true,
        note: "Approve Plan is the first of my two decisions. I can choose where to build: the agent, the lead's model and effort, and the branch.",
        act: async (d) => {
          // Without a planning session open, approve opens the choose-where-to-build dialog.
          await d.go(at("plan-capped", task, { quiet: true }))
          await d.click(button(d, "Approve Plan"))
          await d.focus(d.page.getByRole("dialog").first())
        },
      },
    ],
  },
  {
    id: "implement",
    title: "Implement",
    line: "A short list while agents build",
    url: at("impl-start"),
    beats: [
      {
        note: "The Plan is approved. Start build hands it to the agent, with nothing left to explain.",
        act: (d) => d.focus(testid(d, "attention-banner")),
      },
      {
        short: true,
        note: "While agents build, one short list: four steps, two done, one under way. I am not needed. Commits stay mine; the agents never commit.",
        act: async (d) => {
          await d.go(at("now"))
          await d.focus(testid(d, "stage-list"), { taskPane: true })
        },
      },
      {
        note: "A step opens to its tasks. Each starts with a failing test, then the code that makes it pass.",
        act: async (d) => {
          const step = d.page.getByTestId("stage-item").filter({ hasText: "Show usage to Finance and customers" }).first()
          await d.click(step.getByRole("button").first())
          await d.focus(step, { taskPane: true })
        },
      },
      {
        short: true,
        note: "Progress and Code are two sides of one page. The code so far is one click away: 27 files, grouped by step.",
        act: async (d) => {
          await d.click(testid(d, "code-switch").getByRole("button", { name: /^Code/ }).first())
          const code = testid(d, "review-workspace")
          await code.waitFor({ state: "visible", timeout: 10000 })
          await d.focus(code)
        },
      },
      {
        short: true,
        note: "Beside it, the agent's own session: the conversation, or the same session as a terminal.",
        act: async (d) => {
          await d.go(at("now"))
          const sidebar = await side(d)
          await d.click(sidebar.getByRole("tab", { name: "Conversation", exact: true }))
          await d.focus(sidebar)
        },
      },
      {
        note: "Same session, the agent's own screen: the real Claude Code terminal, running inside the App.",
        act: async (d) => {
          const sidebar = await side(d)
          await d.click(sidebar.getByRole("tab", { name: "Terminal", exact: true }))
          await d.focus(sidebar)
        },
      },
      {
        note: "The task’s usage value so far, per step and model: recorded Copilot credits where available, otherwise API-price estimates.",
        act: async (d) => {
          // On a phone the cost sits under More, which the trigger opens first.
          if (phone(d)) return d.click(await action(d, "Cost", "What it cost"))
          await peek(d, button(d, "Cost"), 2200)
        },
      },
      {
        note: "Prefer your own terminal or IDE? Any agent builds there, here Codex, and the App follows every step.",
        act: async (d) => {
          await d.go(at("impl-outside", task, { quiet: true }))
          const sidebar = await side(d)
          const agentTab = sidebar.getByRole("tab", { name: /^(Agent|Conversation)$/ }).first()
          if ((await agentTab.count()) > 0) await d.click(agentTab)
          await d.focus(testid(d, "outside-lead"))
        },
      },
      {
        note: "The build keeps going on the other steps while the Stripe test key is missing. The agent checks that dependency before Verify hands the change to me.",
        act: async (d) => {
          await d.go(at("impl-need"))
          await d.focus(d.page.locator("main").first())
        },
      },
    ],
  },
  {
    id: "verify",
    title: "Verify",
    line: "Proof, then your review",
    url: at("verify-checking"),
    beats: [
      {
        short: true,
        note: "Verify. The project's own checks and the security scans run first, with no agent. Then fresh agents that never saw the build review it.",
        act: async (d) => {
          // Implement's last beats leave the session as a terminal; its conversation says what Verify does now.
          if (!phone(d)) {
            const sidebar = await side(d)
            await d.click(sidebar.getByRole("tab", { name: "Conversation", exact: true }))
          }
          await d.focus(testid(d, "stage-list"), { taskPane: true })
        },
      },
      {
        note: "What fails, the agents fix and check again on their own. I am not asked.",
        act: async (d) => {
          await d.go(at("verify-fixing"))
          await d.focus(testid(d, "stage-list"), { taskPane: true })
        },
      },
      {
        short: true,
        note: "Now it is mine: one page with the finished change. The real screens beside what I approved, what was measured, and how to try it.",
        act: async (d) => {
          await d.go(at("verify"))
          await d.focus(testid(d, "stop-page"), { taskPane: true })
        },
      },
      {
        short: true,
        note: "Two facts on top, from QualityLayer's own records: six of six results proven, all checks passed.",
        act: (d) => d.focus(testid(d, "stop-facts"), { taskPane: true }),
      },
      {
        note: "The same six rows I approved in the Plan, now each with its proof.",
        act: (d) => d.focus(testid(d, "stop-proof"), { taskPane: true }),
      },
      {
        short: true,
        note: "A click opens what was recorded: here the run that reached the cap, and both emails.",
        act: async (d) => {
          await d.click(testid(d, "proof-rows").getByRole("button", { name: /^At 225,000 requests/ }).first())
          await d.focus(testid(d, "proof-dialog"))
        },
      },
      {
        note: "The built screens beside their designs, at a size to compare them.",
        act: async (d) => {
          await d.page.keyboard.press("Escape")
          await d.focus(await fold(d, "stop-screens"), { taskPane: true })
        },
      },
      {
        short: true,
        note: "The switch turns the page to its code: all 61 files, grouped by step, with a line on why each one changed. I mark what I have viewed, and a comment goes on any line.",
        act: async (d) => {
          await d.click(testid(d, "code-switch").getByRole("button", { name: /^Code/ }).first())
          const code = testid(d, "review-workspace")
          await code.waitFor({ state: "visible", timeout: 10000 })
          await d.focus(code)
        },
      },
      {
        short: true,
        note: "My second decision: Approve, or Request changes with my comments. If someone else approves, Request review on GitHub.",
        act: async (d) => {
          await d.go(at("verify"))
          await d.focus(testid(d, "review-approval-actions"))
        },
      },
      {
        short: true,
        note: "Create pull request shows what it will push and a description to edit. Nothing is pushed before that click.",
        act: async (d) => {
          await d.go(at("approved"))
          await d.click(await action(d, "Create pull request"))
          await d.focus(d.page.getByRole("dialog").first())
        },
      },
      {
        note: "After that, the pull request and its checks stay on the task; a failing check comes back to the agent.",
        act: async (d) => {
          await d.page.keyboard.press("Escape")
          await d.go(at("pr-threads"))
          await d.focus(testid(d, "pull-request-turn"), { taskPane: true })
        },
      },
      {
        short: true,
        note: "Merged on GitHub. The task keeps the whole story: what was asked, decided, built and proven.",
        act: async (d) => {
          await d.go(at("pr-merged"))
          await d.focus(testid(d, "stop-page"), { taskPane: true })
        },
      },
    ],
  },
  {
    id: "chat",
    title: "Chat",
    line: "Direct work, no workflow",
    // The demo's Chat fixture on the story's day: Codex answers, changes code and keeps a task list.
    url: "?story&chat=running&nav=closed#/task/platform~demo",
    beats: [
      {
        short: true,
        note: "Not every change needs a Plan. A Chat is direct work with any agent: here Codex finds why the usage export skips archived accounts, and fixes it.",
        act: async (d) => {
          // The App remembers the session view: after Implement's terminal, the Chat opens as its conversation again.
          await d.click(d.page.getByRole("radio", { name: "Conversation", exact: true }).first())
          await d.focus(d.page.getByText(/^The export selects only currently active accounts/).first().locator("xpath=.."))
        },
      },
      {
        note: "What it changed belongs to this Chat: five files with their lines, kept apart from other work on the branch.",
        act: (d) => d.focus(d.page.getByText(/^Changed 5 files/).first().locator("xpath=..")),
      },
      {
        short: true,
        note: "Files the agent writes come back in its answer. One click opens the plan it saved.",
        act: async (d) => {
          await d.click(d.page.getByText("chat-plan.md", { exact: true }).first())
          await d.focus(d.page.getByRole("dialog").first())
        },
      },
      {
        note: "The session stays in reach from the agent's menu in the header: interrupt it, stop it, or resume it later.",
        act: async (d) => {
          await d.page.keyboard.press("Escape")
          await peek(d, testid(d, "interaction-agent-chip"), 2000)
        },
      },
      {
        note: "And when the work needs a Plan, Convert to task turns the Chat into a planned task.",
        act: (d) => d.focus(testid(d, "convert-to-task")),
      },
    ],
  },
  {
    id: "artifacts",
    title: "Artifacts",
    line: "Designs before code",
    url: at("plan-approve", "#/artifacts"),
    beats: [
      {
        short: true,
        note: "Artifacts: designs and models agents draw, kept per project in the repository. My favorites on top; the billing task is changing two of acme/platform's.",
        act: (d) => d.focus(d.page.getByText("Favorites", { exact: true }).first().locator("xpath=../..")),
      },
      {
        short: true,
        note: "The backend model, full size: how a request travels, what each store keeps, and what leaves the EU.",
        act: async (d) => {
          await d.click(d.page.getByTestId("library-row").filter({ hasText: "The services behind every API request" }).first())
          await d.focus(testid(d, "artifact-canvas"))
          // Down to the diagram, as a reader scrolls the page.
          await d.wait(1200)
          await d.page.mouse.wheel(0, 640)
          await d.wait(900)
        },
      },
      {
        note: "Finance's account page: October's use, November priced both ways, the switch and its audit log. A working page, not a picture, and the billing task is changing it.",
        act: async (d) => {
          await d.go(at("plan-approve", "#/artifacts"))
          await d.click(d.page.getByTestId("library-row").filter({ hasText: "Billing admin" }).first())
          await d.focus(testid(d, "artifact-canvas"))
        },
      },
      {
        note: "Every state is there to review: loading, and the error when the billing service does not answer.",
        // The guided web demo cannot reach into the page's sandboxed frame: the visitor tries it.
        webNote: "Every state is there to review: loading, and the error when the billing service does not answer. Try the buttons on the page.",
        web: (d) => d.focus(testid(d, "artifact-canvas")),
        act: async (d) => {
          // The Library's canvas lies over the page's frame: a plain mouse click on the spot reaches it.
          const page = d.page.frameLocator('[data-testid="artifact-page-frame"]')
          for (const state of ["Loading", "Error", "Default"]) {
            await d.clickSpot(page.getByRole("button", { name: state, exact: true }))
            await d.wait(900)
          }
        },
      },
      {
        short: true,
        note: "Press Feedback, then click any part of the page: it is selected with its path, and a field opens beside it. Selecting alone sends nothing.",
        webNote: "Feedback is on: click any part of the page to ask its agent about it. Selecting alone sends nothing.",
        web: async (d) => {
          await d.click(testid(d, "artifact-feedback"))
          await d.focus(testid(d, "artifact-canvas"))
          // The page takes the keyboard while Feedback is on; the guide's arrow keys need it back.
          await d.page.locator('[data-testid="artifact-page-frame"]').first().evaluate((frame) => frame.blur())
        },
        act: async (d) => {
          await d.click(testid(d, "artifact-feedback"))
          const spot = d.page.frameLocator('[data-testid="artifact-page-frame"]').getByRole("button", { name: /Switch to usage/ }).first()
          await d.clickSpot(spot)
          await testid(d, "quick-ask").waitFor({ state: "visible", timeout: 15000 })
          await d.focus(testid(d, "quick-ask"))
        },
      },
      {
        short: true,
        note: "Say what should change: show who switched the account last. Send hands it to the agent with the place attached; when the edit lands, the changed parts glow.",
        // The field opens where the visitor clicked; without a click yet, the page stays in view to try it.
        webNote: "Click a part, then say in its field what should change. Send hands it to the agent with the place attached; when the edit lands, the changed parts glow.",
        web: async (d) => {
          const field = testid(d, "quick-ask")
          if (!(await field.isVisible())) return d.focus(testid(d, "artifact-canvas"))
          await d.type(field.getByRole("textbox", { name: /^Message for/ }), "Show who switched this account last, right under the button.")
          await d.focus(field)
        },
        act: async (d) => {
          const request = testid(d, "quick-ask").getByRole("textbox", { name: /^Message for/ })
          await request.waitFor({ timeout: 15000 })
          await d.type(request, "Show who switched this account last, right under the button.")
          await d.focus(testid(d, "quick-ask"))
        },
      },
    ],
  },
  {
    id: "memory",
    title: "Memory",
    line: "Lessons agents keep",
    url: at("plan-approve", "#/settings/memory"),
    beats: [
      {
        short: true,
        note: "Memory: lessons agents keep between tasks. Each stays on this computer or in the project.",
        act: (d) => d.focus(testid(d, "memory-settings")),
      },
      {
        note: "The newest lesson, from the billing task: what was learned, the check that proved it, and the file it is about.",
        act: async (d) => {
          await d.click(d.page.getByText("Key each meter event by its request id", { exact: true }).first())
          await d.focus(d.page.getByRole("dialog").first())
        },
      },
    ],
  },
  {
    id: "machines",
    title: "Machines",
    line: "Agents on your other computers",
    // `machines`: Sam has added a Mac Mini; its page is the demo in the Mac Mini's world, framed as the App frames it.
    url: at("plan-approve", "#/", { quiet: true, also: "machines" }),
    beats: [
      {
        short: true,
        note: "Sam's agents also run on a Mac Mini, reached over ssh. The switcher stands where the product name was; its count says one task waits there.",
        // The guided web demo is no local App: there the Mac Mini's page does not report its count.
        webNote: "Sam's agents also run on a Mac Mini, reached over ssh. The switcher stands where the product name was.",
        act: (d) => d.focus(testid(d, "machine-switch")),
      },
      {
        note: "One menu: this computer, the Mac Mini with what waits there, Add machine and Machines.",
        act: async (d) => {
          await d.click(await nav(d, testid(d, "machine-switch")))
          await d.focus(d.page.getByRole("menu", { name: "Machines" }).first())
        },
      },
      {
        short: true,
        note: "The Mac Mini's own QualityLayer, in the same window: the queue migration's Plan waits for me there.",
        act: async (d) => {
          // A click on the guide's Next closes the menu, as a click beside any menu does: it opens again.
          const row = d.page.locator('[data-machine-row="mac-mini"]').first()
          // The row still shows while the menu fades out; its trigger already says closed.
          const trigger = testid(d, "machine-switch")
          if ((await trigger.evaluate((element) => element.getAttribute("aria-expanded"))) !== "true") await d.click(await nav(d, trigger))
          await d.click(row)
          const mini = d.page.frameLocator('iframe[data-machine="mac-mini"]')
          await mini.getByTestId("needs-you").first().waitFor({ timeout: 15000 })
          await d.focus(d.page.locator('iframe[data-machine="mac-mini"]').first())
        },
      },
      {
        note: "Settings › Machines: each computer, how ssh reaches it, and what waits there.",
        act: async (d) => {
          await d.go(at("plan-approve", "#/settings/machines", { quiet: true, also: "machines" }))
          await d.focus(testid(d, "machines-list"))
        },
      },
    ],
  },
  {
    id: "settings",
    title: "Settings",
    line: "How your agents work",
    url: at("plan-approve", "#/settings/general"),
    beats: [
      {
        note: "Settings, one card at a time. General: my own instructions, which every agent follows in every task.",
        act: (d) => d.focus(testid(d, "instructions-row")),
      },
      {
        short: true,
        note: "New tasks start with the Standard factory, or another one I choose here for all my work or for one repository.",
        act: (d) => d.focus(testid(d, "general-new-tasks")),
      },
      {
        note: "Security data: every change is scanned on this computer for secrets and risky code. A changed lockfile's package names go to osv.dev; the code stays here.",
        act: (d) => d.focus(testid(d, "security-data-group")),
      },
      {
        note: "Models: choose what each agent plans, builds and reviews on. Small changes can use a faster model; each choice saves at once.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Models")))
          await d.focus(testid(d, "models-roles"))
          await d.click(d.page.getByRole("combobox", { name: "ql/reviewer model in Claude Code", exact: true }))
          await d.wait(1600)
          // By family: a new release changes the number.
          await d.click(d.page.getByRole("option", { name: /^Sonnet/ }).first())
        },
      },
      {
        note: "Every coding agent on this computer, found on its own, each with your own subscription.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Agents")))
          await d.focus(testid(d, "agent-health"))
        },
      },
      {
        short: true,
        note: "Plan limits and usage across all agents, so a long build never runs into a wall by surprise.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Usage")))
          await d.focus(testid(d, "plan-limits"))
        },
      },
      {
        note: "Sessions: what runs now in each project, and the rules every session follows.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Sessions")))
          await d.focus(testid(d, "running-now"))
        },
      },
      {
        note: "Notifications: I turn on a notice when a task needs me, with a sound.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Notifications")))
          await d.focus(testid(d, "notifications"))
          await d.click(testid(d, "notifications").getByRole("switch").first())
          await d.wait(600)
          await d.click(testid(d, "notification-sound").getByRole("switch").first())
        },
      },
      {
        note: "Git and editor: the tools the agents use, found on this computer, and how pull requests are followed.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Git and editor")))
          await d.focus(testid(d, "git-tools"))
        },
      },
      {
        note: "I can choose a theme for each mode, create my own or import one. Dim is a little softer than Graphite.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "Appearance")))
          const theme = testid(d, "theme")
          await d.focus(theme)
          await d.click(theme.getByText("Light", { exact: true }).first())
          await d.wait(1400)
          await d.click(theme.getByText("Dark", { exact: true }).first())
          await d.click(theme.getByText("Dim", { exact: true }).first())
          await d.wait(1400)
          await d.click(theme.getByText("Graphite", { exact: true }).first())
        },
      },
      {
        short: true,
        note: "And last, About: the version, the update channel, and help. That is QualityLayer.",
        act: async (d) => {
          await d.click(await nav(d, button(d, "About")))
          await d.focus(testid(d, "about-version"))
        },
      },
    ],
  },
]
