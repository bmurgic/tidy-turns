# tidy-turns

A Claude Code plugin that cleans up finished turns in the terminal. When a turn ends, its tool calls and working notes fold away. You see one line, then the answer:

```
✻ Sautéed for 7s ▸                                   2:41 PM
⏺ Done.
```

Click the line to open the turn under it. A summary comes first, then the turn's work the way it looked while it ran:

```
✻ Sautéed for 7s ▾                                   2:41 PM
├─ 4 tool calls · 2 reads · 1 command
├─ 1 file changed
├─ Haiku 4.5 · 519 tokens
└─ 1 failed

⏺ Let me check the config.
  ⎿ Read ~/app/config.toml ▸ 2 calls

⏺ The port is wrong. Fixing it.
  ⎿ Bash false · failed
  ⎿ Edit ~/app/config.toml

⏺ Done.
```

While the turn is open, the line is bright and its star and tree are orange. While it's closed, the line is dim. Click the line again to close it. When you scroll up to an older turn, the line stays where it is, so you can open and close the turn without moving the mouse. For the newest turn at the bottom of a full screen, the line moves up by the height of what opens under it.

The work under an open line is a copy the plugin draws from what it recorded: Claude's notes, each run of tool calls as one row, failed calls in red, each message you sent while the turn ran at the point you sent it, such as `❯ also check the tests`, and the first line of each subagent's answer. It has no tool output and no diffs. Click a run's row to open every call in it. Subagent answers come last, just above the answer. The rows the turn first drew above the line stay hidden.

## What it changes

- Each finished turn's tool calls and notes fold away.
- While a turn runs, Claude's notes stay. The tool calls between two notes share one dim row that shows the call running now, such as `  ⎿ Edit src/app.rs`. When Claude starts writing the next call, the row switches to it right away. It shows the tool first, such as `  ⎿ Bash`, and adds the target once Claude finishes the call. Calls that run at once get a line each. Click the row to open every call of that run, and click it again to close it. The `⎿` shows only for calls that come after a note. With no note before them, the row starts with `⏺` instead. A call's output is never drawn. A call that fails or is interrupted gets its own red line, such as `⏺ Bash false · failed`. The row folds away with the rest when the turn ends. Turn off `compactLiveCalls` to see every call as Claude Code draws it.
- The `✻ Verb for 7s` line moves above the answer and replaces Claude Code's own line under it.
- A message you send while a turn runs folds away with the turn, so the folded turn never shows it above work that came before it. The line counts those messages, such as `✻ Baked for 28s · 1 steering message`.
- The right end of that line shows when the answer finished, in your computer's local time, such as `2:41 PM`. A turn from an earlier day adds the date, such as `Nov 17 2:41 PM`, and a turn from an earlier year adds the year too. When the terminal is too narrow for the time, the line leaves the time out and never wraps.
- Replies appear whole when each text block ends, not word by word. This one applies on every surface, not only the terminal.

The desktop app draws turns its own way, so the plugin folds nothing there.

## Known limitations

- The advisor's `Advising using …` row stays above a finished turn's line, and it stays there when you open the turn. Claude Code draws that row without a `ui.render` event, so no plugin can hide it. The plugin still records the call and counts it with the turn's other calls. Hiding the row needs Claude Code to raise a `ToolUse` render event for calls the API runs itself, and that change is waiting on Anthropic.
- The plugin finds a folded message's row by its text, since the row carries no id. If you later send a prompt with exactly the same text as a message you sent during an earlier turn, such as `continue`, that prompt's row folds away too.

## What it hooks

The plugin is one hooks module, `hooks/register.tsx`. It records each turn with `hooks/turn-record.ts`, which names what each call works on with `hooks/call-target.ts`. It asks which rows fold with `hooks/turn-queries.ts`, draws with `hooks/turn-view.tsx`, and builds the summary with `hooks/summary.ts`. It hooks these events:

| Event | What the hook does |
| --- | --- |
| `session.start` | Registers the `/tidy-turns` command. |
| `command.run` for `/tidy-turns` | Turns folding on or off for the session. |
| `turn.start`, `turn.complete` | Starts a turn's record, then saves its duration, verb, and how it ended. |
| `tool.call` | Counts the turn's tool calls by tool name, and notes which failed and which files an edit changed. It passes every call on unchanged and never makes a call of its own. |
| `session.append` for responses | Records the text of each reply, so the plugin can tell working notes from the final answer. |
| `session.append` for prompts, `prompt.submit` | Starts a new row of calls after a prompt, or after a message sent while the turn runs. The plugin reads that message at `prompt.submit`, not from its attachment row: on a Team or Enterprise login Claude Code passes user plugins by on attachment rows, and says so each time. A message you wrote is kept with its turn, so it folds with the turn. |
| `turn.step` | Holds each reply's text until the block is whole, then passes it on. Adds each model request's output token count, and records the model name. |
| `ui.render` | Draws the folded turn, the `✻ Verb for 7s` line, the summary, and the open turn's copy of its work in the terminal. Draws a running turn's tool calls as one line each, and opens a live group of reads and searches into one line per call. |

Everything it records stays in the session's plugin state (`$.state`), and it writes debug lines to Claude Code's own debug log. The plugin makes no network requests, runs no programs, reads no files or environment variables, and asks for no credentials. "Tokens" in this README and in the `showTokens` setting means the model's output token count, not an access token.

## Install

You need a Claude Code build that loads function-hook plugins (2.1.286 or later). The repo is its own plugin marketplace.

1. In Claude Code, add the marketplace:

   ```
   /plugin marketplace add bmurgic/tidy-turns
   ```

2. Install the plugin:

   ```
   /plugin install tidy-turns@tidy-turns
   ```

3. Start a new session.

To do the same from a shell:

```bash
claude plugin marketplace add bmurgic/tidy-turns
```

```bash
claude plugin install tidy-turns@tidy-turns
```

## Use it

- **Read the answer.** When a turn finishes, its work folds away and the answer shows under a dim `✻ Verb for 7s ▸` line.
- **Open a turn.** Click the line. The summary and the turn's work open under that turn only, and the arrow turns to `▾`. Click the line or any summary row to close it. Each turn remembers its own state.
- **Show the folded work.** Run `/tidy-turns` to turn folding off for the session, and run it again to turn folding back on. Press ctrl+o to see every row in the transcript view without changing anything.

A turn with nothing to summarize and no work to show, such as an answer with no notes or tool calls, shows `✻ Verb for 7s` with no arrow. Clicking it does nothing. If you turn every summary item off, a turn with notes or tool calls still opens and shows only its work. While folding is off, that turn has no arrow, because its work already shows above the answer.

## Change the settings

Each summary item is a setting that you turn on or off. Every item is on by default. `compactLiveCalls` is also on by default. It is not a summary item.

To change them in Claude Code, run:

```
/plugin configure tidy-turns@tidy-turns
```

To change them from a shell, pipe a JSON object of the settings to change. Write each value as the string `"true"` or `"false"`. Settings you leave out keep their values. Restart Claude Code to apply the change.

```bash
echo '{"showToolKinds":"true","showModel":"true","showTokens":"true"}' | claude plugin configure tidy-turns@tidy-turns --values-stdin
```

To see the current values, run `claude plugin configure tidy-turns@tidy-turns` with no input. To set values while you install, add `--config KEY=VALUE` to `claude plugin install`, once per setting.

| Setting | Shows | Default |
| --- | --- | --- |
| `compactLiveCalls` | Draws each tool call of the running turn as one line. It changes the live view, not the summary. | on |
| `showToolCount` | How many tool calls the turn made | on |
| `showToolKinds` | The calls by kind, such as `2 reads · 1 command`. A kind with its own item below is left out while that item is on. | on |
| `showSubagents` | How many subagents the turn ran | on |
| `showFilesChanged` | How many files the turn's edits changed | on |
| `showSessionTools` | Session tool calls by kind, such as `2 messages · 1 monitor` | on |
| `showFailures` | How many tool calls failed or were denied | on |
| `showEndReason` | `interrupted`, `refused`, or `errored` when the turn did not end normally | on |
| `showModel` | The model that answered, such as `Haiku 4.5` | on |
| `showTokens` | The output tokens the turn used, its subagents' included | on |
| `showSkills` | How many skills the turn loaded | on |
| `showToolSearches` | How many tool searches the turn made | on |
| `showMcpCalls` | How many MCP tool calls the turn made | on |

The summary puts each group of related items on its own row, in this order: activity (count, kinds, subagents), changes, session tools, usage (model, tokens, skills, tool searches, MCP calls), and problems in red. A group with nothing to show gets no row.

## Update or remove

To get the latest release, refresh the marketplace, update the plugin, then restart Claude Code:

```bash
claude plugin marketplace update tidy-turns
```

```bash
claude plugin update tidy-turns@tidy-turns
```

To remove it:

```bash
claude plugin uninstall tidy-turns@tidy-turns
```

## Develop

To try a working copy without installing it, start Claude Code with the folder:

```bash
claude --plugin-dir ./tidy-turns
```

Run the tests, then check the plugin manifest and the marketplace catalog, from the repo folder:

```bash
claude plugin test .
```

```bash
claude plugin validate --strict .claude-plugin/plugin.json
```

```bash
claude plugin validate --strict .claude-plugin/marketplace.json
```

To release, raise `version` in both `.claude-plugin/plugin.json` and `.claude-plugin/marketplace.json`, commit, then tag and push the release:

```bash
claude plugin tag . --push
```

`tsconfig.json` reads the engine's type declarations from `.claude-plugin/types`. Claude Code generates that folder, and git ignores it.

## Privacy

tidy-turns collects nothing about you and sends nothing anywhere. The counts it shows, such as tool calls, files changed, and tokens, live only in the session's plugin state on your machine. Its debug lines go to Claude Code's own local debug log. The plugin makes no network requests, has no analytics, and keeps nothing in Claude Code's cross-session store.

## License

MIT. See [LICENSE](LICENSE).
