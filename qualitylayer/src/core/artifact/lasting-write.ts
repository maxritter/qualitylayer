// What changes lasting artifacts: a draft copied from one (`draftOnArtifact`), and a draft or a personal
// artifact kept as one (`keepArtifact`). Plain node file access like `lasting.ts`: copies never follow a
// link, skip dot-files, and respect the artifact caps.

export { copyLastingToProject, draftOnArtifact } from "./lasting-draft.ts"
export {
  bad,
  listFiles,
  safeRel,
  type WriteTask,
} from "./lasting-files.ts"
export { keepArtifact } from "./lasting-keep.ts"
export { type Draft, parseOnPages, readDraft } from "./lasting-read-draft.ts"
