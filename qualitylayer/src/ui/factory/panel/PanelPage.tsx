// The page of a stage: whose it is, its sections, the way into the editor and out of it again.
import {
  CheckIcon,
  ChevronDownIcon,
  FactoryIcon,
  FileTextIcon,
  FolderGit2Icon,
  type LucideIcon,
  PenLineIcon,
  SparklesIcon,
  Trash2Icon,
  UserIcon,
} from "lucide-react"
import { useContext } from "react"
import { drawingSections, parsePageOutline } from "../../../core/factory/page-outline.ts"
import type { FactoryStageDef } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../../components/ui/dropdown-menu.tsx"
import { plural } from "../factory-format.ts"
import {
  type FactoryPageFile,
  type FactoryPages,
  FactoryPagesContext,
  type PagePlace,
} from "../factory-pages.ts"
import { PageList } from "../PageList.tsx"
import { PlaceWords } from "./PanelControls.tsx"
import { Differs, FoldRow, Row, Words } from "./PanelParts.tsx"
import type { PanelModel } from "./panel-model.ts"

type Place = { icon: LucideIcon; label: string; says: string }
type Props = { model: PanelModel; stage: FactoryStageDef }

const ORDER = ["factory", "repository", "person"] as const

/** The repository whose own page the App would write. */
const repositoryOf = ({ scope, own }: PanelModel): string =>
  scope?.repositories.find(({ id }) => id === scope.chosen)?.name ??
  own?.repository ??
  "this repository"

/** Where a page is kept, and who gets it. */
function placeOf(place: PagePlace, model: PanelModel): Place {
  if (place === "factory")
    return {
      icon: FactoryIcon,
      label: "A page in this factory",
      says: "In Git, for everyone who uses it",
    }
  if (place === "person")
    return {
      icon: UserIcon,
      label: "My page",
      says: "On this computer, for every repository",
    }
  return {
    icon: FolderGit2Icon,
    label: `A page for ${repositoryOf(model)}`,
    says: "Written to its folder, to commit in Git",
  }
}

/** A page in the factory is written into factory.yaml, which must not have other edits waiting. */
const waits = (place: PagePlace, { own }: PanelModel): boolean =>
  place === "factory" && own !== undefined && (own.unsaved > 0 || own.typed)

function PlaceItems({
  model,
  places,
  used,
  onEdit,
}: {
  model: PanelModel
  places: NonNullable<ReturnType<FactoryPages["places"]>>
  used: PagePlace | null
  onEdit: (place: PagePlace) => void
}) {
  return ORDER.filter((place) => place in places && place !== used).map((place) => {
    const { icon: Icon, label, says } = placeOf(place, model)
    const held = waits(place, model)
    return (
      <DropdownMenuItem key={place} disabled={held} onClick={() => onEdit(place)}>
        <Icon aria-hidden="true" />
        <PlaceWords label={`${label}…`} says={held ? "Save or discard your changes first" : says} />
      </DropdownMenuItem>
    )
  })
}

/** No page of its own: the agent chooses the sections, until the person writes some. */
function NoPage({ model, stage, pages }: Props & { pages: FactoryPages }) {
  const icon = <FileTextIcon size={15} aria-hidden="true" />
  const places = pages.places(stage.id) ?? {}
  const taken = model.own?.pageRemoved(stage.id) ?? false
  const hint = "What the page shows when this stage stops for you."
  const under = taken ? (
    <Differs
      name="Page"
      words="Not saved: its page is taken out."
      onReset={model.values.writes ? () => model.own?.setPage(stage.id, true) : undefined}
    />
  ) : null
  if (taken || model.broken || model.agentHolds || Object.keys(places).length === 0)
    return (
      <Row icon={icon} name="Page" hint={hint} under={under}>
        <Words>Agent chooses</Words>
      </Row>
    )
  return (
    <Row icon={icon} name="Page" hint={hint}>
      <DropdownMenu>
        <DropdownMenuTrigger
          className="fac-pan-pick"
          aria-label={`Page of ${stage.displayName}: the agent chooses`}
        >
          <SparklesIcon size={14} aria-hidden="true" />
          <span>Agent chooses</span>
          <ChevronDownIcon size={13} aria-hidden="true" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" aria-label="Page">
          <DropdownMenuItem>
            <SparklesIcon aria-hidden="true" />
            <PlaceWords label="Agent chooses" says="Sections that fit the change" />
            <CheckIcon className="ml-auto" aria-label="In use" />
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <PlaceItems
            model={model}
            places={places}
            used={null}
            onEdit={(place) => pages.onEdit(stage.id, place)}
          />
        </DropdownMenuContent>
      </DropdownMenu>
    </Row>
  )
}

/** The pages other places can hold beside the one in use. */
function OtherPages({
  model,
  stage,
  pages,
  used,
}: Props & { pages: FactoryPages; used: PagePlace }) {
  const places = pages.places(stage.id) ?? {}
  if (!ORDER.some((place) => place in places && place !== used)) return null
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={<Button size="xs" variant="ghost" />}>
        Another page
        <ChevronDownIcon aria-hidden="true" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" aria-label="Another page">
        <PlaceItems
          model={model}
          places={places}
          used={used}
          onEdit={(place) => pages.onEdit(stage.id, place)}
        />
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function Held({
  model,
  stage,
  pages,
  page,
  from,
}: Props & { pages: FactoryPages; page: FactoryPageFile; from: PagePlace }) {
  const outline = parsePageOutline(page.saved ?? page.text, page.surface)
  const sections = drawingSections(outline, page.surface)
  const [problem] = outline.problems
  const count = plural(sections.length, "section")
  const { label } = placeOf(from, model)
  const edited = page.text !== page.saved
  const remove = () =>
    from === "factory" ? model.own?.setPage(stage.id, false) : pages.onRemove(stage.id, from)
  return (
    <FoldRow
      icon={<FileTextIcon size={15} aria-hidden="true" />}
      name="Page"
      value={problem ? "Has a mistake" : from === "factory" ? count : `${label}, ${count}`}
      mark={problem !== undefined}
      changed={edited}
    >
      {problem ? (
        <p className="fac-error" role="alert">
          Line {problem.line}: {problem.message} New tasks do not use this page.
        </p>
      ) : null}
      <PageList sections={sections} surface={page.surface} />
      <code className="fac-pan-file">{page.file}</code>
      {page.surface === "build" ? (
        <p className="fac-note">Your sections appear at the next stop.</p>
      ) : null}
      {model.broken || model.agentHolds ? null : (
        <span className="fac-pan-inside-go">
          <Button size="xs" variant="outline" onClick={() => pages.onEdit(stage.id, from)}>
            <PenLineIcon aria-hidden="true" />
            {edited ? "Edit, not saved yet" : "Edit page"}
          </Button>
          <Button
            size="xs"
            variant="ghost"
            title="The agent chooses the sections again"
            onClick={remove}
          >
            <Trash2Icon aria-hidden="true" />
            Remove page
          </Button>
          <OtherPages model={model} stage={stage} pages={pages} used={from} />
        </span>
      )}
    </FoldRow>
  )
}

export function PageRow({ model, stage }: Props) {
  const pages = useContext(FactoryPagesContext)
  const page = pages?.page(stage.id) ?? null
  if (pages === null || page === null) return null
  const from = ORDER.find((place) => place === page.from)
  const taken = from === "factory" && model.own?.pageRemoved(stage.id) === true
  if (!from || taken) return <NoPage model={model} stage={stage} pages={pages} />
  return <Held model={model} stage={stage} pages={pages} page={page} from={from} />
}
