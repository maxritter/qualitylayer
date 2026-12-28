// What a shared page is, for the server, the commands and the App alike. Free of imports of its own
// besides types, so the App's bundle reads it as it is.

import type { ArtifactAnchor } from "../artifact/format.ts"

/** `stage`: a factory's own stage page. `review`: the findings of a review-only task. */
export type ShareKind = "artifact" | "plan" | "verify" | "stage" | "review"

/** How the source is laid out: one page, a folder of files, a structured design, or a plan's text alone. */
export type ShareShape = "page" | "folder" | "design" | "text"

/** Where a version stands in the history of one shared page. No name, project or computer is in it. */
export type Lineage = {
  /** Made at random when the page is first shared. */
  id: string
  /** This version: one place in the history, made from the version before it and what it holds. */
  revision: string
  /** The versions before it, the newest first. */
  ancestors: string[]
  /** 1 for the first version, one more for each changed one. */
  round: number
}

/** An open comment as it travels: the words and the place, no name and no answer. */
export type SharedComment = {
  remark: string
  quote?: string
  section?: string
  /** The page of a folder it is on. */
  page?: string
  spot?: ArtifactAnchor
}

/** What a page holds, in numbers a person can check. */
export type ShareContents = {
  /** The pages a reader sees, by title. */
  pages: string[]
  files: number
  /** The designs a plan names, by file name. */
  designs: string[]
  variations: number
  notes: number
  comments: number
}

/** A link this computer made. `claim` is the sender's alone: whoever opens it can take the page over. */
export type ShareLink = {
  url: string
  at: number
  /** When it ends, as ShipStatic said (epoch ms); null: it works until somebody deletes it. */
  ends: number | null
  /** Made with the person's own ShipStatic key, which can delete it. */
  deletable?: true
  password?: string
  /** ShipStatic's page that keeps the link for good. */
  claim?: string
  /** The open comments stayed here, as the sender chose. */
  comments?: false
  /** ShipStatic said it locked the page, but the page itself did not answer when it was looked at. */
  unchecked?: true
}

/** The share of one page, as its card shows it. */
export type ShareState = {
  kind: ShareKind
  /** The latest link; null when none was made yet or it has ended. */
  link: ShareLink | null
  /** Other links of this page that still work. */
  earlier: number
  /** Links of this page ShipStatic was asked to delete and that may still open, by id, newest first. */
  deleting?: string[]
  /** A ShipStatic key is saved on this computer. */
  key: boolean
  /** The page or its open comments changed since that link was made. */
  changed: boolean
  /** The version the next link carries. */
  round: number
  contents: ShareContents
  /** The open comments exactly as they go along, unless the sender keeps them here. */
  comments: SharedComment[]
  /** Stands for exactly these comments: sent back when sharing, so none goes that was not shown. */
  commentsMark: string
  /** Open comments about text the page no longer has: they stay here. */
  staleComments: number
  /** Files of its folder that stay here, by name. Only the sender sees the names. */
  omitted?: string[]
  /** What the sender should look at before sharing: a likely key. */
  warning?: string
  /** What the link that was just made could not carry. */
  note?: string
  /** This page was opened from someone else's share. */
  received?: { at: number; comments: SharedComment[] }
}

/** A link in the list of all links, on this computer or `far` from it. */
export type SharedLink = {
  /** The name in its address. */
  id: string
  url: string
  /** The shared page it belongs to, project included: its versions stand together. */
  page: string
  title: string
  projectId: string
  projectName: string
  kind: ShareKind
  round: number
  /** How many pages a reader sees. */
  pages: number
  at: number
  ends: number | null
  locked: boolean
  /** Locked, and this computer remembers the password; else it is on the computer that made the link. */
  passwordKnown?: true
  deletable: boolean
  /** ShipStatic is deleting it, and its address was still open when it was last looked at. */
  deleting?: true
  /** Made on another computer with the same key: only its address, its dates and its lock are known. */
  far?: true
}

/** The links a list shows and how many there are. */
export type SharedLinks = {
  key: boolean
  links: SharedLink[]
  total: { links: number; pages: number }
  matched: { links: number; pages: number }
}

/** Why a share could not be read or made, for a form to react to. */
export type ShareReason =
  /** The link asks for a password. */
  | "password"
  | "wrong_password"
  | "ended"
  /** Not a ShipStatic link: the file works. */
  | "not_a_link"
  | "too_large"
  | "damaged"
  /** Made by a newer QualityLayer. */
  | "newer"
  | "offline"
  /** The page was sent and nobody confirmed it: it may be online, and trying again makes a second link. */
  | "uncertain"
  /** ShipStatic asks to wait. */
  | "busy"
  /** The preview is gone: read the link or the file again. */
  | "expired"
  | "refused"
  /** ShipStatic does not accept the person's key, or what was asked needs one. */
  | "key"
  /** No such link in the records of this computer. */
  | "not_here"
  /** Other comments would go along than those that were shown: read the share again. */
  | "comments_changed"
  /** What would leave holds something that looks like a key, and the person did not confirm it. */
  | "secret"

/** A likely key in what would leave: its kind and its place, never the key. */
export type FoundKey = { what: string; where: string }

/** A copy of the same page that is here already. */
export type KnownShare = {
  project: string
  projectName: string
  title: string
  /** The version that is here. */
  round: number
  /** How the opened version stands to it. */
  relation: "same" | "newer" | "older" | "other"
  /** The copy here was changed since it was opened or shared. */
  changedHere: boolean
} /** `task`: it is one of this task's designs, not the project's. */ & (
  | {
      kind: "artifact"
      file: string
      task?: string
      /** The name of that task. */
      taskTitle?: string
      /** Why this version cannot take its place, in a sentence. */
      why?: string
      /**
       * Where a new version leaves the one that is here: in its History, or as a copy beside it. With
       * `stays` this one keeps its folder, for its name (`OpenedShare.beside`), and the new one gets its own.
       */
      earlier: "history" | "copy" | "stays"
    }
  | {
      kind: "task"
      task: string
      /** The opened version can go into this task. */
      replace: boolean
      /** The task's own page it goes to; without one it takes the place of the plan the task started from. */
      page?: string
      /** Why the task takes it no more, in a sentence. */
      why?: string
    }
)

/** What a link or a file holds, before anything is written. */
export type SharePreview = {
  /** Names this reading; `open` takes it. Good for 15 minutes. */
  ticket: string
  /** `page`: a page without QualityLayer's data, which opens as one plain page. */
  kind: ShareKind | "page"
  /** What a plan is for. */
  type?: "feature" | "bugfix"
  title: string
  purpose: string
  round: number | null
  sharedAt: number | null
  bytes: number
  contents: ShareContents
  /** What the sender left out, in words. */
  omitted: string[]
  comments: SharedComment[]
  /** It is a design to build: made as one, or with variations beside it. */
  design?: true
  /** What it can become here. */
  ways: ("plan" | "page")[]
  known: KnownShare[]
}

/**
 * The copy a version is put over: an artifact by its file, the plan a task started from by the task's
 * id, or a task's own page by its name.
 */
export type ShareOver =
  | { artifact: string; task?: string }
  | { plan: string }
  | { page: string; task: string }

export type OpenShared = {
  ticket: string
  project: string
  as: "plan" | "page"
  /** Put it over the copy that is here; else it becomes a copy of its own. */
  over?: ShareOver
}

export type OpenedShare =
  | {
      kind: "artifact"
      project: string
      /** The task whose design it is; none for the project's own artifacts. */
      task?: string
      name: string
      file: string
      title: string
      replaced: boolean
      /** The version before, kept as an artifact of its own: History could not hold all of it. */
      earlier?: { name: string; file: string; title: string }
      /**
       * The copy it is a version of, which stays where it is: a test runner looks into a folder of that
       * name, so this version stands in a folder of its own.
       */
      beside?: { name: string; file: string }
    }
  | { kind: "task"; project: string; task: string; title: string; replaced: boolean }
