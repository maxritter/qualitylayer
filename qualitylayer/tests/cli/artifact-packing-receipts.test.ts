import { expect, test } from "bun:test"
import { artifactCmd } from "../../src/cli/commands/artifact.ts"
import { ARTIFACT_FILE_MAX_BYTES } from "../../src/core/artifact/format.ts"
import { findChrome } from "../../src/server/render.ts"
import { config, page, world } from "../helpers/lastingWorld.ts"
import { present } from "../helpers/present.ts"

const chrome = findChrome((name) => process.env[name])

test("plain and render checks preserve a required packing failure, even without Chrome", async () => {
  const w = await world()
  try {
    const repo = await w.repo("packing-check-receipts")
    await repo.write({
      ".qualitylayer/artifacts/fixture/artifact.json": config({
        source: "prototype",
        entry: "index.html",
      }),
      "prototype/index.html": page(
        "Opening fixture",
        "<main><h1>Opening fixture</h1></main>",
        '<script src="required.js"></script>',
      ).replace("<html>", '<html lang="en">'),
      "prototype/required.js": " ".repeat(ARTIFACT_FILE_MAX_BYTES + 1),
    })
    for (const flags of [[], ["--render"]]) {
      const checked = await artifactCmd(repo.ctx, ["check", "fixture", ...flags])
      expect(checked).toMatchObject({
        ok: true,
        data: {
          valid: false,
          packing: [{ reference: "required.js", kind: "script", reason: "more than 10 MiB" }],
          findings: [
            {
              rule: "packing-required-dependency",
              message: "script required.js was omitted: more than 10 MiB",
            },
          ],
        },
      })
    }
  } finally {
    await w.cleanup()
  }
})

test.skipIf(chrome === null)(
  "render and single/matrix shot receipts retain omitted required dependencies",
  async () => {
    const w = await world()
    try {
      const repo = await w.repo("packing-render-receipts")
      await repo.write({
        ".qualitylayer/artifacts/fixture/artifact.json": config({
          source: "prototype",
          entry: "index.html",
        }),
        "prototype/index.html": page(
          "Opening fixture",
          "<main><h1>Opening fixture</h1></main>",
          '<script src="required.js"></script>',
        ).replace("<html>", '<html lang="en">'),
        "prototype/required.js": " ".repeat(ARTIFACT_FILE_MAX_BYTES + 1),
      })
      const ctx = {
        ...repo.ctx,
        env: {
          ...repo.ctx.env,
          get: (name: string) =>
            name === "QUALITYLAYER_CHROME" ? present(chrome, "chrome") : repo.ctx.env.get(name),
        },
      }
      const checked = await artifactCmd(ctx, ["check", "fixture", "--render"])
      expect(checked).toMatchObject({
        ok: true,
        data: {
          valid: false,
          verification: "source and render",
          packing: [{ reference: "required.js", kind: "script", reason: "more than 10 MiB" }],
        },
      })
      for (const flags of [[], ["--matrix"]]) {
        const shot = await artifactCmd(ctx, ["shot", "fixture", ...flags])
        expect(shot).toMatchObject({
          ok: true,
          data: {
            packing: [{ reference: "required.js", kind: "script", reason: "more than 10 MiB" }],
          },
        })
      }
    } finally {
      await w.cleanup()
    }
  },
)
