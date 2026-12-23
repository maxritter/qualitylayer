// Bun bundles files imported with `with { type: "text" }` as a string.
declare module "*.md" {
  const text: string
  export default text
}
declare module "*.tmpl" {
  const text: string
  export default text
}
declare module "*.blob" {
  const text: string
  export default text
}
declare module "*.workflow.json" {
  const text: string
  export default text
}
declare module "*.components.json" {
  const text: string
  export default text
}
declare module "*.bundle" {
  const text: string
  export default text
}
declare module "*.yml" {
  const text: string
  export default text
}
// The Cockpit bundle inlines its images as data: URLs (scripts/build/build.ts loader).
declare module "*.png" {
  const url: string
  export default url
}
// The UI bundles side-effect imports; the server imports CSS with Bun's text loader.
declare module "*.css" {
  const text: string
  export default text
}
declare module "*.css?inline" {
  const text: string
  export default text
}
// The Herdr panel's icons are imported with `with { type: "text" }` for the installer.
declare module "*.svg" {
  const text: string
  export default text
}

declare module "*route-chunks.generated.js" {
  export const routeChunks: ReadonlyMap<string, string>
}
