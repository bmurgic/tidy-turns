import { describe, expect, test } from 'claude-code/testing'

import type { Turn } from '../types'
import { EMPTY_TURN, withTurnChanged, withTurnEnded } from './turn-record'

const withAnswer = (turn: Turn): Turn => ({ ...turn, agentAnswers: [...turn.agentAnswers, 'Found 3 callers.'] })

const EARLIER: Turn = { ...EMPTY_TURN, texts: ['Done.'], endReason: 'answer' }

describe('a change to a stored turn', () => {
  test('lands on the turn that carries on a turn send now stopped, and stores no record for the stopped turn', () => {
    const carrier: Turn = { ...EMPTY_TURN, spawnedAgentIds: ['agent-1'], carriedTurnIds: ['stopped'] }

    const changed = withTurnChanged({ earlier: EARLIER, carrier }, 'stopped', withAnswer)

    expect(changed).toEqual({ earlier: EARLIER, carrier: { ...carrier, agentAnswers: ['Found 3 callers.'] } })
  })

  test('changes the stored turn with that id', () => {
    const running: Turn = { ...EMPTY_TURN, agentAnswers: ['First.'] }

    const changed = withTurnChanged({ earlier: EARLIER, running }, 'running', withAnswer)

    expect(changed).toEqual({ earlier: EARLIER, running: { ...running, agentAnswers: ['First.', 'Found 3 callers.'] } })
  })

  test('starts a turn no record and no carrier knows from empty', () => {
    const changed = withTurnChanged({ earlier: EARLIER }, 'new', withAnswer)

    expect(changed).toEqual({ earlier: EARLIER, new: { ...EMPTY_TURN, agentAnswers: ['Found 3 callers.'] } })
  })
})

describe('the end of a stored turn', () => {
  // The next turn.start stores the Stop and clears the flag the late end reads.
  test('keeps a Stop the next turn.start stored on a turn that ends after it', () => {
    const stopped: Turn = { ...EMPTY_TURN, isStoppedByPerson: true }
    const ending = { turnId: 'stopped', durationMs: 1000, reason: 'aborted', verb: 'Worked', endedAt: 5000, isStoppedByPerson: false } as const

    const ended = withTurnEnded({ stopped, next: EMPTY_TURN }, ending)

    expect(ended.stopped?.isStoppedByPerson).toBe(true)
  })
})
