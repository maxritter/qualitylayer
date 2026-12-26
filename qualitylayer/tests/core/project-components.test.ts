import { describe, expect, test } from "bun:test"
import { coreCatalogMap } from "../../src/core/design/catalog.ts"
import { checkDesignModel } from "../../src/core/design/checks.ts"
import { exportDesignInertHtml } from "../../src/core/design/export-html.ts"
import { applyDesignOps } from "../../src/core/design/ops.ts"
import {
  insertProjectComponent,
  inspectProjectComponent,
  resolveProjectScreen,
} from "../../src/core/design/project-components.ts"
import type { DesignModel } from "../../src/core/design/schema.ts"

const model: DesignModel = {
  components: {
    text: {
      id: "text",
      name: "Text",
      shadcn: "Text",
      props: { text: { type: "string", default: "Default" } },
    },
    area: { id: "area", name: "Area", shadcn: "Area", props: {} },
    booking: {
      id: "booking",
      name: "Booking for",
      shadcn: "composite",
      props: { name: { type: "string", default: "Anna" } },
      variants: ["default", "compact"],
      body: { id: "body", componentId: "text", props: { text: "Booking for {{props.name}}" } },
    },
  },
  screens: {
    master: {
      id: "master",
      name: "Master",
      master: true,
      root: {
        id: "master-root",
        kind: "stack",
        children: [
          { id: "booking-use", componentId: "booking", goesTo: { screenId: "screen" } },
          { id: "area-use", componentId: "area" },
        ],
      },
    },
    screen: {
      id: "screen",
      name: "Screen",
      masterId: "master",
      overrides: { "booking-use": { name: "Emil" } },
      root: { id: "screen-root", componentId: "text" },
      variants: [
        { id: "alternate", name: "Alternate", root: { id: "other", componentId: "text" } },
      ],
    },
  },
  flows: {},
  tokens: {},
  fixtures: {},
} as DesignModel

describe("project component resolution", () => {
  test("resolves master overrides, nested bindings and inherited destinations", () => {
    const source = model.screens.screen
    if (!source) throw new Error("Missing screen fixture")
    const screen = resolveProjectScreen(model, source, "alternate")
    const booking = screen.root.children[0]
    if (!booking) throw new Error("Missing component instance")
    expect(booking.body?.props.text).toBe("Booking for Emil")
    expect(booking.body?.link).toEqual({ screenId: "screen" })
    expect(booking.body?.instancePath).toEqual(["master-root", "booking-use", "body"])
    expect(screen.root.children[1]?.children[0]?.node.id).toBe("other")
    expect(model.components.booking?.props.name?.default).toBe("Anna")
  })

  test("counts direct, nested and master uses with the displayed variant", () => {
    const uses = inspectProjectComponent(model, "text").uses
    expect(uses.map(({ screenId, variantId, origin }) => [screenId, variantId, origin])).toEqual([
      ["master", undefined, "nested"],
      ["screen", undefined, "master"],
      ["screen", undefined, "direct"],
      ["screen", "alternate", "master"],
      ["screen", "alternate", "direct"],
    ])
    expect(inspectProjectComponent(model, "booking").dependencies.map(({ id }) => id)).toEqual([
      "text",
    ])
  })

  test("inserts a variant reference and preserves only explicit overrides", () => {
    expect(
      insertProjectComponent(model, "booking", "new", {
        variant: "compact",
        props: { name: "Emil" },
      }),
    ).toEqual({
      id: "new",
      componentId: "booking",
      props: { name: "Emil", variant: "compact" },
    })
  })

  test("reports unsupported definitions and rejects cycles and dangling instances", () => {
    const broken = structuredClone(model)
    const booking = broken.components.booking
    if (!booking) throw new Error("Missing booking fixture")
    broken.components.future = { id: "future", name: "Future", shadcn: "FutureWidget", props: {} }
    expect(inspectProjectComponent(broken, "future").status).toBe("unsupported")
    expect(insertProjectComponent(broken, "future", "new")).toBeNull()
    booking.body = { id: "loop", componentId: "booking" }
    expect(inspectProjectComponent(broken, "booking").status).toBe("invalid")
    booking.body = { id: "dangling", componentId: "missing" }
    expect(inspectProjectComponent(broken, "booking").status).toBe("invalid")
  })

  test("a custom component saved with no drawing is a broken definition, not a crash", () => {
    const broken = structuredClone(model)
    const drawn = { id: "drawn", name: "Drawn", shadcn: "custom", props: {}, drawing: null }
    broken.components.drawn = drawn as unknown as DesignModel["components"][string]
    const only = { id: "only", name: "Only", root: { id: "use", componentId: "drawn" } }
    broken.screens = { only } as DesignModel["screens"]
    expect(inspectProjectComponent(broken, "drawn").status).toBe("invalid")
    const screen = broken.screens.only
    if (!screen) throw new Error("Missing screen fixture")
    expect(resolveProjectScreen(broken, screen).root.status).toBe("invalid")
    expect(checkDesignModel(broken).findings).toHaveLength(1)
  })
})

test("undo removes imported definitions only after removing their uses, and restores absent tokens", () => {
  const instance = insertProjectComponent(model, "booking", "new", {
    variant: "compact",
    props: { name: "Emil" },
  })
  expect(instance?.props).toEqual({ name: "Emil", variant: "compact" })
  const before = structuredClone(model)
  delete before.components.booking
  delete before.screens.master
  delete before.screens.screen
  const definition = model.components.booking
  if (!definition || !instance) throw new Error("Missing component fixture")
  const added = applyDesignOps(before, [
    { op: "addComponent", component: definition },
    { op: "addScreen", screen: { id: "preview", name: "Preview", root: instance } },
    { op: "setTokens", tokens: { radius: 24 } },
  ])
  if (!added.ok) throw new Error(added.error.message)
  expect(applyDesignOps(added.data, [{ op: "deleteComponent", id: "booking" }]).ok).toBe(false)
  const undone = applyDesignOps(added.data, [
    { op: "deleteScreen", id: "preview" },
    { op: "deleteComponent", id: "booking" },
    { op: "setTokens", tokens: {}, replace: true },
  ])
  expect(undone).toEqual({ ok: true, data: before })
})

test("exports the selected screen, its inherited master, and disabled controls as inert HTML", () => {
  const snapshot = structuredClone(model)
  snapshot.components.input = {
    id: "input",
    name: "Input",
    shadcn: "Input",
    props: {
      label: { type: "string", default: "Patient name" },
      value: { type: "string", default: "Emil" },
    },
    states: ["default", "disabled"],
  }
  const screen = snapshot.screens.screen
  if (!screen) throw new Error("Missing screen fixture")
  screen.variants = [
    {
      id: "locked",
      name: "Locked",
      root: { id: "input", componentId: "input", state: "disabled" },
    },
  ]
  const html = exportDesignInertHtml("Booked together", snapshot, {
    screenId: "screen",
    variantId: "locked",
    fidelity: "medium",
  })
  expect(html).toContain("Booking for Emil")
  expect(html).toContain('data-fidelity="medium"')
  expect(html).toContain('data-state="disabled"')
  expect(html).toContain("Patient name")
  expect(html).toMatch(/<input[^>]+disabled/)
  expect(html).toContain("Locked")
  expect(html).toContain("<main inert")
  expect(html).toContain(".ql-pc-table-scroll")
  expect(html).not.toContain("[object Object]")
  expect(html).not.toMatch(/<script\b|\son[a-z]+=|href="https?:/i)
})

test("starter composites render from their original definitions and Checks notices a broken master", () => {
  const starter: DesignModel = {
    ...model,
    components: coreCatalogMap(),
    screens: {
      master: {
        id: "master",
        name: "Booking frame",
        master: true,
        root: {
          id: "frame",
          kind: "stack",
          children: [
            { id: "header", componentId: "cmp_app_header", props: { title: "Family booking" } },
            { id: "area", componentId: "cmp_area" },
          ],
        },
      },
      screen: {
        id: "screen",
        name: "Review",
        masterId: "master",
        root: {
          id: "content",
          kind: "stack",
          children: [
            {
              id: "title",
              componentId: "cmp_page_header",
              props: { title: "Review visit", subtitle: "Tomorrow" },
            },
            {
              id: "empty",
              componentId: "cmp_empty_state",
              props: { description: "No appointments" },
            },
            {
              id: "row",
              componentId: "cmp_list_row",
              props: { meta: "Check-up", trailing: "09:00" },
            },
            {
              id: "summary",
              componentId: "cmp_summary_panel",
              props: { total: "€34", action: "Book visit" },
            },
          ],
        },
      },
    },
  }
  const html = exportDesignInertHtml("Visits", starter)
  expect(html).not.toContain("broken definition")
  for (const copy of [
    "Family booking",
    "Review visit",
    "Tomorrow",
    "No appointments",
    "Check-up",
    "09:00",
    "€34",
    "Book visit",
  ])
    expect(html).toContain(copy)
  expect(checkDesignModel(starter).ok).toBe(true)
  delete starter.components.cmp_app_header
  expect(
    checkDesignModel(starter).findings.some(
      (f) => f.screenId === "screen" && f.nodeId === "header",
    ),
  ).toBe(true)
})
