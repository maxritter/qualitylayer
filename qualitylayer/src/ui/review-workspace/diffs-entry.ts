// The Review workspace's diff viewer, built as a file of its own (/diffs.js) and fetched the first
// time the workspace opens: the viewer without its React wrappers (the App's React draws the threads
// into its annotation slots), the patch parser, the worker pool that colours the code and the
// highlighter itself, for a snippet on a step page.

export { CodeView, getSharedHighlighter, parsePatchFiles } from "@pierre/diffs"
export { getOrCreateWorkerPoolSingleton } from "@pierre/diffs/worker"
