import { afterAll, afterEach, expect, test } from "bun:test"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { StepWork } = await import("../../src/ui/steps/StepWork.tsx")
const { setDocumentFullSize } = await import("../../src/ui/docs/mode.ts")
const { api } = await import("../../src/ui/api.ts")
afterEach(() => {
  rtl.cleanup()
  setDocumentFullSize(false)
})
afterAll(() => unmountDom(rtl))

test("a task's 03-verify.md in the Reader is the file alone: no proof list above its title", async () => {
  const file = "03-verify.md"
  const { demoTask } = await import("../../src/ui/demo/task/index.ts")
  const task = demoTask("verify")
  expect(task.files.find((f) => f.name === file)?.role).toBe("verify")
  const props = {
    task,
    api,
    view: file,
    live: { loadRecord: async () => "", loadEvidence: async () => ({}) },
    onOpenDoc: () => {},
  } as unknown as TaskSurfaceProps
  const view = rtl.render(
    <StepWork {...props}>
      <article>The whole {file}</article>
    </StepWork>,
  )
  // The Reader draws the file's own proof where it stands; nothing is drawn above the file.
  expect(view.container.textContent).toBe(`The whole ${file}`)
})
