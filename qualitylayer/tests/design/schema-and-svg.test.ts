import { describe, expect, test } from "bun:test"
import { type DesignModel, isSafeId } from "../../src/core/design/schema.ts"
import { validateWireframeSvg } from "../../src/core/design/svg-sanitize.ts"
import { validateDesignModel } from "../../src/core/design/validate-model.ts"
import {
  formatPrinciplesMarkdown,
  parseDesignRulesMarkdown,
  parsePrinciplesMarkdown,
  parseProductJson,
} from "../../src/core/product/schema.ts"

describe("Design & Product schemas + SVG allowlist sanitizer", () => {
  test("isSafeId enforces filename-safe boundary and rejects traversal", () => {
    expect(isSafeId("scr_01M7WV8PSWBZHX5AYRCRE0B4ZN")).toBe(true)
    expect(isSafeId("stays-app_1")).toBe(true)
    for (const bad of [
      "",
      "../evil",
      "a/b",
      "a\\b",
      "foo.json",
      "has space",
      "a".repeat(65),
      null,
    ]) {
      expect(isSafeId(bad)).toBe(false)
    }
  })

  test("validateWireframeSvg accepts clean wireframe SVGs (including xmlns) and blocks active XSS payloads", () => {
    const good = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 120"><rect x="4" y="4" width="312" height="112" rx="8" fill="none" stroke="currentColor" class="subtle"/><text x="16" y="32" font-size="14" fill="currentColor">May 2026</text></svg>`
    const goodRes = validateWireframeSvg(good)
    expect(goodRes.ok).toBe(true)
    if (goodRes.ok) expect(goodRes.svg).toContain('xmlns="http://www.w3.org/2000/svg"')

    const attacks = [
      `<svg viewBox="0 0 100 100"><script>alert(1)</script></svg>`,
      `<svg viewBox="0 0 100 100"><foreignObject width="100" height="100"><div>hi</div></foreignObject></svg>`,
      `<svg viewBox="0 0 100 100"><rect width="10" height="10" onload="alert(1)"/></svg>`,
      `<svg viewBox="0 0 10 10" onload=alert(1)></svg>`,
      `<svg viewBox="0 0 10 10" aria-label=">" onload="alert(1)"></svg>`,
      `<svg viewBox="0 0 100 100"><style>body{background:red}</style></svg>`,
      `<svg viewBox="0 0 100 100"><image href="https://evil.test/x.png"/></svg>`,
      `<svg viewBox="0 0 100 100"><rect fill="url(https://evil.test/a)" width="10" height="10"/></svg>`,
      `<svg><rect width="10" height="10"/></svg>`,
    ]
    for (const payload of attacks) {
      expect(validateWireframeSvg(payload).ok).toBe(false)
    }
  })

  test("validateDesignModel detects cyclic masterId, dangling screenId, and bad SVG", () => {
    const badModel: DesignModel = {
      tokens: { radius: 8, spacing: 4 },
      fixtures: {},
      components: {
        bad_cmp: {
          id: "bad_cmp",
          name: "Bad",
          shadcn: "custom",
          props: {},
          drawing: { svg: `<svg viewBox="0 0 10 10"><script>x()</script></svg>` },
        },
      },
      screens: {
        s1: {
          id: "s1",
          name: "S1",
          masterId: "s2",
          root: {
            id: "n1",
            kind: "stack",
            slots: {
              content: [{ id: "n_slot", goesTo: { screenId: "missing_slot_target" } }],
            },
          },
        },
        s2: { id: "s2", name: "S2", masterId: "s1", root: { id: "n2", kind: "stack" } },
      },
      flows: {
        f1: {
          id: "f1",
          name: "Flow",
          type: "master",
          steps: [{ id: "st1", screenId: "missing_screen" }],
        },
      },
    }
    const issues = validateDesignModel(badModel)
    expect(issues.some((i) => i.message.includes("disallowed SVG element"))).toBe(true)
    expect(issues.some((i) => i.message.includes("cyclic masterId"))).toBe(true)
    expect(issues.some((i) => i.message.includes("dangling flow step screenId"))).toBe(true)
    expect(issues.some((i) => i.message.includes("missing_slot_target"))).toBe(true)
  })

  test("validateDesignModel reads a null list on a screen as an empty one", () => {
    const screen = { id: "s1", name: "S1", root: { id: "n1" }, variants: null, hotspots: null }
    const model = { tokens: {}, fixtures: {}, components: {}, flows: {}, screens: { s1: screen } }
    expect(validateDesignModel(model as unknown as DesignModel)).toEqual([])
  })

  test("parseProductJson handles MakeKit v1 stays schema (no v, no personas[])", () => {
    const parsed = parseProductJson({
      id: "prd_stays",
      name: "Stays",
      brief: "Short stays marketplace.",
      goals: [{ id: "gol_1", goal: "Easy booking", measure: "< 10 min" }],
      designRules: "## 1. Listing card\n- Applies to: results\n- Check: has total\n",
      targetUsers: "## Guests\nFamilies planning a trip.\n\n## Hosts\nPeople renting out a flat.",
    })
    expect(parsed.ok).toBe(true)
    if (!parsed.ok) return
    expect(parsed.data.v).toBe(1)
    expect(parsed.data.personas.map((p) => p.name)).toEqual(["Guests", "Hosts"])
    const rules = parseDesignRulesMarkdown(parsed.data.designRules)
    expect(rules).toHaveLength(1)
    expect(rules[0]?.appliesTo).toBe("results")

    const md = formatPrinciplesMarkdown([
      { number: 1, id: "pri_1", rule: "Show total price", why: "Trust", check: "Total upfront" },
    ])
    const reparsed = parsePrinciplesMarkdown(md)
    expect(reparsed).toHaveLength(1)
    expect(reparsed[0]?.id).toBe("pri_1")
  })
})
