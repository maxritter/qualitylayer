type MapView = { query: string; collapsed: Record<string, boolean>; scroll: number; focus?: string }

let current: { project: string; context: string; view: MapView } | undefined

export function productMapView(project: string, context: string) {
  if (current?.project !== project || current.context !== context)
    current = { project, context, view: { query: "", collapsed: {}, scroll: 0 } }
  return current.view
}
