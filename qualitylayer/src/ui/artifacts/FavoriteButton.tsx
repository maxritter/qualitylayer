import { StarIcon } from "lucide-react"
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
