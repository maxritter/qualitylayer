import type { Ctx } from "../../ctx.ts"
import {
  ANNOTATION_ARCHIVE,
  ANNOTATION_ASSET_BYTES,
  ANNOTATION_ASSETS_BYTES,
  ANNOTATION_ASSETS_PER_RECORD,
  ANNOTATION_RECORD_BYTES,
  ANNOTATION_RECORDS,
  type ArchiveAsset,
  type ArchiveEntry,
  type ArchiveManifest,
  type ArchiveRecordProjection,
  archivePath,
  choice,
  count,
  fields,
  hash,
  list,
  type RecordOwner,
  recordHash,
  text,
  token,
  validSource,
} from "./contract.ts"
import { readRecordBytes } from "./files.ts"
import { currentRecordState } from "./owner.ts"
import { artifactRecordDocs } from "./record-aliases.ts"

const unique = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length

function asset(raw: unknown): raw is ArchiveAsset {
  if (
    !fields(raw, {
      id: token,
      name: text,
      type: text,
      bytes: count(0, ANNOTATION_ASSET_BYTES),
      state: choice("missing", "unsafe", "available"),
    })
  )
    return false
  return raw.state !== "available" || hash(raw.sha256)
}

function entry(raw: unknown): raw is ArchiveEntry {
  return fields(raw, {
    id: token,
    doc: text,
    source: choice("comments", "team-comments", "designs-comments", "designs-team-comments"),
    retainedAnswer: choice(true, false),
    bytes: count(0, ANNOTATION_RECORD_BYTES),
    sha256: hash,
    assets: list(token, ANNOTATION_ASSETS_PER_RECORD),
  })
}

export function parseArchive(raw: unknown, owner: string): ArchiveManifest {
  if (
    !fields(raw, {
      schema: choice(1),
      id: choice(ANNOTATION_ARCHIVE),
      owner: choice(owner),
      sources: list(validSource, 4),
      entries: list(entry, ANNOTATION_RECORDS),
      assets: list(asset, ANNOTATION_RECORDS * ANNOTATION_ASSETS_PER_RECORD),
    })
  )
    throw new Error("Invalid private archive manifest")
  const data = raw as ArchiveManifest
  const { sources, entries, assets } = data
  const ids = new Set(assets.map((asset) => asset.id))
  if (![sources, entries, assets].every(unique)) throw new Error("Conflicting private record ids")
  if (
    sources.reduce((total, row) => total + row.bytes, 0) > ANNOTATION_RECORD_BYTES ||
    assets.reduce((total, row) => total + row.bytes, 0) > ANNOTATION_ASSETS_BYTES ||
    entries.some((row) => row.assets.some((id) => !ids.has(id)))
  )
    throw new Error("Private archive exceeds its bounds or names an unknown asset")
  return data
}

export async function readArchiveManifest(ctx: Ctx, owner: RecordOwner) {
  const state = await currentRecordState(ctx, owner)
  const bytes = await readRecordBytes(
    ctx,
    owner,
    archivePath("manifest.json"),
    ANNOTATION_RECORD_BYTES,
  )
  if (recordHash(bytes) !== state.archive) throw new Error("Private archive manifest changed")
  return parseArchive(JSON.parse(new TextDecoder().decode(bytes)), owner.key)
}

const visible = (docs: readonly string[] | null, row: ArchiveEntry) =>
  docs === null || docs.includes(row.doc)

/** Current records only: no legacy schema, filesystem path or delivery action enters this API. */
export async function archiveRecords(
  ctx: Ctx,
  owner: RecordOwner,
): Promise<ArchiveRecordProjection[]> {
  const data = await readArchiveManifest(ctx, owner)
  const docs = owner.address.kind === "artifact" ? await artifactRecordDocs(ctx, owner, true) : null
  const assets = new Map(data.assets.map((asset) => [asset.id, asset]))
  return data.entries
    .filter((row) => visible(docs, row))
    .map((row) => ({
      ...row,
      attachments: row.assets.flatMap((id) => {
        const asset = assets.get(id)
        return asset ? [asset] : []
      }),
    }))
}

export async function readArchiveRecord(ctx: Ctx, owner: RecordOwner, id: string) {
  if (!token(id)) throw new Error("Unknown private record")
  const rows = await archiveRecords(ctx, owner)
  const found = rows.find((row) => row.id === id)
  if (!found) throw new Error("Unknown private record")
  const bytes = await readRecordBytes(
    ctx,
    owner,
    archivePath(`entries/${found.id}.json`),
    found.bytes,
  )
  if (bytes.length !== found.bytes || recordHash(bytes) !== found.sha256)
    throw new Error("Private record changed")
  return new TextDecoder("utf-8", { fatal: true }).decode(bytes)
}

export async function readArchiveAsset(ctx: Ctx, owner: RecordOwner, record: string, id: string) {
  if (!token(record) || !token(id)) throw new Error("Unknown private attachment")
  const data = await readArchiveManifest(ctx, owner)
  const docs = owner.address.kind === "artifact" ? await artifactRecordDocs(ctx, owner, true) : null
  const row = data.entries.find((row) => row.id === record && visible(docs, row))
  const found = row?.assets.includes(id) ? data.assets.find((file) => file.id === id) : undefined
  if (found?.state !== "available") throw new Error("Private attachment is unavailable")
  const bytes = await readRecordBytes(ctx, owner, archivePath(`assets/${found.id}`), found.bytes)
  if (bytes.length !== found.bytes || recordHash(bytes) !== found.sha256)
    throw new Error("Private attachment changed")
  return { name: found.name, type: "application/octet-stream", bytes }
}
