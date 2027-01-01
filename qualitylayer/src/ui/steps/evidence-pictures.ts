// Pictures from a task's evidence folder, as the picture viewer needs them: one `src` per file, read
// through the App's evidence call. The first files load first, a few at a time, so a task with many
// pictures shows its strip at once and fills the index as the rest arrive. A picture that could not
// be read keeps an empty frame and stays out of the retry loop until the files change.

import { useEffect, useMemo, useState } from "react"
import { evidenceName } from "../../core/docs/names.ts"
import type { Evidence } from "../api.ts"

export type LoadEvidence = (name: string) => Promise<Evidence>

/** A transparent pixel: the frame stands where a picture has not arrived. */
export const BLANK =
  "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

const AT_ONCE = 3
const EMPTY: ReadonlyMap<string, string> = new Map()

/** The last row of a picture that holds anything else than its last row's first pixel. */
function lastDrawnRow({ data, width, height }: ImageData): number {
  const pixels = new Uint32Array(data.buffer)
  const ground = pixels[width * (height - 1)]
  const last = pixels.findLastIndex((pixel) => pixel !== ground)
  return last === -1 ? height : Math.ceil((last + 1) / width)
}

/** Of a page shorter than its window only the page: the empty end below it is cut off. */
async function withoutBlankEnd(src: string): Promise<string> {
  const image = new Image()
  image.src = src
  await image.decode()
  const canvas = document.createElement("canvas")
  const { naturalWidth: width, naturalHeight: height } = image
  Object.assign(canvas, { width, height })
  const context = canvas.getContext("2d", { willReadFrequently: true })
  if (context === null || width * height === 0) return src
  context.drawImage(image, 0, 0)
  // As much room below the last line as a page leaves at its side.
  const end = lastDrawnRow(context.getImageData(0, 0, width, height)) + Math.round(width / 40)
  if (end > height * 0.85) return src
  const shown = context.getImageData(0, 0, width, end)
  canvas.height = end
  context.putImageData(shown, 0, 0)
  return canvas.toDataURL("image/png")
}

async function readEvidenceImage(load: LoadEvidence, file: string): Promise<string | null> {
  try {
    const found = await load(evidenceName(file))
    if (found.kind !== "image") return null
    const src = `data:${found.type};base64,${found.base64}`
    return await withoutBlankEnd(src).catch(() => src)
  } catch {
    // An unreadable picture keeps its empty frame.
    return null
  }
}

async function drainEvidenceQueue(
  list: readonly string[],
  load: LoadEvidence,
  state: { active: boolean; next: number },
  onLoaded: (file: string, src: string) => void,
): Promise<void> {
  while (state.active && state.next < list.length) {
    const file = list[state.next++]
    if (file === undefined) break
    const src = await readEvidenceImage(load, file)
    if (state.active && src !== null) onLoaded(file, src)
  }
}

/**
 * The source of each file, in the order given. `files` is read by value: the same list of names
 * loads once per loader, however often the page draws. A task or content-version change supplies
 * another loader; its pictures start empty and late reads from the old one cannot populate them.
 */
export function useEvidenceSources(
  files: readonly string[],
  load: LoadEvidence | undefined,
): ReadonlyMap<string, string> {
  const key = files.join("\n")
  // biome-ignore lint/correctness/useExhaustiveDependencies: the joined names stand for the list
  const list = useMemo(() => [...new Set(files)], [key])
  const [loaded, setLoaded] = useState({ load, list, sources: EMPTY })
  useEffect(() => {
    if (load === undefined) return
    const state = { active: true, next: 0 }
    setLoaded({ load, list, sources: EMPTY })
    const onLoaded = (file: string, src: string) => {
      setLoaded((before) =>
        before.load === load && before.list === list
          ? { load, list, sources: new Map(before.sources).set(file, src) }
          : before,
      )
    }
    for (let i = 0; i < AT_ONCE; i++) void drainEvidenceQueue(list, load, state, onLoaded)
    return () => {
      state.active = false
    }
  }, [list, load])
  return loaded.load === load && loaded.list === list ? loaded.sources : EMPTY
}
