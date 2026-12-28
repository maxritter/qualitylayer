// The recorded screenshots of the result page in its pull request: named where the page shows them, pushed
// to a branch of their own with the click, and linked at that commit. Real git with a bare remote that
// stands in for GitHub.

import { afterEach, describe, expect, test } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { recordEvidence } from "../../src/core/review/screens.ts"
import { bodyFilePath, describeChange, describePictured } from "../../src/core/ship/pr-body.ts"
import { withoutPictures } from "../../src/core/ship/pr-picture-names.ts"
import { pictureLink } from "../../src/core/ship/pr-pictures.ts"
import { realCtx } from "../../src/ctx.ts"
import { FAKE_PULL_URL, installFakeGh } from "../helpers/fakeGh.ts"
import { ctx, git, repo, sha, task } from "../helpers/landingRepo.ts"
import { png } from "../helpers/png.ts"
import { approved, bare, hook, publishRepo, sheet, step } from "../helpers/publishRepo.ts"

publishRepo()

let restoreSpawn: (() => void) | undefined
afterEach(() => {
  restoreSpawn?.()
  restoreSpawn = undefined
})

/** A GitHub origin that a local folder answers for. */
async function onGitHub() {
  const remote = await bare("github.git")
  const ssh = join(repo.root, "ssh.sh")
  await Bun.write(ssh, `#!/bin/sh\nfor last; do :; done\nexec \${last%% *} "${remote}"\n`)
  await chmod(ssh, 0o755)
  await git("push", "--quiet", remote, "main")
  await git("config", "core.sshCommand", ssh)
  await git("remote", "set-url", "origin", "git@github.com:acme/web.git")
  const gh = installFakeGh(repo.root)
  restoreSpawn = gh.inProcess()
  const env = { ...repo.env, PATH: `${gh.bin}${delimiter}${repo.env.PATH}` }
  return { remote, gh, on: realCtx({ env, cwd: repo.repo }) }
}

const shot = async (shade: number) =>
  (
    await recordEvidence(
      ctx,
      task,
      { run: "r1", kind: "picture", mode: "scripted", buildRevision: "b1" },
      png(shade),
    )
  ).file

/** The result page with two recorded screenshots, a crop of the first, and one nobody recorded. */
async function drawn() {
  const [first, second] = [await shot(1), await shot(2)]
  await mkdir(join(task.dir, "artifacts"), { recursive: true })
  await Bun.write(
    join(task.dir, "artifacts", "page-verify.html"),
    `<!doctype html><html><head><title>Mean</title></head><body><main><h1>Mean</h1>
<p>A list has an average now.</p>
<figure><img data-ql-evidence="${first}" alt="The [new] average"><figcaption>Counted at once.</figcaption></figure>
<h2>Empty lists</h2><p>They say so.</p><img data-ql-evidence="${second}">
<img data-ql-evidence="${first}" alt="Its corner"><img data-ql-evidence="evidence/screen-none.png" alt="Nobody took it">
<section data-ql-proof></section></main></body></html>`,
  )
  return { first, second }
}

const remoteBranches = async (remote: string) =>
  (await git("--git-dir", remote, "for-each-ref", "--format=%(refname:short)", "refs/heads"))
    .split("\n")
    .filter(Boolean)

describe("the description", () => {
  test("names each recorded screenshot once, where the page shows it, and the plain text none", async () => {
    const { first, second } = await drawn()
    const pictured = await describePictured(ctx, task)
    expect(pictured?.pictures).toEqual([
      { file: first, label: "The new average" },
      { file: second, label: "Screenshot" },
    ])
    const { body = "" } = pictured ?? {}
    expect(body).toContain(`now.\n\n![The new average](${first})\n\nCounted at once.`)
    expect(body.indexOf("## Empty lists")).toBeLessThan(body.indexOf(second))
    expect(body.split(first)).toHaveLength(2)
    expect(body).not.toMatch(/screen-none|Nobody took it|Its corner/)
    const plain = await describeChange(ctx, task)
    expect(plain).not.toContain("evidence/")
    expect(withoutPictures(body)).toBe(plain.trim())
  })

  test("a page without a screenshot has none to send", async () => {
    await Bun.write(
      join(task.dir, "artifacts", "page-verify.html"),
      "<main><h1>Mean</h1><p>Words alone.</p></main>",
    )
    expect(await describePictured(ctx, task)).toBeNull()
  })
})

describe("the click", () => {
  async function ready() {
    const world = await onGitHub()
    const files = await drawn()
    await approved()
    const { on, gh } = world
    const body = (await describePictured(on, task))?.body ?? ""
    const text = { title: "Add mean", base: "main" }
    const click = async (sent = body) => {
      for (const name of ["commit", "push", "create"] as const) {
        if (name === "create") gh.pull({ head: await sha("HEAD"), branch: "ql/feature" })
        const done = await step(name, { ...(await sheet(on)), ...text, body: sent }, on)
        if (!done.done) return done
      }
      return Bun.file(bodyFilePath(task)).text()
    }
    return { ...world, ...files, body, text, click }
  }

  test("pushes them beside the change, and the request links to them there", async () => {
    const { remote, first, second, click } = await ready()
    const sent = String(await click())
    const branches = await remoteBranches(remote)
    const assets = branches.find((name) => name.startsWith("pr-assets/ql/feature-")) ?? ""
    expect(branches).toHaveLength(3)
    const held = await git("--git-dir", remote, "ls-tree", "-r", "--name-only", assets)
    const nameOf = (file: string) => `${task.slug}/${file.replace("evidence/", "")}`
    expect(held.split("\n").sort()).toEqual([first, second].map(nameOf).sort())
    const commit = await git("--git-dir", remote, "rev-parse", assets)
    expect(sent).toContain(
      `![The new average](https://github.com/acme/web/blob/${commit}/${nameOf(first)}?raw=true)`,
    )
    expect(sent).not.toContain("](evidence/")
    // Neither the change nor its base holds a picture, and the checkout is as it was.
    expect(await git("--git-dir", remote, "log", "--format=%P", assets)).toBe("")
    expect(await git("ls-tree", "-r", "--name-only", "HEAD")).not.toContain("screen-")
    expect(await git("branch", "--list", "pr-assets/*")).toBe("")
  })

  test("sends only what the text still names, and nothing when the person leaves them out", async () => {
    const { remote, first, second, body, click } = await ready()
    const sent = String(await click(body.replace(`![Screenshot](${second})`, "")))
    const assets = (await remoteBranches(remote)).find((name) => name.startsWith("pr-assets/"))
    const held = await git("--git-dir", remote, "ls-tree", "-r", "--name-only", assets ?? "")
    expect(held).toContain(first.replace("evidence/", ""))
    expect(held).not.toContain(second.replace("evidence/", ""))
    expect(sent).toContain("## Empty lists")
  })

  test("leaves everything here when the person leaves them out", async () => {
    const { remote, body, click } = await ready()
    expect(String(await click(withoutPictures(body)))).not.toContain("![")
    expect(await remoteBranches(remote)).toEqual(["main", "ql/feature"])
  })

  test("never sends a file the records do not hold, whatever the text says", async () => {
    const { remote, click } = await ready()
    await Bun.write(join(task.dir, "evidence", "secret.png"), "not a recorded picture")
    const sent = String(await click("Words. ![Look](evidence/secret.png) ![Up](evidence/../../x)"))
    expect(sent.trim()).toBe("Words.")
    expect(await remoteBranches(remote)).toEqual(["main", "ql/feature"])
  })

  test("a remote that refuses their branch says so, and the change goes out without them", async () => {
    const { remote, body, click, text, on, gh } = await ready()
    const refuse = join(remote, "hooks", "update")
    await Bun.write(refuse, '#!/bin/sh\ncase "$1" in refs/heads/pr-assets/*) exit 1;; esac\n')
    await chmod(refuse, 0o755)
    const stopped = await click()
    expect(stopped).toMatchObject({ done: false })
    expect(JSON.stringify(stopped)).toContain("leave them out")
    const input = async () => ({ ...(await sheet(on)), ...text, body: withoutPictures(body) })
    expect(await step("push", await input(), on)).toMatchObject({ done: true })
    gh.pull({ head: await sha("HEAD"), branch: "ql/feature" })
    expect(await step("create", await input(), on)).toMatchObject({
      done: true,
      url: FAKE_PULL_URL,
    })
  })

  test("one push hook run sees both branches", async () => {
    const { click } = await ready()
    const log = join(repo.root, "hook.log")
    await hook("pre-push", `cat >> "${log}"; echo run >> "${log}"`)
    await click()
    const seen = await Bun.file(log).text()
    expect(seen.match(/^run$/gm)).toHaveLength(1)
    expect(seen).toContain("refs/heads/pr-assets/")
  })
})

test("a host shows a picture by its own address, and one nobody knows gets none", () => {
  const sent = { commit: "abc", branch: "pr-assets/feat/x-1" }
  const link = (source: string) => pictureLink({ source })?.(sent, "t/a.png")
  expect(link("git@github.acme.com:web/app.git")).toBe(
    "https://github.acme.com/web/app/blob/abc/t/a.png?raw=true",
  )
  expect(link("ssh://git@bitbucket.acme.com:7999/web/app.git")).toBe(
    "https://bitbucket.acme.com/projects/web/repos/app/raw/t/a.png?at=refs%2Fheads%2Fpr-assets%2Ffeat%2Fx-1",
  )
  expect(link("git@bitbucket.org:web/app.git")).toBe(
    "https://bitbucket.org/web/app/raw/abc/t/a.png",
  )
  expect(link("git@example.com:web/app.git")).toBeUndefined()
  expect(link("/tmp/folder.git")).toBeUndefined()
})
