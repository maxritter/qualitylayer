export const ARTIFACT_REVISION_ATTRIBUTE = "data-ql-artifact-revision"

const marker = /<!--ql-artifact-source:([a-f0-9]{64})-->$/

/** Exact source identity carried by the App response, after the rendered artifact and its bridge. */
export const artifactRevisionMark = (revision: string): string =>
  `<!--ql-artifact-source:${revision}-->`

export const shownArtifactRevision = (html: string | null): string | undefined =>
  html?.includes(`<script ${ARTIFACT_REVISION_ATTRIBUTE}>`) ? html.match(marker)?.[1] : undefined

export const withoutArtifactRevision = (html: string): string => html.replace(marker, "")
