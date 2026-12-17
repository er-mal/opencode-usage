# LIB GUIDE

## OVERVIEW
Core runtime logic lives here: history loading, provider auth, cache coordination, billing selection, install helpers, and formatting utilities.

## WHERE TO LOOK
| Task | Location | Notes |
|------|----------|-------|
| Refresh orchestration | `src/lib/dashboardService.js` | snapshot shape, watchers, config, polling |
| Live usage orchestration | `src/lib/liveUsage.js` | small hub: runs Anthropic, OpenAI, Gemini in order; re-exports normalizers |
| Provider logins and token refresh | `src/lib/anthropicAuth.js`, `src/lib/openaiAuth.js`, `src/lib/geminiAuth.js` | read/refresh auth files; one in-flight refresh per provider |
| Provider usage fetch and normalizing | `src/lib/anthropicUsage.js`, `src/lib/openaiUsage.js`, `src/lib/geminiUsage.js` | shared-cache/lease flow, backoff, Gemini CLI fallback |
| Shared lease/cache logic | `src/lib/sharedCache.js` | file-backed dedupe across extension instances |
| Generic auth/fetch retry flow | `src/lib/authenticatedUsageRunner.js` | provider-agnostic retry wrapper |
| SQL history access | `src/lib/historyRepository.js` | `sqlite3` first, Python fallback second |
| History aggregation | `src/lib/history.js` | provider normalization, window summaries |
| UI-facing provider selection | `src/lib/providerSummary.js` | live/billing/local fallback policy |
| Provider metadata and source labels | `src/lib/providerCatalog.js`, `src/lib/providerPolicies.js` | display order, labels, source wording |
| Plugin install helper | `src/lib/pluginInstall.js` | copies tracker asset into OpenCode plugin dir |

## CONVENTIONS
- Keep modules small and single-purpose; `liveUsage.js` only wires the provider modules together.
- Write login files only through `json.writeJson` (atomic, keeps permissions).
- Export plain functions or one focused class; avoid deep inheritance or framework-style registries.
- Prefer dependency injection hooks already present in tests (`dependencies`, mocked `execFileAsync`, mocked `fs`).
- Preserve CommonJS exports and current file naming (`camelCase.js`).
- Treat diagnostics as product strings; changing wording can break tests and user-facing expectations.

## ANTI-PATTERNS
- Do not add a dynamic provider plugin system; provider catalog and policies are intentionally static.
- Do not skip shared-cache writes or lease release paths around provider fetches.
- Do not drop the `sqlite3` -> Python fallback chain unless tests and README change with it.
- Do not fold `5h`, selected window, and `30d` history into one query result; downstream UI depends on separate snapshots.
- Do not make Gemini look authoritative when only API key or plugin detection is present; `estimateOnly` matters.
- Do not silence fetch/auth errors; diagnostics are how the UI explains failures.

## NOTES
- Engine behaviour is pinned by `test/engine.test.js`; run it before and after any provider change.
- Cache files and lease directories sit beside auth files, not inside the workspace.
- `historyRepository` subtracts cached token reads from totals on purpose.
