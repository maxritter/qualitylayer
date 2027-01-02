// `artifact show`: the page the person is shown becomes a version, in one go with reading it.

import { type Ctx, ok } from "../../ctx.ts"
import type { ArtifactHome } from "./store.ts"
import { versionOf } from "./versions.ts"
import { mutateJoin, waitingToJoin } from "./versions-join.ts"
import { keepVersion } from "./versions-keep.ts"
import { readArtifactSource } from "./workspace.ts"
import { withVersions } from "./workspace-lock.ts"

/**
 * What is shown is a version from now on; one that follows another artifact takes its versions in.
 * `touch` marks the file as shown, under the same lock its text is read and kept under.
 */
export function showVersion(
  ctx: Ctx,
  home: ArtifactHome,
  file: string,
  { note, touch }: { note: string | undefined; touch: () => Promise<unknown> },
) {
  return withVersions(ctx, home, async () => {
    await touch()
    const source = await readArtifactSource(ctx, home, file)
    if (!source.ok) return source
    const { html, revision } = source.data
    await keepVersion({ ctx, home, file, html, note })
    const shown = (await versionOf(ctx, home, file)).version !== undefined
    const older = shown ? await waitingToJoin(ctx, home, file) : undefined
    const change = { action: "join" as const, older: [older ?? ""], expected: revision }
    const joined = older ? await mutateJoin(ctx, home, file, change) : ok(null)
    if (!joined.ok) return joined
    const { version } = await versionOf(ctx, home, file)
    return ok({ revision, ...(version ? { version } : {}), ...(older ? { earlier: [older] } : {}) })
  })
}
