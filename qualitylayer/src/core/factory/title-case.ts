export function titleCase(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((part) => (part[0] ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ")
}
