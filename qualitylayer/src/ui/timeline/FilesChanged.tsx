// Shared line-comment anchors for the review workspace.

export type Anchor = { file: string; side: "old" | "new"; line: number; stamp?: string }

export const lineKey = (a: Anchor) =>
  a.stamp
    ? JSON.stringify([a.file, a.stamp, a.side, a.line])
    : `${a.file}:${a.side === "old" ? "L" : "R"}${a.line}`
