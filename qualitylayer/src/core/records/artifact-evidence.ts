import type { Ctx } from "../../ctx.ts"
import {
  ANNOTATION_ARCHIVE,
  ANNOTATION_ASSET_BYTES,
  type ArchiveAsset,
  type ArchiveManifest,
  type ArchiveRecordProjection,
  type ArtifactRecordRef,
  archivePath,
  jsonBytes,
  type RecordOwner,
  recordHash,
} from "./contract.ts"
import { readRecordBytes, recordFileIO } from "./files.ts"
import { buildAnnotationArchive } from "./legacy-archive.ts"
import type { LegacyAttachmentCopy } from "./legacy-attachments.ts"
import { annotationSourceIndex, readAnnotationSources } from "./legacy-sources.ts"

export type ArtifactCapture = Awaited<ReturnType<typeof captureArtifactAnnotations>>
type Capture = ArtifactCapture
export const artifactSnapshotData = (capture: Capture) => ({
  ...capture.manifest,
  artifactWitnesses: capture.witnesses,
})
export const artifactCaptureId = (capture: Capture) =>
  recordHash(jsonBytes(artifactSnapshotData(capture)))
export function projectArtifactEntries(
  data: ArchiveManifest,
  docs: readonly string[],
): ArchiveRecordProjection[] {
  const assets = new Map(data.assets.map((row) => [row.id, row]))
  return data.entries
    .filter((row) => docs.includes(row.doc))
    .map((row) => ({
      ...row,
      attachments: row.assets.flatMap((id) => assets.get(id) ?? []),
    }))
}

function rawSources(capture: Capture): ArchiveRecordProjection[] {
  return capture.sources
    .filter((source) => source.invalid)
    .map((source) => ({
      id: `source-${source.id}`,
      doc: "",
      source: source.id,
      retainedAnswer: false,
      bytes: source.bytes,
      sha256: source.sha256,
      assets: [],
      attachments: [],
    }))
}

export function currentArtifactEvidence(capture: Capture, docs: readonly string[]) {
  return {
    id: artifactCaptureId(capture),
    entries: [...projectArtifactEntries(capture.manifest, docs), ...rawSources(capture)],
    invalid: capture.sources.some((source) => source.invalid === true),
  }
}

type EvidenceSource = {
  entries: ArchiveRecordProjection[]
  record(row: ArchiveRecordProjection): Promise<Uint8Array | undefined>
  asset(file: ArchiveAsset): Promise<Uint8Array | undefined>
}

export function capturedArtifactEvidence(
  capture: Capture,
  docs: readonly string[],
): EvidenceSource {
  return {
    entries: currentArtifactEvidence(capture, docs).entries,
    record: async (row) =>
      row.id.startsWith("source-")
        ? capture.sources.find((source) => `source-${source.id}` === row.id)?.original
        : capture.outputs.find((output) => output.file === archivePath(`entries/${row.id}.json`))
            ?.bytes,
    asset: async (file) => capture.copies.find((copy) => copy.asset.id === file.id)?.bytes,
  }
}

export function retainedArtifactEvidence(
  ctx: Ctx,
  owner: RecordOwner,
  snapshot: { data: ArchiveManifest; docs: readonly string[]; prefix: string },
): EvidenceSource {
  return {
    entries: projectArtifactEntries(snapshot.data, snapshot.docs),
    record: (row) =>
      readRecordBytes(ctx, owner, `${snapshot.prefix}entries/${row.id}.json`, row.bytes),
    asset: (file) => readRecordBytes(ctx, owner, `${snapshot.prefix}assets/${file.id}`, file.bytes),
  }
}

function evidenceText(bytes: Uint8Array) {
  try {
    return new TextDecoder("utf8", { fatal: true }).decode(bytes)
  } catch {
    return jsonBytes({ encoding: "base64", bytes: Buffer.from(bytes).toString("base64") })
  }
}

export async function readArtifactEvidence(source: EvidenceSource, ref: ArtifactRecordRef) {
  const row = source.entries.find((row) => row.id === ref.entry)
  if (!row) throw new Error("Unknown standalone record")
  if (ref.asset !== undefined) {
    const file = row.attachments.find((file) => file.id === ref.asset && file.state === "available")
    if (!file) throw new Error("Standalone attachment is unavailable")
    const bytes = await source.asset(file)
    if (!bytes || recordHash(bytes) !== file.sha256)
      throw new Error("Standalone attachment changed")
    return { name: file.name, bytes }
  }
  const bytes = await source.record(row)
  if (!bytes || recordHash(bytes) !== row.sha256) throw new Error("Standalone record changed")
  return evidenceText(bytes)
}

export type ArtifactSourceWitness = {
  storage: string
  file: string
  identity: string
  version: string
  sha256: string
}
/** Standalone evidence never enters answer conversion, including unknown historical kinds. */
export async function captureArtifactAnnotations(ctx: Ctx, owner: RecordOwner) {
  if (owner.address.kind !== "artifact") throw new Error("Standalone artifact owner required")
  const rows = await readAnnotationSources(ctx, owner, true)
  const witnesses: ArtifactSourceWitness[] = rows.map((source) => ({
    storage:
      source.owner.address.kind === "artifact"
        ? (source.owner.address.storage ?? "artifacts")
        : "task",
    file: `${source.id.replace(/^designs-/, "")}.json`,
    identity: source.identity as string,
    version: source.version as string,
    sha256: source.sha256,
  }))
  try {
    const archive = await buildAnnotationArchive(ctx, owner, rows)
    for (const copy of archive.copies) {
      if (!copy.source || !copy.bytes) continue
      const io = await recordFileIO(ctx, copy.source.owner)
      if (!io.snapshot) throw new Error("Native artifact snapshot I/O is unavailable")
      const captured = await io.snapshot(copy.source.file, ANNOTATION_ASSET_BYTES)
      if (!captured || recordHash(captured.bytes) !== copy.asset.sha256)
        throw new Error("Artifact attachment changed while capturing")
      const address = copy.source.owner.address
      witnesses.push({
        storage: address.kind === "artifact" ? (address.storage ?? "artifacts") : "task",
        file: copy.source.file,
        identity: captured.identity,
        version: captured.version,
        sha256: recordHash(captured.bytes),
      })
    }
    return { sources: rows, witnesses, ...archive }
  } catch {
    // Unsafe or malformed attachment metadata still leaves the exact bounded stores readable.
    for (const source of rows) source.invalid = true
    const manifest: ArchiveManifest = {
      schema: 1,
      id: ANNOTATION_ARCHIVE,
      owner: owner.key,
      sources: annotationSourceIndex(rows),
      entries: [],
      assets: [],
    }
    return {
      sources: rows,
      witnesses,
      manifest,
      copies: [] as LegacyAttachmentCopy[],
      outputs: [] as { file: string; bytes: Uint8Array }[],
    }
  }
}
