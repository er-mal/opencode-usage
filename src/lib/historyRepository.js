const { execFile } = require("node:child_process");
const fs = require("node:fs/promises");
const { promisify } = require("node:util");
const { summarizeHistoryRows, getWindow } = require("./history");

const execFileAsync = promisify(execFile);
const SQLITE_COMMAND_CANDIDATES = ["sqlite3", "/usr/bin/sqlite3", "/bin/sqlite3"];
const PYTHON_COMMAND_CANDIDATES = ["python3", "/usr/bin/python3", "python"];
const PYTHON_SQLITE_SCRIPT = [
  "import sqlite3, sys",
  "connection = sqlite3.connect(sys.argv[1])",
  "cursor = connection.execute(sys.argv[2])",
  "for row in cursor:",
  "    print('|'.join('' if value is None else str(value) for value in row))",
  "connection.close()",
].join("\n");

// Patched for OpenCode V2 schema: table `message` -> `session_message`,
// top-level `$.providerID` -> `$.model.providerID`, and `$.tokens.total` no
// longer exists (computed from input/output/reasoning/cache; cache reads are
// excluded to match the V1 "total minus cache.read" semantics).
function buildHistoryQuery(startAt) {
  return `
    SELECT
      COALESCE(json_extract(data, '$.model.providerID'), 'unknown') AS provider,
      COUNT(*) AS messageCount,
      SUM(
        COALESCE(json_extract(data, '$.tokens.input'), 0) +
        COALESCE(json_extract(data, '$.tokens.output'), 0) +
        COALESCE(json_extract(data, '$.tokens.reasoning'), 0) +
        COALESCE(json_extract(data, '$.tokens.cache.write'), 0)
      ) AS totalTokens,
      SUM(COALESCE(json_extract(data, '$.tokens.input'), 0)) AS inputTokens,
      SUM(COALESCE(json_extract(data, '$.tokens.output'), 0)) AS outputTokens,
      SUM(COALESCE(json_extract(data, '$.tokens.reasoning'), 0)) AS reasoningTokens,
      SUM(COALESCE(json_extract(data, '$.tokens.cache.read'), 0)) AS cacheReadTokens,
      SUM(COALESCE(json_extract(data, '$.cost'), 0)) AS totalCost,
      MAX(COALESCE(json_extract(data, '$.time.completed'), json_extract(data, '$.time.created'))) AS lastAt
    FROM session_message
    WHERE type = 'assistant'
      AND json_extract(data, '$.tokens.input') IS NOT NULL
      AND COALESCE(json_extract(data, '$.time.completed'), json_extract(data, '$.time.created')) >= ${Math.floor(startAt)}
    GROUP BY provider
    ORDER BY totalTokens DESC;
  `;
}

function parseRows(stdout) {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [provider, messageCount, totalTokens, inputTokens, outputTokens, reasoningTokens, cacheReadTokens, totalCost, lastAt] = line.split("|");
      return {
        provider,
        messageCount,
        totalTokens,
        inputTokens,
        outputTokens,
        reasoningTokens,
        cacheReadTokens,
        totalCost,
        lastAt,
      };
    });
}

async function loadHistory(databasePath, windowKey, now = Date.now(), dependencies = {}) {
  const window = getWindow(windowKey);
  const sql = buildHistoryQuery(now - window.ms);
  const { stdout } = await executeHistoryQuery(databasePath, sql, dependencies);
  return summarizeHistoryRows(parseRows(stdout), window.key, now);
}

// OpenCode V2 keeps per-session aggregates (tokens, cost, timestamps) in
// `session_v2`, so the Sessions list needs no message-table join. `title` and
// `directory` are sanitized because the CLI/python transport splits on `|`.
function buildSessionsQuery(limit = 40) {
  return `
    SELECT
      id,
      REPLACE(COALESCE(NULLIF(TRIM(title), ''), slug), '|', '/') AS title,
      REPLACE(directory, '|', '/') AS directory,
      time_updated,
      COALESCE(cost, 0) AS cost,
      COALESCE(tokens_input, 0) + COALESCE(tokens_output, 0) + COALESCE(tokens_reasoning, 0) + COALESCE(tokens_cache_write, 0) AS totalTokens,
      COALESCE(tokens_cache_read, 0) AS cacheReadTokens,
      time_created,
      COALESCE(summary_additions, 0) AS summaryAdditions,
      COALESCE(summary_deletions, 0) AS summaryDeletions
    FROM session_v2
    ORDER BY time_updated DESC
    LIMIT ${Math.max(1, Math.min(200, Math.floor(limit) || 40))};
  `;
}

function parseSessionRows(stdout) {
  return stdout
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const [id, title, directory, timeUpdated, cost, totalTokens, cacheReadTokens, timeCreated, summaryAdditions, summaryDeletions] = line.split("|");
      return {
        id,
        title,
        directory,
        timeUpdated: Number(timeUpdated) || 0,
        cost: Number(cost) || 0,
        totalTokens: Number(totalTokens) || 0,
        cacheReadTokens: Number(cacheReadTokens) || 0,
        timeCreated: Number(timeCreated) || 0,
        summaryAdditions: Number(summaryAdditions) || 0,
        summaryDeletions: Number(summaryDeletions) || 0,
      };
    })
    .filter((session) => session.id);
}

async function loadSessions(databasePath, limit = 40, dependencies = {}) {
  const sql = buildSessionsQuery(limit);
  const { stdout } = await executeHistoryQuery(databasePath, sql, dependencies);
  return parseSessionRows(stdout);
}

async function executeHistoryQuery(databasePath, sql, dependencies = {}) {
  const exec = dependencies.execFileAsync || execFileAsync;
  const fsApi = dependencies.fs || fs;

  await fsApi.access(databasePath);

  for (const command of SQLITE_COMMAND_CANDIDATES) {
    try {
      return await exec(command, ["-separator", "|", databasePath, sql]);
    } catch (error) {
      if (!isMissingCommandError(error)) throw error;
    }
  }

  for (const command of PYTHON_COMMAND_CANDIDATES) {
    try {
      return await exec(command, ["-c", PYTHON_SQLITE_SCRIPT, databasePath, sql]);
    } catch (error) {
      if (!isMissingCommandError(error)) throw error;
    }
  }

  throw new Error("sqlite3 not found; install sqlite3 or python3 with sqlite support");
}

function isMissingCommandError(error) {
  return Boolean(error && error.code === "ENOENT");
}

module.exports = {
  buildHistoryQuery,
  buildSessionsQuery,
  executeHistoryQuery,
  parseRows,
  parseSessionRows,
  loadHistory,
  loadSessions,
};
