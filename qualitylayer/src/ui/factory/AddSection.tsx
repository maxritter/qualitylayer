// The Studio's Add section menu: every format with its small picture, in the groups of the docs, and
// the building blocks this factory can use. Choosing one writes the heading into the outline.

import { PlusIcon } from "lucide-react"
import type { RefObject } from "react"
import { FORMAT_GROUPS } from "../../core/factory/page-formats.ts"
import { Button } from "../components/ui/button.tsx"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "../components/ui/dropdown-menu.tsx"
import type { PageBlock } from "./factory-pages.ts"
import { FORMAT_TAG, FormatPicture } from "./format-pictures.tsx"

export function AddSection({
  blocks,
  field,
  onAdd,
}: {
  blocks: readonly PageBlock[]
  /** The outline's own field, where the person goes on typing once the menu closes. */
  field: RefObject<HTMLTextAreaElement | null>
  onAdd: (title: string, tag: string) => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button size="xs" variant="outline">
            <PlusIcon size={12} aria-hidden="true" />
            <span>Add section</span>
          </Button>
        }
      />
      <DropdownMenuContent className="fac-add" finalFocus={field} data-testid="add-section-menu">
        {FORMAT_GROUPS.map((group) => (
          <DropdownMenuGroup key={group.title} className="fac-add-group">
            <DropdownMenuLabel>{group.title}</DropdownMenuLabel>
            {group.formats.map((format) => (
              <DropdownMenuItem
                key={format}
                className="fac-add-item"
                onClick={() => onAdd("New section", FORMAT_TAG[format] ?? format)}
              >
                <FormatPicture format={format} />
                {format}
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        ))}
        {blocks.length === 0 ? null : (
          <DropdownMenuGroup className="fac-add-group">
            <DropdownMenuLabel>Your own</DropdownMenuLabel>
            {blocks.map((block) => (
              <DropdownMenuItem
                key={block.ref}
                className="fac-add-item"
                title={block.ref}
                onClick={() => onAdd(block.title, `block: ${block.ref}`)}
              >
                <FormatPicture format="block" />
                <span className="truncate">{block.title}</span>
              </DropdownMenuItem>
            ))}
          </DropdownMenuGroup>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
