// Why a licence key was refused, in the licence part's own words. Where they send the person to the
// billing account, the words are the way there.

import { PORTAL_URL } from "../core/licensing-client/links.ts"
import { WithCode } from "./setup-parts.tsx"

const ACCOUNT = "your billing account"

export function LicenceRefusal({ text }: { text: string }) {
  const at = text.indexOf(ACCOUNT)
  if (at < 0) return <WithCode text={text} />
  return (
    <>
      <WithCode text={text.slice(0, at)} />
      <a className="q-link" href={PORTAL_URL} target="_blank" rel="noopener noreferrer">
        {ACCOUNT}
      </a>
      <WithCode text={text.slice(at + ACCOUNT.length)} />
    </>
  )
}
