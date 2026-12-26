// A Verify brief carries the person's Verify instructions once, and an edit reaches the next brief.

import { expect, test } from "bun:test"
import { join } from "node:path"
import { brief } from "../../src/core/next.ts"
import { verifyFixture } from "../helpers/verifyFixture.ts"

const own = (marker: string) => `GENERAL-MARK\n\n## Verify\n\n${marker}\n\n## Plan\n\nPLAN-MARK\n`

test("Verify's first quality handout carries Verify's instructions once per brief", async () => {
  const f = await verifyFixture(undefined, {
    trust: "files from users",
    quality: "none",
    checks: false,
    env: { QUALITYLAYER_SESSION: "s-verify" },
  })
  await f.ctx.fs.mkdir(f.ctx.home)
  await f.ctx.fs.writeFile(join(f.ctx.home, "instructions.md"), own("VERIFY-MARK"))
  const ownText = async (reply: Record<string, unknown>) => {
    const step =
      typeof reply.instructions_ref === "string"
        ? await f.ctx.fs.readFile(reply.instructions_ref)
        : String(reply.instructions)
    return step
  }

  const first = await brief(f.ctx, "verify")
  if (!first.ok) throw new Error(first.error.message)
  expect(first.data.quality_step).toEqual(["security"])
  expect((first.data.helper as { role: string }).role).toBe("security")
  expect(first.data.command).toBeUndefined()
  expect(first.data.assignment).toBeUndefined()
  expect(first.data.then_do).toBe("qualitylayer verify judge")
  const text = await ownText(first.data)
  expect(text.split("VERIFY-MARK").length - 1).toBe(1)
  expect(text).toContain("GENERAL-MARK")
  expect(text).not.toContain("PLAN-MARK")

  const second = await brief(f.ctx, "verify")
  if (!second.ok) throw new Error(second.error.message)
  // The step's text is paid once: asked again, the brief names the file that holds it, and the
  // person's block is in it once, never twice.
  const again = await ownText(second.data)
  expect(again.split("VERIFY-MARK").length - 1).toBe(1)

  // An edit between briefs reaches the session at its next brief.
  await f.ctx.fs.writeFile(join(f.ctx.home, "instructions.md"), own("VERIFY-EDITED"))
  const third = await brief(f.ctx, "verify")
  if (!third.ok) throw new Error(third.error.message)
  const edited = await ownText(third.data)
  expect(edited).toContain("VERIFY-EDITED")
  expect(edited.split("VERIFY-EDITED").length - 1).toBe(1)
})
