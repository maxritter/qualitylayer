// The change as Code reads it: one flat list of files, by path. Nothing here is written by an agent.

import { isGeneratedPath } from "../../core/review/generated.ts"
import type { WalkFile, Walkthrough } from "../../core/review/walkthrough.ts"

export type CodeChange = Pick<Walkthrough, "files" | "findings" | "changeScope">

const byPath = (a: WalkFile, b: WalkFile) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0)

/** What Code keeps of the server's read. */
export const codeChange = ({ files, findings, changeScope }: Walkthrough): CodeChange => ({
  files: [...files].sort(byPath),
  ...(findings ? { findings } : {}),
  ...(changeScope ? { changeScope } : {}),
})

const isGenerated = ({ path }: WalkFile) => isGeneratedPath(path)

export const generatedCount = ({ files }: CodeChange): number => files.filter(isGenerated).length

/** The files as the tree lists them; the generated ones only where the person asks for them. */
export const listedFiles = ({ files }: CodeChange, generated = false): WalkFile[] =>
  generated ? files : files.filter((file) => !isGenerated(file))

/** The files the person reads: the code, without generated files unless there is nothing else. */
export const filesInChange = (change: CodeChange): number =>
  listedFiles(change).length || change.files.length
