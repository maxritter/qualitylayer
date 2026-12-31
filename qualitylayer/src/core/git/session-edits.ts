// Stable API for session receipts, shell evidence, and commit windows.

export { noteCommitStart, settleCommits } from "./session-edits/commit-window.ts"
export {
  exactForeignEdits,
  foreignEdits,
  foreignLooseEdits,
} from "./session-edits/foreign-edits.ts"
export {
  committedByTask,
  otherTasksOnly,
  ownEdits,
  ownEditTimes,
  recordEdits,
  recordShellEdits,
  type SharedCheckoutOverlap,
  sharedOverlapNotice,
} from "./session-edits/records.ts"
export { editedPaths, shellCommits, shellPatchedPaths } from "./session-edits/shell.ts"
export { noteToolHook, toolHooksSeen } from "./session-edits/tool-hooks.ts"
