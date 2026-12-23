// The converted state of a task's or artifact's old annotations, for tests of its readers: the
// archive, the kept answers and the completion marker. QualityLayer itself never writes the archive.

import type { ArchiveSource } from "../../src/core/records/contract.ts"
import {
  ANNOTATION_RECORD_BYTES,
  ANSWERS_FILE,
  type AnnotationMigration,
  archivePath,
  jsonBytes,
  MIGRATION_FILE,
  migrationState,
  type RecordOwner,
  recordHash,
} from "../../src/core/records/contract.ts"
import { readRecordBytes, recordFileIO, writeRecordText } from "../../src/core/records/files.ts"
import { buildAnnotationArchive } from "../../src/core/records/legacy-archive.ts"
import {
  annotationSourceIndex,
  readAnnotationSources,
} from "../../src/core/records/legacy-sources.ts"
import { itemAnswerBytes } from "../../src/core/task/item-answer-store.ts"
import {
  type AnswerAuthority,
  itemAnswerRecord,
  retainItemAnswer,
} from "../../src/core/task/item-answers.ts"
import type { Ctx } from "../../src/ctx.ts"

/** Marks an owner's conversion as begun: its readers refuse the old files until it is complete. */
export async function prepareAnnotationMigration(
  ctx: Ctx,
  owner: RecordOwner,
  authority: AnswerAuthority,
): Promise<AnnotationMigration> {
  const sources: ArchiveSource[] = annotationSourceIndex(await readAnnotationSources(ctx, owner))
  const prepared: AnnotationMigration = {
    schema: 1,
    owner: owner.key,
    status: "incomplete",
    sources,
    authority: recordHash(jsonBytes(authority)),
  }
  await writeRecordText(ctx, owner, MIGRATION_FILE, jsonBytes(prepared))
  return prepared
}

/** Writes the archive and the answers of a prepared owner, then the completion marker. */
export async function migrateAnnotationHistory(
  ctx: Ctx,
  owner: RecordOwner,
  authority: AnswerAuthority,
): Promise<AnnotationMigration> {
  const marker = await readRecordBytes(ctx, owner, MIGRATION_FILE, ANNOTATION_RECORD_BYTES)
  const prepared = migrationState(JSON.parse(new TextDecoder().decode(marker)), owner.key)
  const rows = await readAnnotationSources(ctx, owner)
  const kept = rows
    .filter((source) => source.id === "comments" || source.id === "designs-comments")
    .flatMap((source) =>
      source.rows.flatMap((row, index) =>
        row.kind === undefined
          ? []
          : [
              {
                ...retainItemAnswer(itemAnswerRecord(row), authority),
                archiveEntry: `${source.id}-${index + 1}`,
              },
            ],
      ),
    )
  const archive = await buildAnnotationArchive(ctx, owner, rows)
  const io = await recordFileIO(ctx, owner)
  const write = (file: string, bytes: Uint8Array) => io.write(file, bytes, false)
  const encode = (text: string) => new TextEncoder().encode(text)
  const manifest = jsonBytes(archive.manifest)
  const answers = itemAnswerBytes(owner, kept)
  for (const output of archive.outputs) await write(output.file, output.bytes)
  for (const copy of archive.copies)
    if (copy.bytes) await write(archivePath(`assets/${copy.asset.id}`), copy.bytes)
  await write(archivePath("manifest.json"), encode(manifest))
  await write(ANSWERS_FILE, encode(answers))
  const complete: AnnotationMigration = {
    ...prepared,
    status: "complete",
    archive: recordHash(manifest),
    answers: recordHash(answers),
  }
  await writeRecordText(ctx, owner, MIGRATION_FILE, jsonBytes(complete))
  return complete
}
