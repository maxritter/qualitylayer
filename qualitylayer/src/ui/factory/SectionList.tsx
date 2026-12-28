import {
  ArrowDownIcon,
  ArrowUpIcon,
  PlusIcon,
  SlidersHorizontalIcon,
  Trash2Icon,
} from "lucide-react"
import { Fragment, useLayoutEffect, useRef, useState } from "react"
import {
  drawingSections,
  type OutlineSection,
  type PageSurface,
  parsePageOutline,
  sectionAt,
} from "../../core/factory/page-outline.ts"
import { topicOf } from "../../core/factory/page-topics.ts"
import { Button } from "../components/ui/button.tsx"
import type { FactoryPageFile, PageBlock } from "./factory-pages.ts"
import { sectionHeading, sectionTitle } from "./standard-pages.ts"

// Keep the original lines between rows. A move swaps the sections, leaving group headings in place.
function rowsOf(text: string, surface: PageSurface) {
  const lines = text.split(/\r?\n/)
  const sections = drawingSections(parsePageOutline(text, surface), surface)
  let end = 0
  const rows = sections.map((section, index) => {
    const before = lines.slice(end, section.line - 1)
    end = section.end
    return {
      before,
      group: section.group,
      item: {
        key: index,
        original: section,
        ...section,
        title: sectionTitle(section.title, surface),
        lines: lines.slice(section.line - 1, end),
      },
    }
  })
  return { rows, tail: lines.slice(end), text }
}

type Draft = ReturnType<typeof rowsOf>
type Item = Draft["rows"][number]["item"]

function itemLines(item: Item, surface: PageSurface) {
  const { original, lines } = item
  const same =
    sectionTitle(original.title, surface) === item.title &&
    item.block === original.block &&
    item.onlyIf === original.onlyIf
  const heading = same ? lines[0] : sectionHeading(item)
  const hint = item.hint === original.hint ? lines.slice(1) : item.hint ? ["", item.hint] : []
  return [heading, ...hint]
}

function withoutRow({ rows, tail }: Draft, index: number) {
  const next = rows.slice()
  const [removed] = next.splice(index, 1)
  if (!removed?.before.some((line) => line.trim())) return { rows: next, tail }
  const after = next[index]
  if (!after) return { rows: next, tail: [...removed.before, ...tail] }
  next[index] = { ...after, before: [...removed.before, ...after.before] }
  return { rows: next, tail }
}

function withNewRow({ rows, tail }: Draft) {
  const key = Math.max(0, ...rows.map(({ item }) => item.key)) + 1
  let title = "New section"
  for (let n = 2; rows.some(({ item }) => item.title === title); n++) title = `New section ${n}`
  const group = rows.at(-1)?.group ?? null
  const original = sectionAt(title, 0)
  const item = { ...original, key, original, lines: [sectionHeading(original)] }
  const before = rows.length ? [""] : [...tail, ""]
  return { rows: [...rows, { item, group, before }], tail: rows.length ? tail : [""] }
}

function Row({
  item,
  blocks,
  index,
  count,
  update,
  move,
  remove,
}: {
  item: Item
  blocks: readonly PageBlock[]
  index: number
  count: number
  update: (patch: Partial<OutlineSection>) => void
  move: (offset: number) => void
  remove: () => void
}) {
  const [open, setOpen] = useState(Boolean(item.onlyIf || item.block))
  const name = item.title || `section ${index + 1}`
  return (
    <li className="fac-section-row">
      <input
        className="fac-section-title"
        aria-label={`Title ${index + 1}`}
        placeholder="Title"
        value={item.title}
        onChange={(event) => update({ title: event.target.value })}
      />
      <textarea
        aria-label={`Hint for ${name}`}
        rows={1}
        placeholder="Hint for the agent"
        value={item.hint}
        onChange={(event) => update({ hint: event.target.value })}
      />
      <div className="fac-section-tools">
        <Button
          size="icon-xs"
          variant="ghost"
          aria-expanded={open}
          aria-label={`Options for ${name}`}
          title="Only if and building block"
          onClick={() => setOpen(!open)}
        >
          <SlidersHorizontalIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          disabled={index === 0}
          aria-label={`Move ${name} up`}
          title="Move up"
          onClick={() => move(-1)}
        >
          <ArrowUpIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          disabled={index + 1 === count}
          aria-label={`Move ${name} down`}
          title="Move down"
          onClick={() => move(1)}
        >
          <ArrowDownIcon />
        </Button>
        <Button
          size="icon-xs"
          variant="ghost"
          aria-label={`Remove ${name}`}
          title="Remove section"
          onClick={remove}
        >
          <Trash2Icon />
        </Button>
      </div>
      {open && (
        <div className="fac-section-options">
          <label>
            Only if
            <input
              aria-label={`Only if for ${name}`}
              placeholder="Always"
              value={item.onlyIf ?? ""}
              onChange={(event) => update({ onlyIf: event.target.value || null })}
            />
          </label>
          <label>
            Block
            <select
              aria-label={`Block for ${name}`}
              value={item.block ?? ""}
              onChange={(event) => update({ block: event.target.value || null })}
            >
              <option value="">None</option>
              {item.block && !blocks.some((b) => b.ref === item.block) && (
                <option value={item.block}>{item.block}</option>
              )}
              {blocks.map((block) => (
                <option key={block.ref} value={block.ref}>
                  {block.title}
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
    </li>
  )
}

export function SectionList({
  page,
  blocks,
  onChange,
}: {
  page: FactoryPageFile
  blocks: readonly PageBlock[]
  onChange: (text: string) => void
}) {
  const [draft, setDraft] = useState(() => rowsOf(page.text, page.surface))
  if (draft.text !== page.text) setDraft(rowsOf(page.text, page.surface))
  const { rows, tail } = draft
  // A topic has its own switch above; its lines stay in the text these rows are written back to.
  const own = rows.flatMap(({ item }, index) => {
    const settled = item.title === item.original.title && !item.onlyIf && !item.block
    return settled && topicOf(item.title, page.surface) !== undefined ? [] : [index]
  })
  const list = useRef<HTMLOListElement>(null)
  const focus = useRef<number | null>(null)
  useLayoutEffect(() => {
    if (focus.current === null) return
    const input =
      list.current?.querySelectorAll<HTMLInputElement>(".fac-section-title")[focus.current]
    input?.focus()
    input?.select()
    focus.current = null
  })
  function commit(next: Draft["rows"], rest = tail) {
    const text = [
      ...next.flatMap(({ before, item }) => [...before, ...itemLines(item, page.surface)]),
      ...rest,
    ].join("\n")
    setDraft({ text, rows: next, tail: rest })
    onChange(text)
  }
  function move(index: number, offset: number) {
    const next = own[own.indexOf(index) + offset] ?? -1
    const a = rows[index]
    const b = rows[next]
    if (!a || !b) return
    focus.current = own.indexOf(next)
    commit(rows.with(index, { ...a, item: b.item }).with(next, { ...b, item: a.item }))
  }
  function remove(index: number) {
    const remaining = withoutRow(draft, index)
    commit(remaining.rows, remaining.tail)
  }
  function add() {
    focus.current = own.length
    const next = withNewRow(draft)
    commit(next.rows, next.tail)
  }
  function update(index: number, item: Item, patch: Partial<OutlineSection>) {
    const row = rows[index]
    if (row) commit(rows.with(index, { ...row, item: { ...item, ...patch } }))
  }
  return (
    <>
      <ol className="fac-section-list" ref={list}>
        {rows.map(({ group, item }, index) =>
          own.includes(index) ? (
            <Fragment key={item.key}>
              {group && group !== rows[index - 1]?.group && (
                <li className="fac-section-group">
                  <b>{group.title}</b> {group.hint}
                </li>
              )}
              <Row
                item={item}
                index={own.indexOf(index)}
                count={own.length}
                blocks={blocks}
                update={(patch) => update(index, item, patch)}
                move={(offset) => move(index, offset)}
                remove={() => remove(index)}
              />
            </Fragment>
          ) : null,
        )}
      </ol>
      <Button size="sm" variant="outline" onClick={add}>
        <PlusIcon />
        Add section
      </Button>
    </>
  )
}
