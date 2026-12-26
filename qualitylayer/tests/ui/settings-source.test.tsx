// Settings › Notifications, Git and editor and Appearance: each control writes its key, says what it
// does in the model's words, and what it shows of git and the GitHub CLI is what the server read.
// Memory's own tests are memory-settings.test.tsx.

import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from "bun:test"
import { refuseSettingsPatch } from "../../src/core/config.ts"
import { DEFAULT_CONFIG, EDITORS } from "../../src/core/config-values.ts"
import { touchesProtectedSettings } from "../../src/core/run/contracts.ts"
import type { ToolsStatus } from "../../src/core/tools-status.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"
import { chooseOption } from "../helpers/select.ts"

const rtl: Rtl = await mountDom()
const { Settings } = await import("../../src/ui/Settings.tsx")
const { onMac } = await import("../../src/ui/kit/command-keys.ts")
const { readTerminalAppearance, writeTerminalAppearance, DEFAULT_TERMINAL_APPEARANCE } =
  await import("../../src/ui/agent-window/appearance.ts")

type Api = import("../../src/ui/api.ts").Api

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
beforeEach(() => {
  localStorage.clear()
  writeTerminalAppearance({ ...DEFAULT_TERMINAL_APPEARANCE })
})

function show(tab: string, props: Partial<Parameters<typeof Settings>[0]> = {}) {
  return rtl.render(
    <Settings
      config={DEFAULT_CONFIG}
      identity={null}
      onChange={() => {}}
      subagents={[]}
      tab={tab}
      inApp
      {...props}
    />,
  )
}

const TOOLS: ToolsStatus = {
  checkedAt: Date.now() - 2 * 60_000,
  git: { available: true, version: "2.54.0" },
  gh: { available: true, version: "2.102.0", signedIn: true, account: "sam-rivera" },
}

const toolsApi = (tools: ToolsStatus = TOOLS, fresh: ToolsStatus = tools) =>
  ({
    tools: mock(async () => tools),
    checkTools: mock(async () => fresh),
  }) as unknown as Api

async function settled() {
  await rtl.act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

async function choose(view: ReturnType<typeof show>, label: string, option: string) {
  rtl.act(() =>
    rtl.fireEvent.keyDown(
      view.getByRole("combobox", {
        name: (name) => name === label || name === `${label} (changed from default)`,
      }),
      { key: "ArrowDown" },
    ),
  )
  await rtl.within(document.body).findByRole("listbox")
  rtl.act(() => chooseOption(rtl, rtl.within(document.body).getByRole("option", { name: option })))
}

describe("Notifications", () => {
  test("the notification and its sound each write their own key, in the model's words", () => {
    const patches: unknown[] = []
    const view = show("notifications", { onChange: (patch) => void patches.push(patch) })
    expect(view.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "On this computer",
    ])
    rtl.fireEvent.click(view.getByRole("switch", { name: "Play a sound with it" }))
    rtl.fireEvent.click(view.getByRole("switch", { name: "Notifications" }))
    expect(patches).toEqual([
      { notifications: { sound: false } },
      { notifications: { gateOpened: false, taskFinished: false } },
    ])
    for (const patch of patches) {
      expect(refuseSettingsPatch(patch)).toBeNull()
      expect(touchesProtectedSettings(patch as Record<string, unknown>)).toBe(false)
    }
  })

  test("the sound follows the notification: off and out of reach until it is on", () => {
    const view = show("notifications")
    const sound = view.getByRole("switch", { name: "Play a sound with it" })
    expect(sound.getAttribute("aria-checked")).toBe("true")
    expect(view.getByText("Never while you type.")).toBeTruthy()
    rtl.cleanup()
    const off = show("notifications", {
      config: {
        ...DEFAULT_CONFIG,
        notifications: { ...DEFAULT_CONFIG.notifications, gateOpened: false, taskFinished: false },
      },
    })
    const quiet = off.getByRole("switch", { name: "Play a sound with it" })
    expect(quiet.getAttribute("aria-checked")).toBe("false")
    expect(quiet.hasAttribute("disabled") || quiet.getAttribute("aria-disabled") === "true").toBe(
      true,
    )
    expect(off.getByText("Turn on the notification first.")).toBeTruthy()
  })

  test("every row has its icon, and nothing about Slack or email is offered", () => {
    const view = show("notifications")
    expect(view.container.querySelectorAll(".q-sr-i svg")).toHaveLength(2)
    expect(view.queryByRole("link", { name: "Open Team" })).toBeNull()
    expect(view.container.textContent).not.toMatch(/Slack|email/i)
  })
})

describe("Git and editor", () => {
  test("git and the GitHub CLI with their versions and the account, and when they were read", async () => {
    const view = show("source", { api: toolsApi() })
    await settled()
    const tools = view.getByTestId("git-tools")
    expect(rtl.within(tools).getByRole("heading", { name: "Tools" })).toBeTruthy()
    expect(view.getByTestId("tool-git").textContent).toBe("Git2.54.0Available")
    expect(view.getByTestId("tool-gh").textContent).toBe("GitHub CLI2.102.0Signed in as sam-rivera")
    expect(tools.querySelector(".q-sg-end")?.textContent).toMatch(/^checked 2 min ago · /)
  })

  test("a GitHub CLI that is not signed in, or not installed, says what that means", async () => {
    const signedOut = {
      ...TOOLS,
      gh: { ...TOOLS.gh, signedIn: false, account: null },
    }
    const out = show("source", { api: toolsApi(signedOut) })
    await settled()
    expect(out.getByTestId("tool-gh").textContent).toContain("Not signed in")
    expect(out.getByTestId("tool-gh").textContent).toContain("gh auth login")
    rtl.cleanup()
    const missing = {
      ...TOOLS,
      gh: { available: false, version: null, signedIn: false, account: null },
    }
    const none = show("source", { api: toolsApi(missing) })
    await settled()
    expect(none.getByTestId("tool-gh").textContent).toContain("Not installed")
    expect(none.getByTestId("tool-gh").textContent).toContain(
      "pull requests are not opened or followed",
    )
  })

  test("Check again reads afresh and shows what it found", async () => {
    const fresh: ToolsStatus = {
      ...TOOLS,
      checkedAt: Date.now(),
      git: { available: true, version: "2.55.0" },
    }
    const api = toolsApi(TOOLS, fresh)
    const view = show("source", { api })
    await settled()
    rtl.fireEvent.click(view.getByRole("button", { name: "Check again" }))
    await settled()
    expect(api.checkTools).toHaveBeenCalledTimes(1)
    expect(view.getByTestId("tool-git").textContent).toContain("2.55.0")
  })

  test("a read that fails says so, and Check again is still there", async () => {
    const api = { tools: mock(async () => Promise.reject(new Error("down"))) } as unknown as Api
    const view = show("source", { api })
    await settled()
    expect(view.getByRole("alert").textContent).toContain("could not read git")
    expect(view.getByRole("button", { name: "Check again" }).hasAttribute("disabled")).toBe(true)
  })

  test("Open files and folders in lists one editor list and writes the choice", async () => {
    const patches: unknown[] = []
    const view = show("source", {
      api: toolsApi(),
      onChange: (patch) => void patches.push(patch),
    })
    await settled()
    rtl.act(() =>
      rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "Open files and folders in" }), {
        key: "ArrowDown",
      }),
    )
    const listbox = await rtl.within(document.body).findByRole("listbox")
    expect(
      rtl
        .within(listbox)
        .getAllByRole("option")
        .map((option) => option.textContent),
    ).toEqual(["VS Code", "Cursor", "Zed", "Finder", "Terminal", "Custom editor"])
    expect(EDITORS).toEqual(["vscode", "cursor", "zed", "finder", "terminal", "custom"])
    rtl.act(() => rtl.fireEvent.keyDown(listbox, { key: "Escape" }))
    await choose(view, "Open files and folders in", "Zed")
    expect(patches).toEqual([{ editor: "zed" }])
    expect(refuseSettingsPatch(patches[0])).toBeNull()
  })

  test("Watch pull requests is one switch, on by default, stored as pullRequests.watch, and says the limits", async () => {
    const patches: unknown[] = []
    const view = show("source", { api: toolsApi(), onChange: (patch) => void patches.push(patch) })
    await settled()
    const toggle = view.getByRole("switch", { name: "Watch pull requests" })
    expect(toggle.getAttribute("aria-checked")).toBe("true")
    // The model's words, one for one: the hint is two lines, the limits are folded.
    const hint =
      "Checked every 2 minutes. A failing check, requested changes or a conflict goes to Needs you; these and reviewers' new comments wake the agent."
    const limits =
      "Checked while QualityLayer is open and a task's pull request is open. Each event wakes the agent once, never with less than 10 % of the plan left. Checks, change requests and conflicts wake it up to 3 times a day per pull request. People's comments wake it up to 2 more times, once they pause for 5 minutes; bots' comments never do. A stopped session is resumed for it; none is kept running while it waits."
    expect(view.getByTestId("watch-pull-requests").querySelector(".q-sr-d")?.textContent).toBe(hint)
    const fold = view.container.querySelector("details.q-sg-more")
    expect(fold?.querySelector("summary")?.textContent).toBe("Limits on waking the agent")
    expect(fold?.textContent).toContain(limits)
    const model = await Bun.file(
      new URL("../../artifacts/app/app-model/settings.jsx", import.meta.url),
    ).text()
    expect(model).toContain(hint)
    expect(model).toContain(limits)
    rtl.fireEvent.click(toggle)
    expect(patches).toEqual([{ pullRequests: { watch: false } }])
    // It starts agent turns on its own, so only the App may change it.
    expect(touchesProtectedSettings(patches[0] as Record<string, unknown>)).toBe(true)
    expect(refuseSettingsPatch(patches[0])).toBeNull()
    rtl.cleanup()
    const off = show("source", {
      api: toolsApi(),
      config: { ...DEFAULT_CONFIG, pullRequests: { watch: false } },
    })
    expect(
      off.getByRole("switch", { name: "Watch pull requests" }).getAttribute("aria-checked"),
    ).toBe("false")
  })

  test("every row leads with its icon, an editor is picked with its own, and the tools show their state", async () => {
    const view = show("source", { api: toolsApi() })
    await settled()
    expect(view.getByTestId("git-files").querySelectorAll(".q-sr-i svg")).toHaveLength(2)
    expect(view.getByTestId("tool-git").querySelector(".q-tool-state svg")).not.toBeNull()
    rtl.act(() =>
      rtl.fireEvent.keyDown(view.getByRole("combobox", { name: "Open files and folders in" }), {
        key: "ArrowDown",
      }),
    )
    const listbox = await rtl.within(document.body).findByRole("listbox")
    const kinds = rtl
      .within(listbox)
      .getAllByRole("option")
      .map((option) =>
        [...(option.querySelector("svg")?.classList ?? [])].find(
          (c) => c.startsWith("lucide-") && c !== "lucide",
        ),
      )
    expect(kinds).toEqual([
      "lucide-file-code",
      "lucide-file-code",
      "lucide-file-code",
      "lucide-folder-open",
      "lucide-square-terminal",
      "lucide-file-code",
    ])
  })

  test("the placeholder is gone: no section is an empty page any more", () => {
    const view = show("source", { api: toolsApi() })
    expect(view.queryByTestId("section-empty")).toBeNull()
    expect(view.container.textContent).not.toContain("Nothing to set here yet")
  })
})

describe("Appearance", () => {
  test("System is chosen until a theme is picked; a choice writes the mode and the arrow keys move it", () => {
    const patches: unknown[] = []
    const view = show("appearance", { onChange: (patch) => void patches.push(patch) })
    const group = view.getByRole("radiogroup", { name: "Mode" })
    const radios = rtl.within(group).getAllByRole("radio")
    expect(radios.map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([
      ["System", "true"],
      ["Light", "false"],
      ["Dark", "false"],
    ])
    rtl.fireEvent.keyDown(present(radios[0], "radios[0]"), { key: "ArrowLeft" })
    expect(patches).toEqual([{ theme: "dark" }])
    expect(refuseSettingsPatch(patches[0])).toBeNull()
    rtl.cleanup()
    const dark = show("appearance", { config: { ...DEFAULT_CONFIG, theme: "dark" } })
    const theme = rtl.within(dark.getByRole("radiogroup", { name: "Mode" }))
    expect(theme.getByRole("radio", { name: "Dark" }).getAttribute("aria-checked")).toBe("true")
    expect(theme.getByRole("radio", { name: "System" }).getAttribute("aria-checked")).toBe("false")
    expect(
      dark.getByRole("radiogroup", { name: "Dark themes" }).querySelectorAll("input"),
    ).toHaveLength(8)
  })

  test("Text: 100 % in Geist until chosen; each choice writes the config, each font is drawn in its face", () => {
    const patches: unknown[] = []
    const view = show("appearance", { onChange: (patch) => void patches.push(patch) })
    const size = view.getByRole("radiogroup", { name: "Text size" })
    const sizes = rtl.within(size).getAllByRole("radio")
    expect(sizes.map((radio) => [radio.textContent, radio.getAttribute("aria-checked")])).toEqual([
      ["A90 %", "false"],
      ["A100 %", "true"],
      ["A115 %", "false"],
      ["A130 %", "false"],
    ])
    // The A and Ag are pictures of the step and the face: a screen reader hears "130 %".
    rtl.fireEvent.click(rtl.within(size).getByRole("radio", { name: "130 %" }))
    const font = view.getByRole("radiogroup", { name: "Font" })
    const atkinson = rtl.within(font).getByRole("radio", { name: "Atkinson Hyperlegible" })
    expect(atkinson.style.fontFamily).toContain("Atkinson Hyperlegible Next")
    rtl.fireEvent.click(atkinson)
    expect(patches).toEqual([{ textSize: 130 }, { uiFont: "atkinson" }])
    for (const patch of patches) expect(refuseSettingsPatch(patch)).toBeNull()
    // The key is ⌘ on the Mac and Ctrl elsewhere, drawn as the App's own keys are (command-keys.ts).
    const key = onMac() ? "⌘" : "Ctrl"
    expect(
      view.getByText(`Scales the whole App. ${key} + and ${key} − anywhere; ${key} 0 resets.`),
    ).toBeTruthy()
  })

  test("Text size in a browser tab says it sets the App window, as the tab keeps its own zoom", () => {
    const view = show("appearance", { inApp: false })
    expect(view.getByText("Sets the App window. This browser tab uses its own zoom.")).toBeTruthy()
  })

  test("Animations: Follow system until another is chosen; each choice writes the config's animations", () => {
    const patches: unknown[] = []
    const view = show("appearance", { onChange: (patch) => void patches.push(patch) })
    const group = view.getByTestId("motion")
    expect(group.querySelector("h2")?.textContent).toBe("Motion")
    const choice = rtl.within(group).getByRole("radiogroup", { name: "Animations" })
    const names = () =>
      rtl
        .within(choice)
        .getAllByRole("radio")
        .map((r) => [r.textContent, r.getAttribute("aria-checked")])
    expect(names()).toEqual([
      ["Follow system", "true"],
      ["Full", "false"],
      ["Reduced", "false"],
    ])
    // Each choice leads with its own Lucide icon: monitor-cog, wand-sparkles, feather.
    expect(
      Array.from(choice.querySelectorAll("svg")).map((svg) =>
        [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide"),
      ),
    ).toEqual(["lucide-monitor-cog", "lucide-wand-sparkles", "lucide-feather"])
    rtl.fireEvent.click(rtl.within(choice).getByRole("radio", { name: "Full" }))
    rtl.fireEvent.click(rtl.within(choice).getByRole("radio", { name: "Reduced" }))
    expect(patches).toEqual([{ animations: "full" }, { animations: "reduced" }])
    for (const patch of patches) expect(refuseSettingsPatch(patch)).toBeNull()
    expect(group.textContent).toContain("Reduce motion")
    rtl.cleanup()
    const full = show("appearance", { config: { ...DEFAULT_CONFIG, animations: "full" } })
    expect(
      rtl
        .within(full.getByRole("radiogroup", { name: "Animations" }))
        .getByRole("radio", { name: "Full" })
        .getAttribute("aria-checked"),
    ).toBe("true")
  })

  test("every Appearance row leads with its icon and every segment with its own", () => {
    const view = show("appearance")
    const kind = (svg: Element) =>
      [...svg.classList].find((c) => c.startsWith("lucide-") && c !== "lucide")
    const rowIcons = (id: string) =>
      Array.from(view.getByTestId(id).querySelectorAll(".q-sr-i svg")).map(kind)
    expect(rowIcons("text")).toEqual(["lucide-a-large-small", "lucide-type"])
    expect(rowIcons("motion")).toEqual(["lucide-film"])
    expect(rowIcons("sidebar-rows")).toEqual(["lucide-rows-3"])
    // Font size and Colours stay in view; the other seven rows are folded under More terminal settings.
    const terminal = view.getByTestId("agent-appearance")
    expect(Array.from(terminal.querySelectorAll(".q-sr-n")).map((n) => n.textContent)).toEqual([
      "Font size",
      "Colours",
      "Font",
      "Weight",
      "Letter spacing",
      "Line spacing",
      "Blinking cursor",
      "Use WebGL",
      "Scrollback",
    ])
    const fold = terminal.querySelector("details.q-sg-more") as HTMLDetailsElement
    expect(fold.querySelector("summary")?.textContent).toBe("More terminal settings")
    expect(fold.open).toBe(false)
    expect(Array.from(fold.querySelectorAll(".q-sr-n")).map((n) => n.textContent)).toEqual([
      "Font",
      "Weight",
      "Letter spacing",
      "Line spacing",
      "Blinking cursor",
      "Use WebGL",
      "Scrollback",
    ])
    expect(rowIcons("agent-appearance")).toEqual([
      "lucide-a-arrow-up",
      "lucide-swatch-book",
      "lucide-type",
      "lucide-bold",
      "lucide-move-horizontal",
      "lucide-move-vertical",
      "lucide-text-cursor",
      "lucide-box",
      "lucide-arrow-up-to-line",
    ])
    const rows = view.getByRole("radiogroup", { name: "Task rows" })
    expect(Array.from(rows.querySelectorAll("svg")).map(kind)).toEqual([
      "lucide-text-align-justify",
      "lucide-equal",
      "lucide-rectangle-horizontal",
    ])
  })

  test("Task rows: Detailed until another is chosen; the choice is kept in this browser", () => {
    const view = show("appearance")
    const rows = view.getByRole("radiogroup", { name: "Task rows" })
    const names = () =>
      rtl
        .within(rows)
        .getAllByRole("radio")
        .map((r) => [r.textContent, r.getAttribute("aria-checked")])
    expect(names()).toEqual([
      ["Detailed", "true"],
      ["Two lines", "false"],
      ["One line", "false"],
    ])
    rtl.fireEvent.click(rtl.within(rows).getByRole("radio", { name: "One line" }))
    expect(localStorage.getItem("qualitylayer-rows")).toBe("one")
    rtl.cleanup()
    const again = show("appearance")
    expect(
      rtl
        .within(again.getByRole("radiogroup", { name: "Task rows" }))
        .getByRole("radio", { name: "One line" })
        .getAttribute("aria-checked"),
    ).toBe("true")
  })

  test("the terminal's controls are the dock's: each writes the terminal's own setting, and the sample follows", async () => {
    const view = show("appearance")
    const group = view.getByTestId("agent-appearance")
    const sample = () => group.querySelector<HTMLElement>(".q-tl-sample") as HTMLElement
    expect(sample().style.fontSize).toBe("13px")
    rtl.fireEvent.click(rtl.within(group).getByRole("button", { name: "Increase font size" }))
    expect(readTerminalAppearance().fontSize).toBe(14)
    expect(sample().style.fontSize).toBe("14px")
    rtl.fireEvent.click(rtl.within(group).getByRole("switch", { name: "Blinking cursor" }))
    expect(readTerminalAppearance().cursorBlink).toBe(false)
    expect(sample().querySelector(".q-tl-cur.blink")).toBeNull()
    rtl.fireEvent.click(rtl.within(group).getByRole("switch", { name: "Use WebGL" }))
    expect(readTerminalAppearance().webgl).toBe(false)
    await choose(view, "Colours", "Dark")
    expect(readTerminalAppearance().palette).toBe("dark")
    expect(sample().getAttribute("data-palette")).toBe("dark")
    await choose(view, "Scrollback", "5,000 lines")
    expect(readTerminalAppearance().scrollback).toBe(5000)
    const font = rtl.within(group).getByRole("textbox", { name: "Font" })
    rtl.fireEvent.change(font, { target: { value: "JetBrainsMono Nerd Font" } })
    rtl.fireEvent.blur(font)
    expect(readTerminalAppearance().fontFamily).toBe("JetBrainsMono Nerd Font")
    expect(sample().style.fontFamily).toContain("JetBrainsMono Nerd Font")
  })

  test("the group's header says how many differ from the start, and resets them", () => {
    const view = show("appearance")
    const end = () => view.getByTestId("agent-appearance").querySelector(".q-sg-end")?.textContent
    expect(end()).toBe("All recommended")
    rtl.fireEvent.click(view.getByRole("button", { name: "Increase font size" }))
    rtl.fireEvent.click(view.getByRole("switch", { name: "Use WebGL" }))
    expect(end()).toBe("2 changed · Reset to recommended")
    rtl.fireEvent.click(view.getByRole("button", { name: "Reset to recommended" }))
    expect(readTerminalAppearance()).toEqual(DEFAULT_TERMINAL_APPEARANCE)
    expect(end()).toBe("All recommended")
  })

  test("a browser that cannot keep the change says it holds for this window only, and a reset clears the note", () => {
    const view = show("appearance")
    const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
    if (!storage) throw new Error("Fixture storage descriptor is missing")
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("Storage blocked")
      },
    })
    try {
      rtl.fireEvent.click(view.getByRole("button", { name: "Increase font size" }))
      expect(readTerminalAppearance().fontSize).toBe(14)
      expect(view.getByRole("alert").textContent).toContain("could not save it for next time")
    } finally {
      Object.defineProperty(globalThis, "localStorage", storage)
    }
    rtl.fireEvent.click(view.getByRole("button", { name: "Reset to recommended" }))
    expect(view.queryByRole("alert")).toBeNull()
  })

  test("there is no Appearance dialog to open any more", () => {
    const view = show("appearance")
    expect(view.queryByRole("button", { name: "Appearance…" })).toBeNull()
    expect(view.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual([
      "Theme",
      "Text",
      "Motion",
      "Agent sessions",
      "Sidebar",
      "Agent terminal",
    ])
  })
})
