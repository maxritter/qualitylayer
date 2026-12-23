import {
  CheckIcon,
  ChevronDownIcon,
  FactoryIcon,
  FileTextIcon,
  FolderGit2Icon,
  type LucideIcon,
  PenLineIcon,
  RotateCcwIcon,
  UserIcon,
} from "lucide-react"
import { Fragment, useContext } from "react"
import {
  drawingSections,
  type OutlineSection,
  type PageSurface,
  parsePageOutline,
} from "../../core/factory/page-outline.ts"
import { Button } from "../components/ui/button.tsx"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"
import {
  type FactoryPageFile,
  type FactoryPages,
  FactoryPagesContext,
  type PagePlace,
  type PageSource,
} from "./factory-pages.ts"
import { sectionTitle } from "./standard-pages.ts"

const PLACES: Record<PagePlace, { icon: LucideIcon; label: string }> = {
  factory: { icon: FactoryIcon, label: "In this factory" },
  repository: { icon: FolderGit2Icon, label: "For this repository" },
  person: { icon: UserIcon, label: "For me" },
}
const PLACE_ORDER = ["factory", "repository", "person"] as const

function PlacesMenu({
  from,
  places,
  onEdit,
  onRemove,
}: {
  from: PageSource
  places: NonNullable<ReturnType<FactoryPages["places"]>>
  onEdit: (place: PagePlace) => void
  onRemove: (place: PagePlace) => void
}) {
  const used = PLACE_ORDER.find((place) => place === from)
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="xs" variant="outline">
            <PenLineIcon size={12} aria-hidden="true" />
            <span>Edit page</span>
            <ChevronDownIcon size={12} aria-hidden="true" />
          </Button>
        }
      />
      <DropdownMenuContent align="end">
        {PLACE_ORDER.map((place) => {
          const { icon: Icon, label } = PLACES[place]
          const file = places[place]
          return file === undefined ? null : (
            <DropdownMenuItem key={place} onClick={() => onEdit(place)}>
              <Icon aria-hidden="true" />
              <span className="fac-pgs-place">
                {label}
                <code>{file}</code>
              </span>
              {place === from ? <CheckIcon className="ml-auto" aria-label="In use" /> : null}
            </DropdownMenuItem>
          )
        })}
        {used === undefined ? null : (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => onRemove(used)}>
              <RotateCcwIcon aria-hidden="true" />
              {used === "repository" ? "Remove this repository's page" : "Remove my page"}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const FROM: Record<PagePlace, string> = {
  factory: "This factory's page",
  repository: "This repository's page",
  person: "Your page",
}
const placeUsed = (page: FactoryPageFile) => PLACE_ORDER.find((place) => place === page.from)

export function PageList({
  sections,
  surface,
}: {
  sections: OutlineSection[]
  surface: PageSurface
}) {
  return (
    <ol className="fac-pgs">
      {sections.map(({ title, group, onlyIf, hint, line }, at) => (
        <Fragment key={`${title}:${line}`}>
          {group && sections[at - 1]?.group !== group && (
            <li className="fac-pgs-group">{group.title}</li>
          )}
          <li className="fac-pgs-row">
            <span className="fac-pgs-name" title={hint}>
              {sectionTitle(title, surface)}
            </span>
            {onlyIf && (
              <span className="fac-pgs-if" title={onlyIf}>
                only if {onlyIf}
              </span>
            )}
          </li>
        </Fragment>
      ))}
    </ol>
  )
}

/** Standard's stage settings end in its page: whose it is, and where to write another. */
export function StandardPageRow({ stageId }: { stageId: string }) {
  const pages = useContext(FactoryPagesContext)
  const page = pages?.page(stageId) ?? null
  const places = pages?.places(stageId) ?? null
  if (pages === null || page === null || places === null) return null
  const used = placeUsed(page)
  return (
    <div className="fac-cfg-row" data-testid="standard-page-row">
      <div className="fac-cfg-l">
        <FileTextIcon size={15} aria-hidden="true" />
        <span className="fac-cfg-name">Page</span>
        <span className="fac-cfg-end">
          <PlacesMenu
            from={page.from}
            places={places}
            onEdit={(place) => pages.onEdit(stageId, place)}
            onRemove={(place) => pages.onRemove(stageId, place)}
          />
        </span>
      </div>
      <span className="fac-cfg-hint">
        {used === undefined
          ? "The agent chooses the sections."
          : `${FROM[used]}. New tasks use it.`}
      </span>
    </div>
  )
}

export function FactoryPageSections({
  page,
  places,
  onEdit,
  onRemove,
}: {
  page: FactoryPageFile
  places: ReturnType<FactoryPages["places"]>
  onEdit: (place?: PagePlace) => void
  onRemove: (place: PagePlace) => void
}) {
  const outline = parsePageOutline(page.saved ?? page.text, page.surface)
  const used = placeUsed(page)
  const [problem] = outline.problems
  return (
    <div className="fac-insp-section-body" data-testid="factory-page-sections">
      {used === undefined ? (
        <p className="fac-note">The agent chooses the sections.</p>
      ) : (
        <>
          <p className="fac-pgs-from">
            {FROM[used]}
            <code>{page.file}</code>
            {page.text === page.saved ? null : <span className="fac-src-chip">Unsaved</span>}
          </p>
          {problem === undefined ? null : (
            <p className="fac-error" role="alert">
              Line {problem.line}: {problem.message} New tasks do not use this page.
            </p>
          )}
          <PageList sections={drawingSections(outline, page.surface)} surface={page.surface} />
        </>
      )}
      {page.surface === "build" && (
        <p className="fac-note">Your sections appear at the next stop.</p>
      )}
      {places === null ? (
        <Button size="xs" variant="outline" onClick={() => onEdit()}>
          <PenLineIcon size={12} aria-hidden="true" />
          <span>Edit page</span>
        </Button>
      ) : (
        <PlacesMenu from={page.from} places={places} onEdit={onEdit} onRemove={onRemove} />
      )}
    </div>
  )
}
