// What stands behind a stage's rows: its checks, reviews and blocks with what each may do here, and the
// words its agent reads.
import {
  BlocksIcon,
  FileTextIcon,
  type LucideIcon,
  PenLineIcon,
  PlusIcon,
  ScanEyeIcon,
  ScrollTextIcon,
  ShieldCheckIcon,
} from "lucide-react"
import { useContext, useEffect, useState } from "react"
import { ownValue } from "../../../core/own-value.ts"
import type { ComponentDescriptor, FactoryStageDef } from "../../../factory-contracts.ts"
import { Button } from "../../components/ui/button.tsx"
import { FactoryPagesContext } from "../factory-pages.ts"
import { BlockGroups } from "./BlockGroups.tsx"
import { FoldRow, Row, Words } from "./PanelParts.tsx"
import type { PanelModel } from "./panel-model.ts"
import { stageLists } from "./panel-rows.ts"
import { type BlockGroup, needs } from "./stage-blocks.ts"
import { useComponentConsent } from "./use-component-consent.ts"

const ICONS: Readonly<Record<string, LucideIcon>> = {
  Checks: ShieldCheckIcon,
  Reviews: ScanEyeIcon,
  Page: FileTextIcon,
}

type Props = { model: PanelModel; stage: FactoryStageDef }

/** A block of the repository goes by its own title; QualityLayer's have the names of the whole App. */
const titled = ({ blocks }: BlockGroup, components: readonly ComponentDescriptor[]) =>
  blocks.map((block) => ({
    ...block,
    name:
      (block.ref.startsWith("local/")
        ? components.find(({ ref }) => ref === block.ref)?.title
        : undefined) || block.name,
  }))

function List({ list, model }: { list: BlockGroup; model: PanelModel }) {
  const { components } = model
  const consent = useComponentConsent(model.consent)
  const Icon = ownValue(ICONS, list.title) ?? BlocksIcon
  const icon = <Icon size={15} aria-hidden="true" />
  const asks = needs(list, components)
  const blocks = titled(list, components)
  const [only] = blocks
  const known = components.some(({ ref }) => blocks.some((block) => block.ref === ref))
  // One block of QualityLayer's own needs nothing: its name is all there is to say.
  if (only && blocks.length === 1 && !known)
    return (
      <Row icon={icon} name={list.title}>
        <Words>{only.name}</Words>
      </Row>
    )
  return (
    <FoldRow
      icon={icon}
      name={list.title}
      value={asks ?? blocks.map(({ name }) => name).join(", ")}
      mark={asks !== null}
    >
      <div className="fac-pan-blocks">
        <BlockGroups
          groups={[{ title: list.title, blocks }]}
          components={components}
          consent={consent}
        />
      </div>
      {consent.error ? (
        <div className="fac-error" role="alert">
          {consent.error}
        </div>
      ) : null}
    </FoldRow>
  )
}

const useLists = ({ model, stage }: Props) => {
  const pages = useContext(FactoryPagesContext)
  return stageLists(model.spec, stage, pages?.page(stage.id)?.from === "factory")
}

export function Lists(props: Props) {
  const { model } = props
  const lists = useLists(props).filter(({ title }) => title !== "Page")
  return (
    <>
      {lists.map((list) => (
        <List key={list.title} list={list} model={model} />
      ))}
      {model.kind === "own" && model.values.writes ? (
        <button type="button" className="fac-pan-add" onClick={model.onNewBlock}>
          <PlusIcon size={14} aria-hidden="true" />
          New building block…
        </button>
      ) : null}
    </>
  )
}

/** A stage can bring its page along as a block; a kind of its own has no other page. */
export function OwnPage(props: Props) {
  const list = useLists(props).find(({ title }) => title === "Page")
  const ownKind = props.stage.surface === "stage"
  if (list)
    return <List list={ownKind ? list : { ...list, title: "Page block" }} model={props.model} />
  if (!ownKind) return null
  return (
    <Row icon={<FileTextIcon size={15} aria-hidden="true" />} name="Page">
      <Words>Agent chooses</Words>
    </Row>
  )
}

/** The text without its heading, which only repeats the stage's name. */
const plainText = (text: string): string => text.replace(/^#[^\n]*\n+/, "").trim()

function usePrompt(file: string | undefined, readText: PanelModel["readText"]): string | null {
  const [read, setRead] = useState<{ file: string; text: string } | null>(null)
  useEffect(() => {
    if (file === undefined) return
    let current = true
    readText(file).then(
      (text) => {
        if (current) setRead({ file, text })
      },
      () => undefined,
    )
    return () => {
      current = false
    }
  }, [file, readText])
  return read !== null && read.file === file ? plainText(read.text) : null
}

/** The words the agent gets, readable here; the pen opens the file. */
export function PromptRow({ model, stage }: Props) {
  const { promptFile } = stage
  const text = usePrompt(promptFile, model.readText)
  if (!promptFile) return null
  const own = model.kind === "own"
  const Pen = own ? PenLineIcon : FileTextIcon
  return (
    <FoldRow
      icon={<ScrollTextIcon size={15} aria-hidden="true" />}
      name="Instructions"
      value={text?.replaceAll(/[*`#]/g, "").slice(0, 90) ?? promptFile}
    >
      {text ? <pre className="fac-pan-text">{text}</pre> : null}
      <Button size="xs" variant="outline" onClick={() => model.onFile(promptFile)}>
        <Pen aria-hidden="true" />
        {own ? "Edit" : "Open"} {promptFile}
      </Button>
    </FoldRow>
  )
}
