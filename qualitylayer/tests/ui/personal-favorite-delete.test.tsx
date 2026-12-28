import { afterAll, afterEach, expect, test } from "bun:test"
import type { Artifact } from "../../src/core/artifact/format.ts"
import type { ArtifactSource } from "../../src/core/artifact/workspace.ts"
import type { Api } from "../../src/ui/api.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"

const rtl = await mountDom()
const { ArtifactRoute } = await import("../../src/ui/artifacts/ArtifactRoute.tsx")
const { TerminalLayoutProvider } = await import("../../src/ui/agent-window/layout.tsx")
const { createDemoApi } = await import("../../src/ui/demo/api.ts")
const { FavoriteButton } = await import("../../src/ui/artifacts/FavoriteButton.tsx")
const { FAVORITES_PREF, personalFavoriteKey, setFavorite, dismissFavoriteError } = await import(
  "../../src/ui/artifacts/favorites.ts"
)
afterEach(() => {
  rtl.cleanup()
  localStorage.clear()
  dismissFavoriteError()
})
afterAll(() => unmountDom(rtl))

test("the Personal viewer prevents deletion on a failed favorite save, then permits reuse without inheritance", async () => {
  const world = createDemoApi()
  const file = "docs/artifacts/sketch.html"
  const id = personalFavoriteKey("web", file)
  const artifact: Artifact = {
    file,
    name: "sketch",
    scope: "project",
    title: "Old sketch",
    purpose: "A personal sketch",
    changed: null,
    updated: Date.now(),
    sections: [],
    width: null,
    thumb: null,
    comments: 0,
  }
  const source: ArtifactSource = {
    file,
    html: "<html><title>Old sketch</title></html>",
    revision: "first",
    meta: {
      title: "Old sketch",
      purpose: "A personal sketch",
      changed: null,
      sections: [],
      width: null,
    },
  }
  let deletions = 0
  const api = {
    ...world.api,
    marker: "original-api",
    projectArtifacts: async () => ({ artifacts: [artifact], comments: [] }),
    artifactPage: async () => source.html,
    artifactSource: async function () {
      expect(this.marker).toBe("original-api")
      return source
    },
    artifactProvenance: async () => ({ revisions: [] }),
    artifactMutate: async function (...args: Parameters<NonNullable<Api["artifactMutate"]>>) {
      expect(this.marker).toBe("original-api")
      expect(args).toEqual([
        { scope: "project", id: "web" },
        file,
        { action: "deleteDraft", expected: "first" },
      ])
      expect(JSON.parse(localStorage.getItem(FAVORITES_PREF) ?? "[]")).not.toContain(id)
      deletions++
      return { file, revision: "0", deleted: true as const }
    },
  }
  expect(setFavorite(id, "Old sketch", true)).toBe(true)
  const view = rtl.render(
    <TerminalLayoutProvider>
      <ArtifactRoute
        api={api}
        route={{ view: "artifact", project: "web", file }}
        overview={{ data: null, error: null, loading: false, reload: () => {} }}
        projects={[]}
        tasks={[]}
        looks={{ order: [], projects: {} }}
        version={1}
        go={() => {}}
        width={1440}
        compact={false}
        railSize={{ width: 320, min: 260, max: 400, setWidth: () => {}, reset: () => {} }}
        resizing={false}
        onResizing={() => {}}
        fullScreen={false}
        onFullScreen={() => {}}
        menu={null}
      />
    </TerminalLayoutProvider>,
  )
  rtl.fireEvent.click(await view.findByRole("button", { name: "More: this artifact" }))
  // The star lives in the tools menu now, and says it is a favorite.
  await rtl.screen.findByRole("menuitem", { name: "Remove from favorites" })
  for (const name of ["Rename…", "Duplicate…", "Delete…"])
    expect(rtl.screen.getByRole("menuitem", { name })).toBeTruthy()
  rtl.fireEvent.click(await rtl.screen.findByRole("menuitem", { name: "Source and history" }))
  rtl.fireEvent.click(await view.findByRole("button", { name: "Delete…" }))
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  if (!descriptor) throw new Error("Storage fixture is missing")
  const storage = localStorage
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: storage.getItem.bind(storage),
      setItem: () => {
        throw new Error("Storage denied")
      },
    },
  })
  try {
    rtl.fireEvent.click(view.getByRole("button", { name: "Delete" }))
    await view.findByText(/The artifact was not deleted because its favorite could not be saved/)
    expect(deletions).toBe(0)
    expect(JSON.parse(storage.getItem(FAVORITES_PREF) ?? "[]")).toContain(id)
  } finally {
    Object.defineProperty(globalThis, "localStorage", descriptor)
  }
  rtl.fireEvent.click(view.getByRole("button", { name: "Delete" }))
  await rtl.waitFor(() => expect(deletions).toBe(1))
  await rtl.waitFor(() => expect(view.queryByTestId("artifact-manager") === null).toBe(true))
  view.unmount()
  const replacement = rtl.render(<FavoriteButton id={id} title="Different sketch" />)
  expect(
    replacement
      .getByRole("button", { name: "Add Different sketch to favorites" })
      .getAttribute("aria-pressed"),
  ).toBe("false")
})
