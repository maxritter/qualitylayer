// How Factories writes counts, durations and times.

export function plural(count: number, singular: string, pluralWord = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralWord}`
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms) || ms < 0) return "—"
  if (ms < 1000) return `${Math.round(ms)} ms`
  const sec = Math.round(ms / 1000)
  if (sec < 60) return `${sec}s`
  const min = Math.floor(sec / 60)
  const rem = sec % 60
  if (min < 60) return rem > 0 ? `${min}m ${rem}s` : `${min}m`
  const hr = Math.floor(min / 60)
  return `${hr}h ${min % 60}m`
}

export function formatRelativeTime(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return "never"
  const delta = Date.now() - ts
  if (delta < 0) return formatDateTimeLocal(ts)
  const min = Math.floor(delta / 60_000)
  if (min < 1) return "just now"
  if (min < 60) return `${min}m ago`
  const hr = Math.floor(min / 60)
  return hr < 24 ? `${hr}h ago` : `${Math.floor(hr / 24)}d ago`
}

export function formatDateTimeLocal(ts: number | null | undefined, timezone?: string): string {
  if (!ts || !Number.isFinite(ts)) return "—"
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(new Date(ts))
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace("T", " ")
  }
}

export function formatTimeOnlyLocal(ts: number | null | undefined, timezone?: string): string {
  if (!ts || !Number.isFinite(ts)) return "—"
  try {
    return new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      ...(timezone ? { timeZone: timezone } : {}),
    }).format(new Date(ts))
  } catch {
    return new Date(ts).toISOString().slice(11, 16)
  }
}

export const errorWords = (cause: unknown, fallback: string): string =>
  cause instanceof Error ? cause.message : fallback
