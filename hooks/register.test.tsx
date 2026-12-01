import type { On, TurnStepChunk } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import type { Engine } from 'claude-code/testing'

import { register } from './register'

import {
  ALL_ITEMS,
  SURFACES,
  TOOLING_ITEMS,
  appendModelReply,
  appendText,
  callUntypedTool,
  completeSubagent,
  drawText,
  drawTool,
  finishTurn,
  isDrawnInOrder,
  isHidden,
  mountAnswer,
  mountPrompt,
  mountTool,
  runRichTurn,
  runSubagentTurn,
  runToolingTurn,
  runTurn,
  startSubagent,
  stubEngine,
  subagentMessage,
  subagentNotice,
  summaryRowText,
} from './test-kit'

// The rich turn's summary rows, open, with every item on.
const RICH_TURN_ROWS = [
  ['activity', '├─ 6 tool calls · 2 reads · 1 command · 1 agent'],
  ['changes', '├─ 2 files changed'],
  ['usage', '├─ Haiku 4.5 · 1.2k tokens'],
  ['problems', '└─ 1 failed · interrupted'],
] as const

describe('tidy-turns', () => {
  for (const surface of SURFACES) {
    // The desktop wraps rows in its own chrome, so the mod folds on the terminal only.
    const isFoldingSurface = surface === 'terminal'

    test(`folds a finished turn's work on ${surface}`, async ($, on) => {
      stubEngine(on)
      await runTurn($, 't1')

      expect(isHidden(await drawTool($, 't1-tool', surface))).toBe(false)

      await finishTurn($, 't1')

      expect(isHidden(await drawTool($, 't1-tool', surface))).toBe(isFoldingSurface)
      expect(isHidden(await drawText($, 'Let me look (t1).', surface))).toBe(isFoldingSurface)
      expect(isHidden(await drawText($, 'Found one file (t1).', surface))).toBe(false)
    })

    test(`redraws a row mounted before the turn finished on ${surface}`, async ($, on) => {
      stubEngine(on)
      await runTurn($, 't2')
      const tool = await mountTool($, 't2-tool', surface)
      expect(isHidden(await tool.drawn())).toBe(false)

      await finishTurn($, 't2')

      expect(isHidden(await tool.drawn())).toBe(isFoldingSurface)
    })

    test(`puts the Worked for line above the final answer on ${surface}`, async ($, on) => {
      stubEngine(on)
      await runTurn($, 't5')
      await finishTurn($, 't5')

      const answer = await mountAnswer($, 'Found one file (t5).', surface)
      const lead = await answer.find({ type: 'Button', text: /^[A-Z][a-zé]+ for 4s$/ })
      const line = await answer.find({ key: 'tidy-turns:line' })
      const details = await answer.find({ type: 'Button', text: ' ▸' })
      const body = await answer.find({ type: 'Text', text: 'engine row' })

      expect(lead !== undefined).toBe(isFoldingSurface)
      expect(line?.text).toBe(isFoldingSurface ? `✻ ${lead?.text} ▸2:41 PM` : undefined)
      expect(details !== undefined).toBe(isFoldingSurface)
      expect(body !== undefined).toBe(true)
    })

    test(`keeps earlier turns folded while a new turn runs on ${surface}`, async ($, on) => {
      stubEngine(on)
      await runTurn($, 't3')
      await finishTurn($, 't3')
      await runTurn($, 't4')

      expect(isHidden(await drawTool($, 't3-tool', surface))).toBe(isFoldingSurface)
      expect(isHidden(await drawText($, 'Let me look (t3).', surface))).toBe(isFoldingSurface)
      expect(isHidden(await drawTool($, 't4-tool', surface))).toBe(false)
      expect(isHidden(await drawText($, 'Let me look (t4).', surface))).toBe(false)
    })
  }

  test('hides the engine turn line under the answer on terminal', async ($, on) => {
    stubEngine(on)
    const footer = await $.ui.mount({
      plugin: 'tidy-turns',
      surface: 'terminal',
      component: 'TurnDuration',
      props: { word: 'Baked', durationMs: 4200 },
    })

    expect(isHidden(await footer.drawn())).toBe(true)
  })

  test('a subagent run inside a turn leaves the turn to fold to one answer', async ($, on) => {
    stubEngine(on)
    await runSubagentTurn($, 'main')

    expect(isHidden(await drawText($, 'Let me look (main).', 'terminal'))).toBe(true)
    expect(await (await mountAnswer($, 'Found one file (main).')).find({ key: 'tidy-turns:line' })).toBeDefined()
  })

  test("hides a subagent's finished notice and message while its turn is closed, and draws them through the engine once it opens", async ($, on) => {
    stubEngine(on)
    await runSubagentTurn($, 'main')
    const notice = await $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: subagentNotice('main') })
    const message = await $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: subagentMessage('Found it (main).') })
    const stranger = await $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: subagentMessage('Something else.') })

    expect(isHidden(await notice.drawn())).toBe(true)
    expect(isHidden(await message.drawn())).toBe(true)
    expect(isHidden(await stranger.drawn())).toBe(false)

    await (await mountAnswer($, 'Found one file (main).')).press({ key: 'tidy-turns:lead' })

    expect(await notice.find({ type: 'Text', text: 'engine row' })).toBeDefined()
    expect(await message.find({ type: 'Text', text: 'engine row' })).toBeDefined()
  })

  // A finished turn with one note, then its answer.
  const runNotedTurn = async ($: Engine, turnId: string, note: string, answer: string) => {
    await $.turn.start({ text: 'look', turnId })
    await appendText($, `${turnId}-a`, note)
    await appendText($, `${turnId}-b`, answer)
    await $.turn.complete({ answer, durationMs: 4200, isAborted: false, turnId, reason: 'answer' })
  }

  test("keeps an open turn's answer and line when an earlier turn wrote the same text as a note", async ($, on) => {
    stubEngine(on)
    await runNotedTurn($, 'earlier', 'Done.', 'Here is the plan.')
    await runNotedTurn($, 'later', 'Let me check.', 'Done.')
    const answer = await mountAnswer($, 'Done.')

    await answer.press({ key: 'tidy-turns:lead' })

    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▾')

    await answer.press({ key: 'tidy-turns:lead' })

    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▸')
  })

  test('shows a note an open turn shares with a closed turn', async ($, on) => {
    stubEngine(on)
    await runNotedTurn($, 'first', 'Checking.', 'First answer.')
    await runNotedTurn($, 'second', 'Checking.', 'Second answer.')

    expect(isHidden(await drawText($, 'Checking.', 'terminal'))).toBe(true)

    await (await mountAnswer($, 'Second answer.')).press({ key: 'tidy-turns:lead' })

    expect(isHidden(await drawText($, 'Checking.', 'terminal'))).toBe(false)
  })

  test("shows a subagent's message an open turn shares with a closed turn", async ($, on) => {
    stubEngine(on)
    await runSubagentTurn($, 'first', 'Found it.')
    await runSubagentTurn($, 'second', 'Found it.')
    const message = await $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: subagentMessage('Found it.') })

    expect(isHidden(await message.drawn())).toBe(true)

    await (await mountAnswer($, 'Found one file (second).')).press({ key: 'tidy-turns:lead' })

    expect(await message.find({ type: 'Text', text: 'engine row' })).toBeDefined()
  })

  test("shows a running turn's subagent message that a closed turn's subagent also sent", async ($, on) => {
    stubEngine(on)
    await runSubagentTurn($, 'first', 'Found it.')
    await $.turn.start({ text: 'look again', turnId: 'second' })
    await startSubagent($, 'second-sub', 'second-agent')
    await completeSubagent($, 'second-sub', 'second-agent', 'Found it.')
    const message = await $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: subagentMessage('Found it.') })

    expect(isHidden(await message.drawn())).toBe(false)
  })

  test("folds a subagent's message with the turn that ran it when it arrives after that turn", async ($, on) => {
    stubEngine(on)
    await $.turn.start({ text: 'look', turnId: 'early' })
    await startSubagent($, 'early-sub', 'early-agent')
    await callUntypedTool($, 'Agent', 'early-agent-call')
    await appendText($, 'early-a', 'Still looking (early).')
    await finishTurn($, 'early')
    await completeSubagent($, 'early-sub', 'early-agent', 'Found it late.')
    await $.turn.start({ text: 'Found it late.', turnId: 'late' })
    const message = await $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: subagentMessage('Found it late.') })

    expect(isHidden(await message.drawn())).toBe(true)
  })

  test('shows every row while the ctrl+o transcript is open', async ($, on) => {
    stubEngine(on)
    await runTurn($, 't7')
    await finishTurn($, 't7')

    await mountPrompt($, 'list files', true)
    const tool = await mountTool($, 't7-tool')
    expect(isHidden(await tool.drawn())).toBe(false)

    await mountPrompt($, 'list files', false)
    expect(isHidden(await tool.drawn())).toBe(true)
  })

  test('opens the summary under the line as a tree, one group per row', { options: ALL_ITEMS }, async ($, on) => {
    stubEngine(on)
    await runRichTurn($, on, 's1')
    const answer = await mountAnswer($, 'Stopped (s1).')
    const row = (group: string) => summaryRowText(answer, group)

    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▸')
    expect(await row('activity')).toBeUndefined()

    await answer.press({ key: 'tidy-turns:work' })

    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▾')
    for (const [group, text] of RICH_TURN_ROWS) {
      expect(await row(group)).toBe(text)
    }

    const drawn = JSON.stringify(await answer.drawn())
    const marks = RICH_TURN_ROWS.map(([group]) => `tidy-turns:row:${group}`)
    expect(isDrawnInOrder(drawn, marks)).toBe(true)
  })

  test(
    'counts edits among the kinds only while files changed is off',
    { options: { ...ALL_ITEMS, showFilesChanged: false } },
    async ($, on) => {
      stubEngine(on)
      await runRichTurn($, on, 's6')
      const answer = await mountAnswer($, 'Stopped (s6).')
      await answer.press({ key: 'tidy-turns:work' })

      expect((await answer.find({ key: 'tidy-turns:row:activity' }))?.text).toBe(
        '├─ 6 tool calls · 3 edits · 2 reads · 1 command · 1 agent',
      )
      expect(await answer.find({ key: 'tidy-turns:row:changes' })).toBeUndefined()
    },
  )

  test(
    'puts session tools on a row of their own, and skills, tool searches and MCP calls with usage',
    { options: { ...ALL_ITEMS, ...TOOLING_ITEMS } },
    async ($, on) => {
      stubEngine(on)
      await runToolingTurn($, 'k1')
      const answer = await mountAnswer($, 'Tidied (k1).')
      await answer.press({ key: 'tidy-turns:work' })
      const row = (group: string) => summaryRowText(answer, group)

      expect(await row('activity')).toBe('├─ 8 tool calls · 1 read')
      expect(await row('session')).toBe('├─ 2 messages · 1 monitor')
      expect(await row('usage')).toBe('└─ 1 skill · 2 tool searches · 1 MCP call')

      const drawn = JSON.stringify(await answer.drawn())
      expect(
        drawn.indexOf('tidy-turns:row:changes') === -1 && drawn.indexOf('tidy-turns:row:session') < drawn.indexOf('tidy-turns:row:usage'),
      ).toBe(true)
    },
  )

  test(
    'counts skill, tool search, MCP and session tool calls among the kinds while their items are off',
    { options: { ...ALL_ITEMS, showSessionTools: false, showSkills: false, showToolSearches: false, showMcpCalls: false } },
    async ($, on) => {
      stubEngine(on)
      await runToolingTurn($, 'k2')
      const answer = await mountAnswer($, 'Tidied (k2).')
      await answer.press({ key: 'tidy-turns:work' })

      expect((await answer.find({ key: 'tidy-turns:row:activity' }))?.text).toBe(
        '└─ 8 tool calls · 2 messages · 2 tool searches · 1 MCP call · 1 monitor · 1 read · 1 skill',
      )
      expect(await answer.find({ key: 'tidy-turns:row:session' })).toBeUndefined()
    },
  )

  test('skips a group the turn has nothing for, and ends the tree on the last row', { options: ALL_ITEMS }, async ($, on) => {
    stubEngine(on)
    await runTurn($, 's2')
    await finishTurn($, 's2')
    const answer = await mountAnswer($, 'Found one file (s2).')
    await answer.press({ key: 'tidy-turns:work' })

    expect((await answer.find({ key: 'tidy-turns:row:activity' }))?.text).toBe('└─ 1 tool call · 1 command')
    expect(await answer.find({ key: 'tidy-turns:row:changes' })).toBeUndefined()
    expect(await answer.find({ key: 'tidy-turns:row:problems' })).toBeUndefined()
    expect(await answer.find({ key: 'tidy-turns:row:usage' })).toBeUndefined()
  })

  test('opens to one row per group by default', async ($, on) => {
    stubEngine(on)
    await runRichTurn($, on, 's3')
    const answer = await mountAnswer($, 'Stopped (s3).')
    await answer.press({ key: 'tidy-turns:work' })
    const row = (group: string) => summaryRowText(answer, group)

    for (const [group, text] of RICH_TURN_ROWS) {
      expect(await row(group)).toBe(text)
    }
  })

  test('shows no arrow on a turn with only its answer and nothing to summarize', async ($, on) => {
    stubEngine(on)

    // The answer alone: no item has a value, and no row folds above the line.
    await $.turn.start({ text: 'think', turnId: 't9' })
    await appendText($, 't9-b', 'Here it is (t9).')
    await $.turn.complete({
      answer: 'Here it is (t9).',
      durationMs: 4200,
      isAborted: false,
      turnId: 't9',
      reason: 'answer',
    })
    const bare = await mountAnswer($, 'Here it is (t9).')

    expect(await bare.find({ type: 'Text', text: /^✻ [A-Z][a-zé]+ for 4s$/ })).toBeDefined()
    expect(await bare.find({ type: 'Button' })).toBeUndefined()
  })

  test('clicking the line opens the summary, and clicking a summary row closes it', async ($, on) => {
    stubEngine(on)
    await runTurn($, 't8')
    await finishTurn($, 't8')
    const answer = await mountAnswer($, 'Found one file (t8).')

    await answer.press({ key: 'tidy-turns:lead' })

    expect((await answer.find({ key: 'tidy-turns:row:activity' }))?.text).toBe('└─ 1 tool call · 1 command')
    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▾')

    await answer.press({ key: 'tidy-turns:row-text:activity' })

    expect(await answer.find({ key: 'tidy-turns:row:activity' })).toBeUndefined()
    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▸')
  })

  test('clicking one turn opens its summary and its rows alone', async ($, on) => {
    stubEngine(on)
    await runTurn($, 'p1')
    await finishTurn($, 'p1')
    await runTurn($, 'p2')
    await finishTurn($, 'p2')
    const first = await mountAnswer($, 'Found one file (p1).')
    const second = await mountAnswer($, 'Found one file (p2).')

    await first.press({ key: 'tidy-turns:lead' })

    expect((await first.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▾')
    expect(await first.find({ key: 'tidy-turns:row:activity' })).toBeDefined()
    expect(isHidden(await drawTool($, 'p1-tool', 'terminal'))).toBe(false)
    expect(isHidden(await drawText($, 'Let me look (p1).', 'terminal'))).toBe(false)
    expect((await second.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▸')
    expect(await second.find({ key: 'tidy-turns:row:activity' })).toBeUndefined()
    expect(isHidden(await drawTool($, 'p2-tool', 'terminal'))).toBe(true)
    expect(isHidden(await drawText($, 'Let me look (p2).', 'terminal'))).toBe(true)
  })

  test('passes each text chunk on as it comes, and still records the tokens and the model', async ($, on) => {
    stubEngine(on)
    const usage = { input_tokens: 10, output_tokens: 1234, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, model: 'claude-haiku-4-5-20251001' }
    on('turn.step', async function* (_$, e) {
      yield { kind: 'text', index: 0, text: 'Checking ' }
      yield { kind: 'text', index: 0, text: 'now.' }
      yield { kind: 'tool', index: 1, id: 'step-tool', name: 'Bash' }
      yield { kind: 'stop', stopReason: 'end_turn', usage }

      return { turnId: e.turnId, index: e.index, answer: 'Checking now.', toolUses: [], stopReason: 'end_turn', usage }
    })
    await $.turn.start({ text: 'check', turnId: 'step-turn' })

    const seen: TurnStepChunk[] = []
    const stream = $.turn.step({ turnId: 'step-turn', index: 0, model: usage.model, messageCount: 1 })
    let step = await stream.next()

    while (!step.done) {
      seen.push(step.value)
      step = await stream.next()
    }

    expect(seen.map(chunk => (chunk.kind === 'text' ? `text:${chunk.text}` : chunk.kind))).toEqual(['text:Checking ', 'text:now.', 'tool', 'stop'])
    expect(step.value.answer).toBe('Checking now.')

    await appendText($, 'step-a', 'Checked (step).')
    await $.turn.complete({ answer: 'Checked (step).', durationMs: 4200, isAborted: false, turnId: 'step-turn', reason: 'answer' })
    const answer = await mountAnswer($, 'Checked (step).')
    await answer.press({ key: 'tidy-turns:lead' })

    expect(await summaryRowText(answer, 'usage')).toBe('└─ Haiku 4.5 · 1.2k tokens')
  })

  describe('a running turn', () => {
    const mountResult = ($: Engine, id: string) =>
      $.ui.mount({
        plugin: 'tidy-turns',
        surface: 'terminal',
        component: 'ToolResult',
        props: { tool_use_id: id, tool: 'Bash', output: { stdout: 'a' }, isErrored: false },
      })

    const groupCall = (tool_use_id: string | undefined) => ({
      tool_use_id,
      tool: 'Read',
      input: { file_path: '/w/a.ts' },
      isRunning: false,
      isErrored: false,
      isInterrupted: false,
    })

    const mountGroup = ($: Engine, ids: Array<string | undefined>, isActive = true) =>
      $.ui.mount({
        plugin: 'tidy-turns',
        surface: 'terminal',
        component: 'ToolGroup',
        props: { calls: ids.map(groupCall), isActive, isExpanded: false },
      })

    // A running turn with a note, then call a, run to its end.
    const startNotedCall = async ($: Engine, on: On) => {
      stubEngine(on)
      await $.turn.start({ text: 'list files', turnId: 'live' })
      await appendModelReply($, 'live-a', [
        { type: 'text', text: 'Checking the files.' },
        { type: 'tool_use', id: 'a', name: 'Bash', input: { command: 'ls' } },
      ])
      await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'ls' })
    }

    const finishLiveTurn = ($: Engine) =>
      $.turn.complete({ answer: 'Done.', durationMs: 4200, isAborted: false, turnId: 'live', reason: 'answer' })

    test("draws the turn's call, result, and group rows through the engine unchanged", async ($, on) => {
      await startNotedCall($, on)

      expect(await (await mountTool($, 'a')).find({ type: 'Text', text: 'engine row' })).toBeDefined()
      expect(await (await mountResult($, 'a')).find({ type: 'Text', text: 'engine row' })).toBeDefined()
      expect(await (await mountGroup($, ['a'])).find({ type: 'Text', text: 'engine group expanded=false' })).toBeDefined()
    })

    test('leaves a group of a finished turn folded and a group it cannot place alone', async ($, on) => {
      await startNotedCall($, on)
      await finishLiveTurn($)

      expect(isHidden(await (await mountGroup($, ['a'], false)).drawn())).toBe(true)
      expect(await (await mountGroup($, [undefined])).find({ type: 'Text', text: 'engine group expanded=false' })).toBeDefined()
      // A finished group with one call the plugin cannot place keeps the engine row too.
      expect(await (await mountGroup($, ['a', undefined], false)).find({ type: 'Text', text: 'engine group expanded=false' })).toBeDefined()
    })

    // Opus 5.5 can write a note as a thinking block with visible text. Claude Code
    // 2.1.322 draws it as a note marked · summary; hidden thinking is stored blank.
    test('folds a note written as a thinking block with the turn', async ($, on) => {
      const summary = 'The folder holds one file.'
      await startNotedCall($, on)
      await appendModelReply($, 'live-b', [{ type: 'thinking', thinking: `${summary}\n\n`, signature: 's' }])
      await appendText($, 'live-c', 'Done.')

      expect(isHidden(await (await mountAnswer($, summary)).drawn())).toBe(false)

      await finishLiveTurn($)

      expect(isHidden(await (await mountAnswer($, summary)).drawn())).toBe(true)
    })

    test('folds an advisor call, which the API runs itself, with the turn', async ($, on) => {
      await startNotedCall($, on)
      await appendModelReply($, 'live-b', [{ type: 'server_tool_use', id: 'adv', name: 'advisor', input: {} }])
      await appendText($, 'live-c', 'Done.')
      await finishLiveTurn($)

      // Claude Code 2.1.322 raises no ui.render event for the advisor's row, so this
      // mount stands in for one it does not draw yet (README, Known limitations).
      expect(isHidden(await (await mountTool($, 'adv')).drawn())).toBe(true)
    })
  })
})

// Claude Code's sec-default sends attachment rows past user plugins on a Team or
// Enterprise login, and tells the person about each hook it skipped. No kit test can
// see that skip, so this checks which rows the plugin asks to hear.
test('listens to reply rows only, never to attachment rows', () => {
  const appendMatchers: unknown[] = []
  const recordOn = ((event: string, matcher: unknown) => {
    if (event === 'session.append') {
      appendMatchers.push(matcher)
    }
  }) as unknown as Parameters<typeof register>[0]

  register(recordOn, {} as Parameters<typeof register>[1])

  expect(appendMatchers).toEqual([{ door: 'response' }])
})
