const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

function findRcedit(cacheRoot) {
  if (!cacheRoot || !fs.existsSync(cacheRoot)) {
    return null;
  }

  const stack = [cacheRoot];
  while (stack.length > 0) {
    const dir = stack.pop();
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      if (entry.isFile() && entry.name.toLowerCase() === "rcedit-x64.exe") {
        return fullPath;
      }
      if (entry.isDirectory()) {
        stack.push(fullPath);
      }
    }
  }

  return null;
}

module.exports = async function afterPackWinIcon(context) {
  if (context.electronPlatformName !== "win32") {
    return;
  }

  const appName = `${context.packager.appInfo.productFilename}.exe`;
  const exePath = path.join(context.appOutDir, appName);
  const iconPath = path.resolve(__dirname, "../resources/icon.ico");
  const cacheRoot = process.env.ELECTRON_BUILDER_CACHE
    || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData/Local"), "electron-builder", "Cache");
  const rceditPath = findRcedit(path.join(cacheRoot, "winCodeSign")) || findRcedit(cacheRoot);

  if (!rceditPath) {
    throw new Error(`Unable to find rcedit-x64.exe under ${cacheRoot}`);
  }
  if (!fs.existsSync(exePath)) {
    throw new Error(`Unable to find packaged executable at ${exePath}`);
  }
  if (!fs.existsSync(iconPath)) {
    throw new Error(`Unable to find Windows icon at ${iconPath}`);
  }

  execFileSync(rceditPath, [exePath, "--set-icon", iconPath], { stdio: "inherit" });
};
