import { History, Plus } from "lucide-react"
import type { ReactNode } from "react"
import type { Project } from "../api.ts"
import { ProjectPicker } from "../board/ProjectPicker.tsx"
import {
  AddIdeaDetails,
  type Intent,
  MakekitFolderForm,
  ManageProduct,
  NewProductForm,
  ProductChangeDetails,
  ProductReviewButton,
  reviewTitle,
} from "./ProductLibraryDialogs.tsx"
import { ProductLibraryDialog, ProductLibraryRow } from "./ProductLibraryParts.tsx"
import { ProductMakekitTab } from "./ProductMakekitTab.tsx"
import type { Library, LibraryDialog } from "./use-product-library.ts"

type Modal = { title: string; body: ReactNode; footer?: ReactNode; picker?: boolean }
type Of<Kind extends LibraryDialog["kind"]> = Extract<LibraryDialog, { kind: Kind }>

function pickerTitle(intent: Intent) {
  switch (intent.kind) {
    case "new":
      return "New product"
    case "idea":
      return "Add a Board idea"
    case "link":
      return `Link ${intent.source.product.name} to a project`
    case "use":
      return `Use ${intent.source.product.name} in a project`
  }
}

function folderModal(library: Library, { target }: Of<"folder">): Modal {
  return {
    title: target ? `Switch product in ${target.project.name}` : "Open a MakeKit folder",
    body: (
      <MakekitFolderForm
        recent={library.items.recent}
        preview={(path) => library.preview(path, target)}
        busy={library.busy}
        browse={library.browse(target)}
      />
    ),
  }
}

function pickerModal(library: Library, { intent }: Of<"picker">): Modal {
  const { projects, busy, show, pick } = library
  const { targets } = library.items
  const title = pickerTitle(intent)
  const detail = (project: Project) => {
    const known = targets.find((target) => target.project.id === project.id)
    return known ? (known.status.active?.name ?? "No product") : undefined
  }
  const withoutProduct = () =>
    targets.filter(({ status }) => !status.active).map(({ project }) => project)
  return {
    title,
    picker: true,
    body: (
      <ProjectPicker
        title={title}
        projectDetail={detail}
        projects={intent.kind === "new" ? withoutProduct() : projects}
        close={() => {
          if (!busy) show()
        }}
        pick={(project) => {
          if (!busy) pick(intent, project)
        }}
      />
    ),
  }
}

function nameModal({ show }: Library, { target }: Of<"name">): Modal {
  const { revision } = target.status
  return {
    title: `New product in ${target.project.name}`,
    body: (
      <NewProductForm
        next={(name) => {
          const input = { action: "new" as const, name, revision }
          show({ kind: "review", review: { target, name, source: "Local product", input } })
        }}
      />
    ),
  }
}

function manageModal(library: Library, { target }: Of<"manage">): Modal {
  const { client, items, show, history, makekitAvailable } = library
  const { active, revision } = target.status
  return {
    title: `Manage ${active?.name}`,
    body: (
      <ManageProduct
        target={target}
        makekitAvailable={makekitAvailable}
        update={() => show({ kind: "updates", target, source: active?.sourceDir })}
        switchTo={() => {
          show({ kind: "folder", target })
          void client.recentMakekit?.().then(items.setRecent, () => {})
        }}
        remove={() => {
          const input = { action: "remove" as const, revision }
          show({ kind: "review", review: { target, name: active?.name ?? "", input } })
        }}
        history={() => history(target.project)}
      />
    ),
  }
}

function reviewModal({ busy, apply }: Library, { review }: Of<"review">): Modal {
  return {
    title: reviewTitle(review),
    body: <ProductChangeDetails review={review} />,
    footer: <ProductReviewButton review={review} busy={busy} apply={() => apply(review)} />,
  }
}

function ideaModal({ busy, show, addIdea }: Library, { intent, project }: Of<"idea">): Modal {
  return {
    title: `Add idea to ${project.name}?`,
    body: <AddIdeaDetails intent={intent} choose={() => show({ kind: "picker", intent })} />,
    footer: (
      <button
        type="button"
        className="q-btn sm primary"
        disabled={busy}
        onClick={() => addIdea(project, intent)}
      >
        <Plus size={15} /> Add idea
      </button>
    ),
  }
}

function historyModal({ saved, busy, restore }: Library, { project: only }: Of<"history">): Modal {
  const copies = only ? saved.filter(({ project }) => project.id === only.id) : saved
  return {
    title: "Saved copies",
    body: (
      <>
        <p>Copies stay on this Mac. Restoring one saves the current product first.</p>
        {copies.length ? (
          <div className="ql-library-rows">
            {copies.map(({ project, copy }) => (
              <ProductLibraryRow
                key={project.id + copy.id}
                icon={<History size={17} />}
                name={copy.name}
                detail={`${project.name} · ${copy.reason} · ${new Date(copy.at).toLocaleString()}`}
              >
                <button
                  type="button"
                  className="q-btn sm"
                  disabled={busy}
                  onClick={() => restore({ project, copy })}
                >
                  Restore
                </button>
              </ProductLibraryRow>
            ))}
          </div>
        ) : (
          <p>No copies saved yet.</p>
        )}
      </>
    ),
  }
}

function updatesModal(library: Library, { target, source }: Of<"updates">): Modal {
  return {
    title: "Review updates",
    body: (
      <ProductMakekitTab
        client={library.client}
        project={target.project.id}
        initialFolder={source}
        review={{
          product: target.status.active?.name ?? "",
          repository: target.project.name,
          close: () => library.show(),
          applying: library.hold,
          applied: () => library.updatesApplied(target),
        }}
        onApplied={async () => {}}
      />
    ),
  }
}

const MODALS: { [Kind in LibraryDialog["kind"]]: (library: Library, dialog: Of<Kind>) => Modal } = {
  folder: folderModal,
  picker: pickerModal,
  name: nameModal,
  manage: manageModal,
  review: reviewModal,
  idea: ideaModal,
  history: historyModal,
  updates: updatesModal,
}

export function ProductLibraryModal({
  library,
  dialog,
}: {
  library: Library
  dialog: LibraryDialog
}) {
  const { busy, error, show } = library
  // Each entry takes its own kind of dialog, which TypeScript cannot follow through the lookup.
  const draw = MODALS[dialog.kind] as (library: Library, dialog: LibraryDialog) => Modal
  const modal = draw(library, dialog)
  return (
    <ProductLibraryDialog
      title={modal.title}
      busy={busy}
      close={() => show()}
      footer={modal.footer}
      picker={modal.picker}
    >
      {error ? (
        <p role="alert" className="ql-prod-banner amber">
          {error}
        </p>
      ) : null}
      {modal.body}
    </ProductLibraryDialog>
  )
}
