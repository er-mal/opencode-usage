# Usage Monitor for OpenCode

[![Works with OpenCode](https://raw.githubusercontent.com/er-mal/opencode-usage/main/media/badges/works-with-opencode-dark-32.png)](https://opencode.ai)

See your OpenCode sessions, token use and provider rate limits in a compact side bar view in VS Code and Cursor.

![OpenCode usage right under Claude Code's sessions](https://raw.githubusercontent.com/er-mal/opencode-usage/main/media/screenshot.png)

*OpenCode usage right under Claude Code's sessions.*

## Features

- Lists your recent OpenCode sessions with tokens, cost and age. Click one to reopen it in a terminal.
- Shows your Anthropic and OpenAI rate limits (5-hour, weekly, monthly) and when they reset.
- Puts a short usage summary in the status bar.
- Can sit inside Claude Code's or Codex's side bar, so you see both in one place.
- Billing, token totals and diagnostics are there too, hidden until you turn them on in settings.

## Requirements

- [OpenCode](https://opencode.ai), used at least once on this computer.
- `sqlite3` (already there on macOS and most Linux).
- Live limits show while OpenCode is running and logged in to Anthropic or OpenAI. Without that you still get your session history.

## Getting started

1. Install the extension.
2. Open the **OpenCode Usage** tab in the bottom panel. If you use Claude Code, it also shows up in Claude Code's side bar.
3. Optional: run **OpenCode Usage: Install Tracking Plugin** from the command palette and restart OpenCode. It adds a small plugin that records tokens per session.

## Tips

- In Claude Code's side bar, drag the line between Sessions and OpenCode Usage to give either one more room.
- Right-click a section header to hide or show it.
- You can drag the OpenCode Usage tab from the bottom panel to any side bar.

## Settings

| Setting | Default | What it does |
| --- | --- | --- |
| `opencodeTokenUsage.showInClaudeSidebar` | on | Show the view inside Claude Code's side bar (needs the Claude Code extension). |
| `opencodeTokenUsage.showInCodexSidebar` | off | Show the view inside the Codex side bar (needs OpenAI's Codex extension). |
| `opencodeTokenUsage.showClassicDashboard` | off | Show the classic tree dashboard next to the Usage view. |
| `opencodeTokenUsage.usageView.showSessions` | on | Show the session list. |
| `opencodeTokenUsage.usageView.showLimits` | on | Show the 5-hour, weekly and monthly limits in the footer. |
| `opencodeTokenUsage.usageView.showSessionCard` | off | Show the newest session's tokens and age in the footer. |
| `opencodeTokenUsage.usageView.showBilling` | off | Add a Billing section (live billing, 30-day estimate). |
| `opencodeTokenUsage.usageView.showTokens` | off | Add a Tokens section (30-day and selected-window totals, cache reads, messages). |
| `opencodeTokenUsage.usageView.showEstimated7h` | off | Add an Estimated 7h section. Also needs `opencodeTokenUsage.showEstimated7h`. |
| `opencodeTokenUsage.usageView.showDiagnostics` | off | Add a Diagnostics section, shown only when there is a problem. |
| `opencodeTokenUsage.historyWindow` | 24h | History window for the status bar and totals: 1h, 7h, 24h, 7d or 30d. |
| `opencodeTokenUsage.refreshIntervalSeconds` | 45 | How often history and live limits refresh (10 to 300 seconds). |

If your OpenCode files are somewhere else, you can point the extension to them in settings. On WSL, Windows paths work as they are.

## Privacy

Nothing leaves your computer except calls to Anthropic, OpenAI and Google to read your own limits, using the login OpenCode already has. No tracking, no server of our own.

## Where the numbers come from

- History, tokens and cost: OpenCode's local database.
- Anthropic limits: OpenCode's login, or Claude Code's if that one has expired.
- OpenAI limits: OpenCode's login, or the Codex CLI's.
- Gemini: through the `opencode-gemini-auth` plugin or the `gemini` CLI, if you use them.
- If live limits are not available, the status bar shows billing or an estimate instead. The Diagnostics section says why.

## Development

```sh
npm install
npm test
npm run dev                 # opens an Extension Development Host
npm run package:vsix        # builds a .vsix
```

## License

[MIT](LICENSE.txt)

Not affiliated with or endorsed by Anthropic or OpenCode. OpenCode and the OpenCode logo are trademarks of Anomaly; the name is used only to say this extension works with OpenCode.
