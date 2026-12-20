// The frame's bridge, run on its own against a stub page: a click on a link to another page of the
// same folder artifact is stopped and told to the App; every other link is left as it is.

import { describe, expect, test } from "bun:test"
import { runInNewContext } from "node:vm"
import { BRIDGE } from "../../src/server/artifact-bridge.ts"

type Listener = (event: Record<string, unknown>) => void

function frame(sections: unknown[] = [], extra: Record<string, unknown> = {}) {
  const listeners = new Map<string, { handler: Listener; capture: boolean }[]>()
  const messages: unknown[] = []
  const targets = new Map<string, { left: number; top: number }>()
  const focused: string[] = []
  const parent = { postMessage: (data: unknown) => messages.push(data) }
  runInNewContext(BRIDGE, {
    parent,
    document: {
      createElement: () => ({ remove() {} }),
      readyState: "loading",
      querySelectorAll: () => sections,
      getElementById: (id: string) => {
        const rect = targets.get(id)
        return rect ? { getBoundingClientRect: () => rect, focus: () => focused.push(id) } : null
      },
      head: { appendChild() {} },
      documentElement: {
        scrollWidth: 1024,
        scrollHeight: 900,
        getBoundingClientRect: () => ({ left: 0, top: 0, width: 1024, height: 900 }),
      },
      elementFromPoint: () => null,
      addEventListener() {},
      activeElement: null,
      querySelector: () => null,
    },
    getSelection: () => null,
    addEventListener: (name: string, handler: Listener, options?: unknown) => {
      const list = listeners.get(name) ?? []
      const capture =
        options === true ||
        (typeof options === "object" && options !== null && "capture" in options)
      list.push({ handler, capture })
      listeners.set(name, list)
    },
    setTimeout() {},
    scrollX: 0,
    scrollY: 0,
    innerWidth: 1024,
    innerHeight: 900,
    ...extra,
  })
  /** Dispatch a click through the capture listeners, then the bubble ones, as the browser does. */
  const trigger = (name: string, href: string | null, extra: Record<string, unknown> = {}) => {
    const state = { prevented: false, stopped: false }
    const link =
      href === null
        ? null
        : {
            target: extra.linkTarget ?? "",
            getAttribute: (name: string) => (name === "href" ? href : null),
          }
    const event: Record<string, unknown> = {
      type: name,
      isPrimary: true,
      button: 0,
      target: { closest: (selector: string) => (selector === "a[href]" ? link : null) },
      defaultPrevented: false,
      preventDefault: () => {
        state.prevented = true
        event.defaultPrevented = true
      },
      stopPropagation: () => {
        state.stopped = true
      },
      stopImmediatePropagation: () => {
        state.stopped = true
      },
      cancelable: true,
      pageX: 10,
      pageY: 20,
      ...extra,
    }
    const all = listeners.get(name) ?? []
    for (const { handler } of all.filter((l) => l.capture)) if (!state.stopped) handler(event)
    if (!state.stopped) for (const { handler } of all.filter((l) => !l.capture)) handler(event)
    return state
  }
  const mode = (armed: boolean) => {
    for (const { handler } of listeners.get("message") ?? [])
      handler({ source: parent, data: { type: "ql:artifact", kind: "mode", mark: true, armed } })
  }
  const click = (href: string | null, extra: Record<string, unknown> = {}) =>
    trigger("click", href, extra)
  const fire = (name: string, extra: Record<string, unknown> = {}) => trigger(name, null, extra)
  return { click, fire, mode, messages, targets, focused }
}

describe("a section's focus area", () => {
  const rect = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  })
  const section = (marked: ReturnType<typeof rect>[]) => ({
    id: "menu",
    getAttribute: () => "Menu open",
    getBoundingClientRect: () => rect(40, 100, 1400, 900),
    querySelectorAll: (selector: string) =>
      selector === "[data-ql-focus]" ? marked.map((r) => ({ getBoundingClientRect: () => r })) : [],
  })
  const layout = (sections: unknown[]) => {
    const f = frame(sections)
    f.mode(false)
    return (
      f.messages.find((message) => (message as { kind?: string }).kind === "layout") as {
        sections: unknown[]
      }
    ).sections
  }

  test("is the box around the marked elements inside it, in page pixels", () => {
    const [part] = layout([section([rect(900, 300, 200, 40), rect(880, 340, 350, 190)])]) as {
      focus?: unknown
    }[]
    expect(part?.focus).toEqual({ top: 300, left: 880, width: 350, height: 230 })
  })

  test("is left out when nothing inside the section is marked", () => {
    const [part] = layout([section([])]) as { focus?: unknown; ink?: unknown }[]
    expect(part).toMatchObject({ id: "menu", width: 1400, height: 900 })
    expect(part?.focus).toBeUndefined()
    // A stub page without children has no drawing to measure: the part keeps its box.
    expect(part?.ink).toBeUndefined()
  })
})

describe("what a section draws side to side", () => {
  const rect = (left: number, top: number, width: number, height: number) => ({
    left,
    top,
    width,
    height,
    right: left + width,
    bottom: top + height,
  })
  const plain = {
    visibility: "visible",
    borderLeftWidth: "0px",
    borderRightWidth: "0px",
    backgroundColor: "rgba(0, 0, 0, 0)",
    boxShadow: "none",
  }
  const boxed = { ...plain, borderLeftWidth: "1px", borderRightWidth: "1px" }
  type Node = {
    tagName: string
    box: ReturnType<typeof rect>
    css: typeof plain
    children?: Node[]
  }
  const element = (node: Node): unknown => ({
    tagName: node.tagName,
    css: node.css,
    getBoundingClientRect: () => node.box,
    children: (node.children ?? []).map(element),
    childNodes: [],
  })
  const measure = (children: Node[]) => {
    const section = {
      id: "folded",
      getAttribute: () => "Folded in",
      getBoundingClientRect: () => rect(0, 100, 1200, 400),
      querySelectorAll: () => [],
      children: children.map(element),
    }
    const f = frame([section], {
      getComputedStyle: (el: { css: typeof plain }) => el.css,
    })
    f.mode(false)
    const message = f.messages.find((m) => (m as { kind?: string }).kind === "layout") as {
      sections: { ink?: unknown }[]
    }
    return message.sections[0]?.ink
  }

  test("is the span of its boxes and pictures, narrower than a section box that runs to the edge", () => {
    // A full-width wrapper with nothing drawn on it, holding an 820-wide bordered card.
    const ink = measure([
      {
        tagName: "DIV",
        box: rect(0, 100, 1200, 400),
        css: plain,
        children: [{ tagName: "DIV", box: rect(20, 140, 800, 300), css: boxed }],
      },
    ])
    expect(ink).toEqual({ left: 20, width: 800 })
  })

  test("is left out when the drawing spans the whole section", () => {
    expect(measure([{ tagName: "IMG", box: rect(0, 100, 1200, 300), css: plain }])).toBeUndefined()
  })
})

describe("a link to another page of the artifact", () => {
  test("is stopped and posted as the page's file name", () => {
    const f = frame()
    const result = f.click("settings.html")
    expect(result.prevented).toBe(true)
    expect(f.messages).toEqual([{ type: "ql:artifact", kind: "page", page: "settings.html" }])
  })

  test("keeps its exact section while normalizing the page name and ignoring legacy query text", () => {
    const f = frame()
    f.click("./Page_2.v1.html?tab=a#top")
    expect(f.messages).toEqual([
      { type: "ql:artifact", kind: "page", page: "Page_2.v1.html", section: "top" },
    ])
  })

  test("every other link is left to the page, and nothing is posted", () => {
    const f = frame()
    for (const href of [
      "https://example.com/a.html",
      "//example.com/a.html",
      "/a.html",
      "mailto:a@b.c",
      "javascript:void(0)",
      "sub/a.html",
      "../a.html",
      "a.txt",
      "a.html.js",
      ".hidden.html",
      "",
    ]) {
      const result = f.click(href)
      expect(result.prevented, href).toBe(false)
    }
    expect(f.messages).toEqual([])
    expect(f.click(null).prevented).toBe(false)
  })

  test("a fragment stays in the current artifact and reports its actual section coordinates", () => {
    const f = frame()
    f.targets.set("final control", { left: 2200, top: 5700 })
    expect(f.click("#final%20control").prevented).toBe(true)
    expect(f.messages).toEqual([{ type: "ql:artifact", kind: "anchor", x: 2200, y: 5700 }])
    expect(f.focused).toEqual(["final control"])
  })

  test("missing and malformed fragments never navigate the frame to its parent App URL", () => {
    const f = frame()
    for (const href of ["#missing", "#%invalid"]) expect(f.click(href).prevented).toBe(true)
    expect(f.messages).toEqual([])
    expect(f.click("#").prevented).toBe(true)
    expect(f.messages).toEqual([{ type: "ql:artifact", kind: "anchor", x: 0, y: 0 }])
  })

  test("a new-tab link, a modified or secondary click and an already handled one are left alone", () => {
    const f = frame()
    expect(f.click("a.html", { linkTarget: "_blank" }).prevented).toBe(false)
    expect(f.click("a.html", { metaKey: true }).prevented).toBe(false)
    expect(f.click("a.html", { ctrlKey: true }).prevented).toBe(false)
    expect(f.click("a.html", { button: 1 }).prevented).toBe(false)
    expect(f.click("a.html", { defaultPrevented: true }).prevented).toBe(false)
    expect(f.messages).toEqual([])
  })

  test("with Feedback armed the page hears no click, not even a link; disarmed, it works again", () => {
    const f = frame()
    f.mode(true)
    expect(f.messages).toContainEqual({
      type: "ql:artifact",
      kind: "layout",
      size: { width: 1024, height: 900 },
      sections: [],
    })
    expect(f.click("settings.html")).toEqual({ prevented: true, stopped: true })
    expect(
      f.messages.filter((message) => {
        const said = message as { type?: string; kind?: string }
        // The page's layout and the picture of its parts it reports once are not marks.
        return said.type === "ql:artifact" && said.kind !== "layout" && said.kind !== "snapshot"
      }),
    ).toEqual([])
    f.messages.length = 0
    f.mode(false)
    expect(f.click("settings.html").stopped).toBe(false)
    expect(f.messages).toEqual([{ type: "ql:artifact", kind: "page", page: "settings.html" }])
  })

  test("marks are offered, not armed: a plain click is never a mark", () => {
    const f = frame()
    f.mode(false)
    f.messages.length = 0
    f.click(null)
    expect(f.messages).toEqual([])
  })

  test("one marked pointer sequence consumes its trailing click and the next click works immediately", () => {
    const f = frame()
    f.mode(true)
    f.fire("pointerdown", { clientX: 10, clientY: 20, pointerType: "mouse" })
    f.fire("pointerup", { clientX: 10, clientY: 20, pointerType: "mouse" })
    expect(f.click(null).stopped).toBe(true)
    expect(f.fire("pointerdown", { pointerType: "mouse" }).stopped).toBe(false)
    f.fire("pointerup", { pointerType: "mouse" })
    expect(f.click(null).stopped).toBe(false)
  })

  test("repeated armed mode does not discard a gesture already in progress", () => {
    const f = frame()
    f.mode(true)
    f.fire("pointerdown", { clientX: 10, clientY: 20, pointerType: "mouse" })
    f.mode(true)
    f.messages.length = 0
    f.fire("pointerup", { clientX: 10, clientY: 20, pointerType: "mouse" })
    expect(f.messages).toContainEqual({
      type: "ql:artifact",
      kind: "mark",
      mark: "spot",
      x: 10,
      y: 20,
      quote: "",
      boxes: [],
      section: undefined,
    })
  })

  test("a keyboard mark consumes its matching keyup without taking the next key", () => {
    const f = frame()
    f.mode(true)
    expect(f.fire("keydown", { key: "Enter" }).stopped).toBe(true)
    expect(f.fire("keyup", { key: "Enter" }).stopped).toBe(true)
    expect(f.fire("keydown", { key: "Enter" }).stopped).toBe(false)
  })

  test("a new key press works if opening feedback moved the old key release into the host", () => {
    const f = frame()
    f.mode(true)
    f.fire("keydown", { key: "Enter" })
    expect(f.fire("keydown", { key: "Enter", repeat: false }).stopped).toBe(false)
  })
})

test("withoutBridge undoes withBridge exactly, so Undo writes back only the author's page", async () => {
  const { withBridge, withoutBridge } = await import("../../src/server/artifact-bridge.ts")
  for (const page of [
    "<!doctype html><html><head><title>A</title></head><body><p>A</p></body></html>",
    "<html><body>no head</body></html>",
    "<p>a fragment</p>",
    "<!DOCTYPE html>\n<html lang='en'><HEAD data-x='1'><meta charset='utf-8'></HEAD><body></body></html>",
  ])
    expect(withoutBridge(withBridge(page))).toBe(page)
})
