// A stage's page in the Studio's Config: its sections in order, each with the mark of its format, its
// condition and a lock where the part always stays. Edit page opens the outline beside the page; a
// stage without a page of its own offers one for this repository or for this person alone.

import {
  CheckIcon,
  ChevronDownIcon,
  FactoryIcon,
  FileTextIcon,
  FolderGit2Icon,
  LockIcon,
  type LucideIcon,
  PenLineIcon,
  RotateCcwIcon,
  UserIcon,
} from "lucide-react"
import { Fragment, useContext } from "react"
import { type PageEntry, pageEntries, parsePageOutline } from "../../core/factory/page-outline.ts"
import { Button } from "../components/ui/button.tsx"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"
import { sectionIcon } from "../step-page/page/formats.ts"
import {
  type FactoryPageFile,
  type FactoryPages,
  FactoryPagesContext,
  type PagePlace,
  type PageSource,
} from "./factory-pages.ts"

function SectionRow({ entry }: { entry: PageEntry }) {
  const { section, part } = entry
  const Icon = part === null && section !== null ? sectionIcon(section) : LockIcon
  const word = part === null ? (section?.block ?? section?.format) : "Always there"
  const onlyIf = section?.onlyIf
  const when = onlyIf ? `only if ${onlyIf}` : part?.when ? `when ${part.when}` : null
  return (
    <li className="fac-pgs-row">
      <span className="fac-pgs-ic" title={word}>
        <Icon size={13} aria-hidden="true" />
        <span className="sr-only">{word}: </span>
      </span>
      <span className="fac-pgs-name">{entry.title}</span>
      {when === null ? null : (
        <span className="fac-pgs-if" title={when}>
          {when}
        </span>
      )}
    </li>
  )
}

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

function PageList({ entries }: { entries: readonly PageEntry[] }) {
  return (
    <ol className="fac-pgs">
      {entries.map((entry, at) => {
        const group = entry.section?.group ?? null
        const opens = group !== null && entries[at - 1]?.section?.group !== group
        return (
          <Fragment key={entry.title}>
            {opens ? <li className="fac-pgs-group">{group.title}</li> : null}
            <SectionRow entry={entry} />
          </Fragment>
        )
      })}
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
        {used === undefined ? "Standard's sections." : `${FROM[used]}. New tasks use it.`}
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
        <p className="fac-note">Standard's sections.</p>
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
          <PageList entries={pageEntries(outline, page.surface)} />
        </>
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
