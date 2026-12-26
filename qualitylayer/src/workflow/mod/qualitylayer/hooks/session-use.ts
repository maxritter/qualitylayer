// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { SessionUse } from '../types'

/** The App's ring turns amber from here on, too. */
const NEAR_FULL = 80

export type UseWords = { text: string; near: boolean }

/** `claude-opus-5-6[1m]` as Claude Code's own banner says it, `Opus 5.6`; any other id as it is. */
export const modelName = (id: string): string => {
  const [, family, major, minor] = id.match(/^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?!\d)/) ?? []
  if (!family) return id.replace(/\[1m\]$/, '')
  return `${family[0].toUpperCase()}${family.slice(1)} ${minor ? `${major}.${minor}` : major}`
}

/** "Opus 5.6 · 42 % context"; a figure Claude Code does not report is left out. */
export const useWords = (use: SessionUse | null): UseWords | null => {
  if (use === null) return null
  const text = [use.model, use.percent === null ? '' : `${use.percent} % context`].filter(Boolean).join(' · ')
  return text === '' ? null : { text, near: (use.percent ?? 0) >= NEAR_FULL }
}

export async function sessionId($: any): Promise<string> {
  try {
    return String((await $.session.id()) ?? '')
  } catch {
    return ''
  }
}

export async function themeSetting($: any): Promise<string | null> {
  try {
    const row = (await $.config.list()).find((one: any) => one.key === 'theme')
    return typeof row?.value === 'string' ? row.value : null
  } catch {
    return null
  }
}
