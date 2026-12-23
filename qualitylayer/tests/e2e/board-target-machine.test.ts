import { afterEach, beforeAll, expect, test } from "bun:test"
import { mkdir, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"

import type { BoardState } from "../../src/core/board/types.ts"
import { resolveRepo } from "../../src/core/paths.ts"
import { registerProject } from "../../src/core/task/store.ts"
import { realCtx } from "../../src/ctx.ts"
import { addMachine } from "../../src/server/machines/store.ts"
import { findChrome, launchChrome, pairedUrl } from "../helpers/chrome.ts"
import { startCockpit } from "../helpers/cockpit.ts"
import { fakePtyAgent } from "../helpers/ptyAgent.ts"
import { ensureBuilt, tmpRepo } from "../helpers/tmpRepo.ts"

const cleanups: (() => Promise<void> | void)[] = []

beforeAll(ensureBuilt)

afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function git(cwd: string, ...args: string[]) {
  const proc = Bun.spawn(["git", ...args], { cwd, stdout: "pipe", stderr: "pipe" })
  const [out, err, code] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  if (code !== 0) throw new Error(`git ${args.join(" ")} failed: ${err || out}`)
  return out.trim()
}

test("Real two-server Board Remote E2E: A1 0-machine invariance, A2 worktree dispatch, A5 deep link, A6 remote archive, and Chrome light/dark renders", async () => {
  // 1. Set up two isolated tmpRepos (Controlling Mac + Remote GPU Box) sharing a bare origin.git
  const mac = await tmpRepo()
  cleanups.push(() => mac.cleanup())
  const remote = await tmpRepo()
  cleanups.push(() => remote.cleanup())

  const bare = join(mac.root, "origin.git")
  await mkdir(bare, { recursive: true })
  await git(bare, "init", "--bare", "-b", "main")

  // Configure Mac repo with origin + dev branch
  await git(mac.repo, "remote", "add", "origin", bare)
  await git(mac.repo, "push", "-u", "origin", "HEAD:main")
  await git(mac.repo, "checkout", "-b", "dev")
  await writeFile(join(mac.repo, "feature.txt"), "origin-dev-commit\n")
  await git(mac.repo, "add", "feature.txt")
  await git(mac.repo, "commit", "-m", "add feature on dev")
  const devSha = await git(mac.repo, "rev-parse", "HEAD")
  await git(mac.repo, "push", "-u", "origin", "dev")

  // Replace remote.repo with a real clone of bare origin + dirty uncommitted WIP on main
  await rm(remote.repo, { recursive: true, force: true })
  await git(remote.root, "clone", bare, remote.repo)
  await git(remote.repo, "config", "user.email", "gpu@example.com")
  await git(remote.repo, "config", "user.name", "GPU Box")
  await git(remote.repo, "checkout", "main")
  await writeFile(join(remote.repo, "dirty.txt"), "do-not-touch-main-checkout\n")

  // Wire fakePtyAgent on both machines
  mac.env.SHELL = "/bin/sh"
  mac.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(mac.root)
  remote.env.SHELL = "/bin/sh"
  remote.env.QUALITYLAYER_CODEX_BIN = fakePtyAgent(remote.root)

  const macCtx = realCtx({ cwd: mac.repo, env: mac.env })
  const remoteCtx = realCtx({ cwd: remote.repo, env: remote.env })
  const macRepoRes = await resolveRepo(macCtx)
  const remoteRepoRes = await resolveRepo(remoteCtx)
  if (!macRepoRes.ok || !remoteRepoRes.ok) throw new Error("resolveRepo failed")
  await registerProject(macCtx, macRepoRes.data)
  await registerProject(remoteCtx, remoteRepoRes.data)

  // 2. Start real compiled Remote server first
  const remoteServer = await startCockpit(remote)
  cleanups.push(() => remoteServer.kill())

  // 3. Pair Remote machine in Mac's home and write QUALITYLAYER_MACHINES_FIXTURE inside Mac's QL home
  const added = await addMachine(macCtx, { name: "GPU Box", target: "max@gpu-box" })
  if (typeof added === "string") throw new Error(added)
  const fixturePath = join(macCtx.home, "machines-fixture.json")
  await writeFile(
    fixturePath,
    JSON.stringify({
      [added.id]: {
        end: { host: "127.0.0.1", port: remoteServer.port },
        machineHost: `127.0.0.1:${remoteServer.port}`,
        key: remoteServer.token,
        listenPort: 0,
      },
    }),
  )
  mac.env.QUALITYLAYER_MACHINES_FIXTURE = fixturePath

  // 4. Start real compiled Controlling Mac server
  const macServer = await startCockpit(mac)
  cleanups.push(() => macServer.kill())

  // Wait for MachineSet to connect to GPU Box via fixtureConnector
  const deadlineConnect = Date.now() + 10_000
  while (Date.now() < deadlineConnect) {
    const res = (await macServer.json("/api/machines")) as {
      machines?: { id: string; state: string }[]
    }
    if (res.machines?.some((m) => m.id === added.id && m.state === "connected")) break
    await Bun.sleep(100)
  }

  // Verify targets endpoint matches remote repo and branches
  const targets = (await macServer.json(
    `/api/projects/${encodeURIComponent(macRepoRes.data.id)}/board/targets`,
  )) as {
    ok: boolean
    machines: { id: string; connected: boolean; selected: { root: string } | null }[]
  }
  expect(targets.ok).toBe(true)
  expect(targets.machines[0]?.connected).toBe(true)
  expect(targets.machines[0]?.selected?.root).toBe(remoteRepoRes.data.root)

  // 5. Create local idea B-1 and remote card B-2 via real compiled CLI
  const createLocal = await mac.run([
    "board",
    "create",
    "--title",
    "Local polish card",
    "--agent",
    "codex",
    "--json",
  ])
  expect(createLocal.code, createLocal.stderr).toBe(0)

  const createRemote = await mac.run([
    "board",
    "create",
    "--title",
    "Remote GPU benchmark",
    "--agent",
    "codex",
    "--machine",
    added.id,
    "--branch",
    "dev",
    "--json",
  ])
  expect(createRemote.code, createRemote.stderr).toBe(0)

  // Start B-2 via Mac server API so watchBoards immediately dispatches it to GPU Box
  const boardPath = `/api/projects/${encodeURIComponent(macRepoRes.data.id)}/board`
  const beforeStart = (await macServer.json(boardPath)) as unknown as BoardState
  const startedRes = await macServer.api(boardPath, {
    method: "POST",
    body: JSON.stringify({ op: "start", id: "B-2", revision: beforeStart.revision }),
  })
  expect(startedRes.status).toBe(200)

  // Wait for B-2 to become active on GPU Box and mirror back to Mac's Board
  let activeCard: BoardState["cards"][number] | undefined
  const deadlineStart = Date.now() + 15_000
  while (Date.now() < deadlineStart) {
    const b = (await macServer.json(boardPath)) as unknown as BoardState
    const c = b.cards.find((x) => x.id === "B-2")
    if (c?.state === "failed") throw new Error(`Remote dispatch failed: ${c.error}`)
    if (c?.state === "active" && c.remote?.task) {
      activeCard = c
      break
    }
    await Bun.sleep(120)
  }
  expect(activeCard?.remote?.machine).toBe(added.id)
  expect(activeCard?.remote?.branch).toBe("dev")
  expect(activeCard?.remote?.worktreePath).toBeDefined()

  // Verify remote main checkout was NOT touched and worktree started at origin/dev
  expect(await git(remote.repo, "branch", "--show-current")).toBe("main")
  expect(await readFile(join(remote.repo, "dirty.txt"), "utf8")).toBe(
    "do-not-touch-main-checkout\n",
  )
  expect(await git(activeCard?.remote?.worktreePath ?? "", "rev-parse", "HEAD")).toBe(devSha)

  // 6. Real Chrome App UI verification in light & dark themes at 1440x900 and 1024x720
  const chrome = findChrome()
  if (!chrome) throw new Error("Chrome executable not found")
  const browser = await launchChrome(chrome, { window: { width: 1440, height: 900 } })
  cleanups.push(() => browser.close())
  const page = await browser.open(
    await pairedUrl(
      `${macServer.base}/?token=${macServer.token}&in=app#/board/${encodeURIComponent(macRepoRes.data.id)}`,
    ),
  )

  await page.waitFor("Boolean(document.querySelector('[data-card=\"B-2\"]'))", 15_000)
  // The chip names the machine once the targets (a remote preflight) arrive; until then it shows the id.
  await page.waitFor(
    "document.querySelector('[data-card=\"B-2\"] .bb-machine-chip')?.textContent?.includes('GPU Box') === true",
    15_000,
  )

  // Verify GPU Box chip appears on B-2 and NOT on local card B-1
  const chips = (await page.evaluate(`(() => ({
    b1Chip: document.querySelector('[data-card="B-1"] .bb-machine-chip')?.textContent?.trim() ?? null,
    b2Chip: document.querySelector('[data-card="B-2"] .bb-machine-chip')?.textContent?.trim() ?? null,
    filterHasMachine: Array.from(document.querySelectorAll('select[aria-label="Filter cards"] option')).some(o => o.value === 'machine:local')
  }))()`)) as { b1Chip: string | null; b2Chip: string | null; filterHasMachine: boolean }
  expect(chips.b1Chip).toBeNull()
  expect(chips.b2Chip).toContain("GPU Box")
  expect(chips.filterHasMachine).toBe(true)

  const saveDir = process.env.QL_SAVE_E2E_SCREENS
  if (saveDir) await mkdir(saveDir, { recursive: true })

  for (const [width, height] of [
    [1440, 900],
    [1024, 720],
  ] as const) {
    await page.viewport(width, height)
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
      await Bun.sleep(100)
      const overflow = (await page.evaluate(
        "document.documentElement.scrollWidth - window.innerWidth",
      )) as number
      expect(overflow).toBeLessThanOrEqual(2)
      if (saveDir) {
        const png = await page.screenshot()
        await writeFile(join(saveDir, `board-${width}x${height}-${theme}.png`), png)
      }
    }
  }

  // Open B-1 dialog, switch Machine to GPU Box, verify preflight strip renders cleanly with no overflow
  await page.viewport(1440, 900)
  await page.click('[data-card="B-1"]')
  await page.waitFor("Boolean(document.querySelector('select[aria-label=\"Machine\"]'))", 10_000)
  await page.evaluate(`(() => {
    const sel = document.querySelector('select[aria-label="Machine"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, ${JSON.stringify(added.id)});
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await page.waitFor("Boolean(document.querySelector('.bb-target-strip'))", 10_000)
  const preflightText = (await page.evaluate(
    "document.querySelector('.bb-target-strip')?.textContent?.trim() ?? ''",
  )) as string
  expect(preflightText).toContain("Builds on GPU Box in a new worktree off origin/main")

  // Click "Change branch" and pick dev -> strip updates to origin/dev
  await page.click(".bb-link-btn")
  await page.waitFor("Boolean(document.querySelector('select[aria-label=\"Base branch\"]'))", 5_000)
  await page.evaluate(`(() => {
    const sel = document.querySelector('select[aria-label="Base branch"]');
    const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    setter.call(sel, 'dev');
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  })()`)
  await page.waitFor(
    "document.querySelector('.bb-target-strip')?.textContent?.includes('origin/dev')",
    10_000,
  )
  const updatedPreflight = (await page.evaluate(
    "document.querySelector('.bb-target-strip')?.textContent?.trim() ?? ''",
  )) as string
  expect(updatedPreflight).toContain("Builds on GPU Box in a new worktree off origin/dev")

  if (saveDir) {
    for (const theme of ["light", "dark"] as const) {
      await page.evaluate(`document.documentElement.dataset.theme = ${JSON.stringify(theme)}`)
      await Bun.sleep(100)
      const png = await page.screenshot()
      await writeFile(join(saveDir, `dialog-1440x900-${theme}.png`), png)
    }
  }

  // Close B-1 dialog (confirm Discard since we changed Machine/branch), then open B-2 (A5):
  // a running remote card goes straight to its task on GPU Box, as Home's rows do.
  await page.click('button[aria-label="Close card"]')
  await page.waitFor("Boolean(document.querySelector('.bb-discard-bar'))", 5_000)
  await page.click(".bb-discard-bar .bb-delete")
  await page.waitFor("!document.querySelector('dialog[open]')", 5_000)
  // page.click aims at coordinates: wait until B-2 itself is what sits under its centre (the closing
  // dialog and the redrawn Board have settled), then click it once.
  await page.waitFor(
    `(() => { const c = document.querySelector('[data-card="B-2"]'); if (!c) return false; const r = c.getBoundingClientRect(); const hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return !!hit && c.contains(hit) })()`,
    10_000,
  )
  const remoteTask = `location.hash.startsWith(${JSON.stringify(`#/machine/${encodeURIComponent(added.id)}/task/`)})`
  // A redraw between press and release loses a click; a person clicks again.
  for (let tries = 0; !(await page.evaluate<boolean>(remoteTask)) && tries < 10; tries++) {
    if (await page.evaluate<boolean>("Boolean(document.querySelector('[data-card=\"B-2\"]'))"))
      await page.click('[data-card="B-2"]')
    await page.waitFor(remoteTask, 2_000).catch(() => undefined)
  }
  await page.waitFor(remoteTask, 2_000)
  expect((await page.evaluate("Boolean(document.querySelector('dialog[open]'))")) as boolean).toBe(
    false,
  )

  // A1 (0-machine invariance in real Chrome): open remoteServer's own Board (0 paired machines)
  const zeroPage = await browser.open(
    await pairedUrl(
      `${remoteServer.base}/?token=${remoteServer.token}&in=app#/board/${encodeURIComponent(remoteRepoRes.data.id)}`,
    ),
  )
  await zeroPage.waitFor(
    "Boolean(document.querySelector('select[aria-label=\"Filter cards\"]'))",
    15_000,
  )
  const zeroHasMachineFilter = (await zeroPage.evaluate(
    "Array.from(document.querySelectorAll('select[aria-label=\"Filter cards\"] option')).some(o => o.value === 'machine:local')",
  )) as boolean
  expect(zeroHasMachineFilter).toBe(false)

  // A6: archive-task proxies cleanly from Mac Board to GPU Box
  const currentBoard = (await macServer.json(boardPath)) as unknown as BoardState
  const archRes = await macServer.api(boardPath, {
    method: "POST",
    body: JSON.stringify({
      op: "archive-task",
      id: "B-2",
      ref: activeCard?.remote?.task,
      revision: currentBoard.revision,
    }),
  })
  expect(archRes.status).toBe(200)
  const afterArch = (await macServer.json(boardPath)) as unknown as BoardState
  expect(afterArch.cards.find((c) => c.id === "B-2")?.state).toBe("archived")
}, 120_000)
