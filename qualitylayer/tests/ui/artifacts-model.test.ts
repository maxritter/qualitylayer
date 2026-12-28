// The Artifacts place's pure side: the Library's groups, rows and counts, and what is being changed.

import { describe, expect, test } from "bun:test"
import type {
  DraftEntry,
  LastingArtifact,
  ProjectArtifacts,
  TaskMark,
} from "../../src/core/artifact/format.ts"
import { NO_LOOKS, type ProjectLooks } from "../../src/core/project-look.ts"
import { changingByTask, libraryCounts, libraryGroups } from "../../src/ui/artifacts/model.ts"

const NOW = Date.UTC(2026, 9, 13, 12)
const mark = (id: string, state: TaskMark["state"] = "work"): TaskMark => ({
  id,
  title: `Task ${id}`,
  step: "plan",
  state,
})

const page = (name: string, page: string, title: string) => ({
  file: `.qualitylayer/artifacts/${name}/${page}`,
  page,
  title,
  thumb: null,
})

const lasting = (name: string, patch: Partial<LastingArtifact> = {}): LastingArtifact => ({
  name,
  title: name === "app-model" ? "App Model" : name,
  purpose: `${name} purpose`,
  entry: "index.html",
  folder: `.qualitylayer/artifacts/${name}`,
  pages: [page(name, "index.html", "Home"), page(name, "sidebar.html", "Sidebar")],
  thumb: null,
  updated: NOW - 86_400_000,
  lastChange: null,
  changing: [],
  alsoIn: [],
  ...patch,
})

const draft = (name: string, task: string, patch: Partial<DraftEntry> = {}): DraftEntry => ({
  task: mark(task),
  name,
  file: `artifacts/${name}/index.html`,
  title: name,
  purpose: "",
  updated: NOW,
  thumb: null,
  ...patch,
})

const project = (id: string, patch: Partial<ProjectArtifacts> = {}): ProjectArtifacts => ({
  id,
  name: id,
  lasting: [],
  also: [],
  personal: [],
  drafts: [],
  ...patch,
})

const known = [
  { id: "a", name: "alpha", lastSeen: 1, paths: ["/a"] },
  { id: "b", name: "beta", lastSeen: 3, paths: ["/b"] },
  { id: "c", name: "gamma", lastSeen: 2, paths: ["/c"] },
]
const looks: ProjectLooks = { order: ["c", "a"], projects: { b: { hidden: true } } }

const overview = {
  projects: [
    project("a", {
      lasting: [lasting("app-model"), lasting("flow", { title: "Workflow" })],
      drafts: [
        draft("sidebar-grouped", "t1", {
          draftOn: { artifact: "app-model", page: "sidebar.html" },
        }),
        draft("run-here", "t2"),
      ],
    }),
    project("b", { lasting: [lasting("secret")] }),
    project("c"),
  ],
}

test("a selection frozen for a Plan is no row and no count of the Library", () => {
  const draftOf = (file: string) =>
    ({ file, name: "checkout", title: "Checkout", purpose: "", updated: NOW }) as never
  const data = {
    projects: [
      project("a", {
        personal: [
          draftOf("docs/artifacts/checkout.html"),
          draftOf("docs/artifacts/selection-9da1f2858129d729f7ee.html"),
        ],
      }),
    ],
  }
  const input = { overview: data, projects: known, tasks: [], looks, query: "", project: "" }
  const [group] = libraryGroups({ ...input, view: "library", sort: "changed" })
  expect(group?.rows.map((row) => row.key)).toEqual(["a:docs/artifacts/checkout.html"])
  expect(group?.total).toBe(1)
})

test("local source updates outrank older commits in Library text, sorting and project time", () => {
  const dirty = lasting("backend", {
    updated: NOW - 5 * 60_000,
    lastChange: {
      sha: "a".repeat(40),
      at: NOW - 4 * 86_400_000,
      subject: "An older commit",
      task: { id: "old", title: "An older task" },
    },
  })
  const committed = lasting("older-source", {
    updated: NOW - 4 * 86_400_000,
    lastChange: {
      sha: "b".repeat(40),
      at: NOW - 3_600_000,
      subject: "Newer commit",
    },
  })
  const groups = libraryGroups({
    overview: { projects: [project("a", { lasting: [committed, dirty] })] },
    projects: known,
    tasks: [],
    looks: NO_LOOKS,
    view: "library",
    query: "",
    project: "",
    sort: "changed",
  })
  expect(
    groups[0]?.rows.map((row) => (row.kind === "lasting" ? row.artifact.name : row.key)),
  ).toEqual(["backend", "older-source"])
  expect(groups[0]?.updated).toBe(dirty.updated)
  expect(dirty.lastChange?.at).toBe(NOW - 4 * 86_400_000)
})

test("groups follow the sidebar's order, leave out hidden projects unless a search finds them, and find by name", () => {
  const input = { overview, projects: known, tasks: [], looks, project: "" }
  const groups = (query: string) =>
    libraryGroups({ ...input, query, view: "library", sort: "changed" }).map((g) => [
      g.facts.id,
      g.rows.length,
    ])
  expect(groups("")).toEqual([
    ["c", 0],
    ["a", 2],
  ])
  expect(groups("workflow")).toEqual([["a", 1]])
  expect(groups("secret")).toEqual([["b", 1]])
})

test("Being changed lists each task once, with its pages and a draft to open for every one", () => {
  expect(changingByTask([])).toEqual([])
  const billing = mark("billing")
  const grouped = changingByTask([
    {
      task: billing,
      draft: "plan-limits",
      file: "artifacts/plan-limits/index.html",
      pages: ["index.html", "plan.html"],
    },
    { task: mark("tokens"), draft: "tokens", file: "artifacts/tokens/index.html", pages: [] },
    {
      task: billing,
      draft: "account-billing-mode",
      file: "artifacts/account-billing-mode/index.html",
      pages: ["plan.html", "account.html"],
    },
  ])
  expect(grouped.map((g) => g.task.id)).toEqual(["billing", "tokens"])
  expect(grouped[0]?.pages).toEqual(["index.html", "plan.html", "account.html"])
  expect(grouped[0]?.drafts).toEqual([
    { name: "plan-limits", file: "artifacts/plan-limits/index.html" },
    { name: "account-billing-mode", file: "artifacts/account-billing-mode/index.html" },
  ])
  // Without a draft file the task itself is what opens.
  expect(
    changingByTask([{ task: mark("late"), draft: "", file: "", pages: [] }])[0]?.drafts,
  ).toEqual([])
})

// ---------------------------------------------------------------- local-first: only the projects' artifacts

describe("the Library lists only the projects' artifacts", () => {
  test("a team list an older server still sends is ignored: no extra group, row or count", () => {
    const overview = {
      projects: [
        project("a", { lasting: [lasting("app-model"), lasting("flow")] }),
        project("c", { lasting: [lasting("old", { archivedAt: NOW })] }),
      ],
      shared: [{ kind: "shared", remoteId: "r1", title: "Checkout flow", owner: "Anna Weber" }],
    } as Parameters<typeof libraryCounts>[0]
    const groups = libraryGroups({
      overview,
      projects: known,
      tasks: [],
      looks: NO_LOOKS,
      view: "library",
      query: "",
      project: "",
      sort: "changed",
    })
    expect(groups.map((g) => g.facts.id)).toEqual(["c", "a"])
    expect(groups.flatMap((g) => g.rows).map((r) => r.kind)).toEqual(["lasting", "lasting"])
    expect(libraryCounts(overview, NO_LOOKS)).toEqual({ library: 2, archived: 1 })
  })
})
