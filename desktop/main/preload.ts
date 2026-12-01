import { contextBridge, ipcRenderer } from "electron";
import type { CreateDesktopAccountInput, DesktopBridge } from "../shared/types";

const bridge: DesktopBridge = {
  isDesktop: true,
  onDataChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("desktop:data-changed", listener);
    return () => ipcRenderer.removeListener("desktop:data-changed", listener);
  },
  edition: process.env.SUBMISSION_MANAGER_EDITION === "test" ? "test" : "standard",
  getDashboard: () => ipcRenderer.invoke("desktop:get-dashboard"),
  runAction: (payload) => ipcRenderer.invoke("desktop:run-action", payload),
  importBackup: (document) => ipcRenderer.invoke("desktop:import-backup", document),
  exportBackup: () => ipcRenderer.invoke("desktop:export-backup"),
  listAccounts: () => ipcRenderer.invoke("desktop:list-accounts"),
  connectAccount: (input: CreateDesktopAccountInput) => ipcRenderer.invoke("desktop:connect-account", input),
  updateAccount: (accountId, input) => ipcRenderer.invoke("desktop:update-account", accountId, input),
  finishLogin: (accountId) => ipcRenderer.invoke("desktop:finish-login", accountId),
  openAccount: (accountId) => ipcRenderer.invoke("desktop:open-account", accountId),
  openUrl: (accountId, url) => ipcRenderer.invoke("desktop:open-url", accountId, url),
  openExternal: (url) => ipcRenderer.invoke("desktop:open-external", url),
  openUserGuide: () => ipcRenderer.invoke("desktop:open-user-guide"),
  syncAccount: (accountId, targetUrl) => ipcRenderer.invoke("desktop:sync-account", accountId, targetUrl),
  syncAccounts: (accountIds) => ipcRenderer.invoke("desktop:sync-accounts", accountIds),
  reloginAccount: (accountId) => ipcRenderer.invoke("desktop:relogin-account", accountId),
  previewDisconnect: (accountId) => ipcRenderer.invoke("desktop:preview-disconnect", accountId),
  disconnectAccount: (accountId) => ipcRenderer.invoke("desktop:disconnect-account", accountId),
  updateSchedule: (accountId, intervalMinutes, enabled) => ipcRenderer.invoke("desktop:update-schedule", accountId, intervalMinutes, enabled),
  listSyncLogs: (accountId) => ipcRenderer.invoke("desktop:list-sync-logs", accountId),
};

contextBridge.exposeInMainWorld("submissionManager", bridge);
