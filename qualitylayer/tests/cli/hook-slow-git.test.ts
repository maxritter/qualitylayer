// A repository whose `git status` takes minutes (a stale index after a filter change, a cold network
// disk) must not cost the agent its end-of-turn hook: past the hook's limit the agent kills it, and
// the turn ends with nothing recorded.

import { afterEach, expect, setDefaultTimeout, test } from "bun:test"
import { chmod, mkdir } from "node:fs/promises"
import { delimiter, join } from "node:path"
import { runAgent } from "../helpers/scriptedAgent.ts"
import { type TmpRepo, tmpRepo } from "../helpers/tmpRepo.ts"

setDefaultTimeout(60_000)
let repo: TmpRepo
afterEach(() => repo?.cleanup())

const session = "11111111-aaaa-4bbb-8ccc-0000000000aa"

/** A `git` first on PATH that never answers `status` and hands every other command to the real one. */
async function gitWithStuckStatus(): Promise<string> {
  const dir = join(repo.home, "stuck-git")
  const real = Bun.which("git")
  await mkdir(dir, { recursive: true })
  const shim = join(dir, "git")
  await Bun.write(
    shim,
    `#!/bin/sh\nfor arg in "$@"; do [ "$arg" = status ] && { sleep 600 & wait; }; done\nexec "${real}" "$@"\n`,
  )
  await chmod(shim, 0o755)
  return `${dir}${delimiter}${process.env.PATH ?? ""}`
}

test.skipIf(process.platform === "win32")(
  "a git status that never ends does not hold the Stop hook: the build still goes on",
  async () => {
    repo = await tmpRepo()
    repo.env.CLAUDE_CODE_SESSION_ID = session
    await runAgent(repo, "add a --version flag", { stopAt: "implement" })
    const input = JSON.stringify({ hook_event_name: "Stop", session_id: session, cwd: repo.repo })
    // The first Stop delivers the approval the App queued; the next one asks for the progress.
    await repo.run(["hook", "live"], { input })
    const stopped = await repo.run(["hook", "live"], {
      env: { PATH: await gitWithStuckStatus() },
      input,
    })
    expect(stopped.code).toBe(0)
    expect(stopped.stdout).toContain("is still in Implement")
  },
)
