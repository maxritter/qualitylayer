import type { ProductChange } from "../../core/product/library-types.ts"
import type { createDemoBoard } from "./board.ts"
import {
  createProductCopies,
  folder,
  sample,
  success,
  unavailable,
} from "./product-library-copies.ts"

const source = { ...sample, sourceDir: folder, screens: 2, flows: 1 }

/** MakeKit's own routes, which name no project; null for any other address. */
function makekitRoute(path: string, body: Record<string, string>): Response | null {
  if (path === "/api/makekit/preview") return body.sourceDir === folder ? success(source) : null
  if (path === "/api/projects/folders/pick") return success({ folder: { path: folder } })
  if (path === "/api/makekit/open")
    return success({ opened: false, reason: "The App Model leaves MakeKit closed." })
  if (path !== "/api/makekit/recent") return null
  return success({
    folders: [
      {
        name: sample.product.name,
        sourceDir: folder,
        available: true,
        screens: 2,
        stories: sample.prd.stories.length,
      },
    ],
  })
}

const compareMakekit = () =>
  success({
    productName: sample.product.name,
    changes: [],
    stories: 2,
    screens: 2,
    flows: 1,
    components: 0,
    revision: "demo",
  })

/** A story of the sample product as a new idea on the board. */
function previewIdea(board: ReturnType<typeof createDemoBoard>, project: string, storyId?: string) {
  const story = sample.prd.stories.find((s) => s.id === storyId)
  if (!story) return unavailable()
  const result = board.write(project, {
    op: "create",
    title: story.title,
    context: [{ kind: "note", source: sample.product.name, text: story.summary }],
  })
  return success({ id: result.cards.at(-1)?.id })
}

/** Keep the App Model's entire Product library in its own tab. Never call a native folder or project route. */
export function demoProductLibrary(board?: ReturnType<typeof createDemoBoard>) {
  const copies = createProductCopies()
  return (path: string, method: string, body: Record<string, string>) => {
    const makekit = makekitRoute(path, body)
    if (makekit !== null) return makekit
    const match = /^\/api\/projects\/([^/]+)\/product(?:\/([^/]+))?$/.exec(path)
    if (!match?.[1]) return null
    const id = decodeURIComponent(match[1])
    const action = match[2]
    if (!action)
      return success(copies.shown(id) ?? { initialized: false, projectId: id, projectName: id })
    if (action === "library")
      return method === "GET" ? copies.status(id) : copies.change(id, body as ProductChange)
    if (action === "compare-makekit") return compareMakekit()
    return action === "preview-idea" && board ? previewIdea(board, id, body.storyId) : unavailable()
  }
}
