// Words with their files, kept in this window's own store so that loading the App again loses neither. Other
// windows do not see them, so nothing kept here is ever sent from two places.

type Kept = { "ql-file": string; type: string; data: string | null }

const read = new WeakMap<File, string>()
/** What each key holds now, for a file that is read only after it was stored. */
const latest = new Map<string, unknown>()

function dataOf(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).replace(/^[^,]*,/, ""))
    reader.onerror = () => reject(new Error("The file could not be read", { cause: reader.error }))
    reader.readAsDataURL(file)
  })
}

function write(key: string, value: unknown): File[] {
  const unread: File[] = []
  const text = (withFiles: boolean) =>
    JSON.stringify(value, (_, each: unknown) => {
      if (!(each instanceof File)) return each
      const data = read.get(each) ?? null
      if (data === null) unread.push(each)
      const kept: Kept = { "ql-file": each.name, type: each.type, data: withFiles ? data : null }
      return kept
    })
  try {
    sessionStorage.setItem(key, text(true))
  } catch {
    try {
      // Too large for the store: the words matter most.
      sessionStorage.setItem(key, text(false))
    } catch {
      // Without a store they last as long as the page.
    }
    return []
  }
  return unread
}

/** Keeps `value` under `key`; `undefined` forgets it. */
export function store(key: string, value: unknown): void {
  latest.set(key, value)
  if (value === undefined) {
    latest.delete(key)
    try {
      sessionStorage.removeItem(key)
    } catch {}
    return
  }
  const unread = write(key, value)
  if (unread.length === 0) return
  const files = unread.map(async (file) => void read.set(file, await dataOf(file)))
  void Promise.all(files).then(
    () => latest.get(key) === value && write(key, value),
    () => undefined,
  )
}

function fileOf({ "ql-file": name, type, data }: Kept): File | null {
  if (data === null) return null
  const file = new File([Uint8Array.from(atob(data), (each) => each.charCodeAt(0))], name, { type })
  read.set(file, data)
  return file
}

const isKept = (value: unknown): value is Kept =>
  typeof value === "object" && value !== null && "ql-file" in value

/** Everything kept under keys that begin with `prefix`, by the rest of the key. */
export function stored<T>(prefix: string): [string, T][] {
  try {
    return Object.keys(sessionStorage)
      .filter((key) => key.startsWith(prefix))
      .map((key) => [
        key.slice(prefix.length),
        JSON.parse(sessionStorage.getItem(key) ?? "null", (_, value: unknown) => {
          if (isKept(value)) return fileOf(value)
          return Array.isArray(value) ? value.filter((each) => each !== null) : value
        }) as T,
      ])
  } catch {
    return []
  }
}
