// The two ways to look at an artifact, one switch in one place: the page itself, or its variations
// side by side.

import { CopyPlusIcon, FileIcon } from "lucide-react"
import { Segmented } from "../Segmented.tsx"

export type ArtifactView = "page" | "variations"
export type ArtifactViews = {
  value: ArtifactView
  /** How many variations the page has; the switch says it once there is one. */
  count: number
  onChange: (view: ArtifactView) => void
}

export function ViewSwitch({
  value,
  count,
  onChange,
  narrow,
}: ArtifactViews & { narrow: boolean }) {
  return (
    <Segmented
      size="sm"
      label="Artifact view"
      value={value}
      iconOnly={narrow}
      options={[
        { id: "page", label: "Page", icon: <FileIcon />, hint: "The page as it is" },
        {
          id: "variations",
          label: count ? `Variations ${count}` : "Variations",
          icon: <CopyPlusIcon />,
          hint: "Try another version beside the page and compare",
        },
      ]}
      onChange={onChange}
    />
  )
}
