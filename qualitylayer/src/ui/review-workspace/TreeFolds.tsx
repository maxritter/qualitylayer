// The end of the Review workspace's file tree: the generated files it folds until asked.

export type Fold = { count: number; shown: boolean; toggle: () => void }

export function TreeFolds({ count, shown, toggle }: Fold) {
  if (count === 0) return null
  const verb = shown ? "Hide" : "Show"
  return (
    <div className="rw-tf2">
      <span>
        {count} generated {count === 1 ? "file" : "files"} {shown ? "shown" : "folded"} ·{" "}
        <button
          type="button"
          className="rw-lnk"
          aria-label={`${verb} generated files`}
          onClick={toggle}
        >
          {verb}
        </button>
      </span>
    </div>
  )
}
