// Asset collection, rendering and safe image copying for `plan export`.

import { basename, extname, join } from "node:path"
import type { Ctx } from "../ctx.ts"
import { artifactMeta } from "./artifact/format.ts"
import { parseArtifactReference } from "./artifact/reference.ts"
import { artifactReferenceRevision, artifactReferenceSource } from "./artifact/reference-source.ts"
import {
  classicMermaid,
  DIAGRAM_SECTION,
  DIAGRAM_WIDTH,
  diagramPage,
} from "./diagram-drawing-page.ts"
import { currentPlanAsset } from "./plan-assets.ts"
import type {
  Approval,
  AssetStatus,
  ExportedAsset,
  PlanExportOptions,
  RenderJob,
} from "./plan-export.ts"
import { validateImageTarget } from "./plan-export-inline.ts"
import { pictureProblem } from "./plan-export-picture.ts"
import type { Task } from "./task/store.ts"

const IMAGE_MAX_BYTES = 25 * 1024 * 1024
const NOT_DRAWN = "not drawn"

const failure = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause))
const safeName = (text: string): string =>
  text
    .toLowerCase()
    .replace(/\.html$/, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 60) || "image"

/** A picture to draw: what it stands for, the file it will be, and the job that draws it (absent when it cannot be built). */
export type ExportShot = { asset: ExportedAsset; file: string; title: string; job?: RenderJob }
/** Lines [from, to) of the Plan, replaced by what `lines` returns once every picture is settled. */
export type ExportEdit = { from: number; to: number; lines: () => string[] }

async function resolveSafeTaskFile(
  ctx: Ctx,
  dir: string,
  clean: string,
): Promise<{ path: string } | { reason: string; status: AssetStatus }> {
  const parts = clean.split("/")
  let at = dir
  for (const [index, part] of parts.entries()) {
    at = join(at, part)
    const entry = await ctx.fs.lstat?.(at)
    if (entry === null) return { reason: "the file does not exist", status: "missing" }
    if (entry === undefined)
      return { reason: "the file system cannot check for symbolic links", status: "unsupported" }
    if (entry.kind === "symlink")
      return { reason: "a symbolic link is not copied", status: "unsupported" }
    if (entry.kind !== (index === parts.length - 1 ? "file" : "directory"))
      return { reason: "the path is not a regular file", status: "unsupported" }
  }
  return { path: at }
}

export class Exporter {
  readonly files = new Map<string, string | Uint8Array>()
  readonly assets: ExportedAsset[] = []
  readonly edits: ExportEdit[] = []
  private readonly taken = new Set<string>()
  private readonly shots = new Map<string, ExportShot>()
  private readonly images = new Map<string, ExportedAsset>()
  private mermaid: Promise<string | null> | undefined
  private font: Promise<string | null> | undefined
  /** Whether the Plan on disk is the approved one: a picture's caption says when it is not. */
  approval: Approval = "not-approved"

  constructor(
    private readonly ctx: Ctx,
    private readonly task: Task,
    private readonly options: PlanExportOptions,
  ) {}

  /** A name under assets/ that nothing else has. */
  private claim(base: string, extension: string): string {
    let name = `${base}${extension}`
    for (let n = 2; this.taken.has(name); n++) name = `${base}-${n}${extension}`
    this.taken.add(name)
    return `assets/${name}`
  }

  private record(asset: ExportedAsset): ExportedAsset {
    this.assets.push(asset)
    return asset
  }

  /** An asset the export could not use, with the reason. */
  refuse(ref: string, status: AssetStatus, reason: string): void {
    this.record({ ref, status, reason })
  }

  private async tryReusePlanAsset(ref: string, shot: ExportShot): Promise<void> {
    // The Plan's own picture of this exact source revision (plan draft) is the one to ship.
    const own = await currentPlanAsset(this.ctx, this.task, ref).catch(() => null)
    if (own === null) return
    const path = join(this.task.dir, own.file)
    const bytes = await (this.ctx.fs.readRegularFile
      ? this.ctx.fs.readRegularFile(path, IMAGE_MAX_BYTES)
      : this.ctx.fs.readBytes?.(path)
    )?.catch(() => undefined)
    if (bytes === undefined || pictureProblem(bytes) !== null) return
    Object.assign(shot.asset, { status: "copied", file: shot.file })
    delete shot.asset.reason
    this.files.set(shot.file, bytes)
    delete shot.job
  }

  /** An artifact reference, drawn once however often the Plan shows it. */
  async artifact(ref: string): Promise<ExportShot> {
    const known = this.shots.get(ref)
    if (known !== undefined) return known
    const reference = parseArtifactReference(ref)
    const state = reference?.section ? `#${reference.section}` : "default view"
    const asset = this.record({ ref, status: "failed", reason: NOT_DRAWN, state })
    const shot: ExportShot = {
      asset,
      title: ref,
      file: this.claim(safeName(reference?.key ?? ref), ".png"),
    }
    this.shots.set(ref, shot)
    if (reference === null) {
      Object.assign(asset, { status: "unsupported", reason: "not a supported local artifact path" })
      return shot
    }
    const home = { taskDir: this.task.dir, repoRoot: this.task.repoRoot }
    try {
      const source = await artifactReferenceSource(this.ctx, home, reference)
      const meta = artifactMeta(source.html, reference.key)
      shot.title = meta.title
      shot.job = {
        html: source.html,
        width: meta.width ?? 1280,
        ...(reference.section !== undefined ? { section: reference.section } : {}),
      }
      const revision = await artifactReferenceRevision(this.ctx, home, reference).catch(() => null)
      if (revision !== null) asset.revision = revision
      await this.tryReusePlanAsset(ref, shot)
    } catch (cause) {
      const reason = failure(cause)
      Object.assign(asset, { status: /does not exist/.test(reason) ? "missing" : "failed", reason })
    }
    return shot
  }

  /** A picture of Mermaid source: `diagram-<n>` for a fence. */
  async diagram(ref: string, source: string): Promise<ExportShot> {
    const asset = this.record({ ref, status: "failed", reason: NOT_DRAWN })
    const shot: ExportShot = { asset, title: ref, file: this.claim(ref, ".png") }
    // An artifact name never holds a colon, so the two kinds of key cannot meet.
    this.shots.set(`diagram:${ref}`, shot)
    this.mermaid ??= (this.options.mermaidScript?.() ?? Promise.resolve(null)).then(
      (script) => (script === null ? null : classicMermaid(script)),
      () => null,
    )
    this.font ??= (this.options.font?.() ?? Promise.resolve(null)).catch(() => null)
    const script = await this.mermaid
    if (script === null)
      asset.reason = "the Mermaid bundle the App serves was not found or has an unexpected shape"
    else
      shot.job = {
        html: diagramPage(source, script, await this.font),
        width: DIAGRAM_WIDTH,
        section: DIAGRAM_SECTION,
      }
    return shot
  }

  /** Draw every job with one call to the renderer; a picture is kept only when it is a PNG with something in it. */
  async draw(): Promise<void> {
    const pending = [...this.shots.values()].filter((shot) => shot.job !== undefined)
    if (pending.length === 0) return
    let pictures: (Uint8Array | Error)[]
    try {
      pictures = await this.options.render(pending.map((shot) => shot.job as RenderJob))
    } catch (cause) {
      pictures = pending.map(() => new Error(failure(cause)))
    }
    pending.forEach((shot, index) => {
      const picture = pictures[index] ?? new Error("the renderer returned no picture")
      const problem = picture instanceof Error ? picture.message : pictureProblem(picture)
      if (problem !== null || picture instanceof Error) {
        shot.asset.reason = problem ?? "no picture"
        return
      }
      Object.assign(shot.asset, { status: "captured", file: shot.file })
      delete shot.asset.reason
      this.files.set(shot.file, picture)
    })
  }

  private async copyImageBytes(
    clean: string,
    path: string,
    asset: ExportedAsset,
  ): Promise<string | null> {
    try {
      const bytes = this.ctx.fs.readRegularFile
        ? await this.ctx.fs.readRegularFile(path, IMAGE_MAX_BYTES)
        : await this.ctx.fs.readBytes?.(path)
      if (bytes === undefined) {
        Object.assign(asset, {
          status: "failed",
          reason: "the file system cannot read image bytes",
        })
        return null
      }
      const extension = extname(clean).toLowerCase()
      const file = this.claim(safeName(basename(clean, extname(clean))), extension)
      this.files.set(file, bytes)
      Object.assign(asset, { status: "copied", file })
      return file
    } catch (cause) {
      Object.assign(asset, { status: "failed", reason: failure(cause) })
      return null
    }
  }

  /** A Markdown image copied into assets/ (its new path), or null with the reason recorded. */
  async image(target: string): Promise<string | null> {
    const known = this.images.get(target)
    if (known !== undefined) return known.file ?? null
    const asset = this.record({ ref: target, status: "unsupported" })
    this.images.set(target, asset)
    const checked = validateImageTarget(target)
    if ("reason" in checked) {
      Object.assign(asset, { status: "unsupported", reason: checked.reason })
      return null
    }
    const safe = await resolveSafeTaskFile(this.ctx, this.task.dir, checked.clean)
    if ("reason" in safe) {
      Object.assign(asset, { status: safe.status, reason: safe.reason })
      return null
    }
    return this.copyImageBytes(checked.clean, safe.path, asset)
  }
}
