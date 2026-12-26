import { afterAll, afterEach, expect, test } from "bun:test"
import type { ConversationEvent } from "../../src/core/conversation/types.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"

const rtl = await mountDom()
const { Log } = await import("../../src/ui/agent-window/conversation/Blocks.tsx")
const { buildBlocks, mergeEvents } = await import("../../src/ui/agent-window/conversation/model.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))
const url = "/api/agent-runs/fixture/conversation?image=user-1&index=0"
const image = { name: "screenshot.png", type: "image/png", url, size: 1234 }
const ctx = { agentName: "Claude Code", agent: "claude-code", cwd: "/fixture", onShowTerminal() {} }
function draw(events: ConversationEvent[]) {
  return rtl.render(<Log blocks={buildBlocks(events, false)} ctx={ctx} live={false} />)
}

test("a received image renders with the person's text and opens the existing full preview", async () => {
  const view = draw([
    { kind: "user", id: "user-1", text: "What is on this image?", attachments: [image] },
  ])
  const picture = view.getByRole("img", { name: "screenshot.png" })
  expect(picture.getAttribute("src")).toBe(url)
  expect(view.getByText("What is on this image?")).toBeTruthy()
  expect(view.container.textContent).not.toContain("[image]")
  expect(view.container.textContent).not.toContain("[Image #")
  expect(view.queryByRole("button", { name: "Remove screenshot.png" })).toBeNull()
  const trigger = view.getByRole("button", { name: "Preview screenshot.png" })
  trigger.focus()
  rtl.fireEvent.click(trigger)
  const dialog = await rtl.screen.findByRole("dialog", { name: "Preview: screenshot.png" })
  expect(rtl.within(dialog).getByRole("img", { name: "screenshot.png" }).getAttribute("src")).toBe(
    url,
  )
  rtl.fireEvent.keyDown(dialog, { key: "Escape" })
  await rtl.waitFor(() => expect(rtl.screen.queryByRole("dialog")).toBeNull())
  await rtl.waitFor(() => expect(document.activeElement).toBe(trigger))
})
test("image-only native messages remain visible with no invented text or file size", () => {
  const view = draw([
    {
      kind: "user",
      id: "only-image",
      text: "",
      attachments: [{ name: "picture.png", type: "image/png", url }],
    },
  ])
  expect(view.getByRole("img", { name: "picture.png" })).toBeTruthy()
  expect(view.container.querySelector(".cv-you-text")).toBeNull()
  expect(view.container.textContent).not.toContain("1 KB")
})
test("a reread or later source reference keeps one image message with its image", () => {
  const before: ConversationEvent[] = [{ kind: "user", id: "user-1", text: "Check it" }]
  const final = mergeEvents(before, [
    { kind: "user", id: "user-1", text: "Check it", attachments: [image] },
  ])
  expect(final).toHaveLength(1)
  const view = draw(final)
  expect(view.getAllByRole("img", { name: "screenshot.png" })).toHaveLength(1)
})
test("literal bracketed text without image evidence is preserved", () => {
  const view = draw([
    { kind: "user", id: "literal", text: "Explain [image] and [Image #3] in this example." },
  ])
  expect(view.getByText("Explain [image] and [Image #3] in this example.")).toBeTruthy()
})
test("native metadata cannot make the browser load a remote image URL", () => {
  const view = draw([
    {
      kind: "user",
      id: "remote",
      text: "Check it",
      attachments: [{ ...image, url: "https://example.invalid/private.png" }],
    },
  ])
  expect(view.queryByRole("img")).toBeNull()
  expect(view.getByText("Couldn't fetch screenshot.png yet")).toBeTruthy()
})
test("a missing image response becomes an honest unavailable card", () => {
  const view = draw([{ kind: "user", id: "missing", text: "Check it", attachments: [image] }])
  rtl.fireEvent.error(view.getByRole("img", { name: "screenshot.png" }))
  expect(view.getByRole("status").textContent).toBe("Image unavailable")
  expect(view.queryByRole("img")).toBeNull()
})

test("received PDF and text documents render normal file cards beside the person's words", async () => {
  const files = [
    {
      name: "report.pdf",
      type: "application/pdf",
      size: 2048,
      url: "/api/agent-runs/fixture/conversation?attachment=docs&index=0",
    },
    {
      name: "notes.txt",
      type: "text/plain",
      size: 20,
      url: "/api/agent-runs/fixture/conversation?attachment=docs&index=1",
    },
    {
      name: "read me.md",
      type: "text/markdown",
      size: 30,
      url: "/api/agent-runs/fixture/conversation?attachment=docs&index=2",
    },
  ]
  const view = draw([
    { kind: "user", id: "docs", text: "Compare these documents.", attachments: files },
  ])
  expect(view.getByText("Compare these documents.")).toBeTruthy()
  expect(view.getByText("PDF")).toBeTruthy()
  for (const file of files)
    expect(view.getByRole("button", { name: `Preview ${file.name}` })).toBeTruthy()
  expect(view.container.textContent).not.toContain("/private/")
  const trigger = view.getByRole("button", { name: "Preview report.pdf" })
  trigger.focus()
  rtl.fireEvent.click(trigger)
  const dialog = await rtl.screen.findByRole("dialog", { name: "Preview: report.pdf" })
  expect(rtl.within(dialog).getByRole("link", { name: "Download file" }).getAttribute("href")).toBe(
    present(files[0], "files[0]").url,
  )
  rtl.fireEvent.keyDown(dialog, { key: "Escape" })
  await rtl.waitFor(() => expect(document.activeElement).toBe(trigger))
})
