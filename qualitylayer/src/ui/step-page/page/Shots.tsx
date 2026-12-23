// A section's pictures: a gallery whose pictures open large, and two of them as before and after with
// Verify's own control. A picture of the task (`evidence/after.png`) is read through the App.

import { BLANK, useEvidenceSources } from "../../steps/evidence-pictures.ts"
import { ScreenTabs } from "../../steps/verify/ScreenTabs.tsx"
import { PictureViewer } from "../kit/PictureViewer.tsx"
import type { StepLive } from "../live.ts"
import type { PagePicture } from "./formats.ts"

const OWN_ADDRESS = /^(?:https?:|data:image\/)/i

export function usePictureSources(files: readonly string[], live: StepLive | undefined) {
  const sources = useEvidenceSources(
    files.filter((file) => !OWN_ADDRESS.test(file)),
    live?.loadEvidence,
  )
  return (file: string): string => (OWN_ADDRESS.test(file) ? file : (sources.get(file) ?? BLANK))
}

export function Gallery({
  title,
  pictures,
  live,
}: {
  title: string
  pictures: readonly PagePicture[]
  live: StepLive | undefined
}) {
  const sourceOf = usePictureSources(
    pictures.map((picture) => picture.file),
    live,
  )
  return (
    <PictureViewer
      captions
      pictures={pictures.map(({ alt, file }) => ({
        src: sourceOf(file),
        caption: alt,
        run: title,
        runLabel: title,
      }))}
    />
  )
}

export function BeforeAfter({
  title,
  before,
  after,
  live,
}: {
  title: string
  before: PagePicture
  after: PagePicture
  live: StepLive | undefined
}) {
  const sourceOf = usePictureSources([before.file, after.file], live)
  return (
    <ScreenTabs
      loadEvidence={undefined}
      screens={[
        {
          key: title,
          width: 0,
          theme: "light",
          outcome: "captured",
          stale: false,
          image: sourceOf(before.file),
          built: sourceOf(after.file),
          verdict: "",
        },
      ]}
    />
  )
}
