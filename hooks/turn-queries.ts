// What the row hooks ask of the stored turns: which rows fold, and which turn a
// row belongs to. Pure, over the record turn-record.ts builds.
import type { Turn, Turns } from '../types'

// The turns whose line is closed. isFoldedTool takes these, so the calls of an
// open turn draw as Claude Code draws them. A call id belongs to one turn only.
export const closedTurns = (all: Turns, openTurnIds: string[]): Turns =>
  Object.fromEntries(Object.entries(all).filter(([turnId]) => !openTurnIds.includes(turnId)))

const finishedTurns = (all: Turns) => Object.values(all).filter(turn => turn.durationMs !== undefined)

export const isFoldedTool = (all: Turns, toolUseId: string) => finishedTurns(all).some(turn => turn.toolIds.includes(toolUseId))

// A row Claude Code draws carries no turn id, so the plugin finds its turn by its
// text. A row folds only when every turn that holds its text is finished and
// closed: one that the running turn or an open turn also holds stays.
const isHeldOnlyByClosedTurns = (owners: Array<[string, Turn]>, openTurnIds: string[]) =>
  owners.length > 0 && owners.every(([turnId, turn]) => turn.durationMs !== undefined && !openTurnIds.includes(turnId))

// A text block folds with the turns that wrote it as a note. One that is any
// turn's final answer stays, under that turn's line.
export const isFoldedText = (all: Turns, openTurnIds: string[], text: string) => {
  const key = text.trim()
  const owners = Object.entries(all).filter(([, turn]) => turn.texts.includes(key))

  return isHeldOnlyByClosedTurns(owners, openTurnIds) && owners.every(([, turn]) => turn.texts.at(-1) !== key)
}

// The latest finished turn whose final answer is this text block.
export const answeredTurnId = (all: Turns, text: string) =>
  Object.entries(all).findLast(([, turn]) => turn.durationMs !== undefined && turn.texts.at(-1) === text.trim())?.[0]

type SubagentRow = { text: string; task?: { toolUseId?: string }; from?: unknown }

// A subagent's row folds with the turn it belongs to: a finished notice by the call
// that started the subagent, a message from it by the answer its run ended with.
export const isFoldedSubagentRow = (all: Turns, openTurnIds: string[], row: SubagentRow) => {
  const owners = Object.entries(all).filter(
    ([, turn]) =>
      (row.task?.toolUseId !== undefined && turn.toolIds.includes(row.task.toolUseId)) ||
      (row.from !== undefined && turn.agentAnswers.includes(row.text.trim())),
  )

  return isHeldOnlyByClosedTurns(owners, openTurnIds)
}

// Where a message the person wrote comes from: the terminal, or Remote Control.
export const PERSON_ORIGINS: readonly string[] = ['composer', 'bridge']

type PersonRow = { text: string; origin: { kind: string } }

// A message the person sent while a turn ran folds with that turn.
export const isFoldedSteeringRow = (all: Turns, openTurnIds: string[], row: PersonRow) => {
  const key = row.text.trim()
  const owners = Object.entries(all).filter(([, turn]) => (turn.steeringMessages ?? []).some(message => message.text === key))

  return PERSON_ORIGINS.includes(row.origin.kind) && isHeldOnlyByClosedTurns(owners, openTurnIds)
}

// The turn that started a subagent, so an answer that comes after the turn still finds it.
export const agentOwnerId = (all: Turns, agentId: string) =>
  Object.entries(all).find(([, turn]) => turn.spawnedAgentIds.includes(agentId))?.[0]
