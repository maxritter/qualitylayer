// The shapes of what ⌘K lists: a row carries what choosing it does as data (`act`), and the box
// performs it.

import type { LucideIcon } from "lucide-react"
import type { ProjectLooks } from "../../core/project-look.ts"
import type { FactoryDiscoveryEntry } from "../../factory-contracts.ts"
import type { FindResult, Project, TaskSummary } from "../api.ts"
import type { Route } from "../hooks.ts"
import type { TaskFilter } from "../model.ts"
import type { ProjectFacts } from "../sidebar/project-model.ts"
import type { FileEntry } from "./command-files.ts"
import type { Chord } from "./command-keys.ts"
import type { Who } from "./WhoMark.tsx"

export type Act =
  | { type: "go"; route: Route }
  | { type: "newTask"; project: string }
  | { type: "project"; id: string }
  | { type: "findFile" }
  /** A changed file of a task, opened in the Review workspace. */
  | { type: "reviewFile"; task: string; file: string }
  | { type: "needsYou" }
  | { type: "everyTask" }
  | { type: "theme" }
  | { type: "report" }

export type Lead =
  | { kind: "icon"; icon: LucideIcon }
  | { kind: "project"; project: ProjectFacts }
  | { kind: "mark"; who: Who }
  | { kind: "file"; path: string }

export type Group = "Actions" | "Projects" | "Tasks" | "Files" | "Settings"

export type CommandRow = {
  id: string
  group: Group
  lead: Lead
  label: string
  sub?: string
  /** The chord this row names at its end, drawn for the platform. */
  keys?: string
  /** The chord that picks this row while the box is open (a project's ⌘1 to ⌘9). */
  chord?: Chord
  /** A task's agent and project, drawn at the row's end. */
  agent?: string
  tile?: ProjectFacts
  act: Act
}

/** A built-in blueprint as ⌘K lists it. */
export type CommandFactory = Pick<FactoryDiscoveryEntry, "id" | "name" | "kind" | "preview">

export type CommandInput = {
  query: string
  route: Route
  tasks: TaskSummary[]
  projects: Project[]
  looks: ProjectLooks
  /** What the server found in the plans for the typed words. */
  found: FindResult[]
  files: FileEntry[]
  factories: readonly CommandFactory[]
  filter: TaskFilter
  theme: "light" | "dark"
  report: boolean
  mac: boolean
  /** The installed App's window: ⇧⌘N is the App's, a browser tab keeps it for itself. */
  desktop: boolean
}
