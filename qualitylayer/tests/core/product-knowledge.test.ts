import { expect, test } from "bun:test"
import { cp, mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { resolveRepo } from "../../src/core/paths.ts"
import { productContext, productRead, productSearch } from "../../src/core/product/knowledge.ts"
import {
  productSessionGuidance,
  productTaskGuidance,
} from "../../src/core/product/knowledge-prompt.ts"
import {
  changeProduct,
  importMakekitWithLibrary,
  libraryStatus,
  previewMakekit,
} from "../../src/core/product/library.ts"
import { updateProductDocs } from "../../src/core/product/store.ts"
import { type Result, realCtx } from "../../src/ctx.ts"

function data<T>(result: Result<T>): T {
  if (!result.ok) throw new Error(result.error.message)
  return result.data
}

test("linked knowledge tracks the chosen copy; editable imports and previous references retain their boundaries", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "ql-product-knowledge-"))
  try {
    const root = join(tmp, "checkout")
    const folder = join(tmp, "makekit")
    await mkdir(root)
    await mkdir(join(folder, "research", "analyses"), { recursive: true })
    const ctx = {
      ...realCtx({
        cwd: root,
        env: { HOME: tmp, QUALITYLAYER_HOME: join(tmp, "state"), PATH: process.env.PATH },
      }),
      makekitApp: async () => "/fake/MakeKit.app",
    }
    await ctx.git.run(root, ["init", "-q"])
    const repo = data(await resolveRepo(ctx))
    const write = (name: string, value: string) => writeFile(join(folder, name), value)
    await write(
      "product.json",
      JSON.stringify({ id: "prd_booking", name: "Booking", brief: "Book a visit" }),
    )
    await write("principles.md", "## Original principle\n- Id: pri_booking\n")
    await write(
      "research/analyses/ana_booking.md",
      "---\nid: ana_booking\nquestion: Who books?\nclaims:\n  - id: c1\n    text: Family carers book for others\n---\nParent analysis\n",
    )
    await importMakekitWithLibrary(ctx, repo, folder).then(data)
    await write("principles.md", "## Updated principle\n- Id: pri_booking\n")
    expect(data(await productContext(ctx, repo)).principles[0]?.title).toBe("Original principle")
    const preview = data(await previewMakekit(folder))
    const before = data(await libraryStatus(ctx, repo))
    await changeProduct(ctx, repo, {
      action: "link",
      sourceDir: folder,
      sourceRevision: preview.revision,
      revision: before.revision,
    }).then(data)
    const linked = data(await productContext(ctx, repo))
    expect(linked.principles[0]?.title).toBe("Updated principle")
    expect(linked.source.mode).toBe("linked")
    expect(await updateProductDocs(root, { brief: "Do not replace a linked brief" })).toMatchObject(
      { ok: false },
    )
    const guidance = await productSessionGuidance(ctx, {
      cwd: root,
      session: "test-session",
      query: "Improve family booking",
    })
    expect(guidance).toContain("designOps")
    expect(guidance).toContain("Updated principle")
    expect(guidance).toContain("qualitylayer product")
    expect(guidance).not.toContain(folder)
    expect(
      await productSessionGuidance(ctx, {
        cwd: root,
        session: "test-session",
        query: "Show git status",
      }),
    ).toBeNull()
    const results = data(await productSearch(ctx, repo, { kind: "claim" }))
    const claim = results.hits[0]
    if (!claim) throw new Error("Missing claim")
    expect(data(await productRead(ctx, repo, { ref: claim.ref })).text).toBe(
      "Family carers book for others",
    )
    expect(claim.backlinks.length + claim.related.length).toBeGreaterThan(0)
    const pinnedRef = linked.principles[0]?.ref
    if (!pinnedRef) throw new Error("Missing principle reference")
    const runtimeDir = join(tmp, "approval")
    await mkdir(runtimeDir)
    await writeFile(
      join(runtimeDir, "plan-approved.md"),
      `## Done means\nVerify the previous Product rule ${pinnedRef}.\n`,
    )
    await write("principles.md", "## Third principle\n- Id: pri_booking\n")
    expect(data(await productContext(ctx, repo)).principles[0]?.title).toBe("Third principle")
    expect(await productRead(ctx, repo, { ref: claim.ref })).toMatchObject({ ok: false })
    const approved = await productTaskGuidance(ctx, repo, {
      query: "Improve family booking",
      task: { ui: true, stage: "verify", runtimeDir },
    })
    expect(approved).toContain(pinnedRef)
    expect(approved).not.toContain("Third principle")
    await mkdir(join(folder, "components"))
    await write("components/cmp_partial.json", "{")
    expect(await productContext(ctx, repo)).toMatchObject({ ok: false, error: { code: "held" } })
    await write(
      "components/cmp_partial.json",
      JSON.stringify({
        id: "cmp_partial",
        name: "Future component",
        shadcn: "Unknown",
        props: { name: { type: "string" } },
      }),
    )
    expect(data(await productSearch(ctx, repo, { kind: "component" })).hits[0]).toMatchObject({
      title: "Future component",
      unsupported: true,
    })
    const lookup = async (id: string) => {
      const match = data(
        await productSearch(ctx, repo, { kind: "component", query: id }),
      ).hits.find((hit) => hit.id === id)
      if (!match) throw Error("Component was not catalogued")
      return data(await productRead(ctx, repo, { ref: match.ref }))
    }
    expect(await lookup("cmp_partial")).not.toHaveProperty("designOps")
    const label = { id: "cmp_label", name: "Label", shadcn: "Label", props: {} }
    const person = {
      id: "cmp_person",
      name: "Selected person",
      shadcn: "composite",
      locked: true,
      props: {},
      body: { id: "ins_label", componentId: "cmp_label" },
    }
    await write("components/cmp_label.json", JSON.stringify(label))
    await write("components/cmp_person.json", JSON.stringify(person))
    const result = await lookup("cmp_person")
    expect(result.designOps).toEqual([
      { op: "addComponent", component: label },
      { op: "addComponent", component: person },
    ])
    await write("components/cmp_label.json", JSON.stringify({ ...label, name: "New label" }))
    expect(await productRead(ctx, repo, { ref: result.record.ref })).toMatchObject({ ok: false })
    await rename(folder, join(tmp, "moved"))
    expect(await productContext(ctx, repo)).toMatchObject({ ok: false })
    await cp(join(tmp, "moved"), folder, { recursive: true })
    expect(await productContext(ctx, repo)).toMatchObject({
      ok: false,
      error: { code: "not_owner" },
    })
  } finally {
    await rm(tmp, { recursive: true, force: true })
  }
})
