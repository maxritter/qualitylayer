import type { MakekitPreview, ProductLibraryStatus } from "../../core/product/library-types.ts"
import type { Project } from "../api.ts"
import type { ChangeReview, Intent, SavedProduct, Target } from "./ProductLibraryDialogs.tsx"
import type { IdeaIntent, LibraryBase, LibraryDialog } from "./use-product-library.ts"

/** The dialog a chosen folder opens: its updates when the project already follows it, else a review. */
function sourceDialog(
  target: Target,
  chosen: MakekitPreview,
  action: "switch" | "link",
): LibraryDialog {
  const { active, revision } = target.status
  const follows = active?.mode !== "linked" && active?.sourceDir === chosen.sourceDir
  if (action === "switch" && follows) return { kind: "updates", target, source: chosen.sourceDir }
  return {
    kind: "review",
    review: {
      target,
      name: chosen.product.name,
      source: chosen.sourceDir,
      input: {
        action,
        revision,
        sourceDir: chosen.sourceDir,
        sourceRevision: chosen.revision,
      },
    },
  }
}

/** What a chosen project opens: a name for a new product, else the folder to take. */
function pickedDialog(intent: Exclude<Intent, IdeaIntent>, target: Target): LibraryDialog {
  if (intent.kind !== "new")
    return sourceDialog(target, intent.source, intent.kind === "link" ? "link" : "switch")
  const { active } = target.status
  if (active)
    throw new Error(
      `${active.name} is already active. Remove it from Manage before creating a local product.`,
    )
  return { kind: "name", target }
}

/** Reading a MakeKit folder, and opening one in MakeKit. */
export function folderActions(base: LibraryBase) {
  const { client, items, run, show, setSource, setNotice } = base

  async function readFolder(path: string, target?: Target) {
    if (!client.previewMakekit) throw new Error("MakeKit previews are unavailable.")
    const chosen = await client.previewMakekit(path)
    if (target) {
      show(sourceDialog(target, chosen, "switch"))
    } else {
      setNotice(undefined)
      setSource(chosen)
      show()
      items.refresh()
    }
  }

  const preview = (path: string, target?: Target) => run(() => readFolder(path, target))

  /** Undefined where the App cannot show a folder dialog. */
  const browse = (target?: Target) =>
    client.chooseMakekitFolder &&
    (() =>
      run(async () => {
        const picked = await client.chooseMakekitFolder?.()
        if (picked?.path) await readFolder(picked.path, target)
      }))

  /** Undefined where the App cannot open MakeKit. */
  const openSource =
    client.openMakekitSource &&
    ((sourceDir: string) =>
      run(async () => {
        const result = await client.openMakekitSource?.(sourceDir)
        if (!result?.opened) throw new Error(result?.reason ?? "Could not open MakeKit.")
      }))

  return { preview, browse, openSource }
}

/** Starting a product, a Board idea or a look at saved copies in a chosen project. */
export function projectActions(base: LibraryBase) {
  const { client, go, items, run, show, readTarget, setNotice } = base

  function pick(intent: Intent, project: Project) {
    if (intent.kind === "idea") {
      show({ kind: "idea", intent, project })
      return
    }
    run(async () => show(pickedDialog(intent, await readTarget(project))))
  }

  function addIdea(project: Project, intent: IdeaIntent) {
    run(async () => {
      if (!client.previewIdea) throw new Error("Adding a story to Board is unavailable.")
      const card = await client.previewIdea(project.id, {
        sourceDir: intent.source.sourceDir,
        sourceRevision: intent.source.revision,
        storyId: intent.story.id,
      })
      show()
      setNotice({
        text: `Added “${intent.story.title}” to Ideas in ${project.name}.`,
        label: "View idea",
        action: () => go({ view: "board", project: project.id, card: card.id }),
      })
    })
  }

  function history(project?: Project) {
    run(async () => {
      if (project) items.known(await readTarget(project))
      show({ kind: "history", project })
    })
  }

  return { pick, addIdea, history }
}

/** The one copy an update just saved, which undoes it; none when something else changed too. */
function undoCopy(before: ProductLibraryStatus, after: ProductLibraryStatus | undefined) {
  const added =
    after?.copies.filter((copy) => !before.copies.some((existing) => existing.id === copy.id)) ?? []
  const [copy] = added
  const sameProduct = after?.active?.identity === before.active?.identity
  return added.length === 1 && copy?.reason === "Updated" && sameProduct ? copy : undefined
}

/** A new product opens on its own page, which says it all; a change to an existing one is news. */
function changeNotice({ input, name, target }: ChangeReview, active = name) {
  if (input.action === "new") return undefined
  return { text: `${active} is active in ${target.project.name}.` }
}

/** Changing which product a project has, with a copy to go back to. */
export function changeActions(base: LibraryBase) {
  const { client, go, active, run, show, open, changed, readTarget } = base
  const { setSource, setNotice, setQuery } = base

  function restore({ project, copy }: SavedProduct) {
    run(async () => {
      const target = await readTarget(project)
      const { revision } = target.status
      const input = { action: "restore" as const, revision, copyId: copy.id }
      show({
        kind: "review",
        review: { target, name: copy.name, source: "Saved on this Mac", input },
      })
    })
  }

  function removed(project: Project, copy?: SavedProduct["copy"]) {
    if (active) go({ view: "product" })
    setSource(undefined)
    setQuery("")
    setNotice({
      text: `Removed from ${project.name}. A copy is saved on this Mac.`,
      ...(copy ? { label: "Restore", action: () => restore({ project, copy }) } : {}),
    })
  }

  function apply(review: ChangeReview) {
    run(async () => {
      const { project } = review.target
      if (!client.changeProduct) throw new Error("Product changes are unavailable.")
      const updated = await client.changeProduct(project.id, review.input)
      changed()
      if (review.input.action === "remove") {
        removed(project, updated.copies[0])
        return
      }
      setNotice(changeNotice(review, updated.active?.name))
      open(project, false)
    })
  }

  async function updatesApplied({ project, status: before }: Target) {
    changed()
    const status = await client.productLibrary?.(project.id).catch(() => undefined)
    const copy = undoCopy(before, status)
    open(project, false)
    setNotice({
      text: "Product updates applied.",
      ...(copy ? { label: "Undo sync", action: () => restore({ project, copy }) } : {}),
    })
  }

  function manage(project: Project) {
    run(async () => {
      const target = await readTarget(project)
      show(target.status.active ? { kind: "manage", target } : { kind: "history", project })
    })
  }

  return { restore, apply, updatesApplied, manage }
}
