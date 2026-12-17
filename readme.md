# Usage Monitor for OpenCode

[![Works with OpenCode](https://raw.githubusercontent.com/er-mal/opencode-usage/main/media/badges/works-with-opencode-dark-32.png)](https://opencode.ai)

Your OpenCode sessions, token use and Anthropic/OpenAI rate limits in a compact side bar view for VS Code and Cursor.

<p align="center">
  <img src="https://raw.githubusercontent.com/er-mal/opencode-usage/main/media/screenshot.png" width="280" alt="The Usage view below Claude Code's session list">
</p>

## Features

- **Sessions.** Recent OpenCode sessions with tokens, cost and age. Click one to resume it in a terminal.
- **Rate limits.** Anthropic and OpenAI 5-hour, weekly and monthly limits, with reset times.
- **Status bar.** A one-line summary of your current usage.
- **Fits your layout.** Shows in its own panel, and optionally inside Claude Code's or Codex's side bar.
- **More on demand.** Billing, token totals and diagnostics can be turned on in settings.

## Requirements

- [OpenCode](https://opencode.ai), used at least once on this computer.
- `sqlite3`, included with macOS and most Linux distributions.

Live limits appear while OpenCode is running and signed in to Anthropic or OpenAI. Session history works without it.

## Getting started

1. Install the extension.
2. Open **OpenCode Usage** in the bottom panel, or in Claude Code's side bar if you use Claude Code.
3. Optional: run **OpenCode Usage: Install Tracking Plugin** from the Command Palette and restart OpenCode to record tokens per session.

You can drag the view to any side bar, resize it, or hide sections from the header's context menu.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `opencodeTokenUsage.showInClaudeSidebar` | `true` | Show the view in Claude Code's side bar. |
| `opencodeTokenUsage.showInCodexSidebar` | `false` | Show the view in the Codex side bar. |
| `opencodeTokenUsage.showClassicDashboard` | `false` | Show the classic tree dashboard. |
| `opencodeTokenUsage.usageView.showSessions` | `true` | Show the session list. |
| `opencodeTokenUsage.usageView.showLimits` | `true` | Show rate limits in the footer. |
| `opencodeTokenUsage.usageView.showSessionCard` | `false` | Show the latest session's tokens in the footer. |
| `opencodeTokenUsage.usageView.showBilling` | `false` | Add a Billing section. |
| `opencodeTokenUsage.usageView.showTokens` | `false` | Add a Tokens section. |
| `opencodeTokenUsage.usageView.showEstimated7h` | `false` | Add an Estimated 7h section (also needs `showEstimated7h`). |
| `opencodeTokenUsage.usageView.showDiagnostics` | `false` | Add a Diagnostics section when something fails. |
| `opencodeTokenUsage.historyWindow` | `24h` | History window: `1h`, `7h`, `24h`, `7d` or `30d`. |
| `opencodeTokenUsage.refreshIntervalSeconds` | `45` | Refresh interval, 10–300 seconds. |

File locations for OpenCode, Codex and Claude Code can be changed in settings. Windows paths work under WSL.

## Data sources and privacy

| Data | Source |
| --- | --- |
| Sessions, tokens, cost | OpenCode's local database |
| Anthropic limits | OpenCode's sign-in, or Claude Code's as a fallback |
| OpenAI limits | OpenCode's sign-in, or the Codex CLI's |
| Gemini | The `opencode-gemini-auth` plugin or the `gemini` CLI, if installed |

The extension only contacts Anthropic, OpenAI and Google to read your own limits, using sign-ins already on your computer. There is no telemetry and no third-party server.

## License

[MIT](LICENSE.txt). Not affiliated with Anthropic, OpenAI or OpenCode. OpenCode is a trademark of Anomaly.
