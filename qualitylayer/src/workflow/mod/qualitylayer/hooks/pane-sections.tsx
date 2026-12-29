// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import type { Snapshot } from '../types'
import type { Palette, Tone, Ui } from './palette'

/** The track groups, in the order the pane draws them; the CLI reports each step's group. */
const GROUP_ORDER = ['Plan', 'Build', 'Check']
const TRACK_MARK: Record<string, string> = { done: '✓', now: '●' }

const paneHeading = ({ Box, Text }: Ui, title: string) => (
  <Box marginTop={1}>
    <Text bold>{title}</Text>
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
