// How the events of a turn change its stored record. Pure: the hooks in
// register.tsx read and write the record, and these say what changes.
import type { ToolCallInput, ToolCallResult } from 'claude-code'

import type { Turn } from '../types'

export const EMPTY_TURN: Turn = { toolIds: [], toolNames: [], failedCount: 0, files: [], agentIds: [], spawnedAgentIds: [], agentAnswers: [], outputTokens: 0, texts: [] }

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
