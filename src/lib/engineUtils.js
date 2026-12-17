const { HTTP_TIMEOUT_MS } = require("../constants");



function isTokenExpired(expiresMs) {
  if (!expiresMs) return false;
  return Date.now() >= expiresMs;
}

function getErrorMessage(error) {
  if (error instanceof Error) return error.message;
  return String(error ?? "Unknown error");
}

// Every provider request gets a time limit, so one hung connection cannot
// stall the refresh loop (and the shared lease) indefinitely.
const httpConfig = { timeoutMs: HTTP_TIMEOUT_MS };

async function fetchWithTimeout(url, options = {}) {
  const timeoutMs = httpConfig.timeoutMs;
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  } catch (error) {
    if (error?.name === "TimeoutError" || error?.name === "AbortError") {
      throw new Error(`request timed out after ${timeoutMs / 1000}s`);
    }
    throw error;
  }
}

module.exports = {
  httpConfig,
  fetchWithTimeout,
  isTokenExpired,
  getErrorMessage,
};
