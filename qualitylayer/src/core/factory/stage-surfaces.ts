// The page a stage mounts when its file leaves `surface` out: by the stage's name, as people expect it.

import { EXT, extensionOf, type Fields } from "./document-values.ts"
import { isRecord, recordOrEmpty } from "./plain-record.ts"

const BY_NAME: ReadonlyMap<string, string> = new Map([
  ["plan", "plan"],
  ["implement", "build"],
  ["verify", "verify"],
])

export const stagesIn = (doc: Fields): Fields => recordOrEmpty(recordOrEmpty(doc.blueprint).stages)

/** An agent works through it alone: no Plan, build or Verify page is opened. */
export const runsAlone = ({ runs, kind }: Fields): boolean =>
  runs === "background" || kind === "automation"

/** Writes the surface into every stage that leaves it out. */
export function nameSurfaces(doc: Fields): void {
  const root = doc[EXT]
  if (!isRecord(root)) return
  for (const [key, stage] of Object.entries(stagesIn(doc))) {
    if (!isRecord(stage) || extensionOf(stage).surface !== undefined) continue
    const surface = (runsAlone(root) ? undefined : BY_NAME.get(key)) ?? "stage"
    stage[EXT] = { ...extensionOf(stage), surface }
  }
}
