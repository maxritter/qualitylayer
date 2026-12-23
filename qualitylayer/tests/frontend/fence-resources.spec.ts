import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { expect, test } from "./fixtures.ts"

const UI = `/@fs${join(import.meta.dirname, "../../src/ui")}`
const ROW =
  '<div class="field"><span>Agent window behavior</span><span class="box">Fold after the first turn, keep the agent running</span></div>'
function sixFrames(): string {
  return Array.from({ length: 6 }, (_, index) => {
    const prefix = `name: surface-${index}\nsurface: desktop\ntitle: Surface ${index + 1}\n\n<div class="screen">`
    const suffix = "</div>"
    const rows = ROW.repeat(Math.floor((24 * 1024 - prefix.length - suffix.length) / ROW.length))
    return `\`\`\`wireframe\n${prefix}${rows}${suffix}\n\`\`\``
  }).join("\n\n")
}

for (const reader of ["Reader", "stop"]) {
  test(`six near-24 KB frames record the ${reader}'s memory and layout`, async ({ page }, info) => {
    test.skip(info.project.name !== "desktop-light", "record one reproducible desktop measurement")
    await page.goto("/app-demo/")
    const session = await page.context().newCDPSession(page)
    await session.send("Performance.enable")
    const snapshot = async () => {
      const metrics = await session.send("Performance.getMetrics")
      return Object.fromEntries(metrics.metrics.map((m) => [m.name, m.value]))
    }
    const before = await snapshot()
    await page.evaluate(
      async ({ ui, markdown, reader }) => {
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
        host.id = "fence-resource-fixture"
        host.style.cssText =
          "position:fixed;inset:0;z-index:100;background:var(--background);overflow:auto;padding:24px"
        document.body.append(host)
        const root = createRoot(host)
        const content =
          reader === "Reader"
            ? React.createElement((await import(`${ui}/reader/DocReader.tsx`)).DocReader, {
                markdown,
                comments: [],
                sections: null,
                theme: "light",
                loadArtifact: async () => "",
              })
            : React.createElement(
                (await import(`${ui}/steps/stop/StopDocument.tsx`)).StopDocument,
                { markdown, leaveOut: [], proof: [], onProof: () => {}, live: undefined },
              )
        root.render(content)
        ;(window as unknown as { clearFenceFixture: () => void }).clearFenceFixture = () => {
          root.unmount()
          host.remove()
        }
      },
      { ui: UI, markdown: sixFrames(), reader },
    )
    const frames = page.locator("#fence-resource-fixture iframe")
    await expect(frames).toHaveCount(6)
    for (let index = 0; index < 6; index++)
      await expect(
        frames.nth(index).contentFrame().getByText("Agent window behavior").first(),
      ).toBeVisible()
    const after = await snapshot()
    const record = {
      reader,
      browser: page.context().browser()?.version(),
      before,
      after,
      delta: {
        heapBytes: (after.JSHeapUsedSize ?? 0) - (before.JSHeapUsedSize ?? 0),
        layoutSeconds: (after.LayoutDuration ?? 0) - (before.LayoutDuration ?? 0),
      },
    }
    const evidence = join(
      import.meta.dirname,
      "../../../docs/plans/2026-10-14-agent-native-pattern-adoption/evidence",
    )
    await mkdir(evidence, { recursive: true })
    await writeFile(
      join(evidence, `slice-1-resources-${reader.replace(" ", "-")}.json`),
      JSON.stringify(record, null, 2),
    )
    expect(record.delta.heapBytes).toBeLessThan(200 * 1024 * 1024)
    expect(record.delta.layoutSeconds).toBeLessThan(2)
    await page.evaluate(() =>
      (window as unknown as { clearFenceFixture: () => void }).clearFenceFixture(),
    )
    await session.detach()
  })
}
