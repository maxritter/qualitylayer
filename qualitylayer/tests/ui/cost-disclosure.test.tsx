import { afterAll, afterEach, expect, mock, test } from "bun:test"
import { DEFAULT_CONFIG } from "../../src/core/config-values.ts"
import type { TaskCost } from "../../src/core/cost/labels.ts"
import type { TaskSurfaceProps } from "../../src/ui/interaction/props.ts"
import { mountDom, type Rtl, unmountDom } from "../helpers/dom.ts"
import { detail } from "../helpers/uiFixtures.ts"

const rtl: Rtl = await mountDom()
const { TaskActions } = await import("../../src/ui/shell/TaskActions.tsx")
const { Settings } = await import("../../src/ui/Settings.tsx")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

test("task dollars are disclosed on request and remain absent after the panel closes", async () => {
  const data: TaskCost = {
    steps: [
      {
        step: "plan",
        ms: 60000,
        session: {
          model: "claude-opus-5-5",
          modelLabel: "Opus 5.5",
          all: 1500,
          usd: 4.32,
          tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
        },
        all: 1500,
        usd: 4.32,
        tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
      },
    ],
    helpers: [],
    checks: null,
    missing: 0,
    note: "Estimated at list price",
    total: {
      ms: 60000,
      all: 1500,
      usd: 4.32,
      tokens: { input: 1000, output: 500, cacheRead: 0, cacheWrite5m: 0, cacheWrite1h: 0 },
      unpriced: [{ model: "unpriced-model", tokens: 250 }],
    },
  }
  const read = mock(async () => data)
  const props = {
    task: detail(),
    api: { cost: read },
    version: 0,
    onCopy: () => {},
    reload: () => {},
  } as unknown as TaskSurfaceProps
  const view = rtl.render(<TaskActions {...props} />)
  await rtl.act(async () => {})
  expect(read).toHaveBeenCalledTimes(0)
  expect(view.container.textContent).not.toContain("$")
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: /^What it cost/ }))
  const headline = await rtl.screen.findByTestId("cost-headline")
  expect(read).toHaveBeenCalledTimes(1)
  expect(headline.textContent).toContain("$4.32")
  expect(headline.textContent).not.toMatch(/not priced|tokens|\+/)
  const plan = rtl.screen.getByRole("button", { name: /^Plan/ })
  expect(plan.getAttribute("aria-expanded")).toBe("false")
  rtl.fireEvent.click(plan)
  expect(plan.getAttribute("aria-expanded")).toBe("true")
  const dialog = rtl.screen.getByRole("dialog")
  rtl.fireEvent.keyDown(dialog, { key: "Escape" })
  await rtl.waitFor(() => expect(rtl.screen.queryByRole("dialog") === null).toBe(true))
  expect(view.container.textContent).not.toContain("$")
  rtl.fireEvent.click(view.getByRole("button", { name: "More" }))
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: /^What it cost/ }))
  await rtl.screen.findByTestId("cost-headline")
  expect(rtl.screen.getByRole("button", { name: /^Plan/ }).getAttribute("aria-expanded")).toBe(
    "false",
  )
})

test("Settings notification permission shows failure, preserves the setting and retries successfully", async () => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "Notification")
  let attempts = 0
  const request = mock(async () => {
    if (++attempts === 1) throw new Error("Permission prompt was unavailable")
    return "granted" as NotificationPermission
  })
  Object.defineProperty(globalThis, "Notification", {
    configurable: true,
    value: Object.assign(function Notification() {}, {
      permission: "default",
      requestPermission: request,
    }),
  })
  try {
    const change = mock(() => {})
    const view = rtl.render(
      <Settings
        config={DEFAULT_CONFIG}
        identity={null}
        tab="notifications"
        onChange={change}
        subagents={[]}
        inApp={false}
      />,
    )
    rtl.fireEvent.click(view.getByRole("button", { name: "Allow them in this browser" }))
    expect((await view.findByRole("alert")).textContent).toContain(
      "Permission prompt was unavailable",
    )
    expect(
      view.getByRole("switch", { name: "Browser notifications" }).getAttribute("aria-checked"),
    ).toBe("true")
    expect(change).toHaveBeenCalledTimes(0)
    rtl.fireEvent.click(view.getByRole("button", { name: "Allow them in this browser" }))
    await view.findByText("Allowed in this browser.")
    expect(request).toHaveBeenCalledTimes(2)
    expect(view.queryByRole("button", { name: "Allow them in this browser" })).toBeNull()
  } finally {
    if (original) Object.defineProperty(globalThis, "Notification", original)
    else Reflect.deleteProperty(globalThis, "Notification")
  }
})
