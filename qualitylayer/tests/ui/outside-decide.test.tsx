// Per-item answers of a task whose agent asks in its own window: the decision and its options show,
// nothing acts, and one quiet line says where it is decided. A task that asks in the App keeps its
// buttons, and so does one whose agent is gone.

import { afterAll, afterEach, expect, mock, test } from "bun:test"
import type { Item } from "../../src/core/items.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl = await mountDom()
const { StepItem } = await import("../../src/ui/steps/StepItem.tsx")

afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const item = {
  id: "verify:found:1",
  step: "verify",
  family: "fix",
  kind: "found",
  kindLabel: "Found while checking",
  what: "The retry path never logs",
  answers: { options: ["accept", "fix"] },
  blocking: false,
  state: "open",
  digest: "d1",
} as Item

const stepProps = (answers: "app" | "terminal") =>
  ({
    task: detail({ id: `item-${answers}`, answers, stage: "verify", verifyMode: "yours" }),
    api: {},
    theme: "light",
    live: { answer: mock(), loadArtifact: async () => "", loadEvidence: async () => ({}) },
    reload: mock(),
  }) as unknown as TaskSurfaceProps

test("a step item the agent asks about is read in the App, and answered there", () => {
  const view = rtl.render(<StepItem item={item} props={stepProps("terminal")} />)
  expect(view.getByRole("heading", { name: /The retry path never logs/ })).toBeTruthy()
  expect(view.getByTestId("decide-outside").textContent).toContain("Decide in your own agent")
  expect(view.queryAllByRole("button")).toHaveLength(0)
})

test("a step item of a task that runs in the App keeps its buttons", () => {
  const view = rtl.render(<StepItem item={item} props={stepProps("app")} />)
  expect(view.queryByTestId("decide-outside")).toBeNull()
  expect(view.getAllByRole("button").length).toBeGreaterThan(1)
})
