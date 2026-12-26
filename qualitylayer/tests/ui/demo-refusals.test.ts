import { expect, test } from "bun:test"
import { createDemoBoard } from "../../src/ui/demo/board.ts"
import { demoAnswers } from "../../src/ui/demo/fetch.ts"

const BASE = "https://example.invalid"
const FIXED = "Open a project to use this action."
const board = createDemoBoard({ tasks: () => [], location: () => undefined, start: () => "task" })

async function refused(path: string, init?: RequestInit, demo = board) {
  const answer = await demoAnswers("", demo, { base: BASE })(`${BASE}${path}`, init)
  if (!answer) throw new Error("The demo left the request alone")
  return { status: answer.status, ...(await answer.json()).error }
}
const post = (body: object) => ({ method: "POST", body: JSON.stringify(body) })
const CANVAS = "/api/tasks/queue/artifacts/artifacts%2Fqueue-sketch.html/canvas"

test("the demo's own refusals keep their words", async () => {
  expect(await refused(CANVAS, post({ kind: "undoLast", expected: "0" }))).toMatchObject({
    status: 400,
    message: "There are no more changes in that direction.",
  })
  expect(await refused("/api/projects/pay/board", post({ op: "capture", text: " " }))).toEqual({
    status: 400,
    message: "Provide feedback or a note.",
  })
  expect(await refused("/api/factories/get?factoryId=none")).toMatchObject({
    status: 404,
    code: "not_found",
  })
})

test("an unexpected error is answered with the fixed sentence, never its own text", async () => {
  // The canvas core throws a plain error for an operation it does not know.
  expect((await refused(CANVAS, post({ kind: "unknown", expected: "0" }))).message).toBe(FIXED)
  const broken: typeof board = {
    ...board,
    write: () => {
      throw new TypeError("internal detail")
    },
  }
  expect((await refused("/api/projects/pay/board", post({ op: "pause" }), broken)).message).toBe(
    FIXED,
  )
})
