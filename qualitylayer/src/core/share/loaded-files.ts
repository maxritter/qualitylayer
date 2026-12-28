// The files that are the page: its pages, what they load, and what that loads in turn. Pictures, fonts
// and media go for their kind. Everything else stays where it is, on the way out as on the way in.

import { type SharedFile, textFile, textOf } from "./bundle.ts"
import { meant, type Named, namedFiles, renamed } from "./named-files.ts"
import { isMedia, isPage, isTextFile } from "./paths.ts"
import { loadsByComputedName, referencesIn } from "./references.ts"

export type LoadedFiles = {
  /** As they travel: under plain names, and naming each other by them. */
  files: SharedFile[]
  /** The names of those that stay. */
  left: string[]
  /** Files that load others by a name they put together, where some stay that they could mean. */
  computed: string[]
  /** What pages are called now, by the name they had. */
  pages: Record<string, string>
}

/** Whether a file goes without being named: a picture for its kind, a page at the top of the folder. */
const goesAnyway = ({ file: { path } }: Named) =>
  isMedia(path) || (isPage(path) && !path.includes("/"))

/** Everything the pages load, step by step, and which of it loads more by a name it puts together. */
function followed(named: Map<string, Named>): { goes: Set<Named>; computed: string[] } {
  const goes = new Set([...named.values()].filter(goesAnyway))
  const computed: string[] = []
  // A set hands out what is added to it meanwhile, so this follows every name to its end, once.
  for (const each of goes) {
    if (!isTextFile(each.file.path)) continue
    const text = textOf(each.file)
    if (loadsByComputedName(each.file.path, text)) computed.push(each.name)
    for (const reference of referencesIn(each.file.path, text)) {
      const next = meant(each, reference, named)
      if (next) goes.add(next)
    }
  }
  return { goes, computed }
}

/** The file under its new name, naming the others by theirs. */
function asItTravels(each: Named, named: Map<string, Named>): SharedFile {
  const { file, name } = each
  const text = isTextFile(file.path) ? textOf(file) : ""
  const next = renamed(each, text, named)
  return next === text ? { ...file, path: name } : textFile(name, next)
}

/** `all` are the files of a folder of pages, whoever wrote them. */
export function loadedFiles(all: readonly SharedFile[]): LoadedFiles {
  const named = namedFiles(all)
  const { goes, computed } = followed(named)
  const going = new Map([...goes].map((each) => [each.file, each]))
  return {
    files: [...going.values()]
      .sort((a, b) => all.indexOf(a.file) - all.indexOf(b.file))
      .map((each) => asItTravels(each, named)),
    left: all.filter((file) => !going.has(file)).map(({ path }) => path),
    computed: going.size < named.size ? computed : [],
    pages: Object.fromEntries(
      [...goes].flatMap(({ file: { path }, name }) =>
        isPage(path) && name !== path ? [[path, name]] : [],
      ),
    ),
  }
}

/** The same in a sentence each, for the list of what is not included. */
export const computedWords = (computed: readonly string[]): string[] =>
  computed.map((path) => `what ${path} loads by a name it puts together itself`)
