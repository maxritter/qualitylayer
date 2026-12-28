// One shared page in the list: its newest link, and its earlier ones under it.

import {
  ChevronRightIcon,
  CircleCheckIcon,
  FileTextIcon,
  type LucideIcon,
  MonitorIcon,
  NetworkIcon,
  ScanEyeIcon,
  ShapesIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { type ReactNode, useState } from "react"
import { fullText } from "@/components/ui/cut-text"
import type { LinkPage } from "../../../core/share/link-list.ts"
import type { SharedLink, ShareKind } from "../../../core/share/types.ts"
import {
  DELETE_ASKS,
  dayWords,
  kindWords,
  plainAddress,
  STILL_DELETING,
} from "../../share-words.ts"
import { SettingRow } from "../Rows.tsx"
import { selectableIds } from "./bulk.ts"
import { BARE, type Doing, LinkControl, type RowContext, useDelete } from "./LinkActions.tsx"
import { SomeBox } from "./LinkSelection.tsx"
import type { Picking } from "./use-pick.ts"

const ICONS: Record<ShareKind, LucideIcon> = {
  plan: NetworkIcon,
  verify: ShieldCheckIcon,
  review: ScanEyeIcon,
  stage: FileTextIcon,
  artifact: ShapesIcon,
}
/** `Artifact, version 2`, or how many pages it has while it has one version. */
const whatWords = ({ kind, round, pages }: SharedLink): string =>
  round === 1 && pages > 1 ? `${kindWords(kind, null)}, ${pages} pages` : kindWords(kind, round)

function Said({ doing, children }: { doing: Doing; children: ReactNode }) {
  if (doing.at === "ask") return DELETE_ASKS
  if (doing.at === "deleting") return <span role="status">Deleting the link…</span>
  if (doing.at === "failed")
    return (
      <span className="q-sr-err" role="alert">
        {doing.why}
      </span>
    )
  if (doing.at === "deleted")
    return (
      <span className="sh-gone" role="status">
        <CircleCheckIcon size={14} className="q-share-ok" aria-hidden="true" />
        Deleted, the link no longer opens
      </span>
    )
  return children
}

/** The box of a row; the one of a page takes all its links that are on show. */
function Tick({
  links,
  name,
  picking,
}: {
  links: readonly SharedLink[]
  name: string
  picking: Picking
}) {
  const ids = selectableIds(links)
  return (
    <span className="sh-tick" title={ids.length === 0 ? BARE : undefined}>
      <SomeBox
        label={`Select ${name}`}
        on={ids.filter((id) => picking.ids.has(id)).length}
        of={ids.length}
        disabled={picking.phase.at !== "picking"}
        onChange={(on) => picking.pick(ids, on)}
      />
    </span>
  )
}

function Facts({
  link,
  changed,
  children,
}: {
  link: SharedLink
  changed: boolean
  children?: ReactNode
}) {
  if (link.far)
    return `From another computer · made ${dayWords(link.at)}${link.locked ? " · its password is there" : ""}`
  return (
    <>
      {link.projectName} · {whatWords(link)}
      {changed ? (
        <>
          {" "}
          · <span className="sh-changed">page changed since</span>
        </>
      ) : null}
      {children}
    </>
  )
}

const pageName = (link: SharedLink) => (link.far ? plainAddress(link.url) : link.title)

const Name = ({ children }: { children: string }) => (
  <span className="sh-title" {...fullText(children)}>
    {children}
  </span>
)

function KindMark({ link }: { link: SharedLink }) {
  const Icon = link.far ? MonitorIcon : ICONS[link.kind]
  return <Icon className="size-[15px]" />
}

/** What stands under a link's name while nothing is done to it. */
function Resting({
  link,
  under,
  changed,
  children,
}: {
  link: SharedLink
  under: boolean
  changed: boolean
  children: ReactNode
}) {
  if (link.deleting) return <span role="status">{STILL_DELETING}</span>
  if (under) return `Made ${dayWords(link.at)}`
  return (
    <Facts link={link} changed={changed}>
      {children}
    </Facts>
  )
}

function LinkLine({
  link,
  under = false,
  children,
  ...context
}: RowContext & {
  link: SharedLink
  /** It stands under the row of its page and is told by its version. */
  under?: boolean
  children?: ReactNode
}) {
  const { picking, changed } = context
  const deleter = useDelete(link, context)
  const page = pageName(link)
  const name = under ? kindWords(link.kind, link.round) : page
  return (
    <div
      className="sh-row"
      data-testid="shared-link"
      data-state={link.deleting ? "deleted" : deleter.doing.at}
      data-under={under || undefined}
      data-picking={picking !== null || undefined}
    >
      {picking === null ? null : (
        <Tick links={[link]} name={under ? `${page}, ${name}` : name} picking={picking} />
      )}
      <SettingRow
        icon={under ? undefined : <KindMark link={link} />}
        label={<Name>{name}</Name>}
        hint={
          <Said doing={deleter.doing}>
            <Resting link={link} under={under} changed={changed.has(link.id)}>
              {children}
            </Resting>
          </Said>
        }
      >
        <LinkControl {...context} link={link} deleter={deleter} />
      </SettingRow>
    </div>
  )
}

/** While selecting, a page with several links is a row of its own over them: its box takes them all. */
function PageBox({ page, picking }: { page: LinkPage; picking: Picking }) {
  const [newest] = page
  return (
    <div className="sh-row" data-testid="shared-page" data-picking>
      <Tick links={page} name={`all links of ${newest.title}`} picking={picking} />
      <SettingRow
        icon={<KindMark link={newest} />}
        label={<Name>{newest.title}</Name>}
        hint={`${newest.projectName} · All ${page.length} links`}
      />
    </div>
  )
}

function EarlierToggle({
  count,
  open,
  onToggle,
}: {
  count: number
  open: boolean
  onToggle: () => void
}) {
  if (count === 0) return null
  return (
    <>
      {" "}
      ·{" "}
      <button type="button" className="sh-more" aria-expanded={open} onClick={onToggle}>
        <ChevronRightIcon size={13} aria-hidden="true" />
        {count} earlier {count === 1 ? "link" : "links"}
      </button>
    </>
  )
}

export function LinkPageRows({ page, ...context }: RowContext & { page: LinkPage }) {
  const [open, setOpen] = useState(false)
  const { picking } = context
  const [newest, ...earlier] = page
  const grouped = picking !== null && earlier.length > 0
  const under = grouped ? page : earlier
  return (
    <>
      {grouped ? (
        <PageBox page={page} picking={picking} />
      ) : (
        <LinkLine key={newest.id} {...context} link={newest}>
          <EarlierToggle count={earlier.length} open={open} onToggle={() => setOpen(!open)} />
        </LinkLine>
      )}
      {grouped || open
        ? under.map((link) => <LinkLine key={link.id} {...context} link={link} under />)
        : null}
    </>
  )
}
