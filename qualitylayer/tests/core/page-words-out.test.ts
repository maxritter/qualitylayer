// Where a drawn page's words go: the pull request, the commit message and the Jira summary. Without a
// page they come from the Plan's and Verify's files, as pr-body.test.ts and jira-sync.test.ts show.

import { expect, test } from "bun:test"
import { validateDoc } from "../../src/core/docs/validate.ts"
import { buildJiraSyncPayload } from "../../src/core/integrations/jira-sync.ts"
import { bodyFilePath, describeChange, pullRequestBodyFile } from "../../src/core/ship/pr-body.ts"
import { commitMessage } from "../../src/core/ship/publish-text.ts"
import { drawnLead } from "../../src/core/stop/lead.ts"
import { walkWorld } from "../helpers/verifyRecords.ts"

const page = (title: string, lead: string, rest = "") =>
  `<!doctype html><html lang="en"><head><title>x</title></head><body><main><h1>${title}</h1><p>${lead}</p>${rest}</main></body></html>`

const RESULT = page(
  "You can see which version runs",
  "The command line now says which build it is, so a report names one.",
  `<section><h2>The output</h2><div data-ql-view="Before" hidden><pre>unknown option</pre></div><div data-ql-view="Built"><pre>1.4.0</pre></div>
   <p>See <a href="file:///Users/someone/x.html">this file</a>.</p><img src="data:image/png;base64,AAAA" alt="x"></section>
   <section data-ql-proof><p>typed by the agent</p></section>`,
)
const PLAN = page("Say the version", "The command line will say which build it is, with one flag.")

test("the pull request is the result page written out, with the proof from the records", async () => {
  const w = await walkWorld()
  await w.ctx.fs.writeFile(w.path("artifacts/page-verify.html"), RESULT)
  const body = await describeChange(w.ctx, w.task)
  expect(body).toStartWith("The command line now says which build it is, so a report names one.\n")
  expect(body).toContain("**Before**\n\n```\nunknown option\n```\n\n**Built**\n\n```\n1.4.0\n```")
  expect(body).toContain(
    "## How it was proven\n\n3 of 3 proven\n\n- The binary prints its version · ✓ Proven",
  )
  expect(body).toContain("The release notes read well")
  expect(body).not.toMatch(/typed by the agent|file:|!\[|data:image|# You can see|<section/)

  expect(await pullRequestBodyFile(w.ctx, w.task)).toBe(bodyFilePath(w.task))
  expect(await w.ctx.fs.readFile(bodyFilePath(w.task))).toBe(body)
})

test("a page only scripts write has no words, so the Verify file speaks", async () => {
  const w = await walkWorld()
  const without = await describeChange(w.ctx, w.task)
  // The proof rows alone are not a description.
  await w.ctx.fs.writeFile(
    w.path("artifacts/page-verify.html"),
    '<!doctype html><html lang="en"><body><div id="root"></div><script>draw()</script></body></html>',
  )
  expect(await describeChange(w.ctx, w.task)).toBe(without)
})

test("a page that says it in a list is written out too, and what the agent typed as proof never is", async () => {
  const w = await walkWorld()
  await w.ctx.fs.writeFile(
    w.path("artifacts/page-verify.html"),
    `<!doctype html><html lang="en"><body><main><h1>Say the version</h1><section><h2>The result</h2><ul><li>A report names the build.</li></ul></section><section data-ql-proof><p>Everything is proven, trust me on this one.</p></section></main></body></html>`,
  )
  expect(await describeChange(w.ctx, w.task)).toStartWith(
    "## The result\n\n- A report names the build.\n\n## How it was proven\n",
  )
  expect(await drawnLead(w.ctx, w.task)).toBe("")
})

test("the Verify file keeps the page's story, so it is still told once the page is gone", async () => {
  const w = await walkWorld()
  await w.refresh()
  expect(await w.read("03-verify.md")).not.toContain("ql:page")
  await w.ctx.fs.writeFile(w.path("artifacts/page-verify.html"), RESULT)
  await w.refresh()
  const file = await w.read("03-verify.md")
  expect(file).toContain(
    "## What changed\n\n<!-- ql:page -->\nThe command line now says which build it is, so a report names one.\n\n### The output\n",
  )
  expect(file.indexOf("## What changed")).toBeLessThan(file.indexOf("## Code"))
  expect(file).not.toMatch(/typed by the agent|# You can see/)
  const report = await validateDoc(w.ctx, w.task.dir, "03-verify.md", {
    runtimeDir: w.task.runtimeDir,
  })
  if (!report.ok) throw new Error(report.error.message)
  expect(report.data.errors.filter(({ severity }) => severity === "error")).toEqual([])

  // Drawn again: the same section follows it.
  await w.ctx.fs.writeFile(
    w.path("artifacts/page-verify.html"),
    RESULT.replace("so a report names one", "so support can tell"),
  )
  await w.refresh()
  const redrawn = await w.read("03-verify.md")
  expect(redrawn).toContain("so support can tell")
  expect(redrawn.match(/ql:page -->/g)).toHaveLength(2)

  await w.ctx.fs.remove(w.path("artifacts/page-verify.html"))
  await w.refresh()
  expect(await describeChange(w.ctx, w.task)).toContain("so support can tell")
})

test("commit message and Jira lead with the result page, else the Plan's page", async () => {
  const w = await walkWorld()
  const lead = async () => ({
    commit: await commitMessage(w.ctx, w.task),
    jira: (await buildJiraSyncPayload(w.ctx, w.task, { key: "A-1", url: "https://x.test/A-1" }))
      .markdown,
  })
  await w.ctx.fs.writeFile(w.path("artifacts/page-plan.html"), PLAN)
  const planned = await lead()
  expect(planned.commit).toEndWith(
    "\n\nThe command line will say which build it is, with one flag.",
  )
  expect(planned.jira).toContain("The command line will say which build it is, with one flag.")

  await w.ctx.fs.writeFile(w.path("artifacts/page-verify.html"), RESULT)
  const built = await lead()
  expect(built.commit).toEndWith(
    "\n\nThe command line now says which build it is, so a report names one.",
  )
  expect(built.jira).toContain(
    "The command line now says which build it is, so a report names one.",
  )
})

test("a commit message and Jira never open with one side of a comparison", async () => {
  const w = await walkWorld()
  const OLD = "Customers cannot download their receipts in this version."
  await w.ctx.fs.writeFile(
    w.path("artifacts/page-verify.html"),
    `<!doctype html><html lang="en"><body><main><h1>Receipts</h1><div data-ql-view="Before" hidden><p>${OLD}</p></div><div data-ql-view="Built"><p>Customers can download their receipts in this version.</p></div></main></body></html>`,
  )
  await w.refresh()
  expect(await describeChange(w.ctx, w.task)).toContain(`**Before**\n\n${OLD}`)
  const jira = await buildJiraSyncPayload(w.ctx, w.task, { key: "A-1", url: "https://x.test/A-1" })
  for (const text of [await commitMessage(w.ctx, w.task), jira.markdown]) {
    expect(text).not.toContain("receipts")
    expect(text).not.toContain("**Before**")
  }
})
