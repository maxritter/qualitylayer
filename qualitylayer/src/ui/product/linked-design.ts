import type { ProductKnowledgeSource } from "../../core/product/knowledge.ts"

export function linkedDesignFile(source: ProductKnowledgeSource) {
  return `makekit:${source.identity}:${source.revision}`
}

export function linkedDesignAddress(file: string) {
  const match = /^makekit:([a-f0-9]{24}):([a-f0-9]{16,64})$/.exec(file)
  if (match?.[1] && match[2]) return { identity: match[1], revision: match[2] }
}
