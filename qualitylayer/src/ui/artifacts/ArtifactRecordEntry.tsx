import { useEffect, useRef, useState } from "react"
import { scrollStop } from "@/components/ui/scroll-stop"
import type { ArchiveRecordProjection } from "../../core/records/contract.ts"
import { useQuery } from "../hooks.ts"
import { Disclosure } from "../kit/Fold.tsx"
import { recordDisplay } from "./artifact-history.ts"

function RecordText({
  display,
  source,
}: {
  display: ReturnType<typeof recordDisplay>
  source: string
}) {
  const { text, author, stamp, quote } = display
  return (
    <>
      {text ? <p className="my-3 whitespace-pre-wrap break-words">{text}</p> : null}
      {author || stamp ? (
        <p className="ds-quiet">
          {author}
          {author && stamp ? " · " : ""}
          {stamp ? <time dateTime={stamp.toISOString()}>{stamp.toLocaleString()}</time> : null}
        </p>
      ) : null}
      <p className="ds-quiet">
        Source: {source}
        {quote ? ` · ${quote}` : ""}
      </p>
    </>
  )
}

function OriginalRecord({
  raw,
  display,
  source,
}: {
  raw: string
  display: ReturnType<typeof recordDisplay>
  source: string
}) {
  const [copied, setCopied] = useState(false)
  const [problem, setProblem] = useState<string>()
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(raw)
      setCopied(true)
      setProblem(undefined)
    } catch {
      setProblem("The original record could not be copied. Try again.")
    }
  }
  return (
    <Disclosure
      head={display.text ? "Original record" : "Original source"}
      className="my-3"
      open={!display.text || undefined}
    >
      {display.bytes ? (
        <>
          <p className="ds-quiet">This source cannot be displayed as text.</p>
          <a
            className="q-btn sm"
            href={`data:application/octet-stream;base64,${display.bytes}`}
            download={`${source}.json`}
          >
            Download original source
          </a>
        </>
      ) : (
        <>
          <section
            className="my-3 max-h-60 max-w-full overflow-auto whitespace-pre-wrap break-words text-xs"
            aria-label="Original record content"
            ref={scrollStop}
          >
            <pre className="whitespace-pre-wrap break-words">{raw}</pre>
          </section>
          <button type="button" className="q-btn sm" onClick={() => void copy()}>
            Copy original record
          </button>
          {copied ? (
            <p role="status" className="ds-quiet">
              Original record copied
            </p>
          ) : null}
          {problem ? (
            <p role="alert" className="ds-quiet">
              {problem}
            </p>
          ) : null}
        </>
      )}
    </Disclosure>
  )
}

function RecordAttachments({
  assets,
  assetUrl,
}: {
  assets: ArchiveRecordProjection["attachments"]
  assetUrl(id: string): string | undefined
}) {
  if (!assets.length) return null
  return (
    <>
      <h4 className="mt-4 mb-2">Attachments</h4>
      {assets.map((asset) => (
        <div key={asset.id} className="my-2 flex flex-wrap items-center gap-2">
          <span className="min-w-0 break-words">{asset.name}</span>
          {asset.state === "available" ? (
            <a className="q-btn sm" href={assetUrl(asset.id)} download={asset.name}>
              Download
            </a>
          ) : (
            <span className="ds-quiet">
              {asset.state === "missing" ? "File unavailable" : "Attachment unavailable"}
            </span>
          )}
        </div>
      ))}
    </>
  )
}

export function ArtifactRecordEntry({
  url,
  entry,
  current,
  assetUrl,
  onBack,
}: {
  url: string
  entry: ArchiveRecordProjection
  current: boolean
  assetUrl(id: string): string | undefined
  onBack(): void
}) {
  const heading = useRef<HTMLHeadingElement>(null)
  const record = useQuery(
    async (signal) => {
      const response = await fetch(url, { signal })
      if (!response.ok) throw new Error("This record could not be read. Try again.")
      return response.text()
    },
    [url],
  )
  useEffect(() => {
    heading.current?.focus({ preventScroll: true })
  }, [])
  const display = recordDisplay(record.data ?? undefined)
  return (
    <div>
      <button type="button" className="q-btn sm my-3" onClick={onBack}>
        Back to records
      </button>
      <h4 ref={heading} tabIndex={-1} className="my-2 break-words">
        {entry.doc || `${entry.source}.json`}
      </h4>
      <p className="ds-quiet">
        {current
          ? "Current source · Not archived · Read only"
          : "Historical annotation · Read only"}
      </p>
      {record.error ? (
        <>
          <p role="alert" className="ds-quiet">
            {record.error.message}
          </p>
          <button type="button" className="q-btn sm" onClick={record.reload}>
            Try again
          </button>
        </>
      ) : null}
      {record.loading ? (
        <p className="ds-quiet" role="status">
          Reading record…
        </p>
      ) : null}
      <RecordText display={display} source={entry.source} />
      {record.data !== null ? (
        <OriginalRecord raw={record.data} display={display} source={entry.source} />
      ) : null}
      <RecordAttachments assets={entry.attachments} assetUrl={assetUrl} />
    </div>
  )
}
