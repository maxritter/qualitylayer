// Standard's three pages written as outlines: what Start from Standard fills in. A heading without a
// format keeps Standard's hint and look.

import type { OutlineSection, PageSurface } from "../../core/factory/page-outline.ts"

const STANDARD: Record<PageSurface, string> = {
  plan: `# Plan

## Summary

## Interface (only if the UI changes)

## Diagrams (only if parts change together)

## Problem (only if the request does not say it)

## Done means

## Scope

## Approach

## Decided with you

## Engineering decisions (only if needed)

## Reviews
`,
  build: `# Implement

## Slices

## Known limits

## Decided while building

## Program design (only if needed)
`,
  verify: `# Verify

## Why

## Code

## Diagrams

## Interface

## Done means

## Checks
`,
}

const heading = ({ title, format, formatWritten, folded, block }: OutlineSection) => {
  const tags = [
    ...(block === null ? (formatWritten ? [format] : []) : [`block: ${block}`]),
    ...(folded ? ["folded"] : []),
  ]
  return `## ${title}${tags.length > 0 ? ` (${tags.join(", ")})` : ""}`
}

/** Standard's page, with the sections a factory adds to it in factory.yaml. */
export const standardOutline = (surface: PageSurface, added: readonly OutlineSection[]) =>
  [
    STANDARD[surface].trimEnd(),
    ...added.map((each) => [heading(each), each.hint].filter(Boolean).join("\n\n")),
  ].join("\n\n") + "\n"
