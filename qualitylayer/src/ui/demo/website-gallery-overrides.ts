// Artifact, evidence, and response-renaming overrides for the website gallery API (website-gallery.ts).

import {
  type BrokenArtifact,
  type HistoryEntry,
  type LastingArtifact,
  lastingDocOf,
} from "../../core/artifact/format.ts"
import type { TaskDetail } from "../api.ts"
import type { WalkthroughApi } from "../timeline/walkthrough-api.ts"
import { DEMO_TASK_ID } from "./identity.ts"
import { queueConsole } from "./queue-console.ts"
import { websiteArtifact } from "./website-artifact.ts"
import { RENAMED, type WebsiteScene } from "./website-gallery-data.ts"

const PAGE_TITLES: Record<string, string> = {
  "index.html": "Payments of an order",
  "settings.html": "Payment pending",
  "verify.html": "Waiting for the bank",
}

const HISTORY_SUBJECTS = [
  "artifact: clarify the rollout review",
  "artifact: update the operations overview",
  "Keep the Operations App Model as a local artifact",
]

function galleryTaskArtifact(scene: WebsiteScene) {
  const isQueue = scene === "artifact"
  return {
    file: isQueue ? "artifacts/queue-console.html" : "artifacts/order-payments.html",
    name: isQueue ? "queue-console" : "order-payments",
    scope: "task" as const,
    title: isQueue ? "Queue migration console" : "Payments of an order",
    purpose: isQueue
      ? "Move job types to the new queue client one at a time, with rollback one click away"
      : "Every step of a payment, in the words support reads",
    changed: isQueue
      ? "A locked job type names who must review it"
      : "Support can ask the bank again, which never charges",
    updated: Date.UTC(2026, 9, 10, 9),
    sections: [],
    width: 760,
    thumb: null,
    comments: 0,
    inPlan: true as const,
  }
}

function toLocalArtifact(
  entry: LastingArtifact | BrokenArtifact,
): LastingArtifact | BrokenArtifact {
  if (!("pages" in entry)) return entry
  const artifact = { ...entry }
  delete artifact.claudeDesign
  if (artifact.name !== "app-model") return artifact
  return {
    ...artifact,
    title: "Operations App Model",
    purpose:
      "An illustrative local artifact for orders, their payments and what waits for the bank.",
    pages: artifact.pages.map((page) => ({ ...page, title: PAGE_TITLES[page.page] ?? page.title })),
    lastChange: artifact.lastChange
      ? { ...artifact.lastChange, subject: HISTORY_SUBJECTS[0] ?? artifact.lastChange.subject }
      : null,
  }
}

const isPlainSerializable = (value: unknown): boolean => {
  if (value === undefined || value === null) return false
  if (typeof value !== "object" || Array.isArray(value)) return true
  return Object.getPrototypeOf(value) === Object.prototype
}

export function wrapGalleryProxy(gallery: WalkthroughApi, task: TaskDetail): WalkthroughApi {
  return new Proxy(gallery, {
    get(target, key) {
      const method = Reflect.get(target, key)
      if (typeof method !== "function") return method
      return async (...args: unknown[]) => {
        const value = await method(...args)
        if (!isPlainSerializable(value)) return value
        let text = JSON.stringify(value)
          .replaceAll("no-double-charges", task.slug)
          .replaceAll("No double charges", task.title)
        for (const [from, to] of RENAMED)
          text = text.replaceAll(JSON.stringify(from), JSON.stringify(to))
        return JSON.parse(text)
      }
    },
  })
}

export function buildArtifactOverrides(
  api: WalkthroughApi,
  scene: WebsiteScene,
  task: TaskDetail,
): Pick<WalkthroughApi, "taskArtifacts" | "artifactsOverview" | "lastingHistory" | "artifactPage"> {
  const artifact = galleryTaskArtifact(scene)
  const localLibrary = scene === "artifacts" || scene === "artifacts-open"
  const localHistory = (entries: HistoryEntry[]) =>
    entries.map((entry, i) => ({ ...entry, subject: HISTORY_SUBJECTS[i] ?? entry.subject }))
  return {
    taskArtifacts: async (id) =>
      id === DEMO_TASK_ID
        ? { task: [artifact], projectId: task.project, projectName: task.projectName }
        : api.taskArtifacts(id),
    artifactsOverview: async () => {
      const overview = await api.artifactsOverview()
      if (!localLibrary) return overview
      return {
        projects: overview.projects.map((project) => ({
          ...project,
          lasting: project.lasting.map(toLocalArtifact),
          also: project.also.map((entry) => ({
            ...entry,
            artifact: toLocalArtifact(entry.artifact) as LastingArtifact,
          })),
        })),
      }
    },
    lastingHistory: async (project, name) => {
      const history = await api.lastingHistory(project, name)
      return localLibrary && project === "web" && name === "app-model"
        ? { ...history, entries: localHistory(history.entries) }
        : history
    },
    artifactPage: async (where, file) => {
      const registered = lastingDocOf(file)
      const isAppModel =
        where.scope === "project" && where.id === "web" && registered?.name === "app-model"
      if (localLibrary && isAppModel && registered.page in PAGE_TITLES)
        return websiteArtifact(registered.page)
      if (where.id !== DEMO_TASK_ID) return api.artifactPage(where, file)
      return scene === "artifact" ? queueConsole() : api.artifact(DEMO_TASK_ID, file)
    },
  }
}
