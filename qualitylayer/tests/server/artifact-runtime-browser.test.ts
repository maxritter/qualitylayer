import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { type Browser, findChrome, launchChrome } from "../../scripts/chrome.ts"
import { withBridge } from "../../src/server/artifact-bridge.ts"
import { packFolderPage } from "../../src/server/artifact-pack.ts"

test("actual sandbox reports its first synchronous error, reloads, and JS-owned theme follows viewer View", async () => {
  const chrome = findChrome()
  if (!chrome) throw new Error("The isolated browser is required for artifact runtime proof")
  const root = await mkdtemp(join(tmpdir(), "ql-artifact-runtime-"))
  let browser: Browser | undefined, server: ReturnType<typeof Bun.serve> | undefined
  try {
    await mkdir(join(root, "model"))
    await writeFile(
      join(root, "model", "index.html"),
      '<!doctype html><html lang="en"><head><title>Theme</title><meta name="description" content="JS theme state"></head><body><div id="root"></div><script type="text/babel" src="theme.jsx"></script></body></html>',
    )
    await writeFile(
      join(root, "model", "theme.jsx"),
      `function Theme() {
      const [theme,setTheme]=React.useState(document.documentElement.dataset.theme||"dark");
      React.useEffect(()=>{const mode=event=>setTheme(event.detail.theme);window.addEventListener("ql:artifact-mode",mode);if(document.documentElement.dataset.theme)setTheme(document.documentElement.dataset.theme);return()=>window.removeEventListener("ql:artifact-mode",mode)},[]);
      React.useEffect(()=>{parent.postMessage({type:"fixture-theme",theme},"*")},[theme]);
      return <main id="theme" data-screen-label="Theme"><p>{theme}</p></main>;
    } ReactDOM.createRoot(document.getElementById("root")).render(<Theme/>);`,
    )
    const packed = await packFolderPage(join(root, "model"), "index.html")
    if (!packed.ok) throw new Error(packed.error.message)
    const broken = withBridge(
      '<!doctype html><html lang="en"><head><script>throw new Error("Fixture first-script crash")</script></head><body></body></html>',
    )
    const fixed = withBridge(packed.data.html)
    const source = join(root, "fixture.tsx")
    await writeFile(
      join(root, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: {
          // Bun reads this file in place of every tsconfig the build finds, so it carries the
          // App's automatic runtime; the absolute source lets the temporary fixture resolve it.
          jsx: "react-jsx",
          jsxImportSource: resolve("node_modules/react"),
          baseUrl: resolve("."),
          paths: { "@/*": ["src/ui/*"] },
        },
      }),
    )
    await writeFile(
      source,
      `import React from ${JSON.stringify(resolve("node_modules/react"))};
      import {createRoot} from ${JSON.stringify(resolve("node_modules/react-dom/client"))};
      import {ArtifactPage} from ${JSON.stringify(resolve("src/ui/artifact/ArtifactPage.tsx"))};
      window.fixtureThemes=[];
      window.addEventListener("message",event=>{if(event.source===document.querySelector("iframe")?.contentWindow&&event.data?.type==="fixture-theme")window.fixtureThemes.push(event.data.theme)});
      function Fixture(){const[html,setHtml]=React.useState(${JSON.stringify(broken)});window.correctFixture=()=>setHtml(${JSON.stringify(fixed)});return <ArtifactPage title="Runtime fixture" artifact={null} html={html} comments={[]} back={{label:"Artifacts",onClick(){}}} onComment={async()=>true} onPin={()=>{}} onOpenBrowser={()=>{}} fullScreen={false} onFullScreen={()=>{}}/>}
      createRoot(document.getElementById("app")).render(<Fixture/>);`,
    )
    const build = await Bun.build({
      entrypoints: [source],
      tsconfig: join(root, "tsconfig.json"),
      target: "browser",
      define: { "process.env.NODE_ENV": JSON.stringify("production") },
    })
    if (!build.success) throw new Error(build.logs.map((log) => log.message).join("\n"))
    const bundle = await build.outputs[0]?.text()
    if (!bundle) throw new Error("No private fixture bundle")
    server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: (request) =>
        new URL(request.url).pathname === "/fixture.js"
          ? new Response(bundle, { headers: { "content-type": "text/javascript" } })
          : new Response(
              '<!doctype html><html><head><meta charset="utf-8"></head><body><div id="app"></div><script type="module" src="/fixture.js"></script></body></html>',
              { headers: { "content-type": "text/html" } },
            ),
    })
    browser = await launchChrome(chrome, {
      env: { HOME: root, PATH: process.env.PATH ?? "" },
      window: { width: 1280, height: 900 },
    })
    const page = await browser.open(`http://127.0.0.1:${server.port}/`)
    await page.waitFor(
      "document.querySelector('[role=alert]')?.textContent.includes('Fixture first-script crash')",
      5000,
    )
    expect(
      await page.evaluate<string>("document.querySelector('[role=alert] button')?.textContent"),
    ).toBe("Reload artifact")
    await page.click("[role=alert] button")
    await page.waitFor(
      "document.querySelector('[role=alert]')?.textContent.includes('Fixture first-script crash')",
      5000,
    )
    await page.evaluate("window.correctFixture()")
    await page.waitFor(
      "!document.querySelector('[role=alert]') && window.fixtureThemes.length > 0",
      5000,
    )
    // One button in the bar names the page's theme and switches to the other.
    for (const theme of ["Dark", "Light"]) {
      const other = theme === "Dark" ? "Light" : "Dark"
      const button = `[data-testid=artifact-theme][aria-label^="${other} page"]`
      await page.waitFor(`document.querySelector(${JSON.stringify(button)})!==null`, 5000)
      await page.click(button)
      await page.waitFor(
        `window.fixtureThemes.at(-1)===${JSON.stringify(theme.toLowerCase())}`,
        5000,
      )
    }
    expect(
      await page.evaluate<boolean>(
        "window.fixtureThemes.includes('dark') && window.fixtureThemes.at(-1)==='light'",
      ),
    ).toBe(true)
  } finally {
    await browser?.close()
    await server?.stop(true)
    await rm(root, { recursive: true, force: true })
  }
})
