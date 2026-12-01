import type { Elements } from 'claude-code'

import type { Turn } from '../types'

// The elements a drawing here needs, from the surface's table.
type Ui = Pick<Elements['terminal'], 'Box' | 'Text' | 'Button'>

// Cells the row leaves free at the right edge; a line never reaches it.
const ROW_MARGIN = 4

export const DEFAULT_COLUMNS = 80

// The theme key Claude Code draws errors in.
const ERROR_RED = 'error'

// The details' hover: the text at full strength, never a block behind it.
const DETAILS_HOVER = { dimColor: false, inverse: false }

// The theme key of the orange Claude Code marks its spinner with.
const CLAUDE_ORANGE = 'claude'

// The Worked for line's hover: the whole line bold in Claude's orange, never a
// block behind it.
const LINE_HOVER = { color: CLAUDE_ORANGE, dimColor: false, bold: true, inverse: false }

// One row of a turn's summary; the problems row draws in red.
type SummaryRow = { name: string; text: string }

// hasWork: the turn has folded rows above the line that opening it shows.
// endTime: when the answer finished, as the line shows it; absent on a turn stored
// by an older version. columns: the terminal's width.
type AnswerLine = {
  lead: string
  endTime?: string
  rows: SummaryRow[]
  hasWork: boolean
  isOpen: boolean
  onToggle: () => void
  columns: number
}

// The cells the star and the space after it take, and the arrow with the space before it.
const STAR_WIDTH = 2
const ARROW_WIDTH = 2

// The end time, when the line has room for it after one space; never a wrap.
const fittedEndTime = ({ lead, endTime, columns }: AnswerLine, arrowWidth: number) => {
  if (endTime === undefined) {
    return undefined
  }

  return STAR_WIDTH + lead.length + arrowWidth + 1 + endTime.length <= columns - ROW_MARGIN ? endTime : undefined
}

// The Worked for line over a finished turn's answer, and under it the summary as a
// tree a click opens and closes. A turn with no summary and no folded work has
// nothing to open, so no arrow and no click. The end time sits at the right edge
// of the line. Each row sits in a keyed Box, its own hover scope.
export const drawAnswerLine = (ui: Ui, answerLine: AnswerLine) => {
  const { lead, rows, hasWork, isOpen, onToggle, columns } = answerLine
  const isOpenable = rows.length > 0 || hasWork
  const time = fittedEndTime(answerLine, isOpenable ? ARROW_WIDTH : 0)
  const line = isOpenable ? drawOpenableLine(ui, { lead, time, isOpen, onToggle, columns }) : drawPlainLine(ui, { lead, time, columns })

  return (
    <ui.Box flexDirection="column" alignSelf="flex-start">
      {line}
      {isOpen && rows.map((row, index) => drawSummaryRow(ui, { row, isLast: index === rows.length - 1, onToggle }))}
    </ui.Box>
  )
}

// A line with a time spans the row to the margin, the time pushed to the right.
const timedLineLayout = (columns: number) => ({ width: columns - ROW_MARGIN, justifyContent: 'space-between' }) as const

type OpenableLine = { lead: string; time?: string; isOpen: boolean; onToggle: () => void; columns: number }

// Closed, the line is dim. Open, it is bright and its star and tree are
// orange: a Button takes no color, so the star is a Text of its own. One
// keyed Box holds the line, its time included, so it lights as one under the
// pointer; the Box around the left side has no key, so it adds no hover scope.
const drawOpenableLine = (ui: Ui, { lead, time, isOpen, onToggle, columns }: OpenableLine) => {
  const left = [
    <ui.Text color={isOpen ? CLAUDE_ORANGE : undefined} dimColor={!isOpen} hover={LINE_HOVER}>
      ✻{' '}
    </ui.Text>,
    <ui.Button key="tidy-turns:lead" plain dimColor={!isOpen} hover={LINE_HOVER} onPress={onToggle}>
      {lead}
    </ui.Button>,
    <ui.Button key="tidy-turns:work" plain dimColor={!isOpen} hover={LINE_HOVER} onPress={onToggle}>
      {isOpen ? ' ▾' : ' ▸'}
    </ui.Button>,
  ]

  if (time === undefined) {
    return <ui.Box key="tidy-turns:line">{left}</ui.Box>
  }

  return (
    <ui.Box key="tidy-turns:line" {...timedLineLayout(columns)}>
      <ui.Box>{left}</ui.Box>
      <ui.Button key="tidy-turns:time" plain dimColor={!isOpen} hover={LINE_HOVER} onPress={onToggle}>
        {time}
      </ui.Button>
    </ui.Box>
  )
}

type PlainLine = { lead: string; time?: string; columns: number }

// A line with nothing to open takes no click. A Text keeps no key, so a Box holds the time's.
const drawPlainLine = (ui: Ui, { lead, time, columns }: PlainLine) => {
  if (time === undefined) {
    return <ui.Text dimColor>✻ {lead}</ui.Text>
  }

  return (
    <ui.Box key="tidy-turns:line" {...timedLineLayout(columns)}>
      <ui.Text dimColor>✻ {lead}</ui.Text>
      <ui.Box key="tidy-turns:time">
        <ui.Text dimColor>{time}</ui.Text>
      </ui.Box>
    </ui.Box>
  )
}

type SummaryRowLine = { row: SummaryRow; isLast: boolean; onToggle: () => void }

// A click on a row closes the summary; the problems row, in red, takes no click.
const drawSummaryRow = (ui: Ui, { row, isLast, onToggle }: SummaryRowLine) => (
  <ui.Box key={`tidy-turns:row:${row.name}`}>
    <ui.Text color={CLAUDE_ORANGE}>{isLast ? '└─ ' : '├─ '}</ui.Text>
    {row.name === 'problems' ? <ui.Text color={ERROR_RED}>{row.text}</ui.Text> : drawRowText(ui, row, onToggle)}
  </ui.Box>
)

const drawRowText = (ui: Ui, row: SummaryRow, onToggle: () => void) => (
  <ui.Box key={`tidy-turns:row-text:${row.name}:scope`}>
    <ui.Button key={`tidy-turns:row-text:${row.name}`} plain dimColor hover={DETAILS_HOVER} onPress={onToggle}>
      {row.text}
    </ui.Button>
  </ui.Box>
)

// Whether the turn drew rows above its line that fold away: a call, a note before
// its answer, a subagent's answer, or a message the person sent while it ran.
export const hasTurnWork = (turn: Turn) =>
  turn.toolIds.length > 0 || turn.texts.length > 1 || turn.agentAnswers.length > 0 || (turn.steeringMessages ?? []).length > 0
