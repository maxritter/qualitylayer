// The starter kit's composites as drawn: the App and page headers, the list row, the empty state and
// the summary panel.

import type { ReactNode } from "react"
import {
  type ComponentPartProps,
  DesignButton,
  linked,
  partLabel,
  print,
} from "./project-component-parts.tsx"

function Heading({ page, title, detail }: { page: boolean; title: ReactNode; detail: string }) {
  return (
    <header className="ql-pc-text" data-size={page ? "xl" : "base"}>
      {title}
      {detail && (
        <div className="ql-pc-text" data-size="sm">
          {detail}
        </div>
      )}
    </header>
  )
}

export function StarterComposite(input: ComponentPartProps) {
  const { part, children, press } = input
  const { props, component } = part
  const label = partLabel(part)
  const id = component?.id
  const detail = print(props.subtitle ?? props.meta ?? props.description ?? props.total)
  const action = print(props.action)
  const title =
    part.link && !action ? (
      <button className="ql-pc-text-button" type="button" onClick={() => press()}>
        {label}
      </button>
    ) : (
      <strong>{label}</strong>
    )
  if (id === "cmp_app_header" || id === "cmp_page_header")
    return <Heading page={id === "cmp_page_header"} title={title} detail={detail} />
  const row = id === "cmp_list_row"
  const words = (
    <>
      {title}
      {detail && <small>{detail}</small>}
    </>
  )
  return (
    <article className={row ? "ql-des-card ql-pc-listrow" : "ql-des-card"}>
      {row ? <div>{words}</div> : words}
      {props.trailing ? <span>{print(props.trailing)}</span> : null}
      {children}
      {action && <DesignButton label={action} link={linked(input)} onClick={() => press()} />}
    </article>
  )
}
