import { relative, sep } from "node:path"
import type { Ctx } from "../../ctx.ts"
import {
  appendArtifactSnapshot,
  artifactArchiveStatus,
  readArtifactSnapshot,
} from "../records/artifact-archive.ts"
import {
  ARTIFACT_RECORD_LAYOUTS,
  type ArtifactAnnotationStatus,
  type ArtifactRecordRef,
  object,
  type RecordOwner,
} from "../records/contract.ts"
import { readOptionalRecordBytes } from "../records/files.ts"
import {
  deriveRecordOwner,
  inspectArtifactRecordOwner,
  registeredRecordRoots,
} from "../records/owner.ts"
import {
  artifactAliasPending,
  artifactRecordDocs,
  recoverArtifactAlias,
} from "../records/record-aliases.ts"
import { pidAlive } from "../self.ts"

/** No stage or fabricated Task is needed to identify the retired fixed project store. */
export function refuseStandaloneAnnotationWrite(ctx: Ctx, holder: { runtimeDir: string }) {
  const file = relative(ctx.home, holder.runtimeDir).split(sep).join("/")
  if (/^projects\/[A-Za-z0-9][A-Za-z0-9._-]*\/(artifacts|designs)$/.test(file))
    throw new Error("Standalone artifact feedback is retired; its history is read-only.")
}

async function hasArtifactAuthority(ctx: Ctx, owner: RecordOwner) {
  for (const [file, maximum] of [
    ["records/annotations-v1/artifact-head.json", 64 * 1024],
    ["annotation-migration.json", 64 * 1024],
    ["records/artifact-aliases-v1.json", 8 * 1024 * 1024],
  ] as const)
    if ((await readOptionalRecordBytes(ctx, owner, file, maximum)) !== null) return true
  return false
}

/** Fixed-layout selection preserves an existing durable owner when a late writer creates its sibling. */
export async function artifactRecordOwnerAtRoot(
  ctx: Ctx,
  projectId: string,
  root: string,
  file: string,
) {
  const owners = ARTIFACT_RECORD_LAYOUTS.map((storage) =>
    deriveRecordOwner(ctx.home, { kind: "artifact", projectId, root, file, storage }),
  )
  const present: RecordOwner[] = [],
    authorities: RecordOwner[] = []
  let fault: unknown
  for (const owner of owners) {
    try {
      if ((await inspectArtifactRecordOwner(ctx, owner)) === "missing") continue
      present.push(owner)
      if (await hasArtifactAuthority(ctx, owner)) authorities.push(owner)
    } catch (cause) {
      fault ??= cause
    }
  }
  if (authorities.length > 1)
    throw Object.assign(new Error("Competing artifact record authorities"), {
      code: "artifact_alias_conflict",
    })
  const owner = authorities[0] ?? present[0] ?? owners[0]
  if (!owner || (!present.length && fault)) throw fault ?? new Error("Artifact owner unavailable")
  return { owner, present: present.length > 0, fault: fault !== undefined }
}

export async function artifactAnnotationOwner(ctx: Ctx, projectId: string, file: string) {
  for (const root of await registeredRecordRoots(ctx, projectId)) {
    try {
      return await artifactRecordOwnerAtRoot(ctx, projectId, root, file)
    } catch (cause) {
      if ((cause as NodeJS.ErrnoException).code !== "ENOENT") throw cause
    }
  }
  throw new Error("This artifact has no live registered owner")
}

async function legacyWorkerBusy(ctx: Ctx, owner: RecordOwner) {
  if (owner.address.kind !== "artifact") throw new Error("Standalone artifact owner required")
  for (const storage of ARTIFACT_RECORD_LAYOUTS) {
    const candidate = deriveRecordOwner(ctx.home, { ...owner.address, storage })
    if ((await inspectArtifactRecordOwner(ctx, candidate)) === "missing") continue
    const bytes = await readOptionalRecordBytes(ctx, candidate, "answers.json", 64 * 1024)
    if (!bytes) continue
    try {
      const run: unknown = JSON.parse(new TextDecoder("utf8", { fatal: true }).decode(bytes))
      if (!object(run)) return true
      if (!Number.isSafeInteger(run.pid) || Number(run.pid) <= 0) return true
      if (pidAlive(Number(run.pid))) return true
    } catch {
      return true
    }
  }
  return false
}

// Until version 17: a project's own `artifacts/comments.json`, which 15.x kept read-only.
export async function standaloneAnnotationStatus(
  ctx: Ctx,
  projectId: string,
  file: string,
): Promise<ArtifactAnnotationStatus> {
  const selected = await artifactAnnotationOwner(ctx, projectId, file)
  if (!selected.present) return { state: "absent", snapshots: [] }
  const docs = await artifactRecordDocs(ctx, selected.owner, true)
  const status = await artifactArchiveStatus(ctx, selected.owner, docs)
  if (selected.fault) return { ...status, state: "preserved", reason: "fault" }
  if (JSON.stringify(docs) !== JSON.stringify(await artifactRecordDocs(ctx, selected.owner, true)))
    throw new Error("Artifact identity changed during history read")
  return (await artifactAliasPending(ctx, selected.owner))
    ? { ...status, state: "preserved", reason: "changed" }
    : status
}

export async function upgradeStandaloneAnnotations(ctx: Ctx, projectId: string, file: string) {
  const selected = await artifactAnnotationOwner(ctx, projectId, file)
  if (!selected.present) return { state: "absent" as const, snapshots: [] }
  if (selected.fault)
    return { state: "preserved" as const, reason: "fault" as const, snapshots: [] }
  const owner = await recoverArtifactAlias(ctx, selected.owner)
  const docs = await artifactRecordDocs(ctx, owner)
  if (await legacyWorkerBusy(ctx, owner))
    return {
      ...(await artifactArchiveStatus(ctx, owner, docs)),
      state: "preserved" as const,
      reason: "busy" as const,
    }
  return appendArtifactSnapshot(ctx, owner, docs)
}

export async function standaloneAnnotationSnapshot(
  ctx: Ctx,
  address: { projectId: string; file: string },
  ref: ArtifactRecordRef,
) {
  const { projectId, file } = address
  const { snapshot, entry, asset } = ref
  const { owner, present } = await artifactAnnotationOwner(ctx, projectId, file)
  if (!present) throw new Error("Standalone history is unavailable")
  return readArtifactSnapshot(ctx, owner, await artifactRecordDocs(ctx, owner, true), {
    snapshot: snapshot,
    entry: entry,
    asset: asset,
  })
}
