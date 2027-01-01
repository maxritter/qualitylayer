// Where every version 16 setting goes in version 17, and the names of the files that hold it.

export const SETTINGS_VERSION = 17 as const
export const BACKUP_FILE_NAME = "config.pre-factories.json" as const
export const OVERLAY_FILE_NAME = "standard.override.yaml" as const

/** Settings that stay under their own name. */
export const CARRIED_KEYS = [
  "answers",
  "approvals",
  "answerPlaceChosen",
  "offerWorkflow",
  "herdr",
  "artifactAgent",
  "addedModels",
  "perm",
  "permChosen",
  "agents",
  "otherAgent",
  "terminal",
  "onQuit",
  "typeFrom",
  "sessions",
  "keepAwake",
  "notifications",
  "editor",
  "customEditor",
  "limits",
  "usage",
  "theme",
  "animations",
  "textSize",
  "uiFont",
  "agentView",
  "updates",
  "cockpit",
  "profile",
] as const
