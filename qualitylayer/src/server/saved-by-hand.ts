// Another way than on the page itself that the person writes it: its source, a restored version, a
// variation taken as the page. It keeps the page's age and joins what the page's agent is told.

import { noteHandSave } from "../core/artifact/page-edit.ts"
import type { ArtifactHome } from "../core/artifact/store.ts"
import { keepVersion } from "../core/artifact/versions.ts"
import { readArtifactSource } from "../core/artifact/workspace.ts"
import { byHand } from "../core/stop/hand-edit.ts"
import type { Ctx, Result } from "../ctx.ts"

/** `step`: it also joins what Undo takes back; a canvas has put its own changes there already. */
export async function savedByHand<T>(
  ctx: Ctx,
  { home, file, step }: { home: ArtifactHome; file: string; step: boolean },
  write: () => Promise<Result<T>>,
): Promise<Result<T>> {
  const before = await readArtifactSource(ctx, home, file)
  const done = await byHand(ctx, home, file, write)
  if (done.ok && before.ok) {
    const after = await readArtifactSource(ctx, home, file)
    if (after.ok) await keepVersion({ ctx, home, file, html: after.data.html, byYou: true })
    if (after.ok)
      await noteHandSave(
        { ctx, home, file },
        { from: before.data.revision, to: after.data.revision },
        step,
      )
  }
  return done
}
