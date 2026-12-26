// What the reader draws of a document: its blocks and folds, what Copy takes, and the section each
// passage stands in.

import { useMemo } from "react"
import { headingSlug } from "../../core/docs/anchor.ts"
import { type StepFile, stepCopy } from "./copy-out.ts"
import { type PlainBlock, toBlocks } from "./doc-blocks.ts"
import { detailKeysOf } from "./doc-folds.ts"
import { stripFrontmatter } from "./doc-markdown.ts"
import { type Fold, foldDocument, glanceKind, withoutSections } from "./folding.ts"

function passageSectionsOf(plain: readonly PlainBlock[]): Map<string, string> {
  const sections = new Map<string, string>()
  let section = ""
  for (const block of plain) {
    if (block.kind === "html" && block.heading !== undefined)
      section = block.slug ?? headingSlug(block.heading)
    if (section) sections.set(block.key, section)
  }
  return sections
}

export function useReaderDocument({
  markdown,
  hide,
  unfolded,
  dimmed,
  drawsArtifacts,
  stepFile,
}: {
  markdown: string
  hide: readonly string[] | undefined
  unfolded: boolean
  dimmed: ReadonlySet<string> | undefined
  drawsArtifacts: boolean
  stepFile: StepFile | undefined
}) {
  const plain = useMemo(
    () => toBlocks(markdown, { artifacts: drawsArtifacts }),
    [markdown, drawsArtifacts],
  )
  const stepTask = stepFile?.task
  const stepId = stepFile?.step
  const copied = useMemo(() => {
    const body = stripFrontmatter(markdown)
    if (stepId === undefined) return { body, blocks: plain }
    const text = stepCopy(body, { step: stepId, task: stepTask })
    return { body: text, blocks: toBlocks(text) }
  }, [markdown, plain, stepId, stepTask])
  const { blocks, folds } = useMemo(() => {
    const shown =
      !unfolded && hide !== undefined && hide.length > 0 ? withoutSections(plain, hide) : plain
    return glanceKind(markdown) === null || unfolded
      ? { blocks: shown, folds: [] as Fold[] }
      : foldDocument(shown)
  }, [markdown, plain, hide, unfolded])
  const detailKeys = useMemo(() => detailKeysOf(blocks, dimmed), [blocks, dimmed])
  const passageSections = useMemo(() => passageSectionsOf(plain), [plain])
  return { copied, blocks, folds, detailKeys, passageSections }
}
