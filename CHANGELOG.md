# Changelog

## 2.2.0

- Login files are written safely: a crash or full disk mid-refresh can no longer leave a half-written auth file, and file permissions are kept.
- Every request to Anthropic, OpenAI and Google now gives up after 10 seconds with a clear message, instead of possibly waiting forever.
- The cache shared between editor windows no longer leaves temp files behind when a write fails.
- Internal: the usage engine is split into one module per provider, with tests that pin its behaviour.

## 2.1.8

- New setting `opencodeTokenUsage.showInCodexSidebar` (off by default): show the Usage view in the Codex side bar.
- When OpenCode is not running, the footer says "Limits show while OpenCode is running" instead of "OpenCode server unavailable".
- Side bar icon is now a one-colour version of the pixel U; the view header no longer reads "OpenCode Usage: Usage".

## 2.1.7

- Store page: screenshot of the view under Claude Code's sessions, and a Tips section.

## 2.1.6

- Store page: plain badge image (the Marketplace does not render <picture>), simpler feature list.

## 2.1.5

- Store page: the Works with OpenCode badge now loads in dark mode.

## 2.1.4

- The panel tab is now called OpenCode Usage (was OTU); commands are grouped under OpenCode Usage in the command palette.

## 2.1.3

- Store page: rewritten README and a clearer short description.

## 2.1.2

- Icon: the pixel U now fills like a loading bar, yellow to orange to red (Monokai Pro Filter Octagon colours).
- Click a session in the Usage view to resume it in a VS Code terminal (`opencode --session <id>`, opened in the session's folder). Needs `opencode` on the terminal's PATH.

## 2.1.1

- New icon: a pixel-block U whose cells fill like a meter.

## 2.1.0

Based on upstream 2.0.4.

- Usage webview: sessions list with short ages (`now`, `5m`, `22h`, `1d`) and a muted tokens/cache line per session.
- Usage webview: limits moved into a sticky footer, one row per limit (label, thin bar, percent, `in 3h 58m` style reset time), labels "5-hour limit", "Weekly limit", "Monthly limit".
- Usage webview: current-session card (cost, tokens, elapsed) compact above the limits.
- Usage webview also shown in Claude Code's sidebar; new setting `opencodeTokenUsage.showInClaudeSidebar` (default on).
- Webview fix: style attributes allowed so bars, dots and padding render; the JSON data block is placed before the inline script; attribute-safe escaping of tooltips.
- Usage webview: optional collapsible sections (Billing, Tokens, Estimated 7h, Diagnostics) between the session list and the footer, closed by default, open state kept across refreshes. Controlled by `opencodeTokenUsage.usageView.showBilling`, `.showTokens`, `.showEstimated7h`, `.showDiagnostics` (all default off; Diagnostics only appears when there is a problem message).
- Every part of the Usage view can be switched off: `opencodeTokenUsage.usageView.showSessions`, `.showSessionCard`, `.showLimits` (all default on, so the view looks as before). With the session line and limits both off, the footer is not rendered.
- The classic tree view is hidden by default (`opencodeTokenUsage.showClassicDashboard`); its rows now come from a shared pure module used by both views.
- Cache reads made visible: total including cache, fresh tokens, cache reads; token lines tagged "(excl. cache reads)".
- Loading card shows only before the first successful load; periodic refresh is silent.
- Gemini "API key missing or invalid" diagnostic no longer fires when Gemini is not configured.
- Messages tooltip states only assistant messages with recorded token usage are counted.
- Packaging: missing `media/icon.png` added; package excludes development files; unit tests for the webview (`node --test test/*.test.js`).
