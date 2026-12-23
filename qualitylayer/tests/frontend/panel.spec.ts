import { mkdir } from "node:fs/promises"
import { join } from "node:path"
import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"

const UI = `/@fs${join(import.meta.dirname, "../../src/ui")}`
const SOURCE = `name: run-host
lens: architecture
title: The run host after the change

<div class="compare"><section class="panel" data-title="Today" data-role="today"><div class="node" data-id="server">Server</div><div class="arrow">↓ starts</div><div class="node" data-id="retired">Old worker</div></section><section class="panel" data-title="After" data-role="after"><div class="node changed risk" data-id="server">Server</div><div class="arrow">↓ starts</div><div class="node new" data-id="host">Agent host <span class="pill">detached</span></div><div class="node removed" data-id="retired">Old worker</div></section></div>`

async function openPanel(
  page: Page,
  reader: string,
  source = SOURCE,
  theme = "light",
  diagram = "",
) {
  await page.goto("/app-demo/")
  await page.evaluate(
    async ({ ui, reader, source, theme, diagram }) => {
      const entry = await (await fetch("/qualitylayer-cockpit-demo.tsx")).text()
      const dependency = (name: string) => {
        const found = [...entry.matchAll(/from "([^"]+)"/g)].find((m) =>
          m[1]?.includes(`/${name}.js`),
        )?.[1]
        if (!found) throw new Error(`Missing demo dependency: ${name}`)
        return found
      }
      const React = (await import(dependency("react"))).default
      const { createRoot } = (await import(dependency("react-dom_client"))).default
      const host = document.createElement("div")
      host.id = "panel-fixture"
      host.style.cssText =
        "position:fixed;inset:0;z-index:40;background:var(--background);overflow:auto;padding:24px"
      document.body.append(host)
      const result = document.createElement("output")
      result.id = "panel-pin-result"
      host.append(result)
      const content = document.createElement("div")
      host.append(content)
      const quote = (text: string, _remark: unknown, pin: string) => {
        result.textContent = `${text} ${pin}`
      }
      const markdown = `# The run host\n\n## Engineering decisions\n\n### A detached host keeps the agent running\n\nThe same host identity stays in the drawing after a redraw.\n\n\`\`\`panel\n${source}\n\`\`\`${diagram ? `\n\n### The outside services\n\n**Lens:** external-integrations\n\n\`\`\`mermaid\n${diagram}\n\`\`\`` : ""}`
      const component =
        reader === "Reader"
          ? React.createElement((await import(`${ui}/reader/DocReader.tsx`)).DocReader, {
              markdown,
              comments: [],
              sections: null,
              theme,
              loadArtifact: async () => "",
              onQuote: quote,
            })
          : React.createElement((await import(`${ui}/steps/stop/StopDocument.tsx`)).StopDocument, {
              markdown,
              leaveOut: [],
              proof: [],
              onProof: () => {},
              live: undefined,
            })
      createRoot(content).render(component)
    },
    { ui: UI, reader, source, theme, diagram },
  )
}

test("Mermaid and panel marks share the lens bar and the same readable legend", async ({
  page,
}, info) => {
  const theme = info.project.name.endsWith("dark") ? "dark" : "light"
  await openPanel(
    page,
    "Reader",
    SOURCE,
    theme,
    "flowchart LR\nstore[Store] -->|starts| host[Host]\nretired[Old worker]\nclass store changed\nclass host new\nclass host risk\nclass retired removed",
  )
  const diagram = page.getByTestId("mermaid")
  // The frame's bar has marks of its own (the kind, the actions): the drawing is the diagram's svg.
  await expect(diagram.getByTestId("diagram").locator("svg").first()).toBeVisible()
  await expect(diagram.locator(".visual-kind")).toContainText("external-integrations")
  await expect(diagram.getByTestId("diagram-legend")).toHaveText(
    (await page.getByTestId("panel").getByTestId("diagram-legend").textContent()) ?? "",
  )
  expect(
    await diagram
      .locator("g.new rect")
      .first()
      .evaluate((el) => getComputedStyle(el).strokeDasharray),
  ).not.toBe("none")
  expect(
    await diagram
      .locator("g.risk rect")
      .first()
      .evaluate((el) => Number.parseFloat(getComputedStyle(el).strokeWidth)),
  ).toBeGreaterThanOrEqual(3)
  expect(
    await diagram
      .locator("g.removed text")
      .first()
      .evaluate((el) => getComputedStyle(el).textDecorationLine),
  ).toContain("line-through")
})

for (const reader of ["Reader", "stop"]) {
  test(`panel regions fit the ${reader}`, async ({ page }, info) => {
    const theme = info.project.name.endsWith("dark") ? "dark" : "light"
    await openPanel(page, reader, SOURCE, theme)
    const visual = page.getByTestId("panel")
    await expect(visual).toBeVisible()
    await expect(visual.getByTestId("diagram-legend")).toContainText("new")
    await expect(visual.getByTestId("diagram-legend")).toContainText("changed")
    await expect(visual.getByTestId("diagram-legend")).toContainText("removed")
    await expect(visual.getByTestId("diagram-legend")).toContainText("Risk")
    const frame = visual.locator("iframe").contentFrame()
    await expect(frame.locator('[data-role="after"] .node').first()).toBeVisible()
    const boxes = await frame.locator(".panel").evaluateAll((elements) =>
      elements.map((el) => {
        const rect = el.getBoundingClientRect()
        return { x: rect.x, y: rect.y, width: rect.width, height: rect.height }
      }),
    )
    const room = await visual.locator("iframe").boundingBox()
    if (!room || !boxes[0] || !boxes[1]) throw new Error("panel has no region geometry")
    if (room.width < 640) expect(boxes[1].y).toBeGreaterThanOrEqual(boxes[0].y + boxes[0].height)
    else {
      expect(boxes[1].y).toBe(boxes[0].y)
      expect(boxes[1].x).toBeGreaterThan(boxes[0].x)
    }
    expect(
      await page.locator("#panel-fixture").evaluate((el) => el.scrollWidth <= el.clientWidth),
    ).toBe(true)
    await visual.getByRole("button", { name: "Show the source", exact: true }).click()
    await expect(visual.locator("pre")).toContainText("name: run-host")
    await visual.getByRole("button", { name: "Open the panel fullscreen" }).click()
    await expect(page.getByTestId("fence-fullscreen")).toBeVisible()
    const fullscreen = page.getByTestId("fence-fullscreen")
    const normal = await fullscreen.locator("iframe").boundingBox()
    await fullscreen.getByRole("button", { name: "Zoom in", exact: true }).click()
    const enlarged = await fullscreen.locator("iframe").boundingBox()
    expect(enlarged?.width ?? 0).toBeGreaterThan(normal?.width ?? 0)
    await fullscreen.getByRole("button", { name: "Fit", exact: true }).click()
    await page.getByRole("button", { name: "Close fullscreen", exact: true }).click()
    await expect(page.getByTestId("fence-fullscreen")).not.toBeVisible()
  })
}

test("unsafe panels stay code in a real browser", async ({ page }) => {
  await openPanel(
    page,
    "Reader",
    SOURCE.replace('class="node new"', 'class="node new" onclick="window.bad=1"'),
  )
  const visual = page.getByTestId("panel")
  await expect(visual.locator("iframe")).toHaveCount(0)
  await expect(visual).toContainText("attribute onclick is not allowed")
})

test("panel desktop and narrow review evidence", async ({ page }, info) => {
  test.skip(info.project.name !== "desktop-light", "one evidence writer")
  const evidence = join(
    import.meta.dirname,
    "../../../docs/plans/2026-10-14-agent-native-pattern-adoption/evidence",
  )
  await mkdir(evidence, { recursive: true })
  for (const width of [1360, 760]) {
    await page.setViewportSize({ width, height: 1000 })
    for (const reader of ["stop", "Reader"]) {
      await openPanel(page, reader)
      await expect(
        page
          .getByTestId("panel")
          .locator("iframe")
          .contentFrame()
          .getByText("Agent host", { exact: false }),
      ).toBeVisible()
      await page.screenshot({
        path: join(evidence, `slice-2-${width}${reader === "Reader" ? "-reader" : ""}.png`),
      })
    }
  }
})
