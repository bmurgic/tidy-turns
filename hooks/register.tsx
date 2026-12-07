import { atom, read, update } from 'claude-code'
import type { EngineInterface, Hook, MatchedHook, Register, RenderViewport, ResolveInput, TurnCompleteInput, TurnStepResult } from 'claude-code'

import type { Turn } from '../types'
import { describeEndTime, describeLead, readSettings, type Settings, summaryGroups } from './summary'
import { answeredTurnId, agentOwnerId, closedTurns, isFoldedSteeringRow, isFoldedSubagentRow, isFoldedText, isFoldedTool, PERSON_ORIGINS } from './turn-queries'
import { addOnce, addReplyBlocks, endedCallChange, replyBlocks, withTurnChanged, withTurnEnded, withTurnStarted } from './turn-record'
import { DEFAULT_COLUMNS, drawAnswerLine, hasTurnWork } from './turn-view'

const turns = atom({ plugin: 'tidy-turns', key: 'turns' } as const, {})
const runningTurnId = atom({ plugin: 'tidy-turns', key: 'runningTurnId' } as const, null)
const isFolding = atom({ plugin: 'tidy-turns', key: 'isFolding' } as const, true)
const openTurnIds = atom({ plugin: 'tidy-turns', key: 'openTurnIds' } as const, [])

// Claude Code's own past-tense turn verbs, as its 2.1.286 build lists them.
const VERBS = ['Baked', 'Brewed', 'Churned', 'Cogitated', 'Cooked', 'Crunched', 'Sautéed', 'Worked']

const randomIndex = (length: number) => (crypto.getRandomValues(new Uint32Array(1))[0] ?? 0) % length

const pickVerb = () => VERBS[randomIndex(VERBS.length)] ?? 'Worked'

const debug = ($: EngineInterface, text: string) => $.ui.log(`tidy-turns: ${text}`, { to: 'debug' })

const changeTurn = ($: EngineInterface, turnId: string, change: (turn: Turn) => Turn) => update($, turns, all => withTurnChanged(all, turnId, change))

const addToRunningTurn = async ($: EngineInterface, change: (turn: Turn) => Turn) => {
  const turnId = await read($, runningTurnId)

  if (turnId === null) {
    return
  }

  await changeTurn($, turnId, change)
}

// The desktop app wraps each row in its own header and expander, so a hidden row
// there leaves the header over a blank body. The row hooks match the terminal only.
const TERMINAL = 'terminal'

// What a row hook draws in place of a row it folds away.
const drawHidden = ($: EngineInterface, e: ResolveInput) => {
  const { Box } = $.ui.resolve(e)

  return <Box display="none" />
}

// The width a drawing fits its lines to; DEFAULT_COLUMNS where no surface has measured.
const columnsOf = (e: { viewport?: RenderViewport }) => e.viewport?.columns ?? DEFAULT_COLUMNS

// The event and next of a ui.render hook on the rows `Row` matches. A row hook that
// reads the settings takes them as a fourth argument, from a function literal in
// register: the engine accepts only a function literal or a name as a hook.
type RowEvent<Row> = Parameters<MatchedHook<'ui.render', Row>>[1]

type RowNext<Row> = Parameters<MatchedHook<'ui.render', Row>>[2]

const toggleId = (ids: string[], id: string) => (ids.includes(id) ? ids.filter(other => other !== id) : [...ids, id])

// A click on a Worked for line opens or closes that turn alone: its summary under
// the line, and its rows above the line as Claude Code drew them. The redraw
// reaches those rows too. The toggle names its atom: the engine's scan of the
// module reads the state it writes off each update call.
const toggleTurn = async ($: EngineInterface, turnId: string) => {
  await update($, openTurnIds, ids => toggleId(ids, turnId))
  $.ui.invalidate('ui.render')
}

// Every stored turn, and the ids of the open ones, whose rows draw as Claude Code draws them.
const readTurnsAndOpenIds = ($: EngineInterface) => Promise.all([read($, turns), read($, openTurnIds)])

// The turns whose calls fold: every turn but the open ones.
const readClosedTurns = async ($: EngineInterface) => {
  const [all, openIds] = await readTurnsAndOpenIds($)

  return closedTurns(all, openIds)
}

// True while the ctrl+o transcript shows. No event says so; the person's prompt
// row draws again with isExpanded set, so its hook records the view here (a
// drawing may not write $.state) and redraws the rows that read it.
let isDetailedView = false

// True once the person stops the running turn with Esc or Ctrl+C. Send now stops
// a turn with no Stop, so a message sent after a Stop starts new work instead of
// carrying the stopped turn on. Set before any await: the engine raises the Stop
// before the stopped turn ends, and does not wait for its hooks.
let isStopHeard = false

const isFoldingNow = async ($: EngineInterface) => !isDetailedView && (await read($, isFolding))

// Adds a model request's output tokens to the running turn, and the main loop's
// model, once the request's response is whole.
const recordUsage = async ($: EngineInterface, isMainLoop: boolean, result: TurnStepResult) => {
  const usage = result.usage

  if (usage === null) {
    return
  }

  await addToRunningTurn($, turn => ({
    ...turn,
    outputTokens: turn.outputTokens + usage.output_tokens,
    model: isMainLoop ? usage.model : turn.model,
  }))
}

const showCommand: Hook<'session.start'> = async ($, e, next) => {
  await $.command.register({
    name: 'tidy-turns',
    description: 'Toggle folding of finished turns down to their final answer',
  })

  return next(e)
}

const toggleFolding: MatchedHook<'command.run', { command: 'tidy-turns' }> = async $ => {
  const isOn = !(await read($, isFolding))
  await update($, isFolding, () => isOn)
  $.ui.invalidate('ui.render')

  return { text: `Turn folding ${isOn ? 'on' : 'off'}.` }
}

// A subagent's run raises its own turn.start; it stays part of the main turn.
const recordTurnStart: Hook<'turn.start'> = async ($, e, next) => {
  if (e.agentId !== undefined) {
    const agentId = e.agentId
    await addToRunningTurn($, turn => ({ ...turn, spawnedAgentIds: addOnce(turn.spawnedAgentIds, agentId) }))

    return next(e)
  }

  // A Stop heard so far was on the turn before, which may not have ended yet, so
  // withTurnStarted stores it. Read and cleared before any await, so a Stop on
  // this new turn is never cleared.
  const wasStopHeard = isStopHeard
  isStopHeard = false
  await update($, runningTurnId, () => e.turnId)
  await update($, turns, all => withTurnStarted(all, e.turnId, e.text, { isStopHeard: wasStopHeard }))
  debug($, `turn.start ${e.turnId}`)

  return next(e)
}

// Records a call once it ends.
const trackToolCall: Hook<'tool.call'> = async ($, e, next) => {
  const result = await next(e)
  await addToRunningTurn($, endedCallChange(e, result))
  $.ui.invalidate('ui.render')

  return result
}

const noteStop: Hook<'session.stop'> = ($, e, next) => {
  isStopHeard = isStopHeard || e.isTurnRunning

  return next(e)
}

const RESPONSE_DOOR = { door: 'response' } as const

// A message the person sent while a turn ran (typed, or sent through Remote
// Control) carries that turn's id. It is kept with the turn, so its row folds away
// with the turn. It is read here, not from its queued_command attachment row: on a
// Team or Enterprise login Claude Code's sec-default sends attachment rows past
// user plugins and tells the person about every hook it passed.
const recordSteeringMessage: Hook<'prompt.submit'> = async ($, e, next) => {
  const result = await next(e)

  if (e.turnId === undefined || 'drop' in result || !PERSON_ORIGINS.includes(e.origin.kind) || e.command !== undefined) {
    return result
  }

  const message = { text: result.text.trim() }
  await addToRunningTurn($, turn => ({ ...turn, steeringMessages: [...(turn.steeringMessages ?? []), message] }))

  return result
}

const recordReply: MatchedHook<'session.append', typeof RESPONSE_DOOR> = async ($, e, next) => {
  if (e.agentId === undefined && Array.isArray(e.message.content)) {
    const blocks = replyBlocks(e.message.content)

    if (blocks.length > 0) {
      await addToRunningTurn($, turn => addReplyBlocks(turn, blocks))
    }
  }

  return next(e)
}

const recordTurnComplete: Hook<'turn.complete'> = async ($, e, next) => {
  if (e.agentId === undefined) {
    await finishRunningTurn($, e)
  } else {
    await recordSubagentAnswer($, e.agentId, e.answer.trim())
  }

  return next(e)
}

// A subagent can answer after the turn that ran it has ended.
const recordSubagentAnswer = async ($: EngineInterface, agentId: string, answer: string) => {
  const ownerId = agentOwnerId(await read($, turns), agentId)

  if (answer !== '' && ownerId !== undefined) {
    await changeTurn($, ownerId, owner => ({ ...owner, agentAnswers: [...owner.agentAnswers, answer] }))
    $.ui.invalidate('ui.render')
  }
}

const finishRunningTurn = async ($: EngineInterface, e: TurnCompleteInput) => {
  const ending = { turnId: e.turnId, durationMs: e.durationMs, reason: e.reason, verb: pickVerb(), isStoppedByPerson: isStopHeard }
  // turn.complete carries no time, so the end is when the hook sees it.
  const endedAt = await $.clock.now()
  // Each write decides inside its update, so a turn.start that lands between them
  // is never undone: a turn send now stopped can end after the next one started.
  await update($, turns, all => withTurnEnded(all, { ...ending, endedAt }))
  await update($, runningTurnId, turnId => (turnId === e.turnId ? null : turnId))

  const turn = (await read($, turns))[e.turnId]
  const lastText = turn?.texts.at(-1) ?? ''
  debug(
    $,
    `turn.complete ${e.turnId} reason=${e.reason} tools=${turn?.toolIds.length} texts=${turn?.texts.length} ` +
      `answerMatchesLastText=${e.answer.trim() === lastText}`,
  )
}

// Passes every chunk of a model request on as it comes, and adds the request's
// output tokens to the running turn once it ends.
const recordStepUsage: Hook<'turn.step'> = async function* ($, e, next) {
  const result = yield* next(e)
  await recordUsage($, e.agentId === undefined, result)

  return result
}

const USER_MESSAGE_ROW = { component: 'UserMessage', surface: TERMINAL } as const

// Records whether the ctrl+o transcript shows. A subagent's finished notice, its
// message to the main loop, and a message the person sent while a turn ran belong
// to that turn: they fold with the turn and show again while it is open.
const hideFoldedUserRows: MatchedHook<'ui.render', typeof USER_MESSAGE_ROW> = async ($, e, next) => {
  if (e.props.origin.kind === 'composer' && e.props.isExpanded !== isDetailedView) {
    isDetailedView = e.props.isExpanded
    debug($, `detailed view ${isDetailedView ? 'open' : 'closed'}`)
    $.ui.invalidate('ui.render')
  }

  if (isDetailedView || !(await read($, isFolding))) {
    return next(e)
  }

  const [all, openIds] = await readTurnsAndOpenIds($)

  const isFolded = isFoldedSubagentRow(all, openIds, e.props) || isFoldedSteeringRow(all, openIds, e.props)

  return isFolded ? drawHidden($, e) : next(e)
}

const TOOL_USE_ROW = { component: 'ToolUse', surface: TERMINAL } as const

// A closed turn's calls fold away; any other call draws as Claude Code draws it.
const drawToolUse: MatchedHook<'ui.render', typeof TOOL_USE_ROW> = async ($, e, next) => {
  if (!(await isFoldingNow($)) || !isFoldedTool(await readClosedTurns($), e.props.tool_use_id)) {
    return next(e)
  }

  debug($, `fold ToolUse ${e.props.tool} ${e.props.tool_use_id} on ${e.surface}`)

  return drawHidden($, e)
}

// A call's result, an error's text included, and the hint under a running call,
// such as "ctrl+b to run in background".
const CALL_OUTPUT_ROW = { component: ['ToolResult', 'ToolProgress'], surface: TERMINAL } as const

// A folded call's output folds with it.
const hideCallOutput: MatchedHook<'ui.render', typeof CALL_OUTPUT_ROW> = async ($, e, next) => {
  if ((await isFoldingNow($)) && isFoldedTool(await readClosedTurns($), e.props.tool_use_id)) {
    return drawHidden($, e)
  }

  return next(e)
}

const TOOL_GROUP_ROW = { component: 'ToolGroup', surface: TERMINAL } as const

// A run of reads and searches folds into one count line, which folds away with a
// closed turn. A run with a call the plugin cannot place keeps the engine's row.
const drawToolGroup: MatchedHook<'ui.render', typeof TOOL_GROUP_ROW> = async ($, e, next) => {
  const knownIds = e.props.calls.flatMap(call => (call.tool_use_id === undefined ? [] : [call.tool_use_id]))
  const isEveryIdKnown = knownIds.length === e.props.calls.length

  if (!isEveryIdKnown) {
    debug($, `ToolGroup on ${e.surface} has calls without tool_use_id`)
  }

  if (!(await isFoldingNow($)) || e.props.isExpanded || e.props.isActive || !isEveryIdKnown) {
    return next(e)
  }

  const closed = await readClosedTurns($)

  return knownIds.every(id => isFoldedTool(closed, id)) ? drawHidden($, e) : next(e)
}

const ASSISTANT_MESSAGE_ROW = { component: 'AssistantMessage', surface: TERMINAL } as const

// A closed turn's notes fold away. A finished turn's answer draws under the Worked
// for line and the summary.
const drawAnswer = async ($: EngineInterface, e: RowEvent<typeof ASSISTANT_MESSAGE_ROW>, next: RowNext<typeof ASSISTANT_MESSAGE_ROW>, settings: Settings) => {
  // The ctrl+o transcript draws every row as the engine does.
  if (isDetailedView) {
    return next(e)
  }

  const [isFoldingOn, [all, openIds]] = await Promise.all([read($, isFolding), readTurnsAndOpenIds($)])
  const ui = $.ui.resolve(e)

  if (isFoldingOn && isFoldedText(all, openIds, e.props.text)) {
    return drawHidden($, e)
  }

  const turnId = answeredTurnId(all, e.props.text)
  const turn = turnId === undefined ? undefined : all[turnId]

  if (turnId === undefined || turn === undefined) {
    return next(e)
  }

  const isOpen = openIds.includes(turnId)
  const summary = drawAnswerLine(ui, {
    lead: describeLead(turn),
    endTime: turn.endedAt === undefined ? undefined : describeEndTime(turn.endedAt, await $.clock.now()),
    rows: summaryGroups(turn, settings),
    hasWork: isFoldingOn && hasTurnWork(turn),
    isOpen,
    onToggle: () => toggleTurn($, turnId),
    columns: columnsOf(e),
  })

  return (
    <ui.Box flexDirection="column" marginTop={1}>
      {summary}
      {await next(e)}
    </ui.Box>
  )
}

// No surface: the desktop draws its own turn footer and raises no TurnDuration.
const TURN_DURATION_ROW = { component: 'TurnDuration' } as const

// The Worked for line sits above the answer instead.
const hideTurnDuration: MatchedHook<'ui.render', typeof TURN_DURATION_ROW> = async ($, e, next) => {
  if (!(await isFoldingNow($))) {
    return next(e)
  }

  return drawHidden($, e)
}

export const register: Register = (on, options) => {
  const settings = readSettings(options)

  on('session.start', showCommand)
  // Inline, so the engine's pre-load scan reads it as the module's own command.
  on('command.run', { command: 'tidy-turns' }, toggleFolding)
  on('turn.start', recordTurnStart)
  on('tool.call', trackToolCall)
  on('session.append', RESPONSE_DOOR, recordReply)
  on('prompt.submit', recordSteeringMessage)
  on('session.stop', noteStop)
  on('turn.complete', recordTurnComplete)
  on('turn.step', recordStepUsage)
  on('ui.render', USER_MESSAGE_ROW, hideFoldedUserRows)
  on('ui.render', TOOL_USE_ROW, drawToolUse)
  on('ui.render', CALL_OUTPUT_ROW, hideCallOutput)
  on('ui.render', TOOL_GROUP_ROW, drawToolGroup)
  on('ui.render', ASSISTANT_MESSAGE_ROW, ($, e, next) => drawAnswer($, e, next, settings))
  on('ui.render', TURN_DURATION_ROW, hideTurnDuration)
}
