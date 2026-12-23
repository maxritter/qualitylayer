// A card whose agent stopped mid-build waits for the person, as Home and the sidebar say. The Board
// only shows it: what is saved, and so what starts next, stays as it was.
import { expect, test } from "bun:test"
import { join } from "node:path"
import { readProgress } from "../../src/core/board/progress.ts"
import type { BoardCard, BoardState } from "../../src/core/board/types.ts"
import { folderDoc, LAYOUT } from "../../src/core/docs/names.ts"
import { recordHook } from "../../src/core/live/record.ts"
import { repoIdFrom } from "../../src/core/paths.ts"
import { memCtx } from "../helpers/memCtx.ts"

const SLUG = "2026-12-22-stopped-build"

async function shownCard(pid: number) {
  const { ctx, commonDir, fs, repoRoot } = memCtx({
    env: { HOME: "/home/test", USERPROFILE: "/home/test", QUALITYLAYER_TASK: SLUG },
  })
  const dir = join(repoRoot, "docs", "plans", SLUG)
  fs.dirs.add(dir)
  fs.files.set(
    join(dir, folderDoc("plan")),
    `---\nlayout: ${LAYOUT}\nstage: implement\ntitle: Stopped build\nverification_failures: 0\n---\n`,
  )
  await recordHook(
    ctx,
    { session_id: "native", turn_id: "turn", hook_event_name: "UserPromptSubmit" },
    "",
    () => pid,
  )
  const id = repoIdFrom(commonDir)
  const card = { id: "B-1", task: `${id}~${SLUG}`, state: "active", stage: "implement" }
  const saved = { cards: [card as BoardCard] } as BoardState
  const shown = await readProgress(ctx, { id, root: repoRoot, commonDir }, saved)
  return shown.cards[0]
}

test("a stopped agent's card needs the person; a running one is building", async () => {
  const gone = Bun.spawn([process.execPath, "-e", ""])
  await gone.exited
  expect(await shownCard(gone.pid)).toMatchObject({ state: "needs-you", status: "Stopped" })
  expect(await shownCard(process.pid)).toMatchObject({ state: "active", status: "Building" })
})
