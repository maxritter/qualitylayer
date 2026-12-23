// A project draft's row menu: Rename, Duplicate and Delete with Undo, on the revision read at that moment.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Artifact } from "../../src/core/artifact/format.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { DraftActions } = await import("../../src/ui/artifacts/DraftActions.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const draft = (file = "docs/artifacts/checkout.html"): Artifact => ({
  file,
  name: "checkout",
  scope: "project",
  title: "Checkout",
  purpose: "Pay an invoice",
  changed: null,
  updated: 1,
  sections: [],
  width: null,
  thumb: null,
  comments: 0,
})
const where = { scope: "project", id: "billing" }

function open(file?: string) {
  const artifactMutate = mock(async (_where: unknown, _file: string, change: { action: string }) =>
    change.action === "copy"
      ? { file: "docs/artifacts/checkout-two.html", revision: "2" }
      : { file: "docs/artifacts/checkout.html", revision: "2" },
  )
  const api = {
    artifactMutate,
    artifactSource: mock(async (_where: unknown, at: string) => ({
      ...(at.endsWith("/index.html") ? { folderRevision: "all-files" } : {}),
      revision: `rev:${at}`,
      meta: draft(at),
    })),
    artifactHistory: mock(async () => [{ id: "newest" }, { id: "older" }]),
  }
  const reload = mock(() => {})
  const view = rtl.render(
    <DraftActions
      api={api as never}
      artifact={draft(file)}
      owner="billing"
      reload={reload}
      go={() => {}}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Actions for Checkout" }))
  return { view, artifactMutate, reload, api }
}
const item = (view: ReturnType<typeof open>["view"], name: string) =>
  view.findByRole("menuitem", { name })

test("Rename changes the draft's title and purpose, not its file", async () => {
  const { view, artifactMutate, reload, api } = open()
  rtl.fireEvent.click(await item(view, "Rename…"))
  rtl.fireEvent.change(await view.findByLabelText("Name"), { target: { value: "Pay" } })
  api.artifactSource.mockResolvedValue({ revision: "another-window", meta: draft() })
  rtl.fireEvent.click(view.getByRole("button", { name: "Rename" }))
  await rtl.waitFor(() => expect(reload).toHaveBeenCalled())
  expect(artifactMutate.mock.calls).toEqual([
    [
      where,
      "docs/artifacts/checkout.html",
      {
        action: "metadata",
        expected: "rev:docs/artifacts/checkout.html",
        title: "Pay",
        purpose: "Pay an invoice",
      },
    ],
  ] as never)
})

test("Duplicate copies under a file name made from the title, and gives the copy that title", async () => {
  const { view, artifactMutate, reload } = open()
  rtl.fireEvent.click(await item(view, "Duplicate…"))
  rtl.fireEvent.change(await view.findByLabelText("Name"), { target: { value: "Checkout two" } })
  rtl.fireEvent.click(view.getByRole("button", { name: "Duplicate" }))
  await rtl.waitFor(() => expect(reload).toHaveBeenCalled())
  expect(artifactMutate.mock.calls.map(([, at, change]) => [at, change])).toEqual([
    [
      "docs/artifacts/checkout.html",
      { action: "copy", expected: "rev:docs/artifacts/checkout.html", name: "checkout-two" },
    ],
    [
      "docs/artifacts/checkout-two.html",
      {
        action: "metadata",
        expected: "2",
        title: "Checkout two",
        purpose: "Pay an invoice",
      },
    ],
  ] as never)
})

test("Delete asks first and removes the revision it read", async () => {
  const { view, artifactMutate, reload } = open()
  rtl.fireEvent.click(await item(view, "Delete…"))
  expect(artifactMutate).not.toHaveBeenCalled()
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete" }))
  await rtl.waitFor(() => expect(reload).toHaveBeenCalled())
  expect(artifactMutate.mock.calls[0]?.[2]).toEqual({
    action: "deleteDraft",
    expected: "rev:docs/artifacts/checkout.html",
  } as never)
})

test("a draft of several pages offers only what works on all of them", async () => {
  const { view } = open("docs/artifacts/checkout/index.html")
  await item(view, "Rename…")
  expect(view.getAllByRole("menuitem").map((e) => e.textContent)).toEqual([
    "Rename…",
    "Duplicate…",
    "Delete…",
  ])
})

test("a draft conflict keeps my text until I ask for the new version", async () => {
  const { view, api, artifactMutate } = open()
  rtl.fireEvent.click(await item(view, "Rename…"))
  const title = await view.findByLabelText("Name")
  rtl.fireEvent.change(title, { target: { value: "Mine" } })
  artifactMutate.mockRejectedValueOnce(new Error("The artifact changed since it was read"))
  api.artifactSource.mockResolvedValue({
    revision: "new",
    meta: { ...draft(), purpose: "Their edit" },
  })
  rtl.fireEvent.click(view.getByRole("button", { name: "Rename" }))
  await view.findByText(/The artifact changed/)
  expect((title as HTMLInputElement).value).toBe("Mine")
  rtl.fireEvent.click(view.getByRole("button", { name: "Discard edits and reload" }))
  await view.findByDisplayValue("Their edit")
  expect(view.queryByDisplayValue("Mine")).toBeNull()
})

test("a folder deletion confirms every file and submits the folder revision", async () => {
  const { view, artifactMutate } = open("docs/artifacts/checkout/index.html")
  rtl.fireEvent.click(await item(view, "Delete…"))
  const dialog = await view.findByRole("dialog")
  expect(dialog.textContent).toContain("Recently deleted")
  rtl.fireEvent.click(rtl.within(dialog).getByRole("button", { name: "Delete" }))
  await rtl.waitFor(() =>
    expect(artifactMutate).toHaveBeenCalledWith(where, "docs/artifacts/checkout/index.html", {
      action: "deleteDraft",
      expected: "all-files",
    }),
  )
})

test("reading after a conflict dismisses the stale deletion", async () => {
  const { view, artifactMutate, reload } = open("docs/artifacts/checkout/index.html")
  artifactMutate.mockRejectedValueOnce(new Error("This draft changed."))
  rtl.fireEvent.click(await item(view, "Delete…"))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Read it again" }))
  expect(reload).toHaveBeenCalled()
  expect(view.queryByRole("dialog")).toBeNull()
})
