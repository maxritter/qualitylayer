// Set by scripts/build/build.ts with --define; a source run is a dev version.
declare const QUALITYLAYER_VERSION: string | undefined

export const VERSION: string =
  typeof QUALITYLAYER_VERSION === "string" ? QUALITYLAYER_VERSION : "12.0.0-dev"
