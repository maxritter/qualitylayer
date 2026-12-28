import { afterAll, afterEach, beforeEach, expect, test } from "bun:test"
import type { LibraryGroup, LibraryRow } from "../../src/ui/artifacts/model.ts"
import { mountDom, unmountDom } from "../helpers/dom.ts"
import { present } from "../helpers/present"

const rtl = await mountDom()
const { FavoriteButton, FavoriteFeedback } = await import(
  "../../src/ui/artifacts/FavoriteButton.tsx"
)
const {
  FAVORITES_PREF,
  favoriteKey,
  personalFavoriteKey,
  dismissFavoriteError,
  setFavorite,
  deleteFavorite,
  rowFavoriteKey,
  favoriteRows,
} = await import("../../src/ui/artifacts/favorites.ts")

beforeEach(() => {
  localStorage.clear()
  dismissFavoriteError()
})
afterEach(() => {
  rtl.cleanup()
  document.body.innerHTML = ""
})
afterAll(() => unmountDom(rtl))

test("a teammate's artifact an older version starred is dropped; the own favorites load", () => {
  const own = favoriteKey("web", "model")
  const old = JSON.stringify(["shared", "remote-one"])
  localStorage.setItem(FAVORITES_PREF, JSON.stringify([own, old]))
  const view = rtl.render(<FavoriteButton id={own} title="Own model" />)
  expect(
    view
      .getByRole("button", { name: "Remove Own model from favorites" })
      .getAttribute("aria-pressed"),
  ).toBe("true")
  const next = favoriteKey("web", "other")
  setFavorite(next, "Other", true)
  expect(JSON.parse(localStorage.getItem(FAVORITES_PREF) ?? "[]")).toEqual([own, next])
})

test("a favorite row is found by its project and name", () => {
  const row: LibraryRow = {
    kind: "personal",
    key: "web:notes.html",
    owner: "web",
    artifact: { file: "notes.html" } as Extract<LibraryRow, { kind: "personal" }>["artifact"],
  }
  const group: LibraryGroup = {
    facts: { id: "web", label: "web", letters: "WE", color: "gray", folder: "" },
    rows: [row],
    hidden: false,
    kept: [],
    total: 1,
    busy: 0,
    conflicts: 0,
    updated: 1,
  }
  const id = personalFavoriteKey("web", "notes.html")
  expect(rowFavoriteKey(row)).toBe(id)
  expect(favoriteRows([id], [group]).map(({ row: r }) => r.key)).toEqual([row.key])
  expect(favoriteRows([id], [])).toEqual([])
})

test("row and viewer stars share a persisted personal choice across remounts", () => {
  const id = favoriteKey("web", "app-model")
  const view = rtl.render(
    <>
      <FavoriteButton id={id} title="App Model" />
      <FavoriteButton id={id} title="App Model" />
    </>,
  )
  const buttons = view.getAllByRole("button", { name: "Add App Model to favorites" })
  rtl.fireEvent.click(present(buttons[0], "buttons[0]"))
  expect(
    view
      .getAllByRole("button", { name: "Remove App Model from favorites" })
      .every((b) => b.getAttribute("aria-pressed") === "true"),
  ).toBe(true)
  expect(
    JSON.parse(
      present(localStorage.getItem(FAVORITES_PREF), "localStorage.getItem(FAVORITES_PREF)"),
    ),
  ).toEqual([id])
  view.unmount()
  const reopened = rtl.render(<FavoriteButton id={id} title="Renamed model" />)
  expect(
    reopened
      .getByRole("button", { name: "Remove Renamed model from favorites" })
      .getAttribute("aria-pressed"),
  ).toBe("true")
})

test("same-named artifacts in different projects and independent copies stay separate", () => {
  const view = rtl.render(
    <>
      <FavoriteButton id={favoriteKey("web", "model")} title="Web model" />
      <FavoriteButton id={favoriteKey("pay", "model")} title="Pay model" />
      <FavoriteButton id={favoriteKey("web", "model-copy")} title="Copy" />
    </>,
  )
  rtl.fireEvent.click(view.getByRole("button", { name: "Add Web model to favorites" }))
  expect(
    view.getByRole("button", { name: "Add Pay model to favorites" }).getAttribute("aria-pressed"),
  ).toBe("false")
  expect(
    view.getByRole("button", { name: "Add Copy to favorites" }).getAttribute("aria-pressed"),
  ).toBe("false")
  expect(personalFavoriteKey("web", "docs/artifacts/model.html")).not.toBe(
    favoriteKey("web", "model"),
  )
})

test("a blocked preference write preserves both stars and exposes a working retry", () => {
  const view = rtl.render(
    <>
      <FavoriteButton id={favoriteKey("web", "model")} title="Model" />
      <FavoriteButton id={favoriteKey("web", "model")} title="Model" />
      <FavoriteFeedback />
    </>,
  )
  const original = present(
    Object.getOwnPropertyDescriptor(globalThis, "localStorage"),
    "the localStorage property",
  )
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
    rtl.fireEvent.click(
      present(
        view.getAllByRole("button", { name: "Add Model to favorites" })[0],
        "the first Add Model to favorites button",
      ),
    )
    expect(view.getByRole("alert").textContent).toContain("Your favorites have not changed")
    expect(view.getAllByRole("button", { name: "Add Model to favorites" })).toHaveLength(2)
    expect(localStorage.getItem(FAVORITES_PREF)).toBeNull()
  } finally {
    Object.defineProperty(globalThis, "localStorage", original)
  }
  rtl.fireEvent.click(view.getByRole("button", { name: "Retry" }))
  expect(view.queryByRole("alert")).toBeNull()
  expect(view.getAllByRole("button", { name: "Remove Model from favorites" })).toHaveLength(2)
})

test("another window's preference update refreshes the mounted star", () => {
  const id = favoriteKey("web", "model")
  const view = rtl.render(<FavoriteButton id={id} title="Model" />)
  rtl.act(() => {
    localStorage.setItem(FAVORITES_PREF, JSON.stringify([id]))
    window.dispatchEvent(
      new StorageEvent("storage", { key: FAVORITES_PREF, newValue: JSON.stringify([id]) }),
    )
  })
  expect(
    view.getByRole("button", { name: "Remove Model from favorites" }).getAttribute("aria-pressed"),
  ).toBe("true")
})

test("a new personal artifact cannot inherit a permanently deleted favorite after a blocked save", async () => {
  const id = personalFavoriteKey("web", "docs/artifacts/sketch.html")
  expect(setFavorite(id, "Old sketch", true)).toBe(true)
  let exists = true
  let deletions = 0
  const remove = async () => {
    expect(JSON.parse(localStorage.getItem(FAVORITES_PREF) ?? "[]")).not.toContain(id)
    deletions++
    exists = false
  }
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  if (!original) throw new Error("Storage fixture is missing")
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
    await expect(deleteFavorite(id, "Old sketch", remove)).rejects.toThrow("was not deleted")
    expect(exists).toBe(true)
    expect(deletions).toBe(0)
  } finally {
    Object.defineProperty(globalThis, "localStorage", original)
  }
  await deleteFavorite(id, "Old sketch", remove)
  expect(exists).toBe(false)
  expect(deletions).toBe(1)
  const replacement = rtl.render(<FavoriteButton id={id} title="Different sketch" />)
  expect(
    replacement
      .getByRole("button", { name: "Add Different sketch to favorites" })
      .getAttribute("aria-pressed"),
  ).toBe("false")
})

test("a server deletion failure restores the personal favorite and preserves the server error", async () => {
  const id = personalFavoriteKey("web", "docs/artifacts/sketch.html")
  const before = favoriteKey("web", "before")
  const after = favoriteKey("web", "after")
  expect(setFavorite(before, "Before", true)).toBe(true)
  expect(setFavorite(id, "Old sketch", true)).toBe(true)
  expect(setFavorite(after, "After", true)).toBe(true)
  const error = new Error("The source changed; reload it first")
  await expect(
    deleteFavorite(id, "Old sketch", async () => {
      throw error
    }),
  ).rejects.toBe(error)
  expect(JSON.parse(localStorage.getItem(FAVORITES_PREF) ?? "[]")).toEqual([before, id, after])
  const view = rtl.render(<FavoriteButton id={id} title="Old sketch" />)
  expect(
    view
      .getByRole("button", { name: "Remove Old sketch from favorites" })
      .getAttribute("aria-pressed"),
  ).toBe("true")
})

test("blocked preference writes do not prevent deleting an unstarred personal artifact", async () => {
  const id = personalFavoriteKey("web", "docs/artifacts/unstarred.html")
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  if (!descriptor) throw new Error("Storage fixture is missing")
  const storage = localStorage
  let deletions = 0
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
    await deleteFavorite(id, "Unstarred", async () => {
      deletions++
    })
    expect(deletions).toBe(1)
  } finally {
    Object.defineProperty(globalThis, "localStorage", descriptor)
  }
})

test("Retry restores the original order after the server fails and favorite rollback is blocked", async () => {
  const id = personalFavoriteKey("web", "docs/artifacts/sketch.html")
  const before = favoriteKey("web", "before")
  const after = favoriteKey("web", "after")
  setFavorite(before, "Before", true)
  setFavorite(id, "Old sketch", true)
  setFavorite(after, "After", true)
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage")
  if (!descriptor) throw new Error("Storage fixture is missing")
  const storage = localStorage
  let blocked = false
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: storage.getItem.bind(storage),
      setItem: (key: string, value: string) => {
        if (blocked) throw new Error("Storage denied")
        storage.setItem(key, value)
      },
    },
  })
  try {
    const error = new Error("Server deletion refused")
    await expect(
      deleteFavorite(id, "Old sketch", async () => {
        blocked = true
        throw error
      }),
    ).rejects.toBe(error)
    expect(JSON.parse(storage.getItem(FAVORITES_PREF) ?? "[]")).toEqual([before, after])
    const view = rtl.render(<FavoriteFeedback />)
    expect(view.getByRole("alert")).toBeTruthy()
    blocked = false
    rtl.fireEvent.click(view.getByRole("button", { name: "Retry" }))
    expect(JSON.parse(storage.getItem(FAVORITES_PREF) ?? "[]")).toEqual([before, id, after])
    expect(view.queryByRole("alert")).toBeNull()
  } finally {
    Object.defineProperty(globalThis, "localStorage", descriptor)
  }
})
