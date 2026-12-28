import { StarIcon } from "lucide-react"
import { DropdownMenuItem } from "@/components/ui/dropdown-menu"
import {
  dismissFavoriteError,
  retryFavorite,
  setFavorite,
  useArtifactFavorites,
} from "./favorites.ts"

export function FavoriteButton({ id, title }: { id: string; title: string }) {
  const favorites = useArtifactFavorites()
  const selected = favorites.ids.includes(id)
  return (
    <button
      type="button"
      className="lib-star"
      aria-pressed={selected}
      aria-label={`${selected ? "Remove" : "Add"} ${title} ${selected ? "from" : "to"} favorites`}
      title={selected ? "Remove from favorites" : "Add to favorites"}
      onClick={(event) => {
        const shortcut = event.currentTarget.closest('[data-favorite-shortcut="true"]')
        if (setFavorite(id, title, !selected) && selected && shortcut)
          // The last favorite takes its section with it: the focus goes to the View menu then.
          requestAnimationFrame(() =>
            (
              document.getElementById("library-favorites-heading") ??
              document.querySelector<HTMLElement>(".lib-view")
            )?.focus({ preventScroll: true }),
          )
      }}
    >
      <StarIcon
        aria-hidden="true"
        className="size-[15px]"
        fill={selected ? "currentColor" : "none"}
      />
    </button>
  )
}

/** The viewer's Actions menu entry: the star moved out of the header into the menu. */
export function FavoriteMenuItem({ id, title }: { id: string; title: string }) {
  const favorites = useArtifactFavorites()
  const selected = favorites.ids.includes(id)
  return (
    <DropdownMenuItem onClick={() => setFavorite(id, title, !selected)}>
      <StarIcon aria-hidden="true" fill={selected ? "currentColor" : "none"} />
      {selected ? "Remove from favorites" : "Add to favorites"}
    </DropdownMenuItem>
  )
}

export function FavoriteFeedback() {
  const { error } = useArtifactFavorites()
  if (error === null) return null
  return (
    <div className="lib-favorite-error" role="alert">
      <span>{error.message}</span>
      <button type="button" className="q-btn sm" onClick={retryFavorite}>
        Retry
      </button>
      <button type="button" className="q-btn sm quiet" onClick={dismissFavoriteError}>
        Dismiss
      </button>
    </div>
  )
}
