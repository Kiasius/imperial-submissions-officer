import { app, BrowserWindow, dialog, ipcMain, Menu, protocol, screen, session, shell } from "electron";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { env } from "cloudflare:workers";
import { ensureRuntimeSchema, exportData, getDashboard, importData, resolveOwner, seedTestEditionSample, type Owner } from "../../lib/server/store";
import { POST as runWebAction } from "../../app/api/actions/route";
import { APP_NAME, COPYRIGHT_NOTICE, EVALUATION_NOTICE } from "../../lib/branding";
import { configureJournalReviewTimes, type JournalReviewTimeEntry } from "../../lib/journal-review-times";
import { AccountRepository } from "./account-repository";
import { BrowserSessionManager } from "./browser-session-manager";
import { ConnectorManager } from "./connector-manager";
import { assertSupportedDesktopSchemaVersion, ensureDesktopSchema } from "./desktop-schema";
import { LocalD1Database } from "./local-database";
import { loadOrCreateCredentialKey, type CredentialKeyResult } from "./secure-storage";
import { repairVerifiedJournalMetadata } from "./verified-journal-metadata";
import { desktopEditionIdentity } from "./edition";
import { isTrustedRendererUrl } from "./renderer-origin";
import { maintainPartitionStorage, pruneSyncLogs } from "./storage-maintenance";
import type { CreateDesktopAccountInput, UpdateDesktopAccountInput } from "../shared/types";

protocol.registerSchemesAsPrivileged([{
  scheme: "submission-manager",
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: false },
}]);

let mainWindow: BrowserWindow | null = null;
let guideWindow: BrowserWindow | null = null;
let database: LocalD1Database | null = null;
let owner: Owner | null = null;
let connectorManager: ConnectorManager | null = null;
let activeDataDirectory = "";
let journalMetadataDirty = false;

// Keep the legacy Electron name for Keychain, browser profiles, and database
// paths; the installed bundle and visible branding use the new name.
const editionIdentity = desktopEditionIdentity(app.isPackaged, process.execPath);
const productName = editionIdentity.productName;
const isTestEdition = editionIdentity.includesGuidedSample;
const displayName = isTestEdition ? `${APP_NAME} Test Edition` : APP_NAME;
process.env.SUBMISSION_MANAGER_EDITION = editionIdentity.edition;
app.setName(productName);
app.setAboutPanelOptions({
  applicationName: displayName,
  applicationVersion: app.getVersion(),
  copyright: `${COPYRIGHT_NOTICE}\n${EVALUATION_NOTICE}`,
});
app.enableSandbox();
process.umask(0o077);

app.whenReady().then(async () => {
  try {
    if (process.platform === "darwin") {
      Menu.setApplicationMenu(Menu.buildFromTemplate([
        { label: displayName, submenu: [
          { role: "about", label: `About ${displayName}` },
          { type: "separator" },
          { role: "services" },
          { type: "separator" },
          { role: "hide", label: `Hide ${displayName}` },
          { role: "hideOthers" },
          { role: "unhide" },
          { type: "separator" },
          { role: "quit", label: `Quit ${displayName}` },
        ] },
        { label: "File", submenu: [{ role: "close" }] },
        { role: "editMenu" },
        { role: "viewMenu" },
        { role: "windowMenu" },
      ]));
    }
    session.defaultSession.setPermissionRequestHandler((_contents, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    const customUserData = app.commandLine.getSwitchValue("user-data-dir").trim();
    const dataDirectory = customUserData ? app.getPath("userData") : path.join(app.getPath("appData"), productName);
    activeDataDirectory = dataDirectory;
    await mkdir(dataDirectory, { recursive: true, mode: 0o700 });
    await loadOptionalReviewTimes(dataDirectory);
    database = new LocalD1Database(path.join(dataDirectory, "submission-manager.sqlite"));
    // Reject databases created by a newer schema version BEFORE running any
    // shared or desktop migrations so an older binary can never mutate them.
    assertSupportedDesktopSchemaVersion(database);
    (env as Record<string, unknown>).DB = database;
    const credentialKey = await loadOrCreateCredentialKey(dataDirectory);
    if (credentialKey.key) (env as Record<string, unknown>).TRACKING_CREDENTIAL_KEY = credentialKey.key;
    await ensureRuntimeSchema();
    owner = await resolveOwner(localRequest("/desktop/owner"));
    await seedTestEditionSample(owner, database as unknown as D1Database);
    ensureDesktopSchema(database);
    repairVerifiedJournalMetadata(database, owner.id, dataDirectory);
    pruneSyncLogs(database, owner.id);

    const repository = new AccountRepository(database, owner.id);
    connectorManager = new ConnectorManager(repository, new BrowserSessionManager(dataDirectory), owner, () => {
      journalMetadataDirty = true;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send("desktop:data-changed");
    });
    registerRendererProtocol();
    registerIpc();
    createMainWindow();
    if (credentialKey.status !== "ready") void warnCredentialKeyUnavailable(credentialKey);

    const activePartitions = (database.raw.prepare("SELECT profile_partition FROM platform_accounts WHERE owner_user_id = ?")
      .all(owner.id) as Array<{ profile_partition: string }>).map((row) => row.profile_partition);
    // Trim oversized disposable Chromium caches (Code Cache / HTTP Cache) and
    // remove orphaned partition folders after the main window is shown, and
    // before the scheduler opens any publisher partition session.
    void maintainPartitionStorage(dataDirectory, activePartitions)
      .catch(() => undefined)
      .finally(() => {
        if (database) connectorManager?.startScheduler();
      });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(`${displayName} failed to start:`, message);
    dialog.showErrorBox(`${displayName} failed to start`, message);
    database?.close();
    database = null;
    app.quit();
  }
});

app.on("activate", () => {
  if (!mainWindow || mainWindow.isDestroyed()) createMainWindow();
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});

app.on("before-quit", () => {
  connectorManager?.stopScheduler();
  database?.close();
  database = null;
});

async function warnCredentialKeyUnavailable(result: Exclude<CredentialKeyResult, { status: "ready" }>): Promise<void> {
  console.error(`${displayName} credential key unavailable (${result.status}):`, result.detail);
  const options: Electron.MessageBoxOptions = {
    type: "warning",
    buttons: ["Continue", "Relaunch"],
    defaultId: 0,
    cancelId: 0,
    message: result.status === "locked"
      ? "macOS Keychain did not allow access to the saved-credential key."
      : "macOS Keychain encryption is unavailable.",
    detail: [
      "Your papers, submissions, and history are unaffected. Saved journal passwords and stored journal sessions cannot be used until the next launch with Keychain access; you can still sign in manually in each account window.",
      result.status === "locked"
        ? "To restore them, choose Relaunch and then \"Always Allow\" when macOS asks for Keychain access. The encrypted key file was left unchanged."
        : "Saving new journal passwords is disabled for this session.",
    ].join("\n\n"),
  };
  const { response } = mainWindow && !mainWindow.isDestroyed()
    ? await dialog.showMessageBox(mainWindow, options)
    : await dialog.showMessageBox(options);
  if (response === 1) {
    app.relaunch();
    app.quit();
  }
}

function createMainWindow(): void {
  const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  const availableWidth = Math.max(640, display.workAreaSize.width);
  const availableHeight = Math.max(520, display.workAreaSize.height);
  mainWindow = new BrowserWindow({
    width: Math.min(1480, Math.max(720, availableWidth - 32)),
    height: Math.min(940, Math.max(560, availableHeight - 32)),
    minWidth: 640,
    minHeight: 520,
    titleBarStyle: "hiddenInset",
    backgroundColor: "#f5f7fa",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true,
    },
  });
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  mainWindow.webContents.on("will-navigate", (event, url) => {
    if (!isTrustedRendererUrl(url)) event.preventDefault();
  });
  mainWindow.on("closed", () => { mainWindow = null; });
  void mainWindow.loadURL("submission-manager://app/index.html");
}

function registerRendererProtocol(): void {
  const rendererRoot = path.join(__dirname, "..", "renderer");
  protocol.handle("submission-manager", async (request) => {
    if (!isTrustedRendererUrl(request.url)) return new Response("Forbidden", { status: 403 });
    const url = new URL(request.url);
    const relative = decodeURIComponent(url.pathname.replace(/^\/+/, "")) || "index.html";
    const safePath = path.normalize(relative).replace(/^(\.\.(\/|\\|$))+/, "");
    const target = path.join(rendererRoot, safePath);
    if (target !== rendererRoot && !target.startsWith(`${rendererRoot}${path.sep}`)) return new Response("Not found", { status: 404 });
    try {
      const body = await readFile(target);
      return new Response(body, { headers: { "content-type": contentType(target), "cache-control": "no-store" } });
    } catch {
      const fallback = await readFile(path.join(rendererRoot, "index.html"));
      return new Response(fallback, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } });
    }
  });
}

function registerIpc(): void {
  ipcMain.handle("desktop:get-dashboard", async (event) => {
    assertTrustedSender(event);
    // Schema initialization already ran at startup. Only re-apply the verified
    // journal catalogue after a sync, manual action, or backup import.
    if (journalMetadataDirty) {
      repairVerifiedJournalMetadata(requiredDatabase(), requiredOwner().id, activeDataDirectory);
      journalMetadataDirty = false;
    }
    return getDashboard(requiredOwner());
  });
  ipcMain.handle("desktop:run-action", async (event, payload: Record<string, unknown>) => {
    assertTrustedSender(event);
    const response = await runWebAction(localRequest("/api/actions", { method: "POST", body: JSON.stringify(payload), headers: { "content-type": "application/json" } }));
    const body = await response.json();
    if (!response.ok) throw new Error((body as { error?: string }).error ?? "The local action failed.");
    journalMetadataDirty = true;
    return body;
  });
  ipcMain.handle("desktop:import-backup", async (event, document: unknown) => {
    assertTrustedSender(event);
    const dbInstance = requiredDatabase();
    // Wrap backup restore inside a SQLite transaction so any mid-import
    // constraint failure rolls back atomically instead of leaving partial data.
    dbInstance.exec("BEGIN IMMEDIATE");
    try {
      const result = await importData(requiredOwner(), document);
      dbInstance.exec("COMMIT");
      journalMetadataDirty = true;
      return result;
    } catch (error) {
      if (dbInstance.raw.inTransaction) dbInstance.exec("ROLLBACK");
      throw error;
    }
  });
  ipcMain.handle("desktop:export-backup", async (event) => {
    assertTrustedSender(event);
    const backup = await exportData(requiredOwner());
    const choice = await dialog.showSaveDialog(mainWindow!, {
      title: `Export ${displayName} backup`,
      defaultPath: `submission-manager-${new Date().toISOString().slice(0, 10)}.json`,
      filters: [{ name: "JSON backup", extensions: ["json"] }],
    });
    if (choice.canceled || !choice.filePath) return { path: null };
    await writeFile(choice.filePath, JSON.stringify(backup, null, 2), { mode: 0o600 });
    return { path: choice.filePath };
  });
  ipcMain.handle("desktop:list-accounts", trusted(() => requiredConnectors().listAccounts()));
  ipcMain.handle("desktop:connect-account", trusted((_event, input: CreateDesktopAccountInput) => requiredConnectors().connectAccount(input)));
  ipcMain.handle("desktop:update-account", trusted((_event, accountId: string, input: UpdateDesktopAccountInput) => requiredConnectors().updateAccount(accountId, input)));
  ipcMain.handle("desktop:finish-login", trusted((_event, accountId: string) => requiredConnectors().finishLogin(accountId)));
  ipcMain.handle("desktop:open-account", trusted((_event, accountId: string) => requiredConnectors().openAccount(accountId)));
  ipcMain.handle("desktop:open-url", trusted((_event, accountId: string, url: string) => requiredConnectors().openUrl(accountId, url)));
  ipcMain.handle("desktop:open-external", trusted(async (_event, value: string) => {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password) throw new Error("Only standard HTTPS links can be opened.");
    await shell.openExternal(url.toString());
  }));
  ipcMain.handle("desktop:open-user-guide", trusted(async () => {
    if (guideWindow && !guideWindow.isDestroyed()) {
      guideWindow.show();
      guideWindow.focus();
      return;
    }
    guideWindow = new BrowserWindow({
      width: 920,
      height: 780,
      minWidth: 620,
      minHeight: 480,
      title: `${displayName} User Guide`,
      parent: mainWindow ?? undefined,
      backgroundColor: "#f5f7fa",
      webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webSecurity: true },
    });
    guideWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
    guideWindow.webContents.on("will-navigate", (event, url) => {
      if (!isTrustedRendererUrl(url)) event.preventDefault();
    });
    guideWindow.on("closed", () => { guideWindow = null; });
    await guideWindow.loadURL("submission-manager://app/user-guide.html");
  }));
  ipcMain.handle("desktop:sync-account", trusted((_event, accountId: string, targetUrl?: string) => requiredConnectors().syncAccount(accountId, targetUrl)));
  ipcMain.handle("desktop:sync-accounts", trusted((_event, accountIds: string[]) => requiredConnectors().syncAccounts(accountIds)));
  ipcMain.handle("desktop:relogin-account", trusted((_event, accountId: string) => requiredConnectors().reloginAccount(accountId)));
  ipcMain.handle("desktop:preview-disconnect", trusted((_event, accountId: string) => requiredConnectors().previewDisconnect(accountId)));
  ipcMain.handle("desktop:disconnect-account", trusted((_event, accountId: string) => requiredConnectors().disconnectAccount(accountId)));
  ipcMain.handle("desktop:update-schedule", trusted((_event, accountId: string, intervalMinutes: number, enabled: boolean) => requiredConnectors().updateSchedule(accountId, intervalMinutes, enabled)));
  ipcMain.handle("desktop:list-sync-logs", trusted((_event, accountId?: string) => requiredConnectors().listLogs(accountId)));
}

function trusted<TArgs extends unknown[], TResult>(handler: (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => TResult | Promise<TResult>) {
  return (event: Electron.IpcMainInvokeEvent, ...args: TArgs) => {
    assertTrustedSender(event);
    return handler(event, ...args);
  };
}

function assertTrustedSender(event: Electron.IpcMainInvokeEvent): void {
  if (!mainWindow || mainWindow.isDestroyed()) throw new Error("Untrusted renderer request rejected.");
  if (event.sender !== mainWindow.webContents || event.senderFrame !== mainWindow.webContents.mainFrame) {
    throw new Error("Untrusted renderer request rejected.");
  }
  if (!isTrustedRendererUrl(event.senderFrame?.url ?? "")) {
    throw new Error("Untrusted renderer request rejected.");
  }
}

function localRequest(pathname: string, init?: RequestInit): Request {
  return new Request(`http://localhost${pathname}`, init);
}

function requiredOwner(): Owner {
  if (!owner) throw new Error("The local owner is not ready.");
  return owner;
}

function requiredDatabase(): LocalD1Database {
  if (!database) throw new Error("The local database is not ready.");
  return database;
}

function requiredConnectors(): ConnectorManager {
  if (!connectorManager) throw new Error("The connector manager is not ready.");
  return connectorManager;
}

function contentType(filePath: string): string {
  if (filePath.endsWith(".html")) return "text/html; charset=utf-8";
  if (filePath.endsWith(".js")) return "text/javascript; charset=utf-8";
  if (filePath.endsWith(".css")) return "text/css; charset=utf-8";
  if (filePath.endsWith(".png")) return "image/png";
  if (filePath.endsWith(".svg")) return "image/svg+xml";
  return "application/octet-stream";
}

async function loadOptionalReviewTimes(dataDirectory: string): Promise<void> {
  try {
    const raw = await readFile(path.join(dataDirectory, "journal-review-times.json"), "utf8");
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      configureJournalReviewTimes(parsed as JournalReviewTimeEntry[]);
    }
  } catch {
    // Optional user-supplied file; missing or unreadable file leaves the
    // default empty catalogue unchanged.
  }
}
