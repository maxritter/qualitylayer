import { expect, test } from "bun:test"
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { initDesignArtifact } from "../../src/core/design/store.ts"
import { syncPrdFromDesignArtifact } from "../../src/core/product/prd.ts"
import {
  initialProduct,
  readProductWorkspace,
  updateProductDocs,
} from "../../src/core/product/store.ts"

test("a product without a design keeps the one its stories first came from", async () => {
  const root = await mkdtemp(join(tmpdir(), "ql-design-link-"))
  try {
    const product = join(root, ".qualitylayer", "product")
    await mkdir(product, { recursive: true })
    const fresh = initialProduct({ name: "Billing" })
    expect(fresh.brief).toBe("")
    await writeFile(join(product, "product.json"), JSON.stringify(fresh))
    for (const name of ["checkout", "refunds"])
      expect((await initDesignArtifact(root, name)).ok).toBe(true)
    const linked = async () => {
      const read = await readProductWorkspace(root)
      return read.ok ? read.data.product.defaultDesignArtifact : read.error.message
    }

    expect((await syncPrdFromDesignArtifact(root)).ok).toBe(false)
    expect((await syncPrdFromDesignArtifact(root, "missing")).ok).toBe(false)
    expect(await linked()).toBeUndefined()

    const synced = await syncPrdFromDesignArtifact(root, "checkout")
    expect(synced.ok && synced.data.stories.map(({ screenIds }) => screenIds)).toEqual([
      ["scr_home"],
    ])
    expect(await linked()).toBe("checkout")
    // A misspelled name is refused and leaves the stories alone.
    expect((await syncPrdFromDesignArtifact(root, "chekout")).ok).toBe(false)
    const kept = await readProductWorkspace(root)
    expect(kept.ok && kept.data.prd.stories).toHaveLength(1)
    expect((await syncPrdFromDesignArtifact(root, "refunds")).ok).toBe(true)
    expect(await linked()).toBe("checkout")
    expect((await updateProductDocs(root, { defaultDesignArtifact: "refunds" })).ok).toBe(true)
    expect(await linked()).toBe("refunds")
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
