// How a stop page's agent hears of what the person changed and said while they edited it.

import { expect, mock, test } from "bun:test"
import type { EditNote } from "../../src/ui/artifact/edit/edit-notes.ts"
import { editTold } from "../../src/ui/steps/stop/edit-told.ts"

const CHANGE = { under: "Costs", before: "Pay per seat", after: "Pay per request" }
const NOTE: EditNote = {
  ...{ id: "n1", text: "Shorter, please.", files: [], variation: false },
  places: [
    { mark: "element", x: 1, y: 2, width: 3, height: 4, quote: "Costs", boxes: [] } as never,
  ],
}
const FILE = "artifacts/page-verify.html"

test("at a stop that decides, edits and comments are kept as one comment for the decision", async () => {
  const artifactComment = mock(async (..._args: unknown[]) => ({}))
  const reload = mock()
  const tell = editTold({
    ...{ task: "p~t", file: FILE, plan: false, open: true, waits: true },
    ...{ ask: undefined, api: { artifactComment } as never, reload },
  })
  expect((await tell([CHANGE], [NOTE]))?.words).toContain("go back with your decision")
  const [where, file, text] = artifactComment.mock.calls[0] as unknown[]
  expect([where, file]).toEqual([{ scope: "task", id: "p~t" }, FILE])
  expect(text).toContain("Pay per request")
  expect(text).toContain("Shorter, please.")
  expect(reload).toHaveBeenCalledTimes(1)
})

test("nothing changed and nothing said tells nobody", async () => {
  const artifactComment = mock(async () => ({}))
  const tell = editTold({
    ...{ task: "p~t", file: FILE, plan: false, open: true, waits: true },
    ...{ ask: undefined, api: { artifactComment } as never, reload: undefined },
  })
  expect(await tell([])).toBeNull()
  expect(artifactComment).not.toHaveBeenCalled()
})

test("a refused comment is an error, so Edit stays open with everything in it", async () => {
  const api = {
    artifactComment: async () => {
      throw new Error("The server is not there")
    },
  }
  const tell = editTold({
    ...{ task: "p~t", file: FILE, plan: false, open: true, waits: true },
    ...{ ask: undefined, api: api as never, reload: undefined },
  })
  await expect(tell([CHANGE])).rejects.toThrow("The server is not there")
})
