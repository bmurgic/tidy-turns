# tidy-turns

A Claude Code plugin that cleans up finished turns in the terminal. While a turn runs, Claude Code draws it as it always does. When the turn ends, its tool calls and working notes fold away. You see one line, then the answer:

```
✻ Sautéed for 7s ▸                                   2:41 PM
⏺ Done.
```

Click the line to open the turn. The turn's rows show again above the line, exactly as Claude Code drew them while the turn ran, with their output and diffs. A summary opens under the line:

```
⏺ Let me check the config.

⏺ Read 2 files (ctrl+o to expand)

⏺ The port is wrong. Fixing it.

⏺ Bash(false)
  ⎿  Error: Exit code 1

⏺ Update(app/config.toml)
  ⎿  Updated app/config.toml with 1 addition and 1 removal

✻ Sautéed for 7s ▾                                   2:41 PM
├─ 4 tool calls · 2 reads · 1 command
├─ 1 file changed
├─ Haiku 4.5 · 519 tokens
└─ 1 failed
⏺ Done.
```

While the turn is open, the line is bright and its star and tree are orange. While it's closed, the line is dim. Click the line again to fold the rows away. The rows sit above the line, so opening a turn pushes the line down by the height of the turn's work, and the line no longer sits under the mouse.

## What it changes

- Each finished turn's tool calls, their output, and Claude's notes fold away. Opening the turn shows them again as Claude Code drew them.
- While a turn runs, the plugin changes nothing. Claude Code draws every row, with its colored `⏺`, output, and diffs.
- The `✻ Verb for 7s` line moves above the answer and replaces Claude Code's own line under it.
- A message you send while a turn runs folds away with the turn, so the folded turn never shows it above work that came before it. The line counts those messages, such as `✻ Baked for 28s · 1 steering message`.
- When you send a message now (ctrl+enter), Claude Code stops the turn and starts a new one that picks up the stopped turn's work. The plugin treats the two as one turn. The stopped turn's work and your message stay on screen until the new turn finishes. Then they fold away together under one line, whose time covers both and whose count includes your message.
- A message that you send again after Esc, or that waited in the queue until the turn answered, starts new work. It stays on screen as the next turn's prompt.
- The right end of that line shows when the answer finished, in your computer's local time, such as `2:41 PM`. A turn from an earlier day adds the date, such as `Nov 17 2:41 PM`, and a turn from an earlier year adds the year too. When the terminal is too narrow for the time, the line leaves the time out and never wraps.

The desktop app draws turns its own way, so the plugin folds nothing there.

## Known limitations

- The advisor's `Advising using …` row stays above a finished turn's line while the other rows fold away. Claude Code draws that row without a `ui.render` event, so no plugin can hide it. The plugin still records the call and counts it with the turn's other calls. Hiding the row needs Claude Code to raise a `ToolUse` render event for calls the API runs itself, and that change is waiting on Anthropic.
- Claude Code's rows carry no turn id, so the plugin finds a note's, a subagent message's, or your message's turn by its text. Rows with the same text fold and open together. If a closed turn holds the same text as the turn you open, that row shows too. If you later send a prompt with exactly the same text as a message you sent during an earlier turn, such as `continue`, that prompt's row folds away too. There is one exception. If the turn right after a turn starts with the text of a message delivered during that turn, the plugin takes the message for that new turn's prompt. If send now or a plugin stopped that earlier turn, the plugin folds the two turns into one.

## What it hooks

The plugin is one hooks module, `hooks/register.tsx`. It records each turn with `hooks/turn-record.ts`. It asks which rows fold with `hooks/turn-queries.ts`, draws with `hooks/turn-view.tsx`, and builds the summary with `hooks/summary.ts`. It hooks these events:

| Event | What the hook does |
| --- | --- |
| `session.start` | Registers the `/tidy-turns` command. |
| `command.run` for `/tidy-turns` | Turns folding on or off for the session. |
| `turn.start`, `turn.complete` | Starts a turn's record, then saves its duration, verb, and how it ended. When a message you sent during the last turn starts the new turn, `turn.start` either carries the last turn on, after send now, or gives the message back as the new turn's prompt. |
| `tool.call` | Counts the turn's tool calls by tool name, and notes which failed and which files an edit changed. It passes every call on unchanged and never makes a call of its own. |
| `session.append` for responses | Records the text of each reply, so the plugin can tell working notes from the final answer. Counts each call the API runs itself, such as the advisor, which raises no `tool.call`. |
| `session.stop` | Notes that you stopped the running turn with Esc or Ctrl+C, so a message you send after it starts new work. |
| `prompt.submit` | Records each message you send while a turn runs, so it folds with the turn. The plugin reads that message here, not from its attachment row: on a Team or Enterprise login Claude Code passes user plugins by on attachment rows, and says so each time. |
| `turn.step` | Adds each model request's output token count, and records the model name. It passes every chunk on unchanged. |
| `ui.render` | Folds a finished turn's rows in the terminal, and draws them as Claude Code does while the turn is open. Draws the `✻ Verb for 7s` line and the summary above the answer. |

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
- **Open a turn.** Click the line. That turn's rows show again above the line, its summary opens under the line, and the arrow turns to `▾`. Other turns stay folded, except rows with the same text as one of this turn's (see Known limitations). Click the line or any summary row to close it. Each turn remembers its own state.
- **Show the folded work.** Run `/tidy-turns` to turn folding off for the session, and run it again to turn folding back on. Press ctrl+o to see every row in the transcript view without changing anything.

A turn with nothing to summarize and no work to show, such as an answer with no notes or tool calls, shows `✻ Verb for 7s` with no arrow. Clicking it does nothing. If you turn every summary item off, a turn with notes or tool calls still opens and shows only its rows. While folding is off, that turn has no arrow, because its work already shows above the answer.

## Change the settings

Each summary item is a setting that you turn on or off. Every item is on by default.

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
