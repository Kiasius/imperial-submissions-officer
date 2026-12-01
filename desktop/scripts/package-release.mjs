import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

const repoRoot = path.resolve(import.meta.dirname, "../..");
const pkg = JSON.parse(readFileSync(path.join(repoRoot, "package.json"), "utf8"));
const version = String(pkg.version ?? "").trim();

if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(version)) {
  throw new Error(`Invalid package.json version: ${version}`);
}
if (process.platform !== "darwin") {
  throw new Error("macOS release packaging requires macOS (darwin).");
}

const arch = process.arch; // arm64 or x64
const productName = pkg.build?.productName || "Imperial Submissions Officer";
const appBundleName = `${productName}.app`;
const archiveName = `Imperial-Submissions-Officer-v${version}-mac-${arch}.zip`;
const outDir = path.join(repoRoot, "release", "dist");

// Owner-specific leak patterns (for example, hostnames that occur only in the
// owner's private records) live in an untracked local file so this public
// script does not reveal them. One case-insensitive regular expression per
// line; blank lines and lines starting with # are ignored. Parsed before the
// staging directory is created so an invalid expression fails immediately.
const localAuditPatternsFile = "release-audit-patterns.local.txt";
const localAuditPatternsPath = path.join(repoRoot, localAuditPatternsFile);
const localAuditPatterns = existsSync(localAuditPatternsPath)
  ? readFileSync(localAuditPatternsPath, "utf8").split("\n").map((line) => line.trim())
    .filter((line) => line && !line.startsWith("#")).map((line) => new RegExp(line, "i"))
  : [];
console.log(localAuditPatterns.length > 0
  ? `[release] Loaded ${localAuditPatterns.length} local audit pattern(s) from ${localAuditPatternsFile}`
  : `[release] ${localAuditPatternsFile} not found; auditing generic leak patterns only.`);

const stagingRoot = mkdtempSync(path.join(os.tmpdir(), "iso-release-"));
const stageRepo = path.join(stagingRoot, "src");
const stageBundle = path.join(stagingRoot, "bundle");

const copyEntries = [
  "app",
  "build",
  "db",
  "desktop",
  "drizzle",
  "examples",
  "lib",
  "public",
  "worker",
  "LICENSE",
  "NOTICE",
  "USER_GUIDE.md",
  "README.md",
  "README_CN.md",
  "SECURITY.md",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  "next-env.d.ts",
  "cloudflare-env.d.ts",
  "postcss.config.mjs",
];

function run(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { stdio: "inherit", ...opts });
}

function runCapture(cmd, args, opts = {}) {
  return execFileSync(cmd, args, { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, ...opts });
}

function plistBuddy(plistPath, command, allowFailure = false) {
  try {
    execFileSync("/usr/libexec/PlistBuddy", ["-c", command, plistPath], { stdio: "pipe" });
  } catch (error) {
    if (!allowFailure) throw error;
  }
}

function findCachedElectronZip(electronVersion, targetArch) {
  const expectedName = `electron-v${electronVersion}-darwin-${targetArch}.zip`;
  const roots = [
    process.env.ELECTRON_CACHE,
    process.env.electron_config_cache,
    path.join(os.homedir(), "Library", "Caches", "electron"),
  ].filter(Boolean);
  for (const root of roots) {
    if (!existsSync(root)) continue;
    const direct = path.join(root, expectedName);
    if (existsSync(direct)) return direct;
    for (const entry of readdirSync(root, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const nested = path.join(root, entry.name, expectedName);
      if (existsSync(nested)) return nested;
    }
  }
  return null;
}

function findFilesBySuffix(rootDir, suffix) {
  const results = [];
  if (!existsSync(rootDir)) return results;
  for (const entry of readdirSync(rootDir, { withFileTypes: true })) {
    const fullPath = path.join(rootDir, entry.name);
    if (entry.isDirectory()) {
      results.push(...findFilesBySuffix(fullPath, suffix));
    } else if (entry.isFile() && entry.name.endsWith(suffix)) {
      results.push(fullPath);
    }
  }
  return results;
}

function buildThirdPartyLicensesText(stageRoot) {
  const sections = [
    "THIRD-PARTY OPEN-SOURCE LICENSES",
    "================================",
    "",
    "Imperial Submissions Officer bundles the following open-source runtime components.",
    "Electron's MIT license is provided in LICENSE.electron.txt, and Chromium's complete",
    "third-party notices are provided in LICENSES.chromium.html in this same directory.",
    "",
  ];
  const entries = [
    {
      name: "drizzle-orm",
      licenseName: "Apache License 2.0",
      pkgJson: path.join(stageRoot, "node_modules", "drizzle-orm", "package.json"),
      licenseFile: path.join(stageRoot, "build", "APACHE-2.0.txt"),
    },
    {
      name: "react",
      licenseName: "MIT License",
      pkgJson: path.join(stageRoot, "node_modules", "react", "package.json"),
      licenseFile: path.join(stageRoot, "node_modules", "react", "LICENSE"),
    },
    {
      name: "react-dom",
      licenseName: "MIT License",
      pkgJson: path.join(stageRoot, "node_modules", "react-dom", "package.json"),
      licenseFile: path.join(stageRoot, "node_modules", "react-dom", "LICENSE"),
    },
    {
      name: "scheduler",
      licenseName: "MIT License",
      pkgJson: path.join(stageRoot, "node_modules", "scheduler", "package.json"),
      licenseFile: path.join(stageRoot, "node_modules", "scheduler", "LICENSE"),
    },
    {
      name: "better-sqlite3",
      licenseName: "MIT License",
      pkgJson: path.join(stageRoot, "node_modules", "better-sqlite3", "package.json"),
      licenseFile: path.join(stageRoot, "node_modules", "better-sqlite3", "LICENSE"),
    },
    {
      name: "node-addon-api",
      licenseName: "MIT License",
      pkgJson: path.join(stageRoot, "node_modules", "node-addon-api", "package.json"),
      licenseFile: path.join(stageRoot, "node_modules", "node-addon-api", "LICENSE.md"),
    },
  ];
  for (const entry of entries) {
    const meta = existsSync(entry.pkgJson) ? JSON.parse(readFileSync(entry.pkgJson, "utf8")) : {};
    if (!existsSync(entry.licenseFile)) {
      throw new Error(`Missing required upstream license file for ${entry.name}: ${entry.licenseFile}`);
    }
    const body = readFileSync(entry.licenseFile, "utf8").trim();
    sections.push("--------------------------------------------------------------------------------");
    sections.push(`${entry.name} ${meta.version ? `v${meta.version}` : ""} (${entry.licenseName})`);
    if (meta.homepage) sections.push(`Homepage: ${meta.homepage}`);
    sections.push("--------------------------------------------------------------------------------");
    sections.push("");
    sections.push(body);
    sections.push("");
  }
  return `${sections.join("\n")}\n`;
}

try {
  console.log(`[release] Staging v${version} (${arch}) in ${stagingRoot}`);
  mkdirSync(stageRepo, { recursive: true });
  for (const entry of copyEntries) {
    const src = path.join(repoRoot, entry);
    if (!existsSync(src)) continue;
    cpSync(src, path.join(stageRepo, entry), { recursive: true });
  }
  // APFS clone node_modules into the isolated staging directory so build tools
  // resolve only /tmp paths and never touch the workspace directory.
  // electron-builder reinstalls native dependencies inside this copy. -H
  // follows node_modules itself when it is a symlink (a git worktree linked to
  // the main checkout's dependencies), so the reinstall cannot write through
  // the link; symlinks inside the tree, such as node_modules/.bin, stay links.
  run("cp", ["-RHc", path.join(repoRoot, "node_modules"), path.join(stageRepo, "node_modules")]);

  const buildEnv = {
    ...process.env,
    RELEASE_BUILD: "1",
    NODE_ENV: "production",
    CSC_IDENTITY_AUTO_DISCOVERY: "false",
  };

  console.log("[release] Building renderer and main bundle (sourcemaps disabled)...");
  run("npm", ["run", "desktop:build"], { cwd: stageRepo, env: buildEnv });

  console.log("[release] Packaging macOS .app with electron-builder...");
  const builderBin = path.join(stageRepo, "node_modules", ".bin", "electron-builder");
  run(builderBin, ["--mac", "dir"], { cwd: stageRepo, env: buildEnv });

  // electron-builder outputs Apple Silicon builds under release/mac-arm64 and
  // Intel x64 builds under release/mac (or release/mac-x64 depending on target).
  const candidateReleaseDirs = [
    path.join(stageRepo, "release", `mac-${arch}`),
    path.join(stageRepo, "release", "mac"),
  ];
  const macReleaseDir = candidateReleaseDirs.find((dir) => existsSync(path.join(dir, appBundleName)));
  if (!macReleaseDir) {
    throw new Error(`Expected app bundle ${appBundleName} not found in ${candidateReleaseDirs.join(" or ")}`);
  }
  const builtApp = path.join(macReleaseDir, appBundleName);

  // Harden Info.plist before signing: remove unused hardware permission prompts
  // inherited from Electron defaults and enforce strict ATS settings.
  const infoPlistPath = path.join(builtApp, "Contents", "Info.plist");
  for (const unusedKey of [
    "NSCameraUsageDescription",
    "NSMicrophoneUsageDescription",
    "NSAudioCaptureUsageDescription",
    "NSBluetoothAlwaysUsageDescription",
    "NSBluetoothPeripheralUsageDescription",
  ]) {
    plistBuddy(infoPlistPath, `Delete :${unusedKey}`, true);
  }
  plistBuddy(infoPlistPath, "Delete :NSAppTransportSecurity", true);
  plistBuddy(infoPlistPath, "Add :NSAppTransportSecurity dict");
  plistBuddy(infoPlistPath, "Add :NSAppTransportSecurity:NSAllowsArbitraryLoads bool false");
  plistBuddy(infoPlistPath, "Add :NSAppTransportSecurity:NSAllowsLocalNetworking bool false");

  // Bundle complete upstream open-source notices inside .app/Contents/Resources/third-party-licenses/
  const resourcesDir = path.join(builtApp, "Contents", "Resources");
  const appThirdPartyDir = path.join(resourcesDir, "third-party-licenses");
  mkdirSync(appThirdPartyDir, { recursive: true });

  const electronPkg = JSON.parse(readFileSync(path.join(stageRepo, "node_modules", "electron", "package.json"), "utf8"));
  const electronZip = findCachedElectronZip(electronPkg.version, arch);

  const electronLicenseSrc = existsSync(path.join(macReleaseDir, "LICENSE.electron.txt"))
    ? path.join(macReleaseDir, "LICENSE.electron.txt")
    : path.join(stageRepo, "node_modules", "electron", "LICENSE");
  if (!existsSync(electronLicenseSrc)) {
    throw new Error(`Missing Electron license file: ${electronLicenseSrc}`);
  }
  cpSync(electronLicenseSrc, path.join(appThirdPartyDir, "LICENSE.electron.txt"));

  const chromiumLicensesDest = path.join(appThirdPartyDir, "LICENSES.chromium.html");
  if (existsSync(path.join(macReleaseDir, "LICENSES.chromium.html"))) {
    cpSync(path.join(macReleaseDir, "LICENSES.chromium.html"), chromiumLicensesDest);
  } else if (electronZip) {
    const html = runCapture("unzip", ["-p", electronZip, "LICENSES.chromium.html"]);
    if (!html || html.length < 1024) {
      throw new Error(`Extracted LICENSES.chromium.html from ${electronZip} is unexpectedly empty.`);
    }
    writeFileSync(chromiumLicensesDest, html, "utf8");
  } else {
    throw new Error(`Missing Chromium license notice file: unable to locate LICENSES.chromium.html or cached Electron v${electronPkg.version} zip.`);
  }
  writeFileSync(path.join(appThirdPartyDir, "THIRD_PARTY_LICENSES.txt"), buildThirdPartyLicensesText(stageRepo), "utf8");

  console.log("[release] Stripping extended attributes and applying ad-hoc signature...");
  run("xattr", ["-cr", builtApp]);
  run("codesign", ["--force", "--deep", "--sign", "-", builtApp]);
  run("codesign", ["--verify", "--deep", "--strict", "--verbose=2", builtApp]);

  // Forensic audit before archiving
  console.log("[release] Running 4-point forensic audit on staged .app...");
  const leakPatterns = [
    /\/Users\/[A-Za-z0-9_.-]+\//i,
    /partid=\d{5,}/i,
    /submission-details\/[0-9a-f]{8}-[0-9a-f]{4}-/i,
    ...localAuditPatterns,
  ];
  const assertNoLeaks = (label, text) => {
    for (const pattern of leakPatterns) {
      const match = text.match(pattern);
      if (match) {
        throw new Error(`Forensic audit FAILED (${label}): found prohibited pattern ${pattern} (${match[0]})`);
      }
    }
  };

  for (const requiredLegal of [
    "LICENSE",
    "NOTICE",
    "ASSETS_LICENSE.md",
    path.join("third-party-licenses", "LICENSE.electron.txt"),
    path.join("third-party-licenses", "LICENSES.chromium.html"),
    path.join("third-party-licenses", "THIRD_PARTY_LICENSES.txt"),
  ]) {
    if (!existsSync(path.join(resourcesDir, requiredLegal))) {
      throw new Error(`Missing required legal file in .app/Contents/Resources/: ${requiredLegal}`);
    }
  }

  const infoPlist = readFileSync(infoPlistPath, "utf8");
  assertNoLeaks("Info.plist", infoPlist);
  if (!infoPlist.includes(`<string>${version}</string>`)) {
    throw new Error(`Info.plist does not contain expected version ${version}`);
  }
  if (/NSCameraUsageDescription|NSMicrophoneUsageDescription|NSAudioCaptureUsageDescription|NSBluetooth/i.test(infoPlist)) {
    throw new Error("Info.plist still contains unused hardware permission usage descriptions.");
  }
  if (/<key>NSAllowsArbitraryLoads<\/key>\s*<true\/>/i.test(infoPlist)) {
    throw new Error("Info.plist still permits arbitrary insecure loads.");
  }

  const asarPath = path.join(resourcesDir, "app.asar");
  const asarStrings = runCapture("strings", [asarPath]);
  assertNoLeaks("app.asar strings", asarStrings);

  const unpackedDir = path.join(resourcesDir, "app.asar.unpacked");
  const nativeAddons = findFilesBySuffix(unpackedDir, ".node");
  if (nativeAddons.length === 0) {
    throw new Error(`Forensic audit FAILED: no native .node binaries found under ${unpackedDir}`);
  }
  console.log(`[release] Auditing ${nativeAddons.length} unpacked native .node binary(ies)...`);
  for (const addonPath of nativeAddons) {
    const relLabel = path.relative(unpackedDir, addonPath);
    const nmOut = runCapture("nm", ["-pa", addonPath]);
    assertNoLeaks(`${relLabel} nm -pa`, nmOut);
    const otoolOut = runCapture("otool", ["-l", addonPath]);
    assertNoLeaks(`${relLabel} otool -l`, otoolOut);
    const binStrings = runCapture("strings", [addonPath]);
    assertNoLeaks(`${relLabel} strings`, binStrings);
  }

  // Assemble clean zip staging directory with top-level legal & third-party license files alongside .app
  mkdirSync(stageBundle, { recursive: true });
  run("cp", ["-Rc", builtApp, path.join(stageBundle, appBundleName)]);
  cpSync(path.join(repoRoot, "LICENSE"), path.join(stageBundle, "LICENSE"));
  cpSync(path.join(repoRoot, "NOTICE"), path.join(stageBundle, "NOTICE"));
  cpSync(path.join(repoRoot, "desktop", "assets", "ASSETS_LICENSE.md"), path.join(stageBundle, "ASSETS_LICENSE.md"));
  cpSync(appThirdPartyDir, path.join(stageBundle, "third-party-licenses"), { recursive: true });
  run("xattr", ["-cr", stageBundle]);

  mkdirSync(outDir, { recursive: true });
  const archivePath = path.join(outDir, archiveName);
  rmSync(archivePath, { force: true });
  console.log(`[release] Creating clean archive ${archiveName}...`);
  run("zip", ["-qryX", archivePath, appBundleName, "LICENSE", "NOTICE", "ASSETS_LICENSE.md", "third-party-licenses"], { cwd: stageBundle });

  // Verify zip contains zero __MACOSX entries
  const zipListing = runCapture("unzip", ["-l", archivePath]);
  if (zipListing.includes("__MACOSX") || zipListing.includes(".DS_Store")) {
    throw new Error("Forensic audit FAILED: release archive contains __MACOSX or .DS_Store artifacts.");
  }

  const sha256 = createHash("sha256").update(readFileSync(archivePath)).digest("hex");
  const checksumPath = path.join(outDir, "SHA256SUMS.txt");
  writeFileSync(checksumPath, `${sha256}  ${archiveName}\n`, "utf8");

  console.log("[release] SUCCESS");
  console.log(`  Archive:  ${archivePath}`);
  console.log(`  SHA-256:  ${sha256}`);
  console.log(`  Checksum: ${checksumPath}`);
} finally {
  rmSync(stagingRoot, { recursive: true, force: true });
}
