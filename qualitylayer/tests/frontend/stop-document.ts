// A document as the App draws it at a stop without a page, or in the Reader, with text and artifacts of
// the check's own: the demo's tasks show drawn pages, so what a document draws is mounted from the source.

import { join } from "node:path"
import type { Page } from "@playwright/test"
import { expect } from "./fixtures.ts"

const UI = `/@fs${join(import.meta.dirname, "../../src/ui")}`

export type DocumentPlace = "stop" | "Reader"

export async function mountDocument(
  page: Page,
  {
    markdown,
    place = "stop",
    theme = "light",
    artifacts = {},
    open = "/app-demo/",
  }: {
    markdown: string
    place?: DocumentPlace
    theme?: "light" | "dark"
    /** Artifact pages by name, as `ql:artifact <name>` gives it. */
    artifacts?: Record<string, string>
    open?: string
  },
): Promise<void> {
  await page.goto(open)
  await page.evaluate(
    async ({ ui, markdown, place, theme, artifacts }) => {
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
      host.id = "document-fixture"
      host.className = "sp-page"
      host.style.cssText =
        "position:fixed;inset:0;z-index:40;background:var(--background);overflow:auto;padding:24px"
      document.body.append(host)
      const loadArtifact = async (name: string) => {
        const page = artifacts[name.replace(/^artifacts\//, "").replace(/\.html$/, "")]
        if (page === undefined) throw new Error(`No artifact ${name}`)
        return page
      }
      const live = { theme, loadArtifact }
      const root = createRoot(host)
      root.render(
        place === "Reader"
          ? React.createElement((await import(`${ui}/reader/DocReader.tsx`)).DocReader, {
              markdown,
              theme,
              loadArtifact,
              artifacts: {},
            })
          : React.createElement((await import(`${ui}/steps/stop/StopDocument.tsx`)).StopDocument, {
              markdown,
              leaveOut: [],
              proof: [],
              onProof: () => {},
              live,
            }),
      )
      ;(window as unknown as { clearDocument: () => void }).clearDocument = () => {
        root.unmount()
        host.remove()
      }
    },
    { ui: UI, markdown, place, theme, artifacts },
  )
  await expect(page.locator("#document-fixture").getByTestId("doc-reader").first()).toBeVisible()
}

/** A small screen drawn as a wireframe fence. */
export const ACCOUNT_WIREFRAME = `## Interface

The admin page gains a billing mode for Finance.

\`\`\`wireframe
name: account-billing-mode
surface: desktop
title: Account billing mode

<div class="screen">
  <h1>Account billing</h1>
  <div class="field" id="account">Account <span class="box">Example account</span></div>
  <div class="field" id="current-mode">Current billing <span class="box">Seats</span></div>
  <div class="field" id="next-mode">Next billing cycle <span class="box">Usage</span></div>
  <div class="field" id="reason">Reason <span class="box">Finance approval required</span></div>
  <button class="primary" id="preview">Preview invoices</button>
</div>
\`\`\`
`
