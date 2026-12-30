// Browser-safe. How a pull request's description names a recorded screenshot of the task until it goes out:
// `![what it shows](evidence/screen-….png)`. The sheet shows them, the server sends them (pr-pictures.ts).

const NAMED = /!\[([^\]\n]*)\]\((evidence\/[^()\s]+)\)/g

/** The recorded files a description names, each once. */
export const picturesIn = (body: string): string[] => [
  ...new Set([...body.matchAll(NAMED)].map(([, , file = ""]) => file)),
]

/** The description with another address for each picture `at` knows; the others stay as they are. */
export const withPictures = (body: string, at: (file: string) => string | undefined): string =>
  body.replace(NAMED, (whole, label: string, file: string) => {
    const address = at(file)
    return address === undefined ? whole : `![${label}](${address})`
  })

/** A picture with the name QualityLayer writes under it (stop/step-files.ts). */
export const WITH_NAME = new RegExp(`${NAMED.source}(?:\\\\\\n\\*[^*\\n]+\\*)?`, "g")

/** The text without its recorded pictures, for a place they do not go to. */
export const withoutPictures = (body: string): string =>
  picturesIn(body).length === 0
    ? body
    : body
        .replace(WITH_NAME, "")
        .split("\n")
        .map((line) => line.trimEnd())
        .join("\n")
        .replace(/\n{3,}/g, "\n\n")
        .trim()
