import type { Ctx } from "../../ctx.ts"
import { parseArchive } from "./archive.ts"
import {
  ANNOTATION_ARCHIVE,
  ANNOTATION_ASSETS_BYTES,
  ANNOTATION_RECORD_BYTES,
  type ArchiveEntry,
  type ArchiveManifest,
  archivePath,
  jsonBytes,
  type RecordOwner,
  recordHash,
} from "./contract.ts"
import { type LegacyAttachmentCopy, readLegacyAttachment } from "./legacy-attachments.ts"
import {
  type AnnotationSource,
  annotationSourceIndex,
  legacySourceOwners,
} from "./legacy-sources.ts"

export async function buildAnnotationArchive(
  ctx: Ctx,
  owner: RecordOwner,
  rows: AnnotationSource[],
) {
  const owners = await legacySourceOwners(ctx, owner)
  const entries: ArchiveEntry[] = []
  const copies: LegacyAttachmentCopy[] = []
  let assetBytes = 0
  const outputs: { file: string; bytes: Uint8Array }[] = []
  for (const source of rows) {
    outputs.push({ file: archivePath(`sources/${source.id}.json`), bytes: source.original })
    for (const [index, row] of source.rows.entries()) {
      const id = `${source.id}-${index + 1}`
      const bytes = new TextEncoder().encode(jsonBytes(row))
      const assets: string[] = []
      for (const [n, raw] of (Array.isArray(row.files) ? row.files : []).entries()) {
        const copy = await readLegacyAttachment(
          ctx,
          source.owner,
          row,
          raw,
          `${id}-${n + 1}`,
          owners,
        )
        assetBytes += copy.asset.bytes
        if (assetBytes > ANNOTATION_ASSETS_BYTES)
          throw new Error("Archive attachments exceed the owner budget")
        copies.push(copy)
        assets.push(copy.asset.id)
      }
      entries.push({
        id,
        doc: row.doc,
        source: source.id,
        retainedAnswer:
          owner.address.kind === "task" && source.id === "comments" && row.kind !== undefined,
        bytes: bytes.length,
        sha256: recordHash(bytes),
        assets,
      })
      outputs.push({ file: archivePath(`entries/${id}.json`), bytes })
    }
  }
  const manifest: ArchiveManifest = {
    schema: 1,
    id: ANNOTATION_ARCHIVE,
    owner: owner.key,
    sources: annotationSourceIndex(rows),
    entries,
    assets: copies.map((copy) => copy.asset),
  }
  parseArchive(manifest, owner.key)
  if (Buffer.byteLength(jsonBytes(manifest)) > ANNOTATION_RECORD_BYTES)
    throw new Error("Archive manifest is full; originals were kept")
  return { manifest, copies, outputs }
}
