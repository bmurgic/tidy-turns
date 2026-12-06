// How the events of a turn change its stored record. Pure: the hooks in
// register.tsx read and write the record, and these say what changes.
import type { ToolCallInput, ToolCallResult } from 'claude-code'

import type { Turn, Turns } from '../types'

export const EMPTY_TURN: Turn = { toolIds: [], toolNames: [], failedCount: 0, files: [], agentIds: [], spawnedAgentIds: [], agentAnswers: [], outputTokens: 0, texts: [] }

// The turns once a main-loop turn starts with `prompt`. A message typed while the
// turn before ran was kept as one of its steering messages at Enter. When that
// message starts this turn instead, how the turn before ended says what it is:
// - Send now stopped the turn before and sent its prompt and work on with the
//   message, so this turn carries it on. The record moves to this turn's id, with
//   the message still a steering message and the time already spent kept.
// - After Esc, or once the turn before answered, the message is new work: this
//   turn's prompt, whose row stays, so the turn before gives it back.
export const withTurnStarted = (all: Turns, turnId: string, prompt: string): Turns => {
  const lastEntry = Object.entries(all).at(-1)

  if (lastEntry === undefined) {
    return { ...all, [turnId]: EMPTY_TURN }
  }

  const [lastTurnId, lastTurn] = lastEntry
  const messages = lastTurn.steeringMessages ?? []
  const promptIndex = messages.findLastIndex(message => message.text === prompt.trim())

  if (promptIndex === -1) {
    return { ...all, [turnId]: EMPTY_TURN }
  }

  if (isSentNow(lastTurn)) {
    const { [lastTurnId]: _stopped, ...others } = all

    return { ...others, [turnId]: carriedOn(lastTurn) }
  }

  return { ...all, [lastTurnId]: { ...lastTurn, steeringMessages: messages.toSpliced(promptIndex, 1) }, [turnId]: EMPTY_TURN }
}

// Send now stops a turn without a Stop from the person. The turn may not have
// ended yet: the engine does not say whether its end or the next start comes first.
const isSentNow = (turn: Turn) => turn.isStoppedByPerson !== true && (turn.endReason === undefined || turn.endReason === 'aborted')

// The stopped turn's work as the start of the turn that carries it on.
const carriedOn = (stopped: Turn): Turn => {
  const { durationMs, verb: _verb, endedAt: _endedAt, endReason: _endReason, ...work } = stopped

  return { ...work, earlierDurationMs: (work.earlierDurationMs ?? 0) + (durationMs ?? 0) }
}

export const addOnce = (list: string[], item: string) => (list.includes(item) ? list : [...list, item])

const EDIT_TOOLS = ['Edit', 'MultiEdit', 'Write', 'NotebookEdit']

// The file an edit changed, read off the call's arguments; none for any other tool.
const editedFile = (e: ToolCallInput) => {
  if (!EDIT_TOOLS.includes(e.tool)) {
    return undefined
  }

  const input: Record<string, unknown> = { ...e }
  const path = input.file_path ?? input.notebook_path

  return typeof path === 'string' ? path : undefined
}

const isFailed = (result: ToolCallResult) => result.deny !== undefined || result.isError === true

// The change one ended tool call makes to the running turn: the main loop's calls by
// id, tool and outcome, a subagent's by its id, and the file any edit that worked changed.
export const endedCallChange = (e: ToolCallInput, result: ToolCallResult) => {
  const isFailedCall = isFailed(result)
  const file = isFailedCall ? undefined : editedFile(e)

  return (turn: Turn) => withEditedFile(withEndedCall(turn, e, isFailedCall), file)
}

const withEndedCall = (turn: Turn, e: ToolCallInput, isFailedCall: boolean): Turn => {
  if (e.agentId !== undefined) {
    return { ...turn, agentIds: addOnce(turn.agentIds, e.agentId) }
  }

  return {
    ...turn,
    toolIds: [...turn.toolIds, e.tool_use_id],
    toolNames: [...turn.toolNames, e.tool],
    failedCount: isFailedCall ? turn.failedCount + 1 : turn.failedCount,
  }
}

const withEditedFile = (turn: Turn, file: string | undefined): Turn =>
  file === undefined ? turn : { ...turn, files: addOnce(turn.files, file) }

// One block of a model reply the turn keeps: a note, or a call the API ran itself.
type ReplyBlock = { kind: 'text'; text: string } | { kind: 'server-call'; id: string; tool: string }

// The turn with a reply's notes added. A call the API ran itself, such as the
// advisor, fires no tool.call, so it is counted here, in the reply that holds it.
export const addReplyBlocks = (turn: Turn, blocks: ReplyBlock[]): Turn => {
  const texts = blocks.flatMap(block => (block.kind === 'text' ? [block.text] : []))
  const serverCalls = blocks.flatMap(block => (block.kind === 'server-call' ? [block] : []))

  return {
    ...turn,
    texts: [...turn.texts, ...texts],
    toolIds: [...turn.toolIds, ...serverCalls.map(block => block.id)],
    toolNames: [...turn.toolNames, ...serverCalls.map(block => block.tool)],
  }
}

// The text a block shows the person. A thinking block with text is a note Opus 5.5
// wrote, which Claude Code draws marked · summary; hidden thinking is stored blank.
const noteText = (block: Record<string, unknown>) => {
  switch (block.type) {
    case 'text':
      return block.text
    case 'thinking':
      return block.thinking
    default:
      return undefined
  }
}

export const replyBlocks = (content: unknown[]): ReplyBlock[] =>
  content.flatMap((block): ReplyBlock[] => {
    const fields = block as Record<string, unknown>
    const { type, id, name } = fields
    const note = noteText(fields)

    if (typeof note === 'string' && note.trim().length > 0) {
      return [{ kind: 'text', text: note.trim() }]
    }

    return type === 'server_tool_use' && typeof id === 'string' && typeof name === 'string' ? [{ kind: 'server-call', id, tool: name }] : []
  })
