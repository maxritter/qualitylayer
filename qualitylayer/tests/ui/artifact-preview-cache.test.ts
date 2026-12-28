import { expect, test } from "bun:test"
import { previewCache } from "../../src/ui/artifact/preview-cache.ts"

test("warm previews are isolated by API and authorized task/person and still refresh permission", async () => {
  const owner = {},
    first = previewCache(owner, "task:anna"),
    second = previewCache(owner, "task:ben")
  await first.load("page", async () => "Anna's source")
  expect(first.read("page")?.text).toBe("Anna's source")
  expect(second.read("page")).toBeUndefined()
  expect(previewCache({}, "task:anna").read("page")).toBeUndefined()
  await expect(
    first.load("page", async () => {
      throw new Error("Permission changed")
    }),
  ).rejects.toThrow("Permission changed")
  expect(first.read("page")).toBeUndefined()
})

test("simultaneous previews share one in-flight read, retain crop geometry, and later reads refresh", async () => {
  const cache = previewCache({}, "task")
  let finish!: (text: string) => void
  let calls = 0
  const load = () => {
    calls++
    return new Promise<string>((resolve) => {
      finish = resolve
    })
  }
  const first = cache.load("page", load),
    second = cache.load("page", load)
  expect(calls).toBe(1)
  finish("source")
  await Promise.all([first, second])
  cache.layout("page", "source", { width: 1200, height: 900, parts: [] })
  expect(cache.read("page")?.layout?.width).toBe(1200)
  await cache.load("page", async () => "new source")
  expect(cache.read("page")).toEqual({ text: "new source" })
})

test("the preview cache evicts old pages and refuses an oversized page", async () => {
  const cache = previewCache({}, "task")
  for (let index = 0; index < 12; index++) await cache.load(String(index), async () => "source")
  expect(cache.read("0")).toBeUndefined()
  expect(cache.read("11")?.text).toBe("source")
  await cache.load("large", async () => "x".repeat(5 * 1024 * 1024))
  expect(cache.read("large")).toBeUndefined()
})

const shape = { width: 1440, height: 2400, parts: [] }

test("a page's geometry outlives its text, so an embed's box is known without a page in memory", async () => {
  const cache = previewCache({}, "task")
  await cache.load("page", async () => "source")
  cache.layout("page", "source", shape)
  // The page is too big to keep, but the geometry is a few bytes and stays.
  await cache.load("page", async () => "x".repeat(5 * 1024 * 1024))
  expect(cache.read("page")).toBeUndefined()
  expect(cache.shape("page")).toEqual(shape)
  // Geometry is isolated like the page: another person's cache of the same owner never sees it.
  expect(previewCache({}, "task").shape("page")).toBeUndefined()
})

test("geometry is bounded, and a refused read or a removal forgets it with the page", async () => {
  const cache = previewCache({}, "task")
  for (let index = 0; index < 100; index++) cache.layout(`page${index}`, "", shape)
  expect(cache.shape("page0")).toBeUndefined()
  expect(cache.shape("page99")).toEqual(shape)
  cache.layout("gone", "", shape)
  cache.remove("gone")
  expect(cache.shape("gone")).toBeUndefined()
  cache.layout("denied", "", shape)
  await expect(
    cache.load("denied", async () => {
      throw new Error("Permission changed")
    }),
  ).rejects.toThrow("Permission changed")
  expect(cache.shape("denied")).toBeUndefined()
})

test("geometry stays bounded for pages with the most parts the bridge accepts", () => {
  const cache = previewCache({}, "task")
  const parts = Array.from({ length: 200 }, (_, index) => ({
    id: `s${index}`,
    label: "x".repeat(200),
    top: index,
    left: 0,
    width: 100,
    height: 10,
  }))
  for (let index = 0; index < 64; index++)
    cache.layout(`page${index}`, "", { width: 1440, height: 9000, parts })
  // 1 MiB holds three such pages (about 300 KiB each); the oldest go first.
  let kept = 0
  for (let index = 0; index < 64; index++) if (cache.shape(`page${index}`)) kept++
  expect(kept).toBeLessThanOrEqual(4)
  expect(cache.shape("page63")?.parts).toHaveLength(200)
  expect(cache.shape("page0")).toBeUndefined()
})

test("the page budget is untouched by geometry: eight pages, 8 MiB", async () => {
  const cache = previewCache({}, "task")
  await cache.load("page", async () => "source")
  cache.layout("page", "source", shape)
  expect(cache.read("page")).toEqual({ text: "source", layout: shape })
  await cache.load("page", async () => "new source")
  expect(cache.read("page")).toEqual({ text: "new source" })
  // Eight pages and 8 MiB remain the limits: a ninth evicts the oldest.
  for (let index = 0; index < 9; index++) await cache.load(`p${index}`, async () => "source")
  expect(cache.read("p0")).toBeUndefined()
  expect(cache.read("p8")?.text).toBe("source")
})

test("a page read before the person changed it neither takes its place nor answers a later read", async () => {
  const cache = previewCache({}, "me")
  const reads: ((text: string) => void)[] = []
  const read = () => new Promise<string>((resolve) => reads.push(resolve))
  const early = cache.load("a.html", read)
  cache.write("a.html", "mine")
  const later = cache.load("a.html", read)
  reads[0]?.("before")
  expect(await early).toBe("before")
  expect(cache.read("a.html")?.text).toBe("mine")
  reads[1]?.("mine and more")
  expect(await later).toBe("mine and more")
  expect(cache.read("a.html")?.text).toBe("mine and more")
})
