// @ts-nocheck: typed by Claude Code's own declarations; `claude plugin validate` and `claude plugin test` check it.
import { computeBandLayout, type BandArgs } from './band-layout'
import { cellsOf, toneOf, type Palette } from './palette'

const CONTROL_WIDTH = cellsOf('d: Details')

const detailsButton = ({ Box, Button }: any, onOpen: () => void) => (
  <Box flexShrink={0} width={CONTROL_WIDTH}>
    <Button key="ql-details" label="Details" plain dimColor hotkey="d" onPress={onOpen} />
  </Box>
)

export function drawFailedBand(onOpen: () => void, { ui, palette, width }: { ui: any; palette: Palette; width: number }) {
  const { Box, Text } = ui
  return (
    <Box key="ql-band" width={width} flexShrink={0}>
      <Text wrap="truncate-end">
        <Text dimColor>QL · </Text>
        <Text color={palette.failed.ink}>Status unavailable</Text>
        <Text>{' '.repeat(Math.max(2, width - 23 - CONTROL_WIDTH))}</Text>
      </Text>
      {detailsButton(ui, onOpen)}
    </Box>
  )
}

/** The band owns its explicit spaces, so the kit can inspect its complete single row. */
export function drawBand(onOpen: () => void, args: BandArgs) {
  const { ui, palette, line, snap, width, isWorking } = args
  const { Box, Text } = ui
  const turn = line.turn ?? (snap.task.stage === 'plan' && isWorking ? 'agents' : null)
  const tone = toneOf(palette, turn)
  const { step, title, message, gap, use } = computeBandLayout(args, CONTROL_WIDTH)
  return (
    <Box key="ql-band" width={width} flexShrink={0} backgroundColor={turn === 'you' ? tone.tint : undefined}>
      <Text wrap="truncate-end">
        <Text dimColor>QL</Text>
        <Text> <Text bold color={tone.ink}>{step}</Text></Text>
        {title !== '' ? <Text><Text dimColor> · </Text><Text>{title}</Text></Text> : null}
        <Text>{' '.repeat(gap)}</Text>
        {message !== '' ? <Text><Text color={tone.ink}>{message}</Text><Text>{'  '}</Text></Text> : null}
        {use ? <Text><Text dimColor={!use.near} color={use.near ? palette.you.ink : undefined}>{use.text}</Text><Text>{'  '}</Text></Text> : null}
      </Text>
      {detailsButton(ui, onOpen)}
    </Box>
  )
}
