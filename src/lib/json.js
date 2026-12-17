const fs = require("node:fs/promises");
const path = require("node:path");

async function readJson(filePath) {
  try {
    const raw = await fs.readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// Writes to a temp file next to the target, then renames it into place, so an
// interrupted write can never leave a half-written login file behind. Keeps the
// existing file's permissions; new files are private (0600).
async function writeJson(filePath, value, fsApi = fs) {
  const tempPath = path.join(
    path.dirname(filePath),
    `.${path.basename(filePath)}.${process.pid}.${Date.now()}.tmp`,
  );
  let mode = 0o600;
  try {
    mode = (await fsApi.stat(filePath)).mode & 0o777;
  } catch {
    // New file: keep it private.
  }
  try {
    await fsApi.writeFile(tempPath, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode });
    await fsApi.chmod(tempPath, mode);
    await fsApi.rename(tempPath, filePath);
  } catch (error) {
    await fsApi.unlink(tempPath).catch(() => {});
    throw error;
  }
}

module.exports = {
  readJson,
  writeJson,
};
