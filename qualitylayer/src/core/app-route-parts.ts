// What one path segment of an App route may hold: a plain id, an artifact document or a section.

import { folderArtifactOf } from "./artifact/format.ts"

/** One path segment of a link: the same alphabet the App's links accept. */
export const SEGMENT = /^[A-Za-z0-9._~-]{1,120}$/

const TASK_ARTIFACT = /^artifacts%2[fF][a-z0-9][a-z0-9-]*\.html$/
const PROJECT_ARTIFACT = /^docs%2[fF]artifacts%2[fF][a-z0-9][a-z0-9-]*\.html$/

function artifactDocument(segment: string, project: boolean): boolean {
  if ((project ? PROJECT_ARTIFACT : TASK_ARTIFACT).test(segment)) return true
  try {
    const file = decodeURIComponent(segment)
    if (encodeURIComponent(file).toLowerCase() !== segment.toLowerCase()) return false
    const folder = folderArtifactOf(file)
    const task = folder?.root === "artifacts" || folder?.root === "design"
    return folder !== null && (project ? !task : task)
  } catch {
    return false
  }
}

function hasC1OrControlChar(text: string): boolean {
  for (const char of text) {
    const code = char.charCodeAt(0)
    if (code < 32 || (code >= 127 && code <= 159)) return true
  }
  return false
}

export function isArtifactParts(parts: readonly string[]): boolean {
  if (parts[0] === "artifact") return true
  return parts[0] === "task" && artifactDocument(parts[2] ?? "", false)
}

function isValidSectionSegment(part: string): boolean {
  try {
    const section = decodeURIComponent(part)
    if (section.length === 0 || section.length > 200) return false
    if (section === "." || section === ".." || hasC1OrControlChar(section)) return false
    return encodeURIComponent(section).toLowerCase() === part.toLowerCase()
  } catch {
    return false
  }
}

export function isValidRoutePart(part: string, index: number, parts: readonly string[]): boolean {
  if (index === 3 && isArtifactParts(parts)) return isValidSectionSegment(part)
  if (part.length > 120 || part === "." || part === "..") return false
  if (index === 2 && parts[0] === "artifact") return artifactDocument(part, true)
  if (SEGMENT.test(part)) return true
  return index === 2 && parts[0] === "task" && artifactDocument(part, false)
}
