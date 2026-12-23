import { join } from "node:path"
import { LASTING_ARTIFACTS } from "./format.ts"
import type { LastingRead } from "./lasting.ts"
import type { ArtifactHome } from "./store.ts"

/** Why a lasting artifact that is an application's own source, or archived, is only read here. */
export const LASTING_FIXED =
  "This lasting artifact is read-only here: it is archived, or its pages are the project's own source. Draft on it in a task and fold the draft in at Verify."

/**
 * The home of one lasting artifact: its project, with the folder its pages are in. Its canvas and
 * revisions are kept like a project draft's; its pages are written only when they are its own.
 */
export function lastingHome(
  home: Extract<ArtifactHome, { scope: "project" }>,
  read: Pick<LastingRead, "name" | "config" | "folder">,
): Extract<ArtifactHome, { scope: "project" }> {
  return {
    ...home,
    lasting: {
      name: read.name,
      dir: join(home.root, ...read.folder.split("/")),
      fixed:
        read.config.archivedAt !== undefined || read.folder !== `${LASTING_ARTIFACTS}/${read.name}`,
    },
  }
}
