/** A message the person sent while the turn ran. */
export type SteeringMessage = {
  /** The message as it entered, trimmed, so its row can be found by its text. */
  text: string
}

export type Turn = {
  /** Tool calls the turn's main loop made, by `tool_use_id`. */
  toolIds: string[]
  /** The tool each of those calls ran, in the same order. */
  toolNames: string[]
  /** How many of the main loop's tool calls failed or were denied. */
  failedCount: number
  /** Files the turn's edits changed, its subagents' included, each once. */
  files: string[]
  /** Subagents that made tool calls during the turn, each once. */
  agentIds: string[]
  /** Subagents the turn started, each once, so an answer that comes after the turn still finds it. */
  spawnedAgentIds: string[]
  /** What each subagent the turn ran answered, trimmed, so its message to the main loop folds with the turn. */
  agentAnswers: string[]
  /** Output tokens of every model request the turn made, its subagents' included. */
  outputTokens: number
  /** The model the turn's main loop last answered with. */
  model?: string
  /** Text blocks of the turn's replies, trimmed, in the order stored. */
  texts: string[]
  /** Messages the person sent while the turn ran, in order; they fold with the turn. Absent on a turn stored by an older version. */
  steeringMessages?: SteeringMessage[]
  /** Set by `turn.complete`; absent while the turn runs. */
  durationMs?: number
  /** Time spent by the turns that send now stopped and this turn carries on, in milliseconds; `durationMs` includes it. Absent on a turn that carries none on. */
  earlierDurationMs?: number
  /** Turns that send now stopped and this turn carries on, by turn id, so a stopped turn that ends late adds its time here. Absent on a turn that carries none on. */
  carriedTurnIds?: string[]
  /** True on a turn the person stopped with Esc or Ctrl+C, set by `turn.complete` or by the next `turn.start`, whichever comes first. A message sent after it starts new work. */
  isStoppedByPerson?: boolean
  /** The past-tense verb its Worked for line uses, picked by `turn.complete`. */
  verb?: string
  /** When the main loop's turn completed, in epoch milliseconds (UTC), set by `turn.complete`; the line shows it in local time. Absent on a turn stored by an older version. */
  endedAt?: number
  /** Why the turn ended, set by `turn.complete`. */
  endReason?: 'answer' | 'aborted' | 'refusal' | 'error'
}

export type Turns = Record<string, Turn>

declare module 'claude-code' {
  interface PluginState {
    'tidy-turns': {
      turns: Turns
      runningTurnId: string | null
      isFolding: boolean
      /** Turns whose line is open, its summary and its rows above the line shown, by turn id. */
      openTurnIds: string[]
    }
  }
}
