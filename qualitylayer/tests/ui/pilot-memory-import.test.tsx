import { afterAll, afterEach, describe, expect, mock, test } from "bun:test"
import type { MemoryApi, MemoryProject } from "../../src/memory-contracts.ts"
import type {
  PilotMigrationApi,
  PilotReceipt,
  PilotScan,
  PilotSelection,
  PilotSourceInput,
} from "../../src/pilot-memory-contracts.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"
import { chooseOption } from "../helpers/select.ts"

const rtl = await mountDom()
const { MemoryTab } = await import("../../src/ui/settings/Memory.tsx")
const { createDemoMemory } = await import("../../src/ui/demo/memory.ts")
afterEach(() => rtl.cleanup())
afterAll(() => unmountDom(rtl))

const counts = { observation: 2, knowledge: 1, learning: 1, excluded: 0, invalid: 0 }
const scan: PilotScan = {
  id: "scan-fixture",
  source: "folder",
  expiresAt: Date.now() + 600_000,
  groups: [
    { id: "first", name: "storefront", roots: ["/fixture/client-a/storefront"], counts },
    { id: "second", name: "storefront", roots: ["/fixture/client-b/storefront"], counts },
  ],
  counts: { observation: 4, knowledge: 2, learning: 2, excluded: 1, invalid: 1 },
  issues: ["An invalid source record was left out."],
  privateKnowledge: true,
}
const receipt: PilotReceipt = {
  imported: 3,
  updated: 0,
  alreadyImported: 1,
  leftOut: 6,
  failed: 0,
  issues: [],
  groups: [{ group: "first", project: "personal", imported: 3, alreadyImported: 1, failed: 0 }],
}
const project: MemoryProject = {
  id: "existing",
  name: "Existing destination",
  root: "/fixture/qualitylayer",
  sharing: false,
  count: 0,
  git: true,
}
function fixture(patch: Partial<PilotMigrationApi> = {}) {
  const migration = {
    scan: mock(async (input: PilotSourceInput, signal?: AbortSignal) =>
      patch.scan ? patch.scan(input, signal) : scan,
    ),
    records: mock(async (id: string, group: string, offset?: number) =>
      patch.records
        ? patch.records(id, group, offset)
        : {
            items: [
              {
                id: "source-one",
                title: "Keep retries bounded",
                category: "observation" as const,
                preview: "Full saved knowledge, not an executable instruction.",
                state: "active" as const,
              },
            ],
            total: 1,
          },
    ),
    review: mock(async (selection: PilotSelection) =>
      patch.review
        ? patch.review(selection)
        : {
            toImport: selection.mappings.filter((row) => row.project).length * 3,
            alreadyImported: 1,
            conflicts: 0,
            leftOut: 6,
          },
    ),
    apply: mock(async (input: PilotSelection, signal?: AbortSignal) =>
      patch.apply ? patch.apply(input, signal) : receipt,
    ),
    cancel: mock(async (id: string) =>
      patch.cancel ? patch.cancel(id) : { state: "cancelled" as const },
    ),
  } satisfies PilotMigrationApi
  const api = createDemoMemory()
  api.pilotMigration = migration
  api.projects = mock(async () => ({ items: [project], total: 1, next: null }))
  const list = mock(api.list)
  api.list = list
  return { api, migration, list }
}
async function open(api: MemoryApi) {
  const view = rtl.render(<MemoryTab api={api} />)
  rtl.fireEvent.click(await view.findByRole("button", { name: "Import from Pilot Shell" }))
  const dialog = await rtl.within(document.body).findByRole("dialog")
  return { view, inside: rtl.within(dialog), dialog }
}
async function scanned(api: MemoryApi) {
  const shown = await open(api)
  rtl.fireEvent.change(shown.inside.getByRole("textbox", { name: "Pilot memory folder" }), {
    target: { value: "/fixture/pilot-memory" },
  })
  rtl.fireEvent.click(shown.inside.getByRole("button", { name: "Scan memories" }))
  await shown.inside.findByText("8 memories found. Choose where each group belongs.")
  return shown
}
async function destination(inside: ReturnType<typeof rtl.within>, path: string, name: string) {
  rtl.fireEvent.click(inside.getByRole("combobox", { name: `Destination for ${path}` }))
  chooseOption(rtl, await rtl.within(document.body).findByRole("option", { name }))
}

describe("Pilot memory import", () => {
  test("an unreadable database retains its selected path for correction and a backup is a machine path", async () => {
    const { api, migration } = fixture({
      scan: mock(async () => {
        throw new Error("Choose an existing database on the computer running QualityLayer.")
      }),
    })
    const { inside } = await open(api)
    rtl.fireEvent.click(inside.getByRole("radio", { name: /Pilot SQLite database/ }))
    const database = inside.getByRole("textbox", {
      name: "Pilot SQLite database",
    }) as HTMLInputElement
    rtl.fireEvent.change(database, { target: { value: "/fixture/not-found.db" } })
    rtl.fireEvent.click(inside.getByRole("button", { name: "Scan memories" }))
    await inside.findByText("Choose an existing database on the computer running QualityLayer.")
    expect(database.value).toBe("/fixture/not-found.db")
    expect(migration.apply).toHaveBeenCalledTimes(0)
    rtl.fireEvent.click(inside.getByRole("radio", { name: /Pilot backup/ }))
    expect((inside.getByRole("textbox", { name: "Pilot backup" }) as HTMLInputElement).type).toBe(
      "text",
    )
    expect(inside.queryByLabelText("Memory files") === null).toBe(true)
  })

  test("exported text accepts 100 files through scan and refuses a 101st before reading", async () => {
    const { api, migration } = fixture()
    const { inside } = await open(api)
    rtl.fireEvent.click(inside.getByRole("radio", { name: /Exported memory files/ }))
    const upload = inside.getByLabelText("Memory files")
    const files = Array.from(
      { length: 100 },
      (_, index) =>
        new File([`# Lesson ${index}\nSaved knowledge.`], `lesson-${index}.md`, {
          type: "text/markdown",
        }),
    )
    rtl.fireEvent.change(upload, { target: { files: [...files, new File(["extra"], "extra.md")] } })
    await inside.findByText("Choose up to 100 files, at most 2 MB in total.")
    expect(migration.scan).toHaveBeenCalledTimes(0)
    rtl.fireEvent.change(upload, { target: { files } })
    await inside.findByText("100 files selected")
    rtl.fireEvent.click(inside.getByRole("button", { name: "Scan memories" }))
    await inside.findByText("8 memories found. Choose where each group belongs.")
    expect(migration.scan.mock.calls[0]?.[0].kind).toBe("files")
    expect(migration.scan.mock.calls[0]?.[0].files?.length).toBe(100)
    expect(migration.scan.mock.calls[0]?.[0].path).toBeUndefined()
  })

  test("scans only an explicit location and leaves same-named project groups unmapped until chosen", async () => {
    const { api, migration } = fixture()
    const { inside } = await open(api)
    expect(
      (inside.getByRole("button", { name: "Scan memories" }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(migration.scan).toHaveBeenCalledTimes(0)
    rtl.fireEvent.change(inside.getByRole("textbox", { name: "Pilot memory folder" }), {
      target: { value: "/fixture/pilot-memory" },
    })
    rtl.fireEvent.click(inside.getByRole("button", { name: "Scan memories" }))
    await inside.findByText("8 memories found. Choose where each group belongs.")
    expect(migration.scan.mock.calls[0]?.[0]).toEqual({
      kind: "folder",
      path: "/fixture/pilot-memory",
    })
    expect(
      inside.getAllByRole("combobox").every((node) => node.textContent?.includes("Leave out")),
    ).toBe(true)
    await rtl.waitFor(() => expect(migration.review).toHaveBeenCalled())
    expect(migration.review.mock.calls.at(-1)?.[0].mappings).toEqual([
      { group: "first", project: null },
      { group: "second", project: null },
    ])
    expect(
      (inside.getByRole("button", { name: "Import 0 memories" }) as HTMLButtonElement).disabled,
    ).toBe(true)
    rtl.fireEvent.click(
      present(inside.getAllByText("Review records")[0], "the first Review records control"),
    )
    await inside.findByText("Full saved knowledge, not an executable instruction.")
    rtl.fireEvent.click(inside.getByRole("button", { name: "Back" }))
    const path = (await inside.findByRole("textbox", {
      name: "Pilot memory folder",
    })) as HTMLInputElement
    expect(path.value).toBe("/fixture/pilot-memory")
    expect(migration.cancel.mock.calls[0]?.[0]).toBe(scan.id)
  })

  test("Yours is deliberate, existing destinations use the searchable project chooser, and review errors block Import", async () => {
    const { api, migration } = fixture({
      review: mock(async (selection: PilotSelection) => {
        if (selection.mappings.every((row) => row.project))
          throw new Error("6 new memories exceed the 3 remaining places. Choose fewer groups.")
        return { toImport: 3, alreadyImported: 1, conflicts: 0, leftOut: 6 }
      }),
    })
    const { inside } = await scanned(api)
    await destination(inside, "/fixture/client-a/storefront", "Yours · every project")
    await rtl.waitFor(() =>
      expect(migration.review.mock.calls.at(-1)?.[0].mappings[0]?.project).toBe("personal"),
    )
    await destination(inside, "/fixture/client-b/storefront", "Choose project…")
    rtl.fireEvent.click(await inside.findByRole("button", { name: /Existing destination/ }))
    await inside.findByText("6 new memories exceed the 3 remaining places. Choose fewer groups.")
    expect(
      (inside.getByRole("button", { name: "Import 0 memories" }) as HTMLButtonElement).disabled,
    ).toBe(true)
    expect(migration.apply).toHaveBeenCalledTimes(0)
    await destination(inside, "/fixture/client-b/storefront", "Leave out")
    await rtl.waitFor(() =>
      expect(
        (inside.getByRole("button", { name: "Import 3 memories" }) as HTMLButtonElement).disabled,
      ).toBe(false),
    )
  })

  test("an expired preview can go back and rescan without carrying destinations into a changed source", async () => {
    let scannedCount = 0
    const { api, migration } = fixture({
      scan: mock(async () => ({ ...scan, id: `preview-${++scannedCount}` })),
      cancel: mock(async () => {
        throw new Error("This memory preview expired or was cancelled. Scan the source again.")
      }),
    })
    const { inside } = await scanned(api)
    await destination(inside, "/fixture/client-a/storefront", "Yours · every project")
    rtl.fireEvent.click(inside.getByRole("button", { name: "Back" }))
    const input = await inside.findByRole("textbox", { name: "Pilot memory folder" })
    rtl.fireEvent.change(input, { target: { value: "/fixture/another-pilot-memory" } })
    rtl.fireEvent.click(inside.getByRole("button", { name: "Scan memories" }))
    await inside.findByText("8 memories found. Choose where each group belongs.")
    expect(
      inside.getAllByRole("combobox").every((node) => node.textContent?.includes("Leave out")),
    ).toBe(true)
    expect(migration.scan.mock.calls[1]?.[0].path).toBe("/fixture/another-pilot-memory")
  })

  test("a changed source returns to its retained input after cancellation without reviewing the discarded preview", async () => {
    const { api, migration } = fixture({
      apply: mock(async () => {
        throw new Error("Pilot source changed since the preview. Scan it again before importing.")
      }),
    })
    const { inside } = await scanned(api)
    await destination(inside, "/fixture/client-a/storefront", "Yours · every project")
    const action = await inside.findByRole("button", { name: "Import 3 memories" })
    await rtl.waitFor(() => expect((action as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(action)
    await inside.findByText(
      "Pilot source changed since the preview. Scan it again before importing.",
    )
    const path = (await inside.findByRole("textbox", {
      name: "Pilot memory folder",
    })) as HTMLInputElement
    expect(path.value).toBe("/fixture/pilot-memory")
    expect(inside.getAllByRole("alert")).toHaveLength(1)
    expect(migration.cancel).toHaveBeenCalledTimes(1)
    const reviewed = migration.review.mock.calls.length
    rtl.fireEvent.click(inside.getByRole("button", { name: "Scan memories" }))
    await inside.findByText("8 memories found. Choose where each group belongs.")
    expect(migration.scan).toHaveBeenCalledTimes(2)
    await rtl.waitFor(() => expect(migration.review.mock.calls.length).toBeGreaterThan(reviewed))
    expect(
      inside.getAllByRole("combobox").every((node) => node.textContent?.includes("Leave out")),
    ).toBe(true)
  })

  test("shows actual receipt, retries without invented counts and opens the Pilot-filtered Memory list", async () => {
    let applied = 0
    const apply = mock(async () =>
      ++applied === 1 ? receipt : { ...receipt, imported: 0, alreadyImported: 4 },
    )
    const { api, list } = fixture({ apply })
    const { inside, view } = await scanned(api)
    await destination(inside, "/fixture/client-a/storefront", "Yours · every project")
    const button = await inside.findByRole("button", { name: "Import 3 memories" })
    await rtl.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(button)
    await inside.findByRole("heading", { name: "Memories imported" })
    expect(inside.getByRole("status").textContent).toContain(
      "3 imported · 0 updated · 1 already imported · 6 left out · 0 failed",
    )
    rtl.fireEvent.click(inside.getByRole("button", { name: "Import same source again" }))
    await inside.findByRole("heading", { name: "No new memories to import" })
    expect(inside.getByRole("status").textContent).toContain(
      "0 imported · 0 updated · 4 already imported",
    )
    rtl.fireEvent.click(inside.getByRole("button", { name: "View imported memories" }))
    await rtl.waitFor(() =>
      expect(rtl.within(document.body).queryByRole("dialog") === null).toBe(true),
    )
    expect(view.getByRole("combobox", { name: "Memory source" }).textContent).toContain(
      "Imported from Pilot",
    )
    await rtl.waitFor(() => expect(list.mock.calls.at(-1)?.[0]?.source).toBe("pilot"))
  })

  test("Stop asks the owned cancel endpoint and shows only its actual partial receipt before aborting transport", async () => {
    let signal: AbortSignal | undefined
    const partial = { ...receipt, imported: 1, leftOut: 8 }
    const apply = mock((_input: PilotSelection, supplied?: AbortSignal) => {
      signal = supplied
      return new Promise<PilotReceipt>((_resolve, reject) =>
        supplied?.addEventListener("abort", () => reject(new Error("Aborted")), { once: true }),
      )
    })
    let cancelled = 0
    const cancel = mock(async () => {
      if (++cancelled === 1) expect(signal?.aborted).toBe(false)
      return { state: "stopped" as const, receipt: partial }
    })
    const { api } = fixture({ apply, cancel })
    const { inside } = await scanned(api)
    await destination(inside, "/fixture/client-a/storefront", "Yours · every project")
    const button = await inside.findByRole("button", { name: "Import 3 memories" })
    await rtl.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(button)
    rtl.fireEvent.click(await inside.findByRole("button", { name: "Stop import" }))
    await inside.findByRole("heading", { name: "Import stopped" })
    expect(cancel).toHaveBeenCalledTimes(1)
    expect(inside.getByRole("status").textContent).toContain(
      "1 imported · 0 updated · 1 already imported · 8 left out",
    )
    expect(signal?.aborted).toBe(true)
  })

  test("Close during import reaches authoritative cancellation without waiting for the apply response", async () => {
    let finish: ((receipt: PilotReceipt) => void) | undefined
    const apply = mock(
      () =>
        new Promise<PilotReceipt>((resolve) => {
          finish = resolve
        }),
    )
    const cancel = mock(async (_scan: string) => ({
      state: "stopped" as const,
      receipt: { ...receipt, imported: 1 },
    }))
    const { api } = fixture({ apply, cancel })
    const { inside } = await scanned(api)
    await destination(inside, "/fixture/client-a/storefront", "Yours · every project")
    const button = await inside.findByRole("button", { name: "Import 3 memories" })
    await rtl.waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false))
    rtl.fireEvent.click(button)
    await inside.findByRole("button", { name: "Stop import" })
    rtl.fireEvent.click(inside.getByRole("button", { name: "Close" }))
    await rtl.waitFor(() => expect(cancel).toHaveBeenCalledTimes(1))
    expect(cancel.mock.calls[0]?.[0]).toBe(scan.id)
    await rtl.act(async () => {
      finish?.({ ...receipt, imported: 1 })
    })
  })
})
