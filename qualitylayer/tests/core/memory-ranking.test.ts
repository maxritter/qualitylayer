import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { realpathSync } from "node:fs"
import { mkdir, mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { createMemoryService } from "../../src/core/memory/index.ts"
import {
  composeHits,
  contentWords,
  cosine,
  cutChars,
  exactWords,
  fuseRanks,
  MIN_COSINE,
  PERSONAL_MIN_COSINE,
  searchWords,
  strongPersonalHit,
} from "../../src/core/memory/ranking.ts"
import { realCtx } from "../../src/ctx.ts"
import { PERSONAL_PROJECT } from "../../src/memory-contracts.ts"
import { createEmbedder, EMBED_MODEL } from "../../src/memory-embed/index.ts"
import { MemoryCatalog } from "../../src/memory-store/catalog.ts"
import { searchLessons } from "../../src/memory-tools.ts"
import set from "../fixtures/memory/ranking-set.json"

const embedder = createEmbedder()

test("agent results preserve relevance when the best lesson's source changed", () => {
  const relevant = { id: "motion", sources: { state: "changed" } }
  const unrelated = { id: "overlay", sources: { state: "unchanged" } }
  expect(composeHits([relevant, unrelated], [], 2).map((hit) => hit.id)).toEqual([
    "motion",
    "overlay",
  ])
  expect(relevant.sources.state).toBe("changed")
})

test("a lesson that holds every word typed leads a page of any size", () => {
  const rows = (...ids: string[]) => ids.map((id) => ({ id }))
  const page = (repo: string[], you: string[], limit: number, exact: string[]) =>
    composeHits(rows(...repo), rows(...you), limit, exact).map(({ id }) => id)
  expect(page(["related"], ["kestrel"], 1, ["kestrel"])).toEqual(["kestrel"])
  expect(page(["related"], ["kestrel"], 2, ["kestrel"])).toEqual(["kestrel", "related"])
  // Between two that hold it, the repository's comes first, and the person's keep their slots.
  expect(page(["r1"], ["y1"], 1, ["r1", "y1"])).toEqual(["r1"])
  expect(page(["r1", "r2", "r3"], ["y1", "y2", "y3"], 4, ["y1", "y2", "y3"])).toEqual([
    ...["y1", "y2", "y3", "r1"],
  ])
  expect(page(["r1", "r2", "r3"], ["y1"], 3, ["r1", "r2", "r3"])).toEqual(["r1", "r2", "y1"])
})
afterAll(() => embedder.close())
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const action of cleanups.splice(0)) await action()
})

async function fixture(
  options: Parameters<typeof createMemoryService>[2] = { embedder },
  lessons: { title: string; content: string }[] = set.lessons,
) {
  const temp = realpathSync(await mkdtemp(join(tmpdir(), "ql-ranking-"))),
    root = join(temp, "repo"),
    home = join(temp, "state")
  await mkdir(root)
  await mkdir(join(home, "memory"), { recursive: true, mode: 0o700 })
  // A fixed origin makes lesson identities, and so ties in the ranking, the same on every run.
  const seeded = new MemoryCatalog(join(home, "memory", "catalog.sqlite"))
  seeded.setMeta("origin", "ranking-set-origin")
  seeded.close()
  const ctx = realCtx({
    env: { HOME: temp, QUALITYLAYER_HOME: home, PATH: process.env.PATH },
    cwd: root,
  })
  ctx.clock.now = () => 1_792_000_000_000
  const service = createMemoryService(ctx, undefined, options)
  cleanups.push(async () => {
    await service.close()
    await rm(temp, { recursive: true, force: true })
  })
  await service.registerProject({ id: "example", name: "Example", root })
  const ids: string[] = []
  for (const lesson of lessons)
    ids.push((await service.store({ project: "example", ...lesson, kind: "pattern" })).id)
  return { service, ids, ctx }
}

test("a lesson about the person is strong with a close meaning or two shared words", () => {
  const query = "export rows in replies"
  expect(strongPersonalHit(query, "Prefers short replies", 0.29)).toBe(false)
  expect(strongPersonalHit(query, "Prefers short replies", PERSONAL_MIN_COSINE)).toBe(true)
  expect(strongPersonalHit(query, "Preview exports before writing rows", 0)).toBe(true)
  // A one-word query needs only its word; a query of stop words never qualifies by words.
  expect(strongPersonalHit("cache", "Prefers cache one", 0)).toBe(true)
  expect(strongPersonalHit("the and of", "the and of", 0)).toBe(false)
})

test("an older precise word match survives more than 32 newer one-word distractors", async () => {
  const { service, ids, ctx } = await fixture({}, [
    {
      title: "Cache invalidation after publishing a package",
      content: "Invalidate the package cache after publishing a new revision.",
    },
  ])
  let now = 1_792_000_000_001
  ctx.clock.now = () => now++
  for (let index = 0; index < 40; index++)
    await service.store({
      project: "example",
      title: `Recent cache observation ${index}`,
      content: "A cache exists in this project; the observation concerns a different topic.",
      kind: "pattern",
    })
  const found = await service.search("example", "cache invalidation publishing", 3)
  expect(found.semantic).toBe("off")
  expect(found.lessons[0]?.id).toBe(ids[0])
  expect(
    (await service.list({ project: "example", query: "cache", limit: 1 })).items[0]?.id,
  ).not.toBe(ids[0])
})

test.each([false, true])(
  "slash-separated prose keeps ordinary search recall, semantic %s",
  async (semantic) => {
    const { service, ids } = await fixture(semantic ? { embedder } : {}, [
      {
        title: "Async error handling",
        content: "Catch errors around awaited operations and retry failures.",
      },
    ])
    const target = ids[0]
    if (!target) throw new Error("Missing fixture lesson")
    expect(
      (await service.search("example", "async/await error handling", 3)).lessons.map(
        (hit) => hit.id,
      ),
    ).toContain(target)
  },
)

test.each([false, true])(
  "a file binding finds its lesson without matching body text, semantic %s",
  async (semantic) => {
    const { service, ctx } = await fixture(semantic ? { embedder } : {}, [
      {
        title: "Overlay cache",
        content: "The package source tree contains motion and UI code.",
      },
    ])
    await mkdir(join(ctx.env.cwd(), "src"), { recursive: true })
    await Bun.write(join(ctx.env.cwd(), "src", "motion.ts"), "export const choice = true\n")
    const target = await service.store({
      project: "example",
      title: "Explicit animation choices",
      content: "Honor applyPreference when the system asks for less.",
      files: ["src/motion.ts"],
      kind: "pattern",
    })
    for (const query of [
      "motion.ts",
      "src/motion.ts",
      "repo/src/motion.ts",
      "src/motion.ts applyPreference",
    ])
      expect((await service.search("example", query, 3)).lessons.map((hit) => hit.id)).toEqual([
        target.id,
      ])
    expect((await service.search("example", "src/absent.ts", 3)).lessons).toEqual([])
    expect(
      (await service.search("example", "src/motion.ts UNKNOWN_SESSION_FLAG", 3)).lessons,
    ).toEqual([])
    expect((await service.search("example", "UNKNOWN_SESSION_FLAG", 3)).lessons).toEqual([])
  },
)

describe("fuseRanks", () => {
  test("the cosine threshold is 0.15 and a lesson under it never enters", () => {
    expect(MIN_COSINE).toBe(0.15)
    expect(fuseRanks([], [{ id: "a", cosine: 0.14 }], 5)).toEqual([])
    expect(fuseRanks([], [], 5)).toEqual([])
    expect(fuseRanks([], [{ id: "a", cosine: 0.15 }], 5)).toEqual(["a"])
  })

  test("meaning weighs twice full text and a lesson found both ways wins", () => {
    // 1/(10+1) = 0.091 for the full-text hit, 2 x 0.5 = 1.0 for the meaning match.
    expect(fuseRanks(["text"], [{ id: "meaning", cosine: 0.5 }], 5)).toEqual(["meaning", "text"])
    // At the same cosine, the lesson that also has the word comes first.
    expect(
      fuseRanks(
        ["text", "both"],
        [
          { id: "meaning", cosine: 0.4 },
          { id: "both", cosine: 0.4 },
        ],
        5,
      ),
    ).toEqual(["both", "meaning", "text"])
    expect(fuseRanks(["a", "b", "c"], [], 2)).toEqual(["a", "b"])
  })

  test("stopwords are dropped from the full-text words", () => {
    expect(contentWords("how to charge customers")).toEqual(["charge", "customers"])
    expect(contentWords("is the of")).toEqual([])
  })

  test("a limit of zero or less returns nothing, and equal meaning ties break by id whatever the input order", () => {
    expect(fuseRanks(["a"], [{ id: "b", cosine: 0.9 }], 0)).toEqual([])
    expect(fuseRanks(["a"], [{ id: "b", cosine: 0.9 }], -3)).toEqual([])
    const tied = [
      { id: "b", cosine: 0.4 },
      { id: "a", cosine: 0.4 },
    ]
    expect(fuseRanks([], tied, 5)).toEqual(["a", "b"])
    expect(fuseRanks([], [...tied].reverse(), 5)).toEqual(["a", "b"])
  })
})

describe("the words that search a lesson", () => {
  test("a file path in the query gives its names before the content words", () => {
    expect(searchWords("fix the cap in src/export.ts handling")).toEqual([
      "export",
      "fix",
      "cap",
      "handling",
    ])
  })

  test("folders every project has, short parts and repeats in any case are left out", () => {
    expect(searchWords("tests/index.ts")).toEqual([])
    expect(searchWords("a/b.ts")).toEqual([])
    expect(searchWords("Export export EXPORT")).toEqual(["Export"])
  })

  test("a long query keeps its file names inside the 20 words", () => {
    const filler = Array.from({ length: 30 }, (_, index) => `word${index}`).join(" ")
    const words = searchWords(`${filler} lib/late-file.ts`)
    expect(words).toHaveLength(20)
    expect(words[0]).toBe("late-file")
  })
})

describe("cutChars", () => {
  test("a text within the limit is unchanged and one past it is cut", () => {
    expect(cutChars("abc", 3)).toBe("abc")
    expect(cutChars("abcd", 3)).toBe("abc")
    expect(cutChars("abc", 0)).toBe("")
  })

  test("a cut never leaves half of a surrogate pair", () => {
    expect(cutChars("a😀b", 2)).toBe("a")
    expect(cutChars("a😀b", 3)).toBe("a😀")
  })
})

describe("a lesson that names what you typed comes first", () => {
  const birds = [
    {
      title: "Birds in the logo keep their colours",
      content: "The hawk and the owl in the logo keep their own colours in dark mode.",
    },
    {
      title: "Sparrow is the test payment provider",
      content: "Use Sparrow for payments in tests; it answers like the real bird of prey.",
    },
    {
      title: "Falcon server restarts need a warning",
      content: "Tell everyone before the Falcon server restarts.",
    },
    {
      title: "Log files are kept ninety days",
      content:
        "Log files of every service are deleted after ninety days, because the disk was full twice and nobody reads older ones. The one exception is what Kestrel writes, which stays a year.",
    },
  ]

  test("the exact word comes before a closer meaning, and similar lessons still follow", async () => {
    const { service, ids } = await fixture({ embedder }, birds)
    for (const query of ["kestrel", "what does Kestrel write?"]) {
      const { lessons, semantic } = await service.search("example", query)
      expect(semantic).toBe("full")
      const order = lessons.map((lesson) => ids.indexOf(lesson.id))
      if (query === "kestrel") expect(order[0]).toBe(3)
      expect(order).toContain(3)
      expect(order.length).toBeGreaterThan(1)
    }
    // Every word counts, in any case and order, also beside a hyphen; a longer word is another one.
    expect((await service.search("example", "Kestrel exception")).lessons[0]?.id).toBe(ids[3])
    const holds = exactWords("kestrel exception")
    expect(holds?.("The exception: kestrel-server")).toBe(true)
    expect(holds?.("The exception: kestrels")).toBe(false)
    expect(holds?.("kestrel")).toBe(false)
    expect(exactWords("kestrel - exception")?.("Kestrel, an exception")).toBe(true)
    expect(exactWords("what is the")).toBeNull()
  })

  test("it leads a pinned lesson and many closer ones", async () => {
    const { service, ids } = await fixture({ embedder }, [
      ...birds,
      ...Array.from({ length: 40 }, (_, index) => ({
        title: `Bird of prey ${index}`,
        content: `A falcon or a hawk, sighting ${index}.`,
      })),
    ])
    const pinned = await service.store({
      project: "example",
      title: "Kestrels and falcons are birds of prey",
      content: "A falcon is a bird of prey, and so is a hawk.",
    })
    await service.pin(pinned.id, true)
    const found = (await service.search("example", "kestrel")).lessons.map((lesson) => lesson.id)
    expect(found.slice(0, 2)).toEqual([ids[3] as string, pinned.id])
  })

  test("a lesson about you with the word leads the repository's similar ones", async () => {
    const { service } = await fixture({ embedder }, birds.slice(0, 3))
    await service.registerPersonal()
    const mine = await service.store({
      project: PERSONAL_PROJECT,
      ...(birds[3] as (typeof birds)[number]),
      kind: "preference",
    })
    const { lessons } = await searchLessons(service, "example", "kestrel", 8)
    expect(lessons[0]?.id).toBe(mine.id)
    expect(lessons.length).toBeGreaterThan(1)
  })
})

describe("search over the spike's 24 lessons", () => {
  test("every paraphrase and every exact-word query finds its lesson in the top 3", async () => {
    const { service, ids } = await fixture()
    const missed: string[] = []
    for (const { query, lesson, kind } of set.queries) {
      const found = (await service.search("example", query)).lessons.slice(0, 3).map((l) => l.id)
      if (!found.includes(ids[lesson] as string)) missed.push(`${kind}: ${query}`)
    }
    expect(missed).toEqual([])
  })

  test("an unrelated query returns no lesson", async () => {
    const { service } = await fixture()
    for (const query of set.unrelated)
      expect({ query, lessons: (await service.search("example", query)).lessons }).toEqual({
        query,
        lessons: [],
      })
  })

  test("the result says how much meaning it used", async () => {
    const { service } = await fixture()
    const result = await service.search("example", "schema upgrade stuck forever")
    expect(result.semantic).toBe("full")
    expect(result.issue).toBeUndefined()
    expect(EMBED_MODEL).toBe("all-MiniLM-L6-v2-q8-bert-clean-v2")
  })
})

// The checkpoint's three lessons: only the first one means what the query says. "Release notes"
// shares one word with it ("change" is the start of "changelog", and the full-text match accepts a
// word start), and "CSS tokens" shares nothing.
const checkpointLessons = [
  { title: "Bound migration locks", content: "Set lock_timeout before ALTER TABLE" },
  { title: "CSS tokens", content: "Use design tokens for colours, never hard-coded values" },
  { title: "Release notes", content: "Write changelog entries in plain language" },
]
const checkpointQuery = "schema change waits forever"

/**
 * The final rule, with the numbers it was tuned on (int8 model, the cosines measured below):
 *
 *   score = 1/(10 + rank_fts) + 2 x cosine        (cosine counts from 0.15; a full-text hit has no floor)
 *
 * A word hit adds at most 1/11 = 0.091 and a meaning match adds twice its cosine, so one shared word
 * outvotes only a meaning lead under 0.045 cosine. Ranking the meaning list by position instead (the
 * first plan's 2/(10 + rank_vector)) threw the lead away: 0.478 and 0.198 are ranks 1 and 2, worth
 * 0.182 and 0.167, and the word hit's 0.091 put "Release notes" ahead at 0.258.
 */
describe("one shared word does not outrank a much closer meaning", () => {
  test("the final rule: a word hit adds 1/(10 + rank), a meaning match twice its cosine", () => {
    // The checkpoint's numbers: 0.091 + 2 x 0.198 = 0.487 against 2 x 0.478 = 0.956.
    expect(
      fuseRanks(
        ["release-notes"],
        [
          { id: "locks", cosine: 0.478 },
          { id: "release-notes", cosine: 0.198 },
          { id: "css", cosine: 0.001 },
        ],
        5,
      ),
    ).toEqual(["locks", "release-notes"])
    // The word hit still breaks a near tie: 0.091 is worth 0.045 cosine.
    expect(
      fuseRanks(
        ["word"],
        [
          { id: "closer", cosine: 0.4 },
          { id: "word", cosine: 0.37 },
        ],
        5,
      ),
    ).toEqual(["word", "closer"])
    expect(
      fuseRanks(
        ["word"],
        [
          { id: "closer", cosine: 0.4 },
          { id: "word", cosine: 0.34 },
        ],
        5,
      ),
    ).toEqual(["closer", "word"])
  })

  test("the three measured cosines the rule was tuned on", async () => {
    const [asked] = (await embedder.embed([checkpointQuery])) as Float32Array[],
      texts = checkpointLessons.map((lesson) => `${lesson.title}\n${lesson.content}`),
      vectors = await embedder.embed(texts),
      [locks, css, notes] = vectors.map((vector) => cosine(asked as Float32Array, vector))
    expect(locks).toBeGreaterThan(0.45)
    expect(locks).toBeLessThan(0.5)
    expect(notes).toBeGreaterThan(0.15)
    expect(notes).toBeLessThan(0.25)
    expect(css).toBeLessThan(MIN_COSINE)
  })

  test("with the checkpoint's three lessons the lock lesson is listed first", async () => {
    const { service, ids } = await fixture({ embedder }, checkpointLessons)
    const found = (await service.search("example", checkpointQuery)).lessons.map((l) => l.id)
    expect(found[0]).toBe(ids[0] as string)
    // CSS tokens matches neither way and stays out.
    expect(found).not.toContain(ids[1] as string)
  })

  test("the same lesson stays first among the 24 lessons plus that distractor", async () => {
    const releaseNotes = checkpointLessons.filter((lesson) => lesson.title === "Release notes")
    const { service, ids } = await fixture({ embedder }, [...set.lessons, ...releaseNotes])
    const found = (await service.search("example", checkpointQuery)).lessons.map((l) => l.id)
    expect(found[0]).toBe(ids[0] as string)
  })
})

describe("an embedder that fails", () => {
  const broken = {
    embed: async () => {
      throw new Error("model asset is missing")
    },
    close: () => {},
  }

  test("falls back to full text and reports the issue without blocking a save", async () => {
    const { service, ids } = await fixture({ embedder: broken })
    const exact = await service.search("example", "migration lock timeout")
    expect(exact.lessons.map((l) => l.id)).toContain(ids[0] as string)
    expect(exact.semantic).toBe("off")
    expect(exact.issue).toContain("words only")
    // No word in common with its lesson: only meaning could have found it.
    expect((await service.search("example", "how to charge customers")).lessons).toEqual([])
  })
})
