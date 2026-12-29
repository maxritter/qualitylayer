// A renamed or copied artifact keeps the variations beside it; losing them loses a person's work.
import { afterAll, expect, test } from "bun:test"
import { projectHome } from "../../src/cli/commands/artifact-shared.ts"
import { runCanvas } from "../../src/core/artifact/canvas.ts"
import { mutateArtifact, readArtifactSource } from "../../src/core/artifact/workspace.ts"
import { page } from "../helpers/shareWorld.ts"
import { cleanWorlds, unwrap, world } from "../helpers/stopWorld.ts"

afterAll(cleanWorlds)

test("a renamed page keeps its variations, and a copy gets its own", async () => {
  const { ctx, repo } = await world()
  const home = projectHome(repo)
  const names = async (file: string) =>
    unwrap(await runCanvas(ctx, home, file)).frames.map((frame) => frame.name)
  const revision = async (file: string) =>
    unwrap(await readArtifactSource(ctx, home, file)).revision
  const [first, renamed, copied] = ["docs/artifacts/one.html", "docs/artifacts/two.html"].concat(
    "docs/artifacts/three.html",
  ) as [string, string, string]
  unwrap(
    await mutateArtifact(ctx, home, first, { action: "write", expected: "0", html: page("One") }),
  )
  const canvas = unwrap(await runCanvas(ctx, home, first))
  const forked = unwrap(
    await runCanvas(ctx, home, first, {
      ...{ kind: "fork", from: "main", expected: canvas.revision },
      sourceRevision: await revision(first),
    }),
  )
  expect(forked.frames).toHaveLength(2)

  const to = (action: "rename" | "copy", name: string, expected: string) =>
    ({ action, name, expected }) as const
  unwrap(await mutateArtifact(ctx, home, first, to("rename", "two", await revision(first))))
  expect(await names(renamed)).toEqual(forked.frames.map((frame) => frame.name))
  unwrap(await mutateArtifact(ctx, home, renamed, to("copy", "three", await revision(renamed))))
  const copy = unwrap(await runCanvas(ctx, home, copied))
  expect(copy.frames.map((frame) => frame.name)).toEqual(await names(renamed))
  // Its variation is another one, so an edit of the copy never reaches the first page.
  expect(copy.frames[1]?.source).not.toBe(forked.frames[1]?.source as string)
})
