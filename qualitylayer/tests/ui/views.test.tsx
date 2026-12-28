// The Cockpit's views: home, the task view's decisions, the changes, the build, the settings.

import { afterAll, afterEach, describe, expect, mock, spyOn, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail, pendingGate } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { Settings } = await import("../../src/ui/Settings.tsx")
const { DocReader } = await import("../../src/ui/reader/DocReader.tsx")
const { toMarkdown } = await import("../../src/ui/reader/copy-out.ts")
const { Toaster } = await import("../../src/ui/components/ui/sonner.tsx")
const { toast } = await import("sonner")

const { tokensTimeline } = await import("../../src/ui/demo/timeline.ts")
const { TaskView } = await import("../../src/ui/TaskView.tsx")
const { setBranchApi } = await import("../../src/ui/start-branch.ts")
const { demoTask } = await import("../../src/ui/demo/task/index.ts")
const { setDocumentFullSize } = await import("../../src/ui/docs/mode.ts")
const { Sidebar } = await import("../../src/ui/Sidebar.tsx")
const { Handover, NoKey } = await import("../../src/ui/Handover.tsx")

import type { Api } from "../../src/ui/api.ts"

function savedDocumentTask(name: string, label: string, patch: Parameters<typeof detail>[0] = {}) {
  const task = detail(patch)
  const docs = task.docs.filter((doc) => doc.name !== name)
  docs.push({ name, label, exists: true, status: "draft", approved: false })
  return {
    ...task,
    docs,
    files: task.files.map((file) => (file.name === name ? { ...file, exists: true } : file)),
  }
}

afterEach(() => {
  rtl.cleanup()
  setDocumentFullSize(false)
  setBranchApi(null)
})
afterAll(() => unmountDom(rtl))

test("a finished step's older format findings never read as failing code checks", async () => {
  const task = savedDocumentTask("01-plan.md", "Plan", {
    stage: "verify",
    verifyMode: "yours",
  })
  const errors = Array.from({ length: 37 }, (_, n) => ({
    severity: "error" as const,
    rule: "required-section",
    line: n + 1,
    message: `Old format section ${n + 1}`,
    fix_hint: "",
  }))
  const api = {
    doc: async () => ({
      name: "01-plan.md",
      markdown: "# Historic plan",
      validation: { valid: false, errors },
    }),
  } as unknown as Api
  const view = rtl.render(
    <TaskView
      task={task}
      doc="01-plan.md"
      version={1}
      theme="qualitylayer"
      api={api}
      go={() => {}}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={false}
      onRail={() => {}}
    />,
  )
  const chip = await view.findByRole("button", { name: "Older document format · 37 findings" })
  expect(view.queryByText(/checks? failing/)).toBeNull()
  rtl.fireEvent.click(chip)
  expect(
    await view.findByText(
      "These findings compare this saved document with the current format. Code check results are shown in Verify.",
    ),
  ).toBeTruthy()
  expect(view.getByText("Old format section 1")).toBeTruthy()
})

test("current document format findings stay visible while the agent writes", async () => {
  const api = {
    doc: async () => ({
      name: "01-plan.md",
      markdown: "# Plan",
      validation: {
        valid: false,
        errors: [
          {
            severity: "error",
            rule: "required-section",
            line: 1,
            message: "Missing section",
            fix_hint: "",
          },
        ],
      },
    }),
  } as unknown as Api
  const view = rtl.render(
    <TaskView
      task={savedDocumentTask("01-plan.md", "Plan", { stage: "plan" })}
      doc="01-plan.md"
      version={1}
      theme="qualitylayer"
      api={api}
      go={() => {}}
      reload={() => {}}
      onCopy={() => {}}
      railOpen={false}
      onRail={() => {}}
    />,
  )
  expect(await view.findByRole("button", { name: "being written · 1 format finding" })).toBeTruthy()
})

describe("the task page keeps its top for the document", () => {
  const props = (stage: "plan" | "implement") => ({
    task: detail({ stage, timeline: stage === "implement" ? tokensTimeline() : null }),
    doc: stage === "implement" ? "checkpoint" : "01-plan.md",
    version: 1,
    theme: "qualitylayer",
    api: {
      doc: async () => ({
        name: "01-plan.md",
        markdown: "# Plan",
        validation: { valid: true, errors: [] },
      }),
      changes: async () => ({ base: "a", head: "b", files: [], commits: [], diff: "" }),
      evidence: async () => ({ name: "x", kind: "text", text: "" }),
      fileDiff: async () => "",
    } as unknown as Api,
    go: () => {},
    reload: () => {},
    onCopy: () => {},
    railOpen: false,
    onRail: () => {},
  })

  // Max, 2026-10-03: the route card above the tabs took too much room at the top, so it is gone.
  test("no route card sits above the steps, while planning or once the build has started", async () => {
    for (const stage of ["plan", "implement"] as const) {
      const view = rtl.render(<TaskView {...props(stage)} />)
      expect(view.getByTestId("task-steps")).toBeDefined()
      expect(view.queryByTestId("route-card")).toBeNull()
      expect(view.queryByText("chosen at the start", { exact: false })).toBeNull()
      view.unmount()
    }
  })
})

describe("deciding in the task view", () => {
  const taskApi = (gate: (id: string, d: string) => Promise<unknown>) =>
    ({
      doc: async (_id: string, name: string) => ({
        name,
        markdown: `# ${name}\n\nText.`,
        validation: { valid: true, errors: [] },
      }),
      gate: mock(gate),
      putComments: async () => [],
      taskArtifacts: async () => ({
        task: [],
        project: [],
        projectId: "proj",
        projectName: "fixture",
      }),
      artifact: async () => "",
      evidence: async () => ({ name: "x", kind: "text", text: "" }),
      changes: async () => ({
        base: "a",
        head: "b",
        files: [],
        commits: [],
        uncommitted: [],
        diff: "",
      }),
      fileDiff: async () => "",
    }) as unknown as Api & { gate: ReturnType<typeof mock> }
  const session = {
    agent: "claude-code",
    phase: "plan",
    state: "waiting" as const,
    heartbeat: Date.now(),
    since: Date.now(),
    checkout: "/repo",
  }
  const render = (api: Api, task: ReturnType<typeof detail>, doc: string) =>
    rtl.render(
      <TaskView
        task={task}
        doc={doc}
        version={1}
        theme="qualitylayer"
        api={api}
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={true}
        onRail={() => {}}
      />,
    )

  test("a stale-review failure stays visible and does not claim approval", async () => {
    const api = taskApi(async () => {
      throw new Error("The reviewed content changed; reopen the review")
    })
    // The Plan's approval lives in the task header; the review's Approve is the task view's own.
    const view = render(
      { ...api, currentTurnLayout: true },
      detail({
        stage: "verify",
        verifyMode: "yours",
        action: "final",
        session,
        iterations: 1,
        gate: { ...pendingGate("final"), id: "g2" },
      }),
      "verify",
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Approve result" }))
    const actions = view.getByRole("group", { name: "Review actions" })
    await rtl.waitFor(() =>
      expect(rtl.within(actions).getByRole("status").textContent).toBe(
        "Not saved. Your review is kept.",
      ),
    )
    expect(rtl.within(actions).getByRole("button", { name: "Try again" })).toBeDefined()
    expect(rtl.within(actions).queryByText("Approved")).toBeNull()
    rtl.fireEvent.click(rtl.within(actions).getByRole("button", { name: "Approval error details" }))
    expect((await rtl.screen.findByText(/reopen the review/)).textContent).toContain(
      "Your review is kept",
    )
  })

  test("Verify with an external login need keeps one owner request and its unverified evidence after refresh", async () => {
    const api = {
      ...taskApi(async () => ({})),
      sections: async () => null,
    } as unknown as Api
    const verifying = demoTask("verify-checking")
    verifying.stage = "verify"
    verifying.action = null
    verifying.session = { ...session, phase: "verify", state: "busy" }
    const need = {
      for: "T25",
      kind: "login" as const,
      what: "Provider login for the paid check",
      why: "The account is not signed in",
      check: "provider status",
      steps: [],
      place: null,
      ignored: false,
      state: "open" as const,
      opened: 1,
      waiting: null,
      set: null,
      reopened: null,
      resolved: null,
      told: false,
    }
    verifying.live = { ...verifying.live, needs: [need], signals: null } as NonNullable<
      ReturnType<typeof detail>["live"]
    >
    const view = render(api, verifying, "verify")
    await rtl.waitFor(() => expect(view.getByTestId("stage-list")).toBeTruthy())
    expect(view.getAllByTestId("owner-requests")).toHaveLength(1)
    expect(view.queryByTestId("need-card")).toBeNull()
    // 13.0 removed Stop checking and review with its accept panel (app-model coverage.json, Max,
    // 7 November 2026): neither the queue nor the tabs offer an early exit from Verify.
    const requests = view.getByRole("region", { name: "Owner requests" })
    expect(view.queryByTestId("deferred-needs")).toBeNull()
    expect(requests.textContent).toContain("Evidence needed")
    expect(requests.textContent).toContain("Provider login for the paid check")
    const open = rtl.within(requests).getByRole("button", { name: "Open evidence request" })
    expect(open.getAttribute("aria-expanded")).toBe("false")
    rtl.fireEvent.click(open)
    expect(open.getAttribute("aria-expanded")).toBe("true")
    expect(rtl.within(requests).getByTestId("need-check").textContent).toContain("provider status")
    expect(view.queryAllByTestId("stop-checking")).toHaveLength(0)
    expect(view.queryByRole("button", { name: /stop checking/i })).toBeNull()
    const refreshed = {
      ...verifying,
      live: {
        ...verifying.live,
        needs: [{ ...need, state: "set" as const, set: { at: 2, note: "Signed in" } }],
      },
    }
    view.rerender(
      <TaskView
        task={refreshed as typeof verifying}
        doc="verify"
        version={2}
        theme="qualitylayer"
        api={api}
        go={() => {}}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={true}
        onRail={() => {}}
      />,
    )
    expect(view.getByTestId("stage-list")).toBeTruthy()
    expect(view.getAllByTestId("owner-requests")).toHaveLength(1)
    const saved = view.getByRole("region", { name: "Owner requests" })
    expect(saved.textContent).toContain("Answer saved")
    expect(saved.textContent).toContain("The check remains unverified until the agent checks it.")
    expect(saved.textContent).toContain("provider status")
    expect(view.queryAllByTestId("stop-checking")).toHaveLength(0)
  })

  test("the last step is called Verify wherever a person reads it, and its review keeps Approve", () => {
    const view = render(
      { ...taskApi(async () => ({})), currentTurnLayout: true },
      savedDocumentTask("03-verify.md", "Verify", {
        stage: "verify",
        verifyMode: "yours",
        action: "final",
        session,
        iterations: 1,
        gate: { ...pendingGate("final"), id: "g9" },
      }),
      "verify",
    )
    const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
    expect(steps.getByRole("button", { name: /^Verify/ })).toBeDefined()
    expect(steps.queryByRole("button", { name: /^(Review|Approve)/ })).toBeNull()
    expect(view.container.textContent).not.toMatch(/Final approval|Open Approve/)
    // The decision itself keeps its verb: it is the Approve button of the review.
    expect(view.getAllByRole("button", { name: "Approve result" })).toHaveLength(1)
    expect(
      view
        .getByRole("group", { name: "Review actions" })
        .contains(view.getByRole("button", { name: "Approve result" })),
    ).toBe(true)
  })

  test("the steps open their views; a stage not reached opens to what will happen there", () => {
    const go = mock((_r: unknown) => {})
    const view = rtl.render(
      <TaskView
        task={detail({ session })}
        doc="01-plan.md"
        version={1}
        theme="qualitylayer"
        api={taskApi(async () => ({}))}
        go={go}
        reload={() => {}}
        onCopy={() => {}}
        railOpen={false}
        onRail={() => {}}
      />,
    )
    const steps = rtl.within(view.getByRole("navigation", { name: "The task’s steps" }))
    rtl.fireEvent.click(steps.getByRole("button", { name: /^Plan/ }))
    expect(go).toHaveBeenLastCalledWith({ view: "task", id: detail().id, doc: "01-plan.md" })
    rtl.fireEvent.click(steps.getByRole("button", { name: /^Implement/ }))
    expect(go).toHaveBeenLastCalledWith({ view: "task", id: detail().id, doc: "checkpoint" })
    expect(view.getByTestId("task-view").dataset.rail).toBe("closed")
  })
})

describe("documents and the router's hash", () => {
  test("in-page and relative links become their words", () => {
    const view = rtl.render(
      <DocReader
        markdown={
          "See [the outline](#outline), [the artifact](01-plan.md) and [the docs](https://example.com)."
        }
        theme="qualitylayer"
        loadArtifact={() => Promise.resolve("")}
      />,
    )
    const links = [...view.container.querySelectorAll("a")].map((a) => a.getAttribute("href"))
    expect(links).toEqual(["https://example.com"])
    expect(view.container.textContent).toContain("the outline")
    expect(view.container.textContent).toContain("the artifact")
  })
})

describe("copying a document out", () => {
  const PNG = "data:image/png;base64,iVBORw0KGgo="
  const drawn = { diagram: async () => PNG, mockup: async () => PNG }
  const refused = {
    diagram: async () => PNG,
    mockup: async (): Promise<string> => {
      throw new Error("the browser could not draw the SVG")
    },
  }
  const MERMAID = "```mermaid\nflowchart LR\n  A --> B\n```"
  const MOCKUP = "```artifact\nartifacts/mockup.html\n```"
  const original = { item: globalThis.ClipboardItem, clipboard: navigator.clipboard }
  afterEach(() => {
    globalThis.ClipboardItem = original.item
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: original.clipboard })
    // The toasts outlive a rendered tree: one test's would answer the next test's question.
    toast.dismiss()
  })

  /** The browser's clipboard, the one thing a test DOM does not have; it records what is written. */
  function clipboard(options: { html?: boolean; refuse?: boolean } = {}) {
    const items: { html: string; text: string }[] = []
    const texts: string[] = []
    class Item {
      constructor(readonly data: Record<string, Blob | Promise<Blob>>) {}
      static supports = (type: string) => options.html !== false && type === "text/html"
    }
    globalThis.ClipboardItem = Item as unknown as typeof ClipboardItem
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        write: async (written: Item[]) => {
          if (options.refuse === true) throw new Error("NotAllowedError")
          for (const item of written) {
            items.push({
              html: await (await item.data["text/html"])?.text(),
              text: await (await item.data["text/plain"])?.text(),
            } as { html: string; text: string })
          }
        },
        writeText: async (text: string) => void texts.push(text),
      },
    })
    return { items, texts }
  }

  const read = (markdown: string, raster = drawn, planExport = false) =>
    rtl.render(
      <>
        <DocReader
          markdown={markdown}
          planExport={planExport}
          theme="qualitylayer"
          loadArtifact={async () => "<html><body>a mockup</body></html>"}
          renderMermaid={async () => '<svg viewBox="0 0 10 10"></svg>'}
          rasterise={raster}
        />
        <Toaster />
      </>,
    )
  const choose = async (view: ReturnType<typeof read>, label: RegExp) => {
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    rtl.fireEvent.click(await rtl.within(document.body).findByRole("menuitem", { name: label }))
  }

  test("Copy formatted puts the HTML with the diagram as an image, and the Markdown, on the clipboard", async () => {
    const clip = clipboard()
    const view = read(`---\ntype: artifact\n---\n\n# Artifact\n\n${MERMAID}\n`)
    await choose(view, /^Copy formatted/)
    await rtl.waitFor(() => expect(clip.items).toHaveLength(1))
    const [{ html, text }] = clip.items as [{ html: string; text: string }]
    expect(html.match(/<img /g)).toHaveLength(1)
    expect(html).toContain(PNG)
    expect(html).toContain("Artifact")
    expect(html).not.toContain("flowchart")
    expect(text).toContain("# Artifact")
    expect(text).not.toContain("type: artifact")
  })

  test("a mockup is copied as an image, or as its line when the browser cannot draw it", async () => {
    const markdown = `# Artifact\n\n${MOCKUP}\n`
    const line = "Mockup: mockup.html (open it in QualityLayer)"
    const clip = clipboard()
    const first = read(markdown)
    await choose(first, /^Copy formatted/)
    await rtl.waitFor(() => expect(clip.items).toHaveLength(1))
    expect(clip.items[0]?.html.match(/<img /g)).toHaveLength(1)
    expect(clip.items[0]?.html).not.toContain(line)
    first.unmount()

    const second = read(markdown, refused)
    await choose(second, /^Copy formatted/)
    await rtl.waitFor(() => expect(clip.items).toHaveLength(2))
    expect(clip.items[1]?.html).not.toContain("<img")
    expect(clip.items[1]?.html).toContain(line)
  })

  test("the toast counts the diagrams and mockups that went as images", async () => {
    clipboard()
    const view = read(`# Artifact\n\n${MERMAID}\n\n${MOCKUP}\n`, refused)
    await choose(view, /^Copy formatted/)
    const toast = await rtl.within(document.body).findByText(/Copied with 1 diagram and 0 mockups/)
    expect(toast.textContent).toMatch(/1 mockup as a line/)
  })

  test("Copy as Markdown drops the frontmatter and comments, and names each mockup", async () => {
    const clip = clipboard()
    const view = read(
      `---\ntype: artifact\n---\n\n# Artifact\n\n<!-- fill: the proof -->\n\n${MERMAID}\n\n${MOCKUP}\n\nAfter.\n`,
    )
    await choose(view, /^Copy as Markdown/)
    await rtl.waitFor(() => expect(clip.texts).toHaveLength(1))
    const text = clip.texts[0] as string
    expect(text).not.toContain("type: artifact")
    expect(text).not.toContain("<!--")
    expect(text).toContain("```mermaid")
    expect(text).not.toContain("```artifact")
    expect(text).toContain("Mockup: mockup.html (open it in QualityLayer)")
    expect(text).toContain("After.")
  })

  test("a browser that cannot copy HTML is offered Markdown only", async () => {
    clipboard({ html: false })
    const view = read("# Artifact\n")
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    await rtl.within(document.body).findByRole("menuitem", { name: /^Copy as Markdown/ })
    expect(
      rtl.within(document.body).queryByRole("menuitem", { name: /^Copy formatted/ }),
    ).toBeNull()
  })

  test("a Plan without a share copies picture names and points to the file export", async () => {
    const clip = clipboard()
    const body =
      "# Plan\n\n## Security\n\nFinance only.\n\n![The account page](assets/account.png)\n\n**Project checks:** `bun test`\n"
    const view = read(body, drawn, true)
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    const item = await rtl
      .within(document.body)
      .findByRole("menuitem", { name: /^Copy as Markdown/ })
    expect(item.textContent).toContain("names only; plan export writes picture files")
    expect(
      rtl.within(document.body).queryByRole("menuitem", { name: /Human specification/ }),
    ).toBeNull()
    expect(rtl.within(document.body).queryByRole("menuitem", { name: /Complete Plan/ })).toBeNull()
    rtl.fireEvent.click(item)
    await rtl.waitFor(() => expect(clip.texts).toHaveLength(1))
    expect(clip.texts[0]).toBe(toMarkdown(body, true))
    expect(clip.texts[0]).toContain("Picture: The account page (open it in QualityLayer)")
  })

  test("another document's Markdown copy makes no claim about images or exports", async () => {
    clipboard()
    const view = read("---\ntype: feature\n---\n# Plan\n\n## Patterns to follow\n\nKeep.\n")
    rtl.fireEvent.click(view.getByRole("button", { name: "Copy document" }))
    const item = await rtl
      .within(document.body)
      .findByRole("menuitem", { name: /^Copy as Markdown/ })
    expect(item.textContent).not.toContain("plan export")
  })

  for (const failure of ["missing", "throws", "rejects"] as const)
    test(`a Plan's Markdown copy remains exactly selectable when the clipboard ${failure}`, async () => {
      clipboard()
      Object.defineProperty(navigator, "clipboard", {
        configurable: true,
        value:
          failure === "missing"
            ? undefined
            : {
                writeText: () => {
                  if (failure === "throws") throw new Error("NotAllowedError")
                  return Promise.reject(new Error("NotAllowedError"))
                },
              },
      })
      const body = "# Plan\n\n## Outcomes\n\nKeep every invoice.\n"
      const view = read(body, drawn, true)
      await choose(view, /^Copy as Markdown/)
      const field = (await rtl
        .within(document.body)
        .findByRole("textbox", { name: "Text to copy" })) as HTMLTextAreaElement
      expect(field.value).toBe(toMarkdown(body))
      expect(field.readOnly).toBe(true)
    })

  test("a refused formatted write falls back to the Markdown and says so", async () => {
    const clip = clipboard({ refuse: true })
    const view = read("# Artifact\n")
    await choose(view, /^Copy formatted/)
    await rtl.waitFor(() => expect(clip.texts).toEqual(["# Artifact\n"]))
    await rtl.within(document.body).findByText(/copied as Markdown instead/)
  })

  test("a synchronous formatted failure uses the existing plain Markdown fallback", async () => {
    const clip = clipboard()
    Object.defineProperty(navigator.clipboard, "write", {
      configurable: true,
      value: () => {
        throw new Error("NotAllowedError")
      },
    })
    const view = read("# Artifact\n")
    await choose(view, /^Copy formatted/)
    await rtl.waitFor(() => expect(clip.texts).toEqual(["# Artifact\n"]))
    await rtl.within(document.body).findByText(/copied as Markdown instead/)
  })

  test("missing clipboard APIs leave the complete formatted fallback text selectable", async () => {
    clipboard()
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: undefined })
    const view = read("# Artifact\n\nKeep the complete text.\n")
    await choose(view, /^Copy formatted/)
    const field = (await rtl
      .within(document.body)
      .findByRole("textbox", { name: "Text to copy" })) as HTMLTextAreaElement
    expect(field.value).toBe("# Artifact\n\nKeep the complete text.\n")
    expect(rtl.within(document.body).queryByText(/copied as Markdown instead/)).toBeNull()
  })
})

describe("the build's own views", () => {
  /** A verified change in Verify, turned to the person: two Done means, one proven by a picture, one open thread. */
  /** A teammate's body of the review (the author's is ReviewView, tested in review-page.test.tsx). */
})

describe("settings", () => {
  test("every stage is approved in the Cockpit: no gate switch and no autostart switch", () => {
    const view = rtl.render(
      <Settings config={DEFAULT_CONFIG} identity={null} onChange={() => {}} />,
    )
    for (const gone of [
      "Where the agent stops for you",
      "Research check-in",
      "Artifact gate",
      "Outline gate",
      "Final approval",
      "Open the Cockpit with a task",
    ]) {
      expect(view.queryByText(gone)).toBeNull()
      expect(view.queryByRole("switch", { name: gone })).toBeNull()
    }
  })
})

describe("the local account", () => {
  test("the avatar shows the initials of the person's name, or ME without one", () => {
    const account = (identity: { name?: string }) => {
      const view = rtl.render(
        <Sidebar
          tasks={[]}
          projects={[]}
          filter={{ need: "", agent: "", project: "" }}
          onFilter={() => {}}
          route={{ view: "home" }}
          go={() => {}}
          theme="dark"
          onToggleTheme={() => {}}
          onOpenSearch={() => {}}
          identity={identity}
          onHide={() => {}}
        />,
      )
      const text = view.getByTestId("account").textContent ?? ""
      rtl.cleanup()
      return text
    }
    expect(account({ name: "Max Ritter" })).toContain("MR")
    expect(account({ name: "" })).toContain("ME")
    expect(account({})).toContain("ME")
  })
})

describe("a link opened in a browser hands over to the App", () => {
  const review = <div data-testid="review" />
  const machine = { app: true, inApp: false, hash: "#/task/x~y" }

  test("a page on a machine with the App opens the same place there with no config read, and says so", async () => {
    const open = mock((_link: string) => {})
    const read = spyOn(globalThis, "fetch")
    try {
      const view = rtl.render(
        <Handover page={machine} open={open}>
          {review}
        </Handover>,
      )
      await view.findByText("Opening the QualityLayer App")
      expect(open).toHaveBeenCalledTimes(1)
      expect(open).toHaveBeenCalledWith("qualitylayer://task/x~y")
      expect(read).not.toHaveBeenCalled()
      expect(view.queryByTestId("review")).toBeNull()
      // The card no longer sends anyone to a setting.
      expect(view.queryByText(/Settings › Links/)).toBeNull()
      // The way back is one click: the page stays a page.
      rtl.fireEvent.click(view.getByRole("button", { name: "Open it here instead" }))
      expect(view.getByTestId("review")).toBeDefined()
    } finally {
      read.mockRestore()
    }
  })

  test("the App's own window shows the page; so does a machine without the App", () => {
    const open = mock((_link: string) => {})
    const inside = rtl.render(
      <Handover page={{ ...machine, inApp: true }} open={open}>
        {review}
      </Handover>,
    )
    expect(inside.getByTestId("review")).toBeDefined()
    inside.unmount()
    const elsewhere = rtl.render(
      <Handover page={{ ...machine, app: false }} open={open}>
        {review}
      </Handover>,
    )
    expect(elsewhere.getByTestId("review")).toBeDefined()
    expect(open).not.toHaveBeenCalled()
  })

  test("Settings has no Links row, even on a machine with the App", () => {
    document.documentElement.dataset.app = "1"
    try {
      const view = rtl.render(
        <Settings config={DEFAULT_CONFIG} identity={null} onChange={() => {}} />,
      )
      expect(view.queryByText("Links")).toBeNull()
      expect(view.queryByRole("radio", { name: "Always in the browser" })).toBeNull()
      expect(view.queryByRole("radio", { name: "Open in the App" })).toBeNull()
    } finally {
      delete document.documentElement.dataset.app
    }
  })

  test("a page with no key says how to get one, and keeps the place it was opened at", () => {
    const view = rtl.render(<NoKey />)
    expect(view.getByText("This browser has no key for QualityLayer yet")).toBeDefined()
    expect(view.getByText(/qualitylayer app/)).toBeDefined()
    expect(view.getByRole("button", { name: "Try again" })).toBeDefined()
  })
})
