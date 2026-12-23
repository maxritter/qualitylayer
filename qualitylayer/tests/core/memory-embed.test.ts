import { afterAll, describe, expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  checkAsset,
  createEmbedder,
  EMBED_DIMENSIONS,
  EMBED_MODEL,
} from "../../src/memory-embed/index.ts"
import { createTokenizer, MAX_TOKENS } from "../../src/memory-embed/tokenizer.ts"

const assets = join(import.meta.dir, "../../src/memory-embed/assets")
const cosine = (a: Float32Array, b: Float32Array) =>
  a.reduce((s, x, i) => s + x * (b[i] as number), 0)
const embedder = createEmbedder()
afterAll(() => embedder.close())

const LESSON =
  "Bound migration locks\nKeep the database migration lock timeout short and retry busy migrations instead of waiting."

describe("the built-in embedder", () => {
  test("vectors have 384 dimensions and unit length, and a text always gives the same vector", async () => {
    const [first, again] = [
      (await embedder.embed([LESSON]))[0] as Float32Array,
      (await embedder.embed([LESSON]))[0] as Float32Array,
    ]
    expect(EMBED_MODEL).toBe("all-MiniLM-L6-v2-q8-bert-clean-v2")
    expect(first.length).toBe(EMBED_DIMENSIONS)
    expect(Math.hypot(...first)).toBeCloseTo(1, 4)
    expect(again).toEqual(first)
  })

  test("a paraphrase is close to its lesson and an unrelated sentence is not", async () => {
    // Catches a pooling or tokenizer slip that leaves vectors valid but meaningless.
    const [lesson, paraphrase, unrelated] = await embedder.embed([
      LESSON,
      "schema upgrade stuck forever",
      "favourite pizza topping",
    ])
    const near = cosine(lesson as Float32Array, paraphrase as Float32Array)
    const far = cosine(lesson as Float32Array, unrelated as Float32Array)
    expect(near).toBeGreaterThanOrEqual(0.3)
    expect(far).toBeLessThan(near)
  })

  test("the idle runtime is terminated and the next call loads it again", async () => {
    const NativeWorker = globalThis.Worker
    const workers: Worker[] = []
    globalThis.Worker = class extends NativeWorker {
      constructor(...args: ConstructorParameters<typeof Worker>) {
        super(...args)
        workers.push(this)
      }
    }
    const idle = createEmbedder({ idleMs: 20 })
    try {
      const [cold] = await idle.embed([LESSON])
      const released = spyOn(workers[0] as Worker, "terminate")
      const [warm] = await idle.embed([LESSON])
      expect(workers).toHaveLength(1)
      expect(cold?.length).toBe(EMBED_DIMENSIONS)
      expect(warm).toEqual(cold)
      expect(Math.hypot(...(cold as Float32Array))).toBeCloseTo(1, 4)
      const deadline = Date.now() + 20_000
      while (released.mock.calls.length === 0 && Date.now() < deadline) await Bun.sleep(10)
      expect(released).toHaveBeenCalledTimes(1)
      const [reloaded] = await idle.embed([LESSON])
      expect(workers).toHaveLength(2)
      expect(reloaded).toEqual(cold)
    } finally {
      idle.close()
      globalThis.Worker = NativeWorker
    }
  })
})

describe("the tokenizer", () => {
  const tokenizer = createTokenizer(readFileSync(join(assets, "vocab.txt"), "utf8"))

  test("matches the reference ids and cuts long text to 128 tokens", () => {
    expect(tokenizer.encode("hello world")).toEqual([101, 7592, 2088, 102])
    expect(tokenizer.encode("Héllo, World!")).toEqual(tokenizer.encode("hello , world !"))
    const long = tokenizer.encode("migration ".repeat(500))
    expect(long.length).toBe(MAX_TOKENS)
    expect([long[0], long.at(-1)]).toEqual([101, 102])
  })

  test.each([
    "\u0080",
    "\u0085",
    "\u009f",
    "\u200b",
    "\u200c",
    "\u2060",
    "\ufeff",
    "\ue000",
    "\u0378",
  ])("BERT cleaning removes Unicode Other character %j inside a word", (control) => {
    expect(tokenizer.encode(`he${control}llo`)).toEqual([101, 7592, 102])
  })

  test("BERT cleaning retains tab, line breaks and Unicode spaces as word boundaries", () => {
    for (const space of ["\t", "\n", "\r", "\u00a0"])
      expect(tokenizer.encode(`hello${space}world`)).toEqual([101, 7592, 2088, 102])
  })
})

describe("the pinned assets", () => {
  test("every file on disk is the one the manifest pins", () => {
    const manifest = JSON.parse(readFileSync(join(assets, "manifest.json"), "utf8")) as {
      runtime: { version: string }
      files: Record<string, { sha256: string; bytes: number }>
    }
    expect(Object.keys(manifest.files).sort()).toEqual([
      "model_quantized.onnx",
      "ort-wasm-simd-threaded.wasm",
      "ort.wasm.bundle.min.mjs",
      "vocab.txt",
    ])
    for (const [name, pinned] of Object.entries(manifest.files)) {
      const bytes = readFileSync(join(assets, name))
      expect(bytes.byteLength).toBe(pinned.bytes)
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(pinned.sha256)
    }
    const dependency = JSON.parse(readFileSync(join(import.meta.dir, "../../package.json"), "utf8"))
    expect(dependency.devDependencies["onnxruntime-web"]).toBe(manifest.runtime.version)
  })

  test("an asset whose SHA-256 differs from the manifest is refused", () => {
    const vocabulary = new Uint8Array(readFileSync(join(assets, "vocab.txt")))
    expect(() => checkAsset("vocab.txt", vocabulary)).not.toThrow()
    const tampered = vocabulary.slice()
    tampered[0] = (tampered[0] as number) ^ 1
    expect(() => checkAsset("vocab.txt", tampered)).toThrow("pinned SHA-256")
    expect(() => checkAsset("other.bin", vocabulary)).toThrow("not a pinned")
  })
})
