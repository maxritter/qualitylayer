// The tools of the text that is chosen on an edited page, right beside it: how it is aligned, the space
// above it, and the way to say in words what should change there. Drawn over the page, inside the box that
// is as large as the page on the screen.

import {
  AlignCenterIcon,
  AlignLeftIcon,
  AlignRightIcon,
  CheckIcon,
  MessageSquareIcon,
  MoveVerticalIcon,
} from "lucide-react"
import { type ReactElement, type ReactNode, useLayoutEffect, useRef, useState } from "react"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import type { ArtifactRect } from "../../../core/artifact/format.ts"
import type { ChosenText } from "./frame-edit.ts"
import { spotPlace } from "./spot-place.ts"
import type { PageEditor } from "./use-page-editor.ts"
import "./edit-actions.css"

const ALIGNMENTS = [
  { value: "left", label: "Align left", Icon: AlignLeftIcon },
  { value: "center", label: "Align center", Icon: AlignCenterIcon },
  { value: "right", label: "Align right", Icon: AlignRightIcon },
] as const

/** Steps of the space above a text, in page pixels. */
const SPACES = [0, 8, 16, 24, 40, 64, 96] as const

type Look = Pick<PageEditor, "look"> & { chosen: ChosenText }

function Menu({
  trigger,
  icon,
  children,
}: {
  trigger: ReactElement<Record<string, unknown>>
  icon: ReactNode
  children: ReactNode
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger render={trigger}>{icon}</DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-48">
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

const Tool = ({ label, ...rest }: { label: string; disabled?: boolean }) => (
  <button type="button" className="tb-ic" aria-label={label} title={label} {...rest} />
)

function Option({
  on,
  onPick,
  children,
}: {
  on: boolean
  onPick: () => void
  children: ReactNode
}) {
  return (
    <DropdownMenuItem role="menuitemradio" aria-checked={on} onClick={onPick}>
      {children}
      {on ? <CheckIcon className="ml-auto" aria-hidden="true" /> : null}
    </DropdownMenuItem>
  )
}

function Alignment({ chosen, look }: Look) {
  const { Icon: Now } = ALIGNMENTS.find(({ value }) => value === chosen.align) ?? ALIGNMENTS[0]
  return (
    <Menu
      trigger={<Tool label="Alignment" disabled={!chosen.canAlign} />}
      icon={<Now size={15} aria-hidden="true" />}
    >
      {ALIGNMENTS.map(({ value, label, Icon }) => (
        <Option key={value} on={chosen.align === value} onPick={() => look("text-align", value)}>
          <Icon aria-hidden="true" />
          {label}
        </Option>
      ))}
    </Menu>
  )
}

function SpaceAbove({ chosen, look }: Look) {
  return (
    <Menu
      trigger={<Tool label="Space above" disabled={!chosen.canSpace} />}
      icon={<MoveVerticalIcon size={15} aria-hidden="true" />}
    >
      {SPACES.map((space) => (
        <Option
          key={space}
          on={space === chosen.space}
          onPick={() => look(chosen.spaceBy, `${space}px`)}
        >
          {space === 0 ? "No space above" : `${space} px above`}
        </Option>
      ))}
    </Menu>
  )
}

/** Its place once it is drawn and its size is known, and again whenever the page is scrolled. */
function usePlace(box: ArtifactRect, scale: number) {
  const tools = useRef<HTMLDivElement | null>(null)
  const [at, setAt] = useState<{ left: number; top: number } | null>(null)
  const { x, y, width, height } = box
  useLayoutEffect(() => {
    const el = tools.current
    const stage = el?.offsetParent
    if (!el || !stage) return
    const measure = () => {
      const page = stage.getBoundingClientRect()
      const room = el.closest("[data-quick-ask-bounds]")?.getBoundingClientRect()
      const next = spotPlace(
        { x, y, width, height },
        {
          scale,
          size: { width: el.offsetWidth, height: el.offsetHeight },
          stage: page,
          top: (room?.top ?? 0) - page.top,
        },
      )
      setAt((was) => (was?.left === next.left && was.top === next.top ? was : next))
    }
    measure()
    window.addEventListener("scroll", measure, { capture: true, passive: true })
    return () => window.removeEventListener("scroll", measure, { capture: true })
  }, [x, y, width, height, scale])
  return { tools, at }
}

function Spot({
  box,
  scale,
  chosen,
  look,
  tell,
  told,
}: Look & { box: ArtifactRect; scale: number; tell: (() => void) | undefined; told: boolean }) {
  const { tools, at } = usePlace(box, scale)
  return (
    <div
      ref={tools}
      className="tb-spot"
      role="toolbar"
      aria-label="This text"
      data-testid="spot-tools"
      style={at ?? { visibility: "hidden" }}
    >
      <Alignment chosen={chosen} look={look} />
      <SpaceAbove chosen={chosen} look={look} />
      {tell ? (
        <Button size="sm" variant="outline" onClick={tell}>
          <MessageSquareIcon size={14} aria-hidden="true" />
          {told ? "Your comment" : "Tell the agent…"}
        </Button>
      ) : null}
    </div>
  )
}

export function SpotTools({
  editor,
  scale,
  tell,
  told = false,
}: {
  editor: PageEditor | null
  /** How large the page is drawn: 1 at its own size. */
  scale: number
  /** Asks for words about the chosen text; absent where no comment is taken. */
  tell: (() => void) | undefined
  /** A comment on this text is waiting already. */
  told?: boolean
}) {
  const chosen = editor?.on ? editor.chosen : null
  if (editor === null || chosen?.box === undefined) return null
  return (
    <Spot
      key={chosen.unit}
      box={chosen.box}
      scale={scale}
      chosen={chosen}
      look={editor.look}
      tell={tell}
      told={told}
    />
  )
}
