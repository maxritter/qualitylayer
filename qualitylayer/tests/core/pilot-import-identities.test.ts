import { Database } from "bun:sqlite"
import { expect, test } from "bun:test"
import { join } from "node:path"
import { scanPilotSource } from "../../src/core/memory/pilot-source/scan.ts"
import { present } from "../helpers/present.ts"
import { fixture } from "./memory-fixture.ts"
import { concept } from "./pilot-source-fixture.ts"

test("recognizing a legacy flat Markdown import binds its portable UID without rewriting it and cannot resurrect it after retirement", async () => {
  const f = await fixture()
  const file = {
    name: "invoice.md",
    content: concept(
      "Invoice rule",
      "Keep the invoice and audit write atomic.",
      "source_uid: portable-invoice\n",
    ),
  }
  expect((await f.service.importPilot({ project: "example", files: [file] })).imported).toBe(1)
  const original = present(
    (await f.service.list({ source: "pilot" })).items[0],
    '(await f.service.list({ source: "pilot" })).items[0]',
  )
  const before = await f.service.read(original.id)
  const source = await scanPilotSource({ kind: "files", files: [file] })
  const mapped = source.records.map((record) => ({ record, project: "example" }))
  expect((await f.service.importPilotRecords(mapped, 0)).alreadyImported).toBe(1)
  expect(await f.service.read(original.id)).toEqual(before)
  await f.service.retire(original.id, false)
  const edited = await scanPilotSource({
    kind: "files",
    files: [
      {
        ...file,
        content: concept(
          "Invoice rule",
          "An edited body under the same source identity.",
          "source_uid: portable-invoice\n",
        ),
      },
    ],
  })
  const changed = edited.records.map((record) => ({ record, project: "example" }))
  expect((await f.service.reviewPilotRecords(changed, 0)).conflicts).toBe(1)
  const result = await f.service.importPilotRecords(changed, 0)
  expect(result.imported).toBe(0)
  expect(result.failed).toBe(1)
  expect((await f.service.list({ source: "pilot" })).items).toHaveLength(1)
  expect((await f.service.read(original.id)).state).toBe("retired")

  const sibling = await scanPilotSource({
    kind: "files",
    files: [
      {
        name: "sibling.md",
        content: concept(
          "Sibling rule",
          "Keep this distinct lesson.",
          "source_uid: portable-sibling\n",
        ),
      },
    ],
  })
  expect(
    (
      await f.service.importPilotRecords(
        sibling.records.map((record) => ({ record, project: "example" })),
        0,
      )
    ).imported,
  ).toBe(1)
  const claim = await scanPilotSource({
    kind: "files",
    files: [
      {
        name: "sibling.md",
        content: concept(
          "Sibling rule",
          "Keep this distinct lesson.",
          "source_uid: portable-sibling\nid: portable-invoice\n",
        ),
      },
    ],
  })
  expect(
    (
      await f.service.importPilotRecords(
        claim.records.map((record) => ({ record, project: "example" })),
        0,
      )
    ).failed,
  ).toBe(1)
  expect((await f.service.list({ source: "pilot" })).items).toHaveLength(2)
  expect((await f.service.read(original.id)).state).toBe("retired")
})

test("review and locked apply block an over-capacity selection before writes while verified within-scan aliases use one slot", async () => {
  const f = await fixture(),
    catalog = new Database(join(f.home, "memory", "catalog.sqlite"))
  try {
    catalog.exec(`WITH RECURSIVE seq(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM seq WHERE n<19999)
      INSERT INTO records(id,project,origin,revision,source,visibility,state,updated,title,content,data)
      SELECT 'kept-'||n,'example','fixture-origin',1,'manual','private','retired',0,'Kept lesson','Retained history',
      json_object('schema',1,'id','kept-'||n,'project','example','origin','fixture-origin','revision',1,'kind','pattern','title','Kept lesson','content','Retained history','tags',json('[]'),'files',json('[]'),'source','manual','evidence',NULL,'visibility','private','state','retired','createdAt',0,'updatedAt',0) FROM seq`)
    const distinct = await scanPilotSource({
      kind: "files",
      files: [
        {
          name: "first.md",
          content: concept("First rule", "Keep first rule.", "source_uid: first-new\n"),
        },
        {
          name: "second.md",
          content: concept("Second rule", "Keep second rule.", "source_uid: second-new\n"),
        },
      ],
    })
    const tooMany = distinct.records.map((record) => ({ record, project: "example" }))
    await expect(f.service.reviewPilotRecords(tooMany, 0)).rejects.toThrow("room for 1")
    await expect(f.service.importPilotRecords(tooMany, 0)).rejects.toThrow("Nothing was imported")
    expect((await f.service.list({ source: "pilot" })).items).toHaveLength(0)
    expect((catalog.query("SELECT count(*) n FROM records").get() as { n: number }).n).toBe(19999)

    const aliases = await scanPilotSource({
      kind: "files",
      files: [
        {
          name: "a.md",
          content: concept(
            "One rule",
            "Keep one canonical lesson.",
            "source_uid: alias-a\nid: shared-concept\n",
          ),
        },
        {
          name: "b.md",
          content: concept(
            "One rule",
            "Keep one canonical lesson.",
            "source_uid: alias-b\nid: shared-concept\n",
          ),
        },
      ],
    })
    const one = aliases.records.map((record) => ({ record, project: "example" }))
    const review = await f.service.reviewPilotRecords(one, 0)
    expect(review.toImport).toBe(1)
    expect(review.alreadyImported).toBe(1)
    const applied = await f.service.importPilotRecords(one, 0)
    expect(applied.imported).toBe(1)
    expect(applied.alreadyImported).toBe(1)
    expect((catalog.query("SELECT count(*) n FROM records").get() as { n: number }).n).toBe(20000)
  } finally {
    catalog.close()
  }
})
