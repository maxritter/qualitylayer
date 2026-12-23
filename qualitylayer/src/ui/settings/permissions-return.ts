// Where Permissions' Back leads: the Factory or Settings section that opened it. Permissions has no
// row in the Settings sidebar, so the page carries its own way back. A page opened from an old link
// or a reload has no opener and goes back to General.

export type PermissionsReturn = { hash: string; label: string }

const GENERAL: PermissionsReturn = { hash: "#/settings/general", label: "General" }

let opener: PermissionsReturn | null = null

/** Records the place that opens Permissions next; a later opener replaces it. */
export function rememberPermissionsReturn(place: PermissionsReturn): void {
  opener = place
}

/** Where Back leads from Permissions now. */
export function permissionsReturn(): PermissionsReturn {
  return opener ?? GENERAL
}

/** Back was taken (or the page left): the next Permissions page starts without an opener. */
export function forgetPermissionsReturn(): void {
  opener = null
}
