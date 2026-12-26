// The version the demo shows: this checkout's package version without its prerelease tag, so the
// website's and docs' screenshots name the release they ship with and never go stale.
import { version } from "../../../package.json"

export const DEMO_VERSION = version.split("-")[0] ?? version

/** The next patch release, for the demo's update-available states. */
const [major, minor, patch] = DEMO_VERSION.split(".")
export const DEMO_NEXT_VERSION = `${major}.${minor}.${Number(patch) + 1}`
