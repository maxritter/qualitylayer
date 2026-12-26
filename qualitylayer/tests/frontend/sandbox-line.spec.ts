// The line between the App and a page in its sandboxed frame, in a real browser: every page is told how
// it stands once it has loaded, over the port it handed over, and never through its window.

import { readFileSync } from "node:fs"
import { resolve } from "node:path"
import type { Page } from "@playwright/test"
import { expect, test } from "./fixtures.ts"

/** Writes down what reaches the page's window: the theme it is told, and whether the window was posted to. */
const LISTENS = `<script>
  const heard = document.createElement("output");
  addEventListener("DOMContentLoaded", () => document.body.append(heard));
  addEventListener("message", (event) => {
    if (event.source !== parent || !event.data) return;
    heard.append((event.isTrusted ? "posted " : "") + (event.data.theme || event.data.kind || event.data.type) + " " + document.readyState + ";");
  });
</script>`

const PAGES = {
  ordinary: `<!doctype html><html><head>${LISTENS}</head><body><h1>Ordinary</h1></body></html>`,
  reloads: `<!doctype html><html><head>${LISTENS}</head><body><button onclick="location.reload()">Reload</button></body></html>`,
  leaves: `<!doctype html><html><head>${LISTENS}</head><body><button onclick="location.href='SITE/elsewhere'">Leave</button></body></html>`,
  stops: `<!doctype html><html><head>${LISTENS}</head><body><h1>Stopped</h1><script>document.body.append(heard);stop()</script></body></html>`,
}

async function show(page: Page, names: (keyof typeof PAGES)[]) {
  await page.goto("/app-demo/")
  await expect(page.getByTestId("home")).toBeVisible()
  const entry = await (await page.request.get("/qualitylayer-cockpit-demo.tsx")).text()
  const react = entry.match(/from\s*["']([^"']*\/react\.js[^"']*)["']/)?.[1]
  const dom = entry.match(/from\s*["']([^"']*react-dom_client[^"']*)["']/)?.[1]
  if (!react || !dom) throw new Error("Source React modules unavailable")
  const site = new URL(page.url()).origin
  const ui = `/@fs/${resolve(import.meta.dirname, "../../src/ui")}`
  await page.evaluate(
    async ({ react, dom, ui, pages, client }) => {
      const React = (await import(/* @vite-ignore */ react)).default
      const domModule = await import(/* @vite-ignore */ dom)
      const createRoot = domModule.createRoot ?? domModule.default.createRoot
      const { ArtifactPageFrame } = await import(
        /* @vite-ignore */ `${ui}/artifact/ArtifactPageFrame.tsx`
      )
      const { ComponentFrame } = await import(
        /* @vite-ignore */ `${ui}/components-protocol/ComponentFrame.tsx`
      )
      const host = document.createElement("main")
      document.body.replaceChildren(host)
      const render = {
        tier: 2,
        fallback: [{ as: "text", from: "/count" }],
        height: { initial: 80, max: 200 },
        intents: [],
        viewDigest: "sha256:view",
      }
      const view =
        '<output id="said"></output><script>ql.onState((state, kind) => { said.append(kind + " " + state.data.count + " " + state.theme + ";") })</script>'
      function Scene() {
        const [theme, setTheme] = React.useState("light")
        const [count, setCount] = React.useState(1)
        const section = React.useMemo(
          () => ({
            component: "local/count",
            componentDigest: "sha256:count",
            title: "Count",
            render,
            data: { count },
            fallbackMarkdown: "",
            readOnly: false,
          }),
          [count],
        )
        const button = (label: string, onClick: () => void) =>
          React.createElement("button", { onClick }, label)
        return React.createElement(
          React.StrictMode,
          null,
          button("Dark", () => setTheme("dark")),
          button("Light", () => setTheme("light")),
          button("Count", () => setCount((n: number) => n + 1)),
          pages.map(({ name, html }) =>
            React.createElement(ArtifactPageFrame, {
              key: name,
              html,
              theme,
              title: name,
              width: 480,
              height: 120,
              scale: 1,
              blank: "none",
            }),
          ),
          React.createElement(ComponentFrame, { section, render, html: view, client, theme }),
        )
      }
      createRoot(host).render(React.createElement(Scene))
    },
    {
      react,
      dom,
      ui,
      pages: names.map((name) => ({ name, html: PAGES[name].replace("SITE", site) })),
      client: readFileSync(
        resolve(import.meta.dirname, "../../../factory/protocol/bridge-client.js"),
        "utf8",
      ),
    },
  )
}

const heard = (page: Page, name: string) =>
  page.frameLocator(`iframe[title="${name}"]`).locator("output")

test("a page is told once it has loaded, hears each change, and is never posted to", async ({
  page,
}) => {
  await show(page, ["ordinary"])
  await expect(heard(page, "ordinary")).toHaveText("light complete;")
  await page.getByRole("button", { name: "Dark" }).click()
  await expect(heard(page, "ordinary")).toHaveText("light complete;dark complete;")
})

test("a page that loads itself again is told how things stand now", async ({ page }) => {
  await show(page, ["reloads"])
  await expect(heard(page, "reloads")).toHaveText("light complete;")
  await page.getByRole("button", { name: "Dark" }).click()
  await expect(heard(page, "reloads")).toHaveText("light complete;dark complete;")
  await page.frameLocator('iframe[title="reloads"]').getByRole("button").click()
  await expect(heard(page, "reloads")).toHaveText("dark complete;")
  await page.getByRole("button", { name: "Light" }).click()
  await expect(heard(page, "reloads")).toHaveText("dark complete;light complete;")
})

test("a page that stopped its own load is told all the same", async ({ page }) => {
  await show(page, ["stops"])
  await expect(heard(page, "stops")).toHaveText(/^light \w+;$/, { timeout: 15_000 })
  await page.getByRole("button", { name: "Dark" }).click()
  await expect(heard(page, "stops")).toHaveText(/^light \w+;dark \w+;$/)
})

test("another page the frame went to hears nothing", async ({ page }) => {
  await page.route("**/elsewhere", (route) =>
    route.fulfill({
      contentType: "text/html",
      body: `<!doctype html><html><head>${LISTENS}</head><body><h1>Elsewhere</h1></body></html>`,
    }),
  )
  await show(page, ["leaves", "ordinary"])
  await expect(heard(page, "leaves")).toHaveText("light complete;")
  const frame = page.frameLocator('iframe[title="leaves"]')
  await frame.getByRole("button").click()
  await expect(frame.getByRole("heading", { name: "Elsewhere" })).toBeVisible()
  await page.getByRole("button", { name: "Dark" }).click()
  await expect(heard(page, "ordinary")).toHaveText("light complete;dark complete;")
  await expect(heard(page, "leaves")).toHaveText("")
})

test("a component's view gets its data, its changes and the theme", async ({ page }) => {
  await show(page, [])
  const said = heard(page, "Count")
  await expect(said).toHaveText(/^init 1 light;/)
  await page.getByRole("button", { name: "Count" }).click()
  await expect(said).toHaveText(/update 2 light;$/)
  await page.getByRole("button", { name: "Dark" }).click()
  await expect(said).toHaveText(/update 2 dark;$/)
})
