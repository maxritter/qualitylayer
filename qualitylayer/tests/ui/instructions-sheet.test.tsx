// The editor sheet for workflow instructions (Instructions editor, parts 1 to 6): the starter
// outline, the count and its cap, Save with the base it opened with, the conflict, the preview's
// sanitising, the discard question, the read-only view and where focus goes.

import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { untilGone } from "../helpers/overlay.ts"

const rtl: Rtl = await mountDom()
const { InstructionsSheet, STARTER_OUTLINE } = await import(
  "../../src/ui/settings/Instructions.tsx"
)
const { useState } = await import("react")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

type Outcome =
  | { saved: { text: string; updated: number } }
  | { conflict: { text: string; updated: number } }
type Save = (text: string, base: number) => Promise<Outcome>

const SAVED = (text: string, updated = 2_000): Promise<Outcome> =>
  Promise.resolve({ saved: { text, updated } })

function Harness(props: {
  text?: string
  base?: number
  save?: Save
  onSaved?: (saved: { text: string; updated: number }) => void
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Open
      </button>
      <InstructionsSheet
        open={open}
        onOpenChange={setOpen}
        title="Your instructions"
        intro="The agent follows these in every task."
        text={props.text ?? ""}
        base={props.base ?? 0}
        save={props.save ?? ((text) => SAVED(text))}
        onSaved={props.onSaved}
      />
    </>
  )
}

function open(props: Parameters<typeof Harness>[0] = {}) {
  const view = rtl.render(<Harness {...props} />)
  rtl.act(() => rtl.fireEvent.click(view.getByRole("button", { name: "Open" })))
  return view
}

const field = (view: ReturnType<typeof open>) => view.getByRole("textbox") as HTMLTextAreaElement
const type = (view: ReturnType<typeof open>, value: string) =>
  rtl.act(() => rtl.fireEvent.change(field(view), { target: { value } }))
const press = (view: ReturnType<typeof open>, name: string) =>
  rtl.act(() => rtl.fireEvent.click(view.getByRole("button", { name })))

describe("the starter outline", () => {
  test("Start from an outline fills the empty field with exactly the fixed text", () => {
    const view = open()
    press(view, "Start from an outline")
    expect(field(view).value).toBe(STARTER_OUTLINE)
    expect(STARTER_OUTLINE.startsWith("## Coding standards\n- \n")).toBe(true)
    expect(STARTER_OUTLINE).toContain("## Tools to use\n- \n\n## Always\n- \n\n## Never\n- \n")
    expect(STARTER_OUTLINE.trimEnd().split("\n").at(-1)).toBe(
      "- Example: also run the browser tests for a screen change.",
    )
  })

  test("Start blank opens an empty field and the count reads 0 of 12,000", () => {
    const view = open()
    press(view, "Start blank")
    expect(field(view).value).toBe("")
    expect(view.getByText("0 of 12,000 characters")).toBeTruthy()
  })
})

describe("saving", () => {
  test("Save passes the text and the base the sheet opened with, then shows Saved", async () => {
    const save = mock<Save>((text) => SAVED(text, 5_000))
    const onSaved = mock((_: { text: string; updated: number }) => {})
    const view = open({ text: "## Never\n- push to main\n", base: 1_000, save, onSaved })
    const saveButton = view.getByRole("button", { name: "Save" }) as HTMLButtonElement
    expect(saveButton.disabled).toBe(true)
    type(view, "Use pnpm, never npm.")
    expect(saveButton.disabled).toBe(false)
    await rtl.act(async () => rtl.fireEvent.click(saveButton))
    expect(save).toHaveBeenCalledWith("Use pnpm, never npm.", 1_000)
    expect(onSaved).toHaveBeenCalledWith({ text: "Use pnpm, never npm.", updated: 5_000 })
    expect(view.getByRole("status").textContent).toContain("Saved")
    expect(saveButton.disabled).toBe(true)
    // The next save carries the base the last one returned, so the second save is no conflict.
    type(view, "Use pnpm, never npm. Run biome.")
    await rtl.act(async () => rtl.fireEvent.click(saveButton))
    expect(save).toHaveBeenLastCalledWith("Use pnpm, never npm. Run biome.", 5_000)
  })

  test("a change saved elsewhere ends in Changed elsewhere, with the current text offered", async () => {
    const save = mock<Save>(async () => ({
      conflict: { text: "from the other editor", updated: 9_000 },
    }))
    const view = open({ text: "mine", base: 1_000, save })
    type(view, "mine, edited")
    await rtl.act(async () => rtl.fireEvent.click(view.getByRole("button", { name: "Save" })))
    expect(view.getByRole("alert").textContent).toContain("Changed elsewhere")
    // The draft is kept until the person takes the current text.
    expect(field(view).value).toBe("mine, edited")
    press(view, "Show the current text")
    expect(field(view).value).toBe("from the other editor")
    expect((view.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
  })

  test("a failed save keeps the text and offers Save again", async () => {
    const save = mock<Save>(async () => {
      throw new Error("The team service cannot be reached.")
    })
    const view = open({ text: "a", save })
    type(view, "ab")
    await rtl.act(async () => rtl.fireEvent.click(view.getByRole("button", { name: "Save" })))
    expect(view.getByRole("alert").textContent).toContain("The team service cannot be reached.")
    expect(field(view).value).toBe("ab")
    expect((view.getByRole("button", { name: "Save again" }) as HTMLButtonElement).disabled).toBe(
      false,
    )
  })

  test("over 12,000 characters Save is off and the count says why", () => {
    const view = open({ text: "x" })
    type(view, "y".repeat(12_001))
    expect((view.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true)
    const count = view.getByTestId("instructions-count")
    expect(count.textContent).toContain("12,001 of 12,000 characters")
    expect(count.textContent).toContain("shorten by 1 to save")
    type(view, "y".repeat(12_000))
    expect((view.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(false)
  })
})

describe("the preview", () => {
  test("renders headings and lists, drops a script and onerror", () => {
    const view = open({
      text: [
        "## Never",
        "- no <script>alert(1)</script> here",
        '- <img src=x onerror="alert(2)">',
        "- [docs](https://example.com/docs)",
      ].join("\n"),
    })
    rtl.act(() => rtl.fireEvent.click(view.getByRole("radio", { name: "Preview" })))
    const preview = view.getByTestId("instructions-preview")
    // The test DOM drops a leading heading tag; the browser spec checks the heading element.
    expect(preview.textContent).toContain("Never")
    expect(preview.querySelectorAll("li").length).toBe(3)
    expect(preview.querySelector("script")).toBeNull()
    expect(preview.querySelector("[onerror]")).toBeNull()
    expect(preview.querySelector("img")).toBeNull()
    // The test DOM keeps every attribute; the browser spec checks that the link has no target.
    expect(preview.querySelector("a")?.textContent).toBe("docs")
    rtl.act(() => rtl.fireEvent.click(view.getByRole("radio", { name: "Write" })))
    expect(field(view).value).toContain("## Never")
  })
})

/** A closed dialog leaves the page once its exit transition ends. */
const gone = (view: ReturnType<typeof open>) =>
  untilGone(rtl, () => view.queryByRole("dialog") !== null)

describe("closing", () => {
  test("with unsaved changes Cancel asks to discard; Keep editing returns, Discard closes", async () => {
    const view = open({ text: "a" })
    type(view, "ab")
    press(view, "Cancel")
    expect(view.getByText("Discard your changes?")).toBeTruthy()
    press(view, "Keep editing")
    expect(field(view).value).toBe("ab")
    press(view, "Cancel")
    press(view, "Discard")
    await gone(view)
  })

  test("Escape with changes asks too; without changes the sheet closes and focus returns", async () => {
    const view = open({ text: "a" })
    type(view, "ab")
    rtl.act(() => rtl.fireEvent.keyDown(field(view), { key: "Escape" }))
    expect(view.getByText("Discard your changes?")).toBeTruthy()
    press(view, "Discard")
    await gone(view)

    const opener = view.getByRole("button", { name: "Open" })
    rtl.act(() => opener.focus())
    rtl.act(() => rtl.fireEvent.click(opener))
    rtl.act(() => rtl.fireEvent.keyDown(field(view), { key: "Escape" }))
    await gone(view)
    await rtl.waitFor(() => expect(document.activeElement).toBe(opener))
  })
})
