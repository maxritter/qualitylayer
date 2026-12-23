import { prepareSharedArtifact } from "../artifact/inert.ts"

// An exported report must stay just as quiet outside the App. The artifact sanitizer
// also removes links and refresh tags, which a resource policy alone would not block.
const policy =
  "default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:"

export function reportPage(html: string): string {
  const clean = prepareSharedArtifact(html)
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}">${clean.replace(/^<!DOCTYPE html>/i, "")}`
}
