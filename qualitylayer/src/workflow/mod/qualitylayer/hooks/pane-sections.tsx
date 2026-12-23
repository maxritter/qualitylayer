// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'
import { buildPlace, QUALITY } from './band-model'
import { barWidth, drawBar, type Palette, type Tone, type Ui } from './palette'

/** The track groups, in the order the pane draws them; the CLI reports each step's group. */
const GROUP_ORDER = ['Plan', 'Build', 'Check']
const TRACK_MARK: Record<string, string> = { done: '✓', now: '●' }
const QUALITY_MARK: Record<string, string> = { done: '✓', fixing: '!', running: '●' }

const paneHeading = ({ Box, Text }: Ui, title: string, color?: string) => (
  <Box marginTop={1}>
    <Text bold color={color}>
      {title}
    </Text>
  </Box>
)

export const drawTrackSection = (ui: Ui, track: Snapshot['track'], tone: Tone) => {
  const { Box, Text } = ui
  return (
    <Box flexDirection="column" marginTop={1}>
      {GROUP_ORDER.filter(group => track.some(one => one.group === group)).map(group => (
        <Box>
          <Text dimColor>{group.padEnd(7)}</Text>
          {track
            .filter(one => one.group === group)
            .map(one => (
              <Text color={one.state === 'now' ? tone.ink : undefined} bold={one.state === 'now'} dimColor={one.state === 'todo'}>
                {TRACK_MARK[one.state] ?? '○'} {one.label}
                {'   '}
              </Text>
            ))}
        </Box>
      ))}
    </Box>
  )
}

const formatSliceTitle = (title: string, width: number): string =>
  (title.length > width ? `${title.slice(0, width - 1).trimEnd()}…` : title).padEnd(width)

const drawSliceRow = (
  ui: Ui,
  palette: Palette,
  s: { n: number; title: string; done: number; total: number },
  opts: { buildingSlice: number | undefined; titleWidth: number },
) => {
  const { Box, Text } = ui
  const done = s.done === s.total && s.total > 0
  const current = s.n === opts.buildingSlice
  const glyph = done ? '✓' : current ? '●' : '○'
  return (
    <Box>
      <Text color={current ? palette.agents.ink : undefined} dimColor={!current && !done}>
        {glyph} {String(s.n).padStart(2)} {formatSliceTitle(s.title, opts.titleWidth)}{' '}
      </Text>
      {drawBar(ui, current ? palette.agents : {}, s)}
    </Box>
  )
}

export const drawSlicesSection = (ui: Ui, palette: Palette, now: Snapshot, columns: number) => {
  const { Text } = ui
  const slices = now.build?.slices ?? []
  if (slices.length === 0) return null
  const buildingSlice = slices.find(s => s.done < s.total)?.n
  const widest = Math.max(0, ...slices.map(s => barWidth(s.done, s.total)))
  const longest = Math.max(0, ...slices.map(s => s.title.length))
  const titleWidth = Math.max(8, Math.min(32, longest, columns - 6 - widest))
  return (
    <>
      {paneHeading(ui, 'Steps')}
      {now.progress?.words !== undefined && now.task.stage === 'implement' ? (
        <Text dimColor>{buildPlace(now)}</Text>
      ) : null}
      {slices.map(s => drawSliceRow(ui, palette, s, { buildingSlice, titleWidth }))}
    </>
  )
}

export const drawQualitySection = (ui: Ui, palette: Palette, now: Snapshot) => {
  const { Text } = ui
  const quality = now.quality.filter(row => row.state !== 'off')
  if (now.task.stage !== 'verify' || quality.length === 0) return null
  const colorOf = (state: string) =>
    state === 'fixing' ? palette.failed.ink : state === 'running' ? palette.agents.ink : undefined
  return (
    <>
      {paneHeading(ui, 'Checked by agents', palette.checked.ink)}
      {quality.map(row => (
        <Text dimColor={row.state === 'waiting'} color={colorOf(row.state)}>
          <Text color={row.state === 'done' ? palette.checked.ink : undefined}>
            {QUALITY_MARK[row.state] ?? '┄'}
          </Text>{' '}
          {QUALITY[row.step] ?? row.step}
          {row.state === 'fixing' ? ` ${row.open ?? 0} to fix` : ''}
        </Text>
      ))}
    </>
  )
}

export const drawReviewAndHelpers = (ui: Ui, palette: Palette, now: Snapshot) => {
  const { Text } = ui
  return (
    <>
      {now.review !== null ? paneHeading(ui, 'Second opinion') : null}
      {now.review !== null ? (
        <Text dimColor>
          {now.review.name} · {now.review.model} ·{' '}
          {now.review.state === 'running' ? `reviewing: ${now.review.line ?? ''}` : `${now.review.state}, ${now.review.findings ?? 0} findings`}
        </Text>
      ) : null}
      {now.helpers.length > 0 ? paneHeading(ui, 'Agents working') : null}
      {now.helpers.map(helper => (
        <Text>
          <Text color={palette.agents.ink}>{helper.role === 'judge' ? 'final check' : (helper.role ?? 'agent')}</Text>
          <Text dimColor>
            {' '}
            · {helper.line} · {helper.minutes} min ago
          </Text>
        </Text>
      ))}
    </>
  )
}
