import { marked } from "marked"
import { useMemo } from "react"
import { htmlOf, neutralise } from "../reader/doc-markdown.ts"

export function MarkdownPreview({ text }: { text: string }) {
  const html = useMemo(() => {
    const tokens = marked.lexer(text)
    neutralise(tokens)
    return htmlOf(tokens)
  }, [text])
  return (
    <div
      className="q-reader text-[14px] leading-relaxed [overflow-wrap:anywhere] [&_h1]:text-xl [&_h2]:text-lg [&_h3]:text-base [&_h1]:font-semibold [&_h2]:font-semibold [&_h3]:font-semibold [&_ol]:list-decimal [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:pl-5 [&_a]:underline [&_pre]:overflow-auto [&>*+*]:mt-3 [&_table]:w-full [&_table]:[overflow-wrap:normal] [&_th]:text-left [&_th]:font-medium [&_th]:text-[var(--ql-text-muted)] [&_:is(th,td)]:border-b [&_:is(th,td)]:border-[var(--ql-border)] [&_:is(th,td)]:py-2 [&_:is(th,td)]:pr-5 [&_:is(th,td)]:align-top"
      // biome-ignore lint/security/noDangerouslySetInnerHtml: htmlOf applies the App reader sanitizer after neutralise.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
