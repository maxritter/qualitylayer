// The folder of a person's own factory, told from any other by its path. Pure and browser-safe.

import { PERSONAL_FACTORIES_DIR } from "../../factory-contracts.ts"

/** QualityLayer's home, as people read the paths in it. */
export const HOME = "~/.qualitylayer/"

/** A personal factory's folder inside the home, by the folder a definition names; else undefined. */
export const personalDir = (relDir: string | null | undefined): string | undefined =>
  relDir?.startsWith(`${PERSONAL_FACTORIES_DIR}/`) ? relDir.slice(HOME.length) : undefined
