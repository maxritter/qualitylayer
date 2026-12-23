import { expect, test } from "bun:test"
import { mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { pathToFileURL } from "node:url"
import { findChrome, renderArtifacts } from "../../src/server/render.ts"

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "an artifact cannot replace its shot with another local file",
  async () => {
    const chrome = findChrome((name) => process.env[name])
    if (chrome === null) throw new Error("no Chrome")
    const home = await mkdtemp(join(tmpdir(), "ql-shot-isolation-"))
    try {
      const privateFile = join(home, "private.html")
      await writeFile(privateFile, "<h1>PRIVATE_FILE_PIXELS</h1>")
      const [picture] = await renderArtifacts(chrome, [
        {
          html: `<h1>Approved artifact</h1><script>location.replace(${JSON.stringify(pathToFileURL(privateFile).href)})</script>`,
          spec: { width: 320, theme: "light" },
        },
      ])
      expect(picture).toBeInstanceOf(Error)
    } finally {
      await rm(home, { recursive: true, force: true })
    }
  },
)

test.skipIf(findChrome((name) => process.env[name]) === null)(
  "sharing readiness refuses empty or hidden mounts and retains the normal renderer default",
  async () => {
    const chrome = findChrome((name) => process.env[name])
    if (!chrome) throw new Error("no Chrome")
    const [empty, hidden, ready, normal] = await renderArtifacts(chrome, [
      {
        html: '<div id="root"></div><script>throw new Error("synthetic failure")</script>',
        spec: { width: 320, theme: "light", requireVisibleContent: true },
      },
      {
        html: '<main style="display:none"><h1>Hidden</h1></main>',
        spec: { width: 320, theme: "light", requireVisibleContent: true },
      },
      {
        html: '<main id="root"></main><script>document.getElementById("root").innerHTML="<h1>Rendered example</h1><button>Save</button>"</script>',
        spec: { width: 320, theme: "light", requireVisibleContent: true },
      },
      { html: '<div id="root"></div>', spec: { width: 320, theme: "light" } },
    ])
    expect(empty).toBeInstanceOf(Error)
    expect(hidden).toBeInstanceOf(Error)
    expect(ready).toBeInstanceOf(Uint8Array)
    expect(normal).toBeInstanceOf(Uint8Array)
  },
)
