export type SourceRequest = { path: string; stamp: string; side: "old" | "new" }
export type ReviewFileSource = SourceRequest & { content: string }
