// Choosing the project's folder on another machine: the picker reads the listing the machines really
// send (`/api/projects/folders`), goes into a folder, and takes the repository it finds there.

import { afterAll, afterEach, expect, test } from "bun:test"
import type { ProjectFolder } from "../../src/server/projects-folders.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { FolderPicker, useRemoteFolders } = await import("../../src/ui/board/RemoteFolderPicker.tsx")
const realFetch = globalThis.fetch
afterEach(() => {
  rtl.cleanup()
  globalThis.fetch = realFetch
})
afterAll(() => unmountDom(rtl))

const home: ProjectFolder = {
  path: "/home/ana",
  parent: "/home",
  directories: [{ name: "shop", path: "/home/ana/shop" }],
  truncated: false,
  checkout: null,
  canInitialize: true,
}
const shop: ProjectFolder = {
  ...home,
  path: "/home/ana/shop",
  parent: "/home/ana",
  directories: [{ name: "src", path: "/home/ana/shop/src" }],
  checkout: "/home/ana/shop",
}

function Picker({ save }: { save: (machine: string, folder: string) => Promise<void> }) {
  const folders = useRemoteFolders("web", "gpu-box", save)
  return (
    <>
      <button type="button" onClick={folders.toggle}>
        Choose
      </button>
      {folders.open ? <FolderPicker name="GPU Box" folders={folders} /> : null}
    </>
  )
}

test("a folder on another machine is browsed, opened and used", async () => {
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const at = new URL(String(input), "http://127.0.0.1").searchParams.get("path")
    return Response.json({ ok: true, ...(at === shop.path ? shop : home) })
  }) as typeof fetch
  const saved: string[][] = []
  const view = rtl.render(
    <Picker
      save={async (...choice) => {
        saved.push(choice)
      }}
    />,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Choose" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "shop" }))
  await view.findByText("This folder is a Git repository")
  expect((view.getByRole("textbox") as HTMLInputElement).value).toBe(shop.path)
  rtl.fireEvent.click(view.getByRole("button", { name: "Use this folder" }))
  await rtl.waitFor(() => expect(saved).toEqual([["gpu-box", shop.path]]))
})
