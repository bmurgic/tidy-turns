import type { On } from 'claude-code'
import { describe, expect, test } from 'claude-code/testing'
import type { Engine, Mounted, Plugin } from 'claude-code/testing'

import { appendModelReply, appendText, completeSubagent, deliverMidTurnMessage, finishTurn, isHidden, mountAnswer, mountPrompt, mountTool, runTurn, startSubagent, stubEngine, submitMidTurn, toolRow } from './test-kit'

// Every summary item off, so the line has no summary rows.
const NO_ITEMS = {
  showToolCount: false,
  showToolKinds: false,
  showSubagents: false,
  showFilesChanged: false,
  showFailures: false,
  showEndReason: false,
  showSessionTools: false,
  showTokens: false,
  showModel: false,
  showSkills: false,
  showToolSearches: false,
  showMcpCalls: false,
}

describe("an open turn's work", () => {
  type Block = { text: string } | { callId: string; command: string }

  const appendBlocks = ($: Engine, uuid: string, blocks: Block[]) =>
    appendModelReply(
      $,
      uuid,
      blocks.map(block =>
        'text' in block ? { type: 'text', text: block.text } : { type: 'tool_use', id: block.callId, name: 'Bash', input: { command: block.command } },
      ),
    )

  // A note over two calls, a second note over a failed call and one more, an
  // Explore subagent, then the answer. The call with "fail" in its id fails.
  const runWorkTurn = async ($: Engine, on: On) => {
    stubEngine(on)
    await $.turn.start({ text: 'look around', turnId: 'w' })
    await appendBlocks($, 'w-1', [{ text: 'First note.' }, { callId: 'w-a', command: 'first' }, { callId: 'w-b', command: 'second' }])
    await $.tool.call({ tool: 'Bash', tool_use_id: 'w-a', command: 'first' })
    await $.tool.call({ tool: 'Bash', tool_use_id: 'w-b', command: 'second' })
    await appendBlocks($, 'w-2', [{ text: 'Second note.' }, { callId: 'w-fail', command: 'false' }, { callId: 'w-c', command: 'third' }])
    await $.tool.call({ tool: 'Bash', tool_use_id: 'w-fail', command: 'false' })
    await $.tool.call({ tool: 'Bash', tool_use_id: 'w-c', command: 'third' })
    await startSubagent($, 'w-sub', 'w-agent')
    await completeSubagent($, 'w-sub', 'w-agent', 'Found it (w).\nMore detail.')
    await appendText($, 'w-3', 'All done (w).')
    await $.turn.complete({ answer: 'All done (w).', durationMs: 4200, isAborted: false, turnId: 'w', reason: 'answer' })
  }

  const openAnswer = async ($: Engine) => {
    const answer = await mountAnswer($, 'All done (w).')
    await answer.press({ key: 'tidy-turns:lead' })

    return answer
  }


  // The /tidy-turns command, which turns folding off from its default of on.
  const turnFoldingOff = ($: Engine) =>
    $.command.run({ command: 'tidy-turns', args: '', origin: { kind: 'composer' }, presentation: { isFullscreen: true, columns: 80 } })

  // A turn with nothing to open: every summary item off, and folding off so its work shows above.
  const mountPlainAnswer = async ($: Engine, on: On) => {
    await runWorkTurn($, on)
    await turnFoldingOff($)

    return mountAnswer($, 'All done (w).')
  }

  const mountPlainAnswerAt = ($: Engine, columns: number) => mountAnswer($, 'All done (w).', 'terminal', { columns, rows: 30 })

  const textOf = async (answer: Awaited<ReturnType<typeof mountAnswer>>, key: string) => (await answer.find({ key }))?.text

  const mountTurnRow = ($: Engine, component: 'ToolUse' | 'ToolResult', id: string) =>
    $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component, props: toolRow(id) })

  const mountReadGroup = ($: Engine, ids: string[]) =>
    $.ui.mount({
      plugin: 'tidy-turns',
      surface: 'terminal',
      component: 'ToolGroup',
      props: {
        calls: ids.map(tool_use_id => ({ ...toolRow(tool_use_id), tool: 'Read', input: { file_path: '/w/a.ts' } })),
        isActive: false,
        isExpanded: false,
      },
    })

  const mountBackgroundHint = ($: Engine, id: string) =>
    $.ui.mount({
      plugin: 'tidy-turns',
      surface: 'terminal',
      component: 'ToolProgress',
      props: { tool_use_id: id, kind: 'background_hint', hint: 'ctrl+b to run in background' },
    })

  // The rows the turn drew above its line: a call, its result, the hint under a
  // call, a group of its calls, and a note. Each draws through the engine while
  // the turn is open.
  const mountTurnRows = async ($: Engine) => [
    await mountTurnRow($, 'ToolUse', 'w-fail'),
    await mountTurnRow($, 'ToolResult', 'w-a'),
    await mountBackgroundHint($, 'w-c'),
    await mountReadGroup($, ['w-a', 'w-b']),
    await mountAnswer($, 'Second note.'),
  ]

  const drawsThroughEngine = async (row: Pick<Mounted, 'find'>) =>
    (await row.find({ type: 'Text', text: /^engine (row|group expanded=false)$/ })) !== undefined

  test("opening the turn draws its rows above the line through the engine, and closing folds them again", async ($, on) => {
    await runWorkTurn($, on)
    const rows = await mountTurnRows($)

    for (const row of rows) {
      expect(isHidden(await row.drawn())).toBe(true)
    }

    const answer = await openAnswer($)

    for (const row of rows) {
      expect(await drawsThroughEngine(row)).toBe(true)
    }
    // The line draws no copy of the work under it.
    expect(JSON.stringify(await answer.drawn())).not.toContain('First note.')

    await answer.press({ key: 'tidy-turns:lead' })

    for (const row of rows) {
      expect(isHidden(await row.drawn())).toBe(true)
    }
  })

  test('opens the work with every summary item off, drawing its rows and no tree', { options: NO_ITEMS }, async ($, on) => {
    await runWorkTurn($, on)
    const answer = await mountAnswer($, 'All done (w).')
    const call = await mountTurnRow($, 'ToolUse', 'w-a')

    expect(await textOf(answer, 'tidy-turns:work')).toBe(' ▸')

    await answer.press({ key: 'tidy-turns:lead' })

    expect(await drawsThroughEngine(call)).toBe(true)
    expect(JSON.stringify(await answer.drawn())).not.toContain('tidy-turns:row:')
  })

  // Turns with no note before the answer, so only their calls or their subagent's
  // answer give them rows to unfold.
  const NOTELESS_TURNS = {
    'a call': async ($: Engine) => {
      await $.turn.start({ text: 'list', turnId: 'q' })
      await $.tool.call({ tool: 'Bash', tool_use_id: 'q-a', command: 'ls' })
    },
    "a subagent's answer": async ($: Engine) => {
      await $.turn.start({ text: 'explore', turnId: 'q' })
      await startSubagent($, 'q-sub', 'q-agent')
      await completeSubagent($, 'q-sub', 'q-agent', 'Found it (q).')
    },
  }

  for (const [shape, runWork] of Object.entries(NOTELESS_TURNS)) {
    test(`opens a turn whose only work is ${shape}, with every summary item off`, { options: NO_ITEMS }, async ($, on) => {
      stubEngine(on)
      await runWork($)
      await appendText($, 'q-b', 'Answer (q).')
      await $.turn.complete({ answer: 'Answer (q).', durationMs: 4200, isAborted: false, turnId: 'q', reason: 'answer' })

      expect(await textOf(await mountAnswer($, 'Answer (q).'), 'tidy-turns:work')).toBe(' ▸')
    })
  }

  test('shows no arrow with every summary item off while folding is off, since the work already shows above', { options: NO_ITEMS }, async ($, on) => {
    const answer = await mountPlainAnswer($, on)

    expect(await answer.find({ type: 'Text', text: /^✻ [A-Z][a-zé]+ for 4s$/ })).toBeDefined()
    expect(await answer.find({ key: 'tidy-turns:work' })).toBeUndefined()
    expect(await answer.find({ type: 'Button' })).toBeUndefined()
  })

  test('shows the end time on the plain line of a turn with nothing to open', { options: NO_ITEMS }, async ($, on) => {
    const answer = await mountPlainAnswer($, on)

    expect((await answer.find({ key: 'tidy-turns:time' }))?.text).toBe('2:41 PM')
    expect((await answer.find({ type: 'Text', text: '2:41 PM' }))?.props.dimColor).toBe(true)
    expect(await answer.find({ type: 'Button' })).toBeUndefined()
    expect((await answer.find({ key: 'tidy-turns:line' }))?.props.width).toBe(76)
  })

  test('fits the time on the plain line with no room kept for an arrow, and draws the line bare without it', { options: NO_ITEMS }, async ($, on) => {
    const wide = await mountPlainAnswer($, on)
    const lead = (await wide.find({ type: 'Text', text: /^✻ / }))?.text.slice('✻ '.length) ?? ''
    // ✻ and a space, the lead, one space, the time, and the right margin.
    const fitColumns = 2 + lead.length + 1 + '2:41 PM'.length + 4
    const fits = await mountPlainAnswerAt($, fitColumns)
    const tooNarrow = await mountPlainAnswerAt($, fitColumns - 1)

    expect((await fits.find({ key: 'tidy-turns:time' }))?.text).toBe('2:41 PM')
    expect(await tooNarrow.find({ key: 'tidy-turns:time' })).toBeUndefined()
    expect(await tooNarrow.find({ key: 'tidy-turns:line' })).toBeUndefined()
    expect((await tooNarrow.find({ type: 'Text', text: /^✻ / }))?.text).toBe(`✻ ${lead}`)
  })

  test('draws the engine answer row alone while the ctrl+o transcript is open', async ($, on) => {
    await runWorkTurn($, on)
    await openAnswer($)
    await mountPrompt($, 'look around', true)
    const answer = await mountAnswer($, 'All done (w).')

    expect(await answer.find({ key: 'tidy-turns:line' })).toBeUndefined()
    expect(await answer.find({ type: 'Text', text: 'engine row' })).toBeDefined()

    await mountPrompt($, 'look around', false)
  })
})

describe('the end time at the right of the line', () => {
  const ONE_DAY_MS = 24 * 60 * 60 * 1000

  const finishedAnswer = async ($: Engine, on: On, columns?: number) => {
    stubEngine(on)
    await runTurn($, 't')
    await finishTurn($, 't')

    return mountAnswer($, 'Found one file (t).', 'terminal', columns === undefined ? undefined : { columns, rows: 30 })
  }

  test('shows the local time the answer finished, the line stretched to the right margin', async ($, on) => {
    const answer = await finishedAnswer($, on)
    const line = await answer.find({ key: 'tidy-turns:line' })

    expect((await answer.find({ key: 'tidy-turns:time' }))?.text).toBe('2:41 PM')
    expect(line?.props.width).toBe(76)
    expect(line?.props.justifyContent).toBe('space-between')
  })

  test('adds the date once the day has passed', async ($, on) => {
    const clock = stubEngine(on)
    await runTurn($, 't')
    await finishTurn($, 't')
    await clock.advance(ONE_DAY_MS)
    const answer = await mountAnswer($, 'Found one file (t).')

    expect((await answer.find({ key: 'tidy-turns:time' }))?.text).toBe('Nov 18 2:41 PM')
  })

  test('opens and closes the turn on a click, dim while closed and bright while open', async ($, on) => {
    const answer = await finishedAnswer($, on)

    expect((await answer.find({ key: 'tidy-turns:time' }))?.props.dimColor).toBe(true)

    await answer.press({ key: 'tidy-turns:time' })

    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▾')
    expect((await answer.find({ key: 'tidy-turns:time' }))?.props.dimColor).toBe(false)

    await answer.press({ key: 'tidy-turns:time' })

    expect((await answer.find({ key: 'tidy-turns:work' }))?.text).toBe(' ▸')
  })

  test('drops the time on a terminal too narrow for it, so the line never wraps', async ($, on) => {
    const wide = await finishedAnswer($, on)
    const lead = (await wide.find({ key: 'tidy-turns:lead' }))?.text ?? ''
    // ✻ and a space, the lead, the arrow, one space, the time, and the right margin.
    const fitColumns = 2 + lead.length + 2 + 1 + '2:41 PM'.length + 4
    const fits = await mountAnswer($, 'Found one file (t).', 'terminal', { columns: fitColumns, rows: 30 })
    const tooNarrow = await mountAnswer($, 'Found one file (t).', 'terminal', { columns: fitColumns - 1, rows: 30 })

    expect((await fits.find({ key: 'tidy-turns:time' }))?.text).toBe('2:41 PM')
    expect(await tooNarrow.find({ key: 'tidy-turns:time' })).toBeUndefined()
    expect((await tooNarrow.find({ key: 'tidy-turns:lead' }))?.text).toBe(lead)
  })

  test('draws the line as before for a turn stored without an end time', async ($, on) => {
    // Stores each turn without endedAt, as the version before this one did.
    on('state.set', { plugin: 'tidy-turns', key: 'turns' }, (_$, e, next) =>
      next({ ...e, value: Object.fromEntries(Object.entries(e.value).map(([turnId, { endedAt: _endedAt, ...turn }]) => [turnId, turn])) }),
    )
    const answer = await finishedAnswer($, on)
    const line = await answer.find({ key: 'tidy-turns:line' })

    expect(await answer.find({ key: 'tidy-turns:time' })).toBeUndefined()
    expect(line?.props.width).toBeUndefined()
    expect(line?.text).toBe(`✻ ${(await answer.find({ key: 'tidy-turns:lead' }))?.text} ▸`)
  })
})

describe('a message the person sent while the turn ran', () => {
  const call = (id: string) => ({ type: 'tool_use', id, name: 'Bash', input: { command: id } })


  // Claude Code's sec-default, seated above user plugins on a Team or Enterprise
  // login, sends attachment rows past them; a hook skipped so is reported to the
  // person. The fold must not rest on hearing the queued_command attachment. This
  // guard cannot see a skipped hook; register.test.tsx checks the plugin has none.
  const ATTACHMENT_GUARD: Plugin = {
    name: 'attachment-guard',
    tier: 'prepend',
    register(on) {
      on('session.append', { door: 'attachment' }, ($, e, next) => next.to(e, 'core'))
    },
  }

  // A running turn with a note and a call, then the person's messages, each raised
  // as the engine raises it: at Enter, then as the attachment row it delivers.
  const startSteeredTurn = async ($: Engine, on: On, messages: string[]) => {
    stubEngine(on)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    await $.turn.start({ text: 'look around', turnId: 's' })
    await appendModelReply($, 's-1', [{ type: 'text', text: 'First note.' }, call('a')])
    await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'a' })
    for (const [index, message] of messages.entries()) {
      await submitMidTurn($, 's', message)
      await deliverMidTurnMessage($, `s-message-${index}`, message)
    }
  }

  const finishSteeredTurn = async ($: Engine) => {
    await appendText($, 's-3', 'All done (s).')
    await $.turn.complete({ answer: 'All done (s).', durationMs: 4200, isAborted: false, turnId: 's', reason: 'answer' })
  }

  const runSteeredTurn = async ($: Engine, on: On, messages: string[]) => {
    await startSteeredTurn($, on, messages)
    await finishSteeredTurn($)
  }

  const mountUserRow = ($: Engine, text: string) =>
    $.ui.mount({ plugin: 'tidy-turns', surface: 'terminal', component: 'UserMessage', props: { text, origin: { kind: 'composer' as const }, isExpanded: false } })

  test('stays while its turn runs, folds away with the turn though attachments pass it by, and leaves the prompt that started it', { plugins: [ATTACHMENT_GUARD] }, async ($, on) => {
    await startSteeredTurn($, on, ['also check the tests'])
    const message = await mountUserRow($, 'also check the tests')

    expect(isHidden(await message.drawn())).toBe(false)

    await finishSteeredTurn($)

    expect(isHidden(await message.drawn())).toBe(true)
    expect(isHidden(await (await mountUserRow($, 'look around')).drawn())).toBe(false)
  })

  test('leaves a row the person did not write, though its text matches the message', async ($, on) => {
    await runSteeredTurn($, on, ['also check the tests'])
    const notice = await $.ui.mount({
      plugin: 'tidy-turns',
      surface: 'terminal',
      component: 'UserMessage',
      props: { text: 'also check the tests', origin: { kind: 'task-notification' as const }, isExpanded: false },
    })

    expect(isHidden(await notice.drawn())).toBe(false)
  })

  test('draws through the engine once its turn opens', async ($, on) => {
    await runSteeredTurn($, on, ['also check the tests'])
    const message = await mountUserRow($, 'also check the tests')

    await (await mountAnswer($, 'All done (s).')).press({ key: 'tidy-turns:lead' })

    expect(await message.find({ type: 'Text', text: 'engine row' })).toBeDefined()
  })

  test('gives a turn whose only folded row is the message an arrow, with every summary item off', { options: NO_ITEMS }, async ($, on) => {
    stubEngine(on)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    await $.turn.start({ text: 'think', turnId: 'm' })
    await submitMidTurn($, 'm', 'be brief')
    await appendText($, 'm-b', 'Brief (m).')
    await $.turn.complete({ answer: 'Brief (m).', durationMs: 4200, isAborted: false, turnId: 'm', reason: 'answer' })

    expect((await (await mountAnswer($, 'Brief (m).')).find({ key: 'tidy-turns:work' }))?.text).toBe(' ▸')
  })

  test('is counted on the line after a middle dot, one or many', async ($, on) => {
    await runSteeredTurn($, on, ['also check the tests', 'and the docs'])
    const lead = await (await mountAnswer($, 'All done (s).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 4s · 2 steering messages$/)
  })

  test('counts and folds only what the person typed, trimmed, and leaves a notice or a slash command out', async ($, on) => {
    stubEngine(on)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    await $.turn.start({ text: 'think', turnId: 'm' })
    await submitMidTurn($, 'm', '  be brief  ')
    await $.prompt.submit({ text: 'a task finished', wait: false, turnId: 'm', origin: { kind: 'task-notification' } })
    await $.prompt.submit({ text: '/compact', wait: false, turnId: 'm', origin: { kind: 'composer' }, command: { name: 'compact', args: '' } })
    await appendText($, 'm-b', 'Brief (m).')
    await $.turn.complete({ answer: 'Brief (m).', durationMs: 4200, isAborted: false, turnId: 'm', reason: 'answer' })
    const lead = await (await mountAnswer($, 'Brief (m).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 4s · 1 steering message$/)
    expect(isHidden(await (await mountUserRow($, 'be brief')).drawn())).toBe(true)
    expect(isHidden(await (await mountUserRow($, '/compact')).drawn())).toBe(false)
  })

  // A turn with a note and a call that the person steers with one message, raised
  // at Enter, then stops with Esc when `isStoppedByPerson` is set.
  const steerTurnS = async ($: Engine, on: On, isStoppedByPerson: boolean) => {
    stubEngine(on)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    on('session.stop', (_$, e) => ({ isTurnRunning: e.isTurnRunning }))
    await $.turn.start({ text: 'look around', turnId: 's' })
    await appendModelReply($, 's-1', [{ type: 'text', text: 'Looking (s).' }, call('a')])
    await $.tool.call({ tool: 'Bash', tool_use_id: 'a', command: 'a' })
    await submitMidTurn($, 's', 'also check the tests')
    if (isStoppedByPerson) {
      await $.session.stop({ isTurnRunning: true })
    }
  }

  const endTurnS = ($: Engine, reason: 'aborted' | 'answer') =>
    $.turn.complete({ answer: 'Looking (s).', durationMs: 1000, isAborted: reason === 'aborted', turnId: 's', reason })

  // The steered turn, ended as `ending` says.
  const runStoppedTurn = async ($: Engine, on: On, ending: { reason: 'aborted' | 'answer'; isStoppedByPerson: boolean }) => {
    await steerTurnS($, on, ending.isStoppedByPerson)
    await endTurnS($, ending.reason)
  }

  const finishTurnT = async ($: Engine) => {
    await appendText($, 't-1', 'Tests pass (t).')
    await $.turn.complete({ answer: 'Tests pass (t).', durationMs: 4200, isAborted: false, turnId: 't', reason: 'answer' })
  }

  // Send now stops the turn and starts one whose prompt is the message, the stopped
  // turn's prompt and work sent with it: the new turn carries on that work.
  test('sent now carries the stopped turn on: its work and the message show while the new turn runs, then fold under one line that counts it', async ($, on) => {
    await runStoppedTurn($, on, { reason: 'aborted', isStoppedByPerson: false })
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    const message = await mountUserRow($, 'also check the tests')
    const callRow = await mountTool($, 'a')

    expect(isHidden(await message.drawn())).toBe(false)
    expect(isHidden(await callRow.drawn())).toBe(false)

    await finishTurnT($)
    const lead = await (await mountAnswer($, 'Tests pass (t).')).find({ key: 'tidy-turns:lead' })

    expect(isHidden(await message.drawn())).toBe(true)
    expect(isHidden(await callRow.drawn())).toBe(true)
    expect(lead?.text).toMatch(/^\S+ for 5s · 1 steering message$/)
  })

  // The engine says nothing of which comes first, the stopped turn's end or the next start.
  test('sent now carries the stopped turn on when its end comes after the new turn starts', async ($, on) => {
    stubEngine(on)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    await $.turn.start({ text: 'look around', turnId: 's' })
    await appendText($, 's-1', 'Looking (s).')
    await submitMidTurn($, 's', 'also check the tests')
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await $.turn.complete({ answer: 'Looking (s).', durationMs: 1000, isAborted: true, turnId: 's', reason: 'aborted' })
    await $.tool.call({ tool: 'Bash', tool_use_id: 'b', command: 'b' })
    await finishTurnT($)
    const lead = await (await mountAnswer($, 'Tests pass (t).')).find({ key: 'tidy-turns:lead' })

    expect(isHidden(await (await mountTool($, 'b')).drawn())).toBe(true)
    expect(isHidden(await (await mountUserRow($, 'also check the tests')).drawn())).toBe(true)
    expect(lead?.text).toMatch(/^\S+ for 5s · 1 steering message$/)
  })

  // After Esc, Claude Code puts a queued message back in the prompt box to send again.
  test("sent again after Esc starts new work: it stays as that turn's prompt, and the stopped turn keeps its own line", async ($, on) => {
    await runStoppedTurn($, on, { reason: 'aborted', isStoppedByPerson: true })
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await finishTurnT($)
    const stoppedLead = await (await mountAnswer($, 'Looking (s).')).find({ key: 'tidy-turns:lead' })

    expect(isHidden(await (await mountUserRow($, 'also check the tests')).drawn())).toBe(false)
    expect(stoppedLead?.text).toMatch(/^\S+ for 1s$/)
  })

  // The Stop comes first, but the stopped turn can end after the next turn starts.
  test('sent again after Esc starts new work when the stopped turn ends after the new turn starts', async ($, on) => {
    await steerTurnS($, on, true)
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await endTurnS($, 'aborted')
    await $.tool.call({ tool: 'Bash', tool_use_id: 'b', command: 'b' })
    await finishTurnT($)
    const newLead = await (await mountAnswer($, 'Tests pass (t).')).find({ key: 'tidy-turns:lead' })
    const stoppedLead = await (await mountAnswer($, 'Looking (s).')).find({ key: 'tidy-turns:lead' })

    expect(newLead?.text).toMatch(/^\S+ for 4s$/)
    expect(stoppedLead?.text).toMatch(/^\S+ for 1s$/)
    expect(isHidden(await (await mountUserRow($, 'also check the tests')).drawn())).toBe(false)
  })

  test('sent now twice carries both stopped turns on, counting the time of each once', async ($, on) => {
    await runStoppedTurn($, on, { reason: 'aborted', isStoppedByPerson: false })
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await submitMidTurn($, 't', 'and the docs')
    await $.turn.complete({ answer: '', durationMs: 2000, isAborted: true, turnId: 't', reason: 'aborted' })
    await $.turn.start({ text: 'and the docs', turnId: 'u' })
    await appendText($, 'u-1', 'Docs too (u).')
    await $.turn.complete({ answer: 'Docs too (u).', durationMs: 4200, isAborted: false, turnId: 'u', reason: 'answer' })
    const lead = await (await mountAnswer($, 'Docs too (u).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 7s · 2 steering messages$/)
  })

  test('sent now twice counts the time of a stopped turn that ends after the next turn starts', async ($, on) => {
    await runStoppedTurn($, on, { reason: 'aborted', isStoppedByPerson: false })
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await submitMidTurn($, 't', 'and the docs')
    await $.turn.start({ text: 'and the docs', turnId: 'u' })
    await $.turn.complete({ answer: '', durationMs: 2000, isAborted: true, turnId: 't', reason: 'aborted' })
    await appendText($, 'u-1', 'Docs too (u).')
    await $.turn.complete({ answer: 'Docs too (u).', durationMs: 4200, isAborted: false, turnId: 'u', reason: 'answer' })
    const lead = await (await mountAnswer($, 'Docs too (u).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 7s · 2 steering messages$/)
  })

  test('sent now adds the time of a stopped turn that ends after the turn carrying it on has finished', async ($, on) => {
    stubEngine(on)
    on('prompt.submit', (_$, e) => ({ text: e.text }))
    await $.turn.start({ text: 'look around', turnId: 's' })
    await submitMidTurn($, 's', 'also check the tests')
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await finishTurnT($)
    await $.turn.complete({ answer: '', durationMs: 1000, isAborted: true, turnId: 's', reason: 'aborted' })
    const lead = await (await mountAnswer($, 'Tests pass (t).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 5s · 1 steering message$/)
  })

  test('sent now carries its turn on though Esc stopped an earlier turn', async ($, on) => {
    await runStoppedTurn($, on, { reason: 'aborted', isStoppedByPerson: true })
    await $.turn.start({ text: 'next task', turnId: 't' })
    await submitMidTurn($, 't', 'and the docs')
    await $.turn.complete({ answer: '', durationMs: 2000, isAborted: true, turnId: 't', reason: 'aborted' })
    await $.turn.start({ text: 'and the docs', turnId: 'u' })
    await appendText($, 'u-1', 'Docs too (u).')
    await $.turn.complete({ answer: 'Docs too (u).', durationMs: 4200, isAborted: false, turnId: 'u', reason: 'answer' })
    const lead = await (await mountAnswer($, 'Docs too (u).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 6s · 1 steering message$/)
  })

  test("left in the queue when the turn answers starts new work: it stays as that turn's prompt", async ($, on) => {
    await runStoppedTurn($, on, { reason: 'answer', isStoppedByPerson: false })
    await $.turn.start({ text: 'also check the tests', turnId: 't' })
    await finishTurnT($)
    const earlierLead = await (await mountAnswer($, 'Looking (s).')).find({ key: 'tidy-turns:lead' })

    expect(isHidden(await (await mountUserRow($, 'also check the tests')).drawn())).toBe(false)
    expect(earlierLead?.text).toMatch(/^\S+ for 1s$/)
  })

  test('leaves the line as it was on a turn with no message', async ($, on) => {
    await runSteeredTurn($, on, [])
    const lead = await (await mountAnswer($, 'All done (s).')).find({ key: 'tidy-turns:lead' })

    expect(lead?.text).toMatch(/^\S+ for 4s$/)
  })
})
