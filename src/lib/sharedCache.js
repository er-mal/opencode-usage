// File-backed cache and lease shared by every editor window, so several
// windows make one provider request between them instead of one each.
const fs = require("node:fs/promises");
const path = require("node:path");

const ANTHROPIC_CACHE_FILE = "claude-live-usage.json";
const ANTHROPIC_LEASE_DIR = "claude-live-usage.lock";
const OPENAI_CACHE_FILE = "codex-live-usage.json";
const OPENAI_LEASE_DIR = "codex-live-usage.lock";
const SHARED_LEASE_META_FILE = "owner.json";
const SHARED_LEASE_TTL_MS = 60_000;
const SHARED_FOLLOWER_WAIT_MS = 1_500;
const SHARED_FOLLOWER_POLL_MS = 150;

function getSharedPaths(openCodeAuthPath, cacheFile, leaseDir) {
  const directory = path.dirname(openCodeAuthPath);
  return {
    directory,
    cachePath: path.join(directory, cacheFile),
    leasePath: path.join(directory, leaseDir),
    leaseMetaPath: path.join(directory, leaseDir, SHARED_LEASE_META_FILE),
  };
}

function getAnthropicSharedPaths(openCodeAuthPath) {
  return getSharedPaths(openCodeAuthPath, ANTHROPIC_CACHE_FILE, ANTHROPIC_LEASE_DIR);
}

function getOpenAISharedPaths(openCodeAuthPath) {
  return getSharedPaths(openCodeAuthPath, OPENAI_CACHE_FILE, OPENAI_LEASE_DIR);
}

async function readSharedCache(sharedPaths, dependencies = {}) {
  const fsApi = dependencies.fs || fs;

  try {
    const raw = await fsApi.readFile(sharedPaths.cachePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function writeSharedCache(sharedPaths, value, dependencies = {}) {
  const fsApi = dependencies.fs || fs;
  const tempPath = `${sharedPaths.cachePath}.${process.pid}.${Date.now()}.tmp`;

  await fsApi.mkdir(sharedPaths.directory, { recursive: true });
  try {
    await fsApi.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, "utf8");
    await fsApi.rename(tempPath, sharedPaths.cachePath);
  } catch (error) {
    await fsApi.unlink(tempPath).catch(() => {});
    throw error;
  }
}

async function readSharedLease(sharedPaths, dependencies = {}) {
  const fsApi = dependencies.fs || fs;

  try {
    const raw = await fsApi.readFile(sharedPaths.leaseMetaPath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isSharedLeaseExpired(lease, now = Date.now()) {
  return !lease || !Number.isFinite(lease.expiresAt) || lease.expiresAt <= now;
}

async function acquireSharedLease(sharedPaths, holderId, now = Date.now(), dependencies = {}) {
  const fsApi = dependencies.fs || fs;
  await fsApi.mkdir(sharedPaths.directory, { recursive: true });

  try {
    await fsApi.mkdir(sharedPaths.leasePath);
  } catch (error) {
    if (error?.code !== "EEXIST") {
      throw error;
    }

    const currentLease = await readSharedLease(sharedPaths, dependencies);
    if (!currentLease || isSharedLeaseExpired(currentLease, now)) {
      await fsApi.rm(sharedPaths.leasePath, { recursive: true, force: true });
      await fsApi.mkdir(sharedPaths.leasePath);
    } else {
      return false;
    }
  }

  await fsApi.writeFile(sharedPaths.leaseMetaPath, `${JSON.stringify({ holderId, expiresAt: now + SHARED_LEASE_TTL_MS }, null, 2)}\n`, "utf8");
  return true;
}

async function releaseSharedLease(sharedPaths, holderId, dependencies = {}) {
  const fsApi = dependencies.fs || fs;
  const currentLease = await readSharedLease(sharedPaths, dependencies);
  if (currentLease && currentLease.holderId !== holderId) {
    return;
  }

  await fsApi.rm(sharedPaths.leasePath, { recursive: true, force: true });
}

async function waitForSharedCache(sharedPaths, minimumRefreshedAt, dependencies = {}) {
  const sleep = dependencies.sleep || defaultSleep;
  const deadline = Date.now() + SHARED_FOLLOWER_WAIT_MS;

  while (Date.now() < deadline) {
    const cache = await readSharedCache(sharedPaths, dependencies);
    if (cache && Number(cache.refreshedAt) >= minimumRefreshedAt) {
      return cache;
    }
    await sleep(SHARED_FOLLOWER_POLL_MS);
  }

  return readSharedCache(sharedPaths, dependencies);
}

function isSharedCacheFresh(cache, intervalSeconds, now = Date.now()) {
  if (!cache || !Number.isFinite(cache.refreshedAt)) return false;
  const freshnessMs = Math.max(10, Number(intervalSeconds) || 45) * 1000;
  return now - cache.refreshedAt <= freshnessMs;
}

function defaultSleep(waitMs) {
  return new Promise((resolve) => setTimeout(resolve, waitMs));
}

module.exports = {
  writeSharedCache,
  waitForSharedCache,
  releaseSharedLease,
  readSharedCache,
  isSharedCacheFresh,
  acquireSharedLease,
  ANTHROPIC_CACHE_FILE,
  ANTHROPIC_LEASE_DIR,
  OPENAI_CACHE_FILE,
  OPENAI_LEASE_DIR,
  SHARED_FOLLOWER_POLL_MS,
  SHARED_FOLLOWER_WAIT_MS,
  SHARED_LEASE_TTL_MS,
  getAnthropicSharedPaths,
  getOpenAISharedPaths,
};
