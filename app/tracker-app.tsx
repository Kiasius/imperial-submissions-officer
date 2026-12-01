"use client";

import { APP_NAME, APP_SUBTITLE, COPYRIGHT_NOTICE, EVALUATION_NOTICE } from "../lib/branding";
import { AnalyticsView } from "./analytics-view";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type DragEvent as ReactDragEvent, type FormEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { DashboardData, DashboardSubmission } from "../lib/server/store";
import type { BrowserScanPlatform } from "../lib/tracking/browser-scan";
import type { CreateDesktopAccountInput, DesktopAccount, DesktopBulkSyncResult, DesktopPlatformKey, DesktopSyncLog } from "../desktop/shared/types";
import {
  detectUiLocale,
  formatJcrTooltip,
  formatXinruiLabel,
  formatXinruiTier,
  formatXinruiTooltip,
  primaryJournalClassification,
  type JournalQuartile,
  type JournalRanking,
  type UiLocale,
  type XinruiTier,
} from "../lib/journal-ranking";
import { STATUS_LABELS, WORKFLOW_CATEGORY_LABELS, workflowCategory } from "../lib/statuses";
import { assessSubmissionWait, buildSubmissionAttention, type SubmissionWait } from "../lib/submission-attention";
import { canonicalJournalKey } from "../lib/submission-analytics";

type Modal = "manuscript" | "journal" | "submission" | "edit" | "event" | "status" | "deadline" | "message" | "credential" | "tracking" | "records" | "scan" | "accounts" | null;
type ConnectionPlatform = "editorial-manager" | "scholarone" | "snapp" | "research-square" | "ssrn" | "taylor-francis" | "mdpi";
type Filter = string;
type TableColumnKey = "paper" | "journal" | "status" | "statusDate" | "days" | "attempts" | "lastChecked" | "jcr" | "xinrui";

const STATUS_OPTIONS = Object.entries(STATUS_LABELS);
const TABLE_COLUMNS: Array<{ key: TableColumnKey; label: string }> = [
  { key: "paper", label: "Paper" },
  { key: "journal", label: "Current journal" },
  { key: "status", label: "Status" },
  { key: "statusDate", label: "Status date" },
  { key: "days", label: "Days in status" },
  { key: "attempts", label: "Attempts" },
  { key: "lastChecked", label: "Last checked" },
  { key: "jcr", label: "JCR (2026)" },
  { key: "xinrui", label: "新锐 (2026)" },
];
const DEFAULT_TABLE_COLUMN_ORDER = TABLE_COLUMNS.map(({ key }) => key);
const DEFAULT_TABLE_COLUMN_WIDTHS: Record<TableColumnKey, number> = {
  paper: 270,
  journal: 185,
  status: 165,
  statusDate: 118,
  days: 100,
  attempts: 86,
  lastChecked: 114,
  jcr: 124,
  xinrui: 132,
};
const SELECTED_SUBMISSION_STORAGE_KEY = "submission-tracker-selected-submission-id";

export function TrackerApp() {
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("active");
  const [activeView, setActiveView] = useState<"dashboard" | "analytics">("dashboard");
  const [clockMinute, setClockMinute] = useState(() => Math.floor(Date.now() / 60000));
  const [modal, setModal] = useState<Modal>(null);
  const [selectedId, setSelectedId] = useState<string | null>(() =>
    typeof window === "undefined" ? null : window.localStorage.getItem(SELECTED_SUBMISSION_STORAGE_KEY));
  const [selectedEventId, setSelectedEventId] = useState<string | null>(null);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [sidebarWidth, setSidebarWidth] = useState(248);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [tableColumnOrder, setTableColumnOrder] = useState<TableColumnKey[]>(DEFAULT_TABLE_COLUMN_ORDER);
  const [tableColumnWidths, setTableColumnWidths] = useState<Record<TableColumnKey, number>>(DEFAULT_TABLE_COLUMN_WIDTHS);
  const [saving, setSaving] = useState(false);
  const [connectionPlatform, setConnectionPlatform] = useState<ConnectionPlatform>("editorial-manager");
  const [desktopAccounts, setDesktopAccounts] = useState<DesktopAccount[]>([]);
  const [bulkSyncing, setBulkSyncing] = useState(false);
  const [bulkSyncResult, setBulkSyncResult] = useState<DesktopBulkSyncResult | null>(null);
  const draggedTableColumn = useRef<TableColumnKey | null>(null);
  const refreshSequence = useRef(0);
  const desktopBridge = typeof window !== "undefined" ? window.submissionManager : undefined;
  const uiLocale: UiLocale = useMemo(() => detectUiLocale(), []);
  const isZh = uiLocale === "zh";

  const refreshDesktopAccounts = useCallback(async () => {
    if (!window.submissionManager) return;
    setDesktopAccounts(await window.submissionManager.listAccounts());
  }, []);

  const refresh = useCallback(async () => {
    const sequence = ++refreshSequence.current;
    setError(null);
    try {
      const payload = window.submissionManager
        ? await window.submissionManager.getDashboard() as DashboardData & { error?: string }
        : await fetch("/api/dashboard", { headers: { accept: "application/json" } }).then(async (response) => {
          const body = await response.json() as DashboardData & { error?: string };
          if (!response.ok) throw new Error(body.error ?? "The tracker could not be loaded.");
          return body;
        });
      if (sequence !== refreshSequence.current) return;
      setData(payload);
      if (window.submissionManager) await refreshDesktopAccounts();
      setSelectedId((current) => {
        const saved = window.localStorage.getItem(SELECTED_SUBMISSION_STORAGE_KEY);
        const retained = [current, saved].find((id): id is string => Boolean(id)
          && payload.submissions.some((submission) => submission.id === id));
        const fallback = payload.paperStates
          .filter((paper) => paper.active && paper.currentSubmissionId)
          .sort((left, right) => (right.statusDate ?? 0) - (left.statusDate ?? 0))[0]?.currentSubmissionId
          ?? payload.submissions.find((submission) => !submission.archived)?.id
          ?? payload.submissions[0]?.id
          ?? null;
        return retained ?? fallback;
      });
    } catch (caught) {
      if (sequence === refreshSequence.current) setError(caught instanceof Error ? caught.message : "The tracker could not be loaded.");
    } finally {
      if (sequence === refreshSequence.current) setLoading(false);
    }
  }, [refreshDesktopAccounts]);

  useEffect(() => {
    let pendingTimer: number | null = null;
    const scheduleRefresh = () => {
      if (pendingTimer !== null) window.clearTimeout(pendingTimer);
      pendingTimer = window.setTimeout(() => {
        pendingTimer = null;
        void refresh();
      }, 200);
    };
    const visible = () => { if (document.visibilityState === "visible") scheduleRefresh(); };
    const unsubscribe = window.submissionManager?.onDataChanged?.(scheduleRefresh);
    window.addEventListener("focus", scheduleRefresh);
    document.addEventListener("visibilitychange", visible);
    return () => {
      if (pendingTimer !== null) window.clearTimeout(pendingTimer);
      unsubscribe?.();
      window.removeEventListener("focus", scheduleRefresh);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [refresh]);

  useEffect(() => {
    const savedSidebarWidth = Number(window.localStorage.getItem("submission-tracker-sidebar-width"));
    const savedSidebarCollapsed = window.localStorage.getItem("submission-tracker-sidebar-collapsed") === "true";
    const savedColumnOrder = parseTableColumnOrder(window.localStorage.getItem("submission-tracker-column-order"));
    const savedColumnWidths = parseTableColumnWidths(window.localStorage.getItem("submission-tracker-column-widths"));
    const parameters = new URLSearchParams(window.location.search);
    const orcidResult = parameters.get("orcid");
    if (orcidResult === "setup-required" || orcidResult === "error") {
      const message = parameters.get("reason") ?? "ORCID verification could not be completed.";
      queueMicrotask(() => setError(message));
      window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`);
    } else if (orcidResult === "connected") {
      queueMicrotask(() => setNotice("ORCID identity verified and connected."));
      window.history.replaceState({}, "", `${window.location.pathname}${window.location.hash}`);
    }
    const initial = window.setTimeout(() => {
      if (Number.isFinite(savedSidebarWidth) && savedSidebarWidth >= 190 && savedSidebarWidth <= 380) setSidebarWidth(savedSidebarWidth);
      setSidebarCollapsed(savedSidebarCollapsed);
      if (savedColumnOrder) setTableColumnOrder(savedColumnOrder);
      if (savedColumnWidths) setTableColumnWidths(savedColumnWidths);
      void refresh();
    }, 0);
    // Desktop receives immediate push invalidation over IPC (`desktop:data-changed`),
    // so avoid redundant full-dashboard 5-minute background polling when idle.
    const interval = window.submissionManager?.isDesktop
      ? null
      : window.setInterval(() => {
        if (document.visibilityState === "visible") void refresh();
      }, 5 * 60 * 1000);
    return () => {
      window.clearTimeout(initial);
      if (interval !== null) window.clearInterval(interval);
    };
  }, [refresh]);

  useEffect(() => {
    const timer = window.setInterval(() => setClockMinute(Math.floor(Date.now() / 60000)), 60000);
    return () => window.clearInterval(timer);
  }, []);

  // Desktop updates arrive immediately via push IPC (`desktop:data-changed`).
  // Only poll lightweight account status while a bulk sync is running or the
  // Accounts modal is visibly open — never poll the full dashboard when idle.
  useEffect(() => {
    if (!desktopBridge || (!bulkSyncing && modal !== "accounts")) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void refreshDesktopAccounts();
    }, 5_000);
    return () => window.clearInterval(timer);
  }, [desktopBridge, bulkSyncing, modal, refreshDesktopAccounts]);

  useEffect(() => {
    if (selectedId) window.localStorage.setItem(SELECTED_SUBMISSION_STORAGE_KEY, selectedId);
    else window.localStorage.removeItem(SELECTED_SUBMISSION_STORAGE_KEY);
  }, [selectedId]);

  const filterOptions = useMemo(() => {
    if (!data) return [];
    const counts = new Map<string, number>();
    for (const state of data.paperStates) {
      if (state.archived) continue;
      const key = paperWorkflowFilterKey(data, state);
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const order = ["submitted", "with-editorial", "under-review", "decision", "revision", "accepted", "rejected", "withdrawn", "draft", "unknown"];
    const dynamic = [...counts.entries()].sort((left, right) => order.indexOf(left[0]) - order.indexOf(right[0]));
    return [
      { key: "active", label: "Active", count: data.summary.active },
      ...dynamic.map(([key, count]) => ({ key: `status:${key}`, label: workflowFilterLabel(key), count })),
      ...(data.summary.archived ? [{ key: "archived", label: "Archived", count: data.summary.archived }] : []),
      { key: "all", label: "All", count: data.summary.papers },
    ];
  }, [data]);

  const attention = useMemo(() => data ? buildSubmissionAttention(data, clockMinute * 60) : null, [data, clockMinute]);
  const paperRows = useMemo(() => {
    if (!data) return [];
    const needle = query.trim().toLowerCase();
    const rankingsByJournal = new Map(data.journals.map((journal) => [journal.id, journal.ranking]));
    return data.manuscripts.map((paper) => {
      const paperState = data.paperStates.find((state) => state.manuscriptId === paper.id)!;
      const attempts = data.submissions
        .filter((submission) => submission.manuscriptId === paper.id)
        .sort((left, right) => (right.submittedAt ?? right.statusSince) - (left.submittedAt ?? left.statusSince));
      const current = paperState.currentSubmissionId ? data.submissions.find((submission) => submission.id === paperState.currentSubmissionId) ?? null : null;
      const journalRanking = current ? rankingsByJournal.get(current.journalId) ?? null : null;
      return { paper, paperState, attempts, current, journalRanking };
    }).filter(({ paper, paperState, attempts, journalRanking }) => {
      const xinruiSearchTerms = journalRanking?.xinrui
        ? [formatXinruiLabel(journalRanking.xinrui), formatXinruiTier(journalRanking.xinrui.tier), journalRanking.xinrui.category, journalRanking.xinrui.categoryEn ?? ""]
        : [];
      const matchesQuery = !needle || [
        paper.title,
        paper.reference,
        ...xinruiSearchTerms,
        ...attempts.flatMap((submission) => [submission.journalName, submission.externalSubmissionId ?? "", submission.rawStatus]),
      ].some((value) => value.toLowerCase().includes(needle));
      const inPortfolio = !paperState.archived && (paperState.active || ["ACCEPTED", "PRODUCTION", "PUBLISHED"].includes(paperState.normalizedStatus));
      const matchesFilter = (filter === "all" && !paperState.archived)
        || (filter === "archived" && paperState.archived)
        || (filter === "active" && paperState.active)
        || (filter.startsWith("status:") && !paperState.archived && paperWorkflowFilterKey(data, paperState) === filter.slice(7))
        || (filter === "attention:action" && Boolean(attention?.actionPaperIds.includes(paper.id)))
        || (filter === "attention:waiting" && Boolean(attention?.waitingPaperIds.includes(paper.id)))
        || (filter.startsWith("quartile:") && inPortfolio && journalRanking?.quartiles[0] === filter.slice(9))
        || (filter === "xinrui:top" && inPortfolio && Boolean(journalRanking?.xinrui?.top))
        || (filter.startsWith("xinrui:") && filter !== "xinrui:top" && inPortfolio && String(journalRanking?.xinrui?.tier ?? "") === filter.slice(7));
      return matchesQuery && matchesFilter;
    }).sort((left, right) => {
      if (left.paper.archived !== right.paper.archived) return left.paper.archived ? 1 : -1;
      const leftRecent = left.current?.statusDate ?? 0;
      const rightRecent = right.current?.statusDate ?? 0;
      if (filter === "attention:waiting") return (attention?.waits[right.paper.id]?.daysOver ?? 0) - (attention?.waits[left.paper.id]?.daysOver ?? 0) || left.paper.title.localeCompare(right.paper.title);
      if (filter === "attention:action") return (left.current?.deadlineAt ?? Infinity) - (right.current?.deadlineAt ?? Infinity) || rightRecent - leftRecent;
      return rightRecent - leftRecent || left.paper.title.localeCompare(right.paper.title);
    });
  }, [data, filter, query, attention]);

  const selectedRecord = data?.submissions.find((submission) => submission.id === selectedId) ?? null;
  const selected = selectedRecord && data ? matchingFormalSubmission(selectedRecord, data.submissions) ?? selectedRecord : null;
  const submissionStatistics = useMemo(() => data ? buildSubmissionStatistics(data) : emptySubmissionStatistics(), [data]);
  const xinruiStatistics = useMemo(() => data ? buildXinruiStatistics(data) : emptyXinruiStatistics(), [data]);

  async function syncAllActive() {
    if (!desktopBridge || !data) return;
    const activeSubmissionIds = new Set(data.paperStates.filter((state) => state.active && state.currentSubmissionId).map((state) => state.currentSubmissionId!));
    const accountIds = new Set<string>();
    for (const submission of data.submissions) {
      if (!activeSubmissionIds.has(submission.id)) continue;
      const account = desktopAccountForSubmission(desktopAccounts, submission);
      if (account?.enabled) accountIds.add(account.id);
    }
    // Preprint connections are account-level discovery sources. Include them so
    // a Research Square record can be discovered before it has been matched to
    // an active paper; provider-specific parsing remains in its own adapter.
    for (const account of desktopAccounts) {
      if (desktopPlatformCategory(account.platformKey) === "PREPRINT" && account.enabled) accountIds.add(account.id);
    }
    if (!accountIds.size) {
      setNotice("No enabled automatic account is linked to an active manuscript. Open Accounts to connect or re-enable one.");
      return;
    }
    setBulkSyncing(true); setBulkSyncResult(null); setError(null); setNotice(null);
    try {
      const result = await desktopBridge.syncAccounts([...accountIds]);
      setBulkSyncResult(result);
      setNotice(`Active synchronization finished: ${result.succeeded} account${result.succeeded === 1 ? "" : "s"} succeeded${result.loginRequired ? `, ${result.loginRequired} need sign-in` : ""}${result.failed ? `, ${result.failed} failed` : ""}.`);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Active submissions could not be synchronized.");
    } finally { setBulkSyncing(false); }
  }

  async function submit(action: string, values: Record<string, unknown>) {
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const result = window.submissionManager
        ? await window.submissionManager.runAction({ action, ...values }) as { error?: string; result?: { message?: string } }
        : await fetch("/api/actions", {
          method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify({ action, ...values }),
        }).then(async (response) => {
          const body = await response.json() as { error?: string; result?: { message?: string } };
          if (!response.ok) throw new Error(body.error ?? "The change could not be saved.");
          return body;
        });
      if (result.result?.message) setNotice(result.result.message);
      setModal(null);
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The change could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  async function importBackup(file: File | undefined) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { setError("Backup is too large. The limit is 20 MB."); return; }
    setSaving(true);
    setError(null);
    try {
      const document = JSON.parse(await file.text()) as unknown;
      if (window.submissionManager) await window.submissionManager.importBackup(document);
      else {
        const response = await fetch("/api/import", {
          method: "POST", headers: { "content-type": "application/json", accept: "application/json" },
          body: JSON.stringify(document),
        });
        const result = await response.json() as { error?: string };
        if (!response.ok) throw new Error(result.error ?? "The backup could not be imported.");
      }
      await refresh();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The backup could not be imported.");
    } finally { setSaving(false); }
  }

  async function exportBackup() {
    if (!window.submissionManager) return;
    try {
      const result = await window.submissionManager.exportBackup();
      if (result.path) setNotice(`Backup saved to ${result.path}`);
    } catch (caught) { setError(caught instanceof Error ? caught.message : "The backup could not be exported."); }
  }

  if (loading) return <LoadingState />;
  if (!data) return <ErrorState message={error ?? "The tracker could not be loaded."} retry={refresh} />;

  const openConnection = (platform: ConnectionPlatform) => {
    setConnectionPlatform(platform);
    setModal(desktopBridge ? "accounts" : "credential");
  };

  const tableGridStyle = { gridTemplateColumns: tableColumnOrder.map((key) => `${tableColumnWidths[key]}px`).join(" ") };
  const tableMinWidth = tableColumnOrder.reduce((total, key) => total + tableColumnWidths[key], 0) + (tableColumnOrder.length - 1) * 14 + 32;
  function moveTableColumn(target: TableColumnKey) {
    const source = draggedTableColumn.current;
    if (!source || source === target) return;
    setTableColumnOrder((current) => {
      const next = current.filter((key) => key !== source);
      next.splice(next.indexOf(target), 0, source);
      window.localStorage.setItem("submission-tracker-column-order", JSON.stringify(next));
      return next;
    });
    draggedTableColumn.current = null;
  }
  function resizeTableColumn(column: TableColumnKey, event: ReactPointerEvent<HTMLButtonElement>) {
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const startWidth = tableColumnWidths[column];
    const move = (moveEvent: PointerEvent) => {
      moveEvent.preventDefault();
      const nextWidth = Math.max(90, Math.min(620, startWidth + moveEvent.clientX - startX));
      setTableColumnWidths((current) => ({ ...current, [column]: nextWidth }));
    };
    const finish = () => {
      document.removeEventListener("pointermove", move, true);
      document.removeEventListener("pointerup", finish, true);
      document.removeEventListener("pointercancel", finish, true);
      document.documentElement.classList.remove("is-resizing-table");
      setTableColumnWidths((current) => {
        window.localStorage.setItem("submission-tracker-column-widths", JSON.stringify(current));
        return current;
      });
    };
    document.documentElement.classList.add("is-resizing-table");
    window.getSelection()?.removeAllRanges();
    document.addEventListener("pointermove", move, { capture: true, passive: false });
    document.addEventListener("pointerup", finish, { capture: true, passive: false });
    document.addEventListener("pointercancel", finish, { capture: true, passive: false });
  }
  function resetTableLayout() {
    setTableColumnOrder(DEFAULT_TABLE_COLUMN_ORDER);
    setTableColumnWidths(DEFAULT_TABLE_COLUMN_WIDTHS);
    window.localStorage.removeItem("submission-tracker-column-order");
    window.localStorage.removeItem("submission-tracker-column-widths");
  }

  return (
    <div className={`app-shell ${sidebarCollapsed ? "sidebar-collapsed" : ""}`} style={{ "--sidebar-width": `${sidebarWidth}px` } as CSSProperties}>
      {sidebarCollapsed && <button type="button" className="sidebar-restore-button" aria-label="Show sidebar" title="Show sidebar" onClick={() => { setSidebarCollapsed(false); window.localStorage.setItem("submission-tracker-sidebar-collapsed", "false"); }}>›</button>}
      <aside className="sidebar">
        <button type="button" className="sidebar-hide-button" aria-label="Hide sidebar" title="Hide sidebar" onClick={() => { setSidebarCollapsed(true); window.localStorage.setItem("submission-tracker-sidebar-collapsed", "true"); }}>‹</button>
        <div className="brand">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className="brand-mark" aria-hidden="true"><img src="./brand-logo.png" alt="" /></div>
          <div className="brand-copy"><span className="brand-prefix">Imperial</span><strong>Submissions Officer</strong><span>{APP_SUBTITLE}</span></div>
        </div>
        <nav aria-label="Primary navigation">
          <a className={`nav-item ${activeView === "dashboard" ? "active" : ""}`} href="#dashboard" onClick={(event) => { event.preventDefault(); setActiveView("dashboard"); window.scrollTo({ top: 0, behavior: "smooth" }); }}><span aria-hidden="true">⌂</span> Dashboard</a>
          {desktopBridge && <button className="nav-item" onClick={() => setModal("accounts")}><span aria-hidden="true">◉</span> Accounts <b>{desktopAccounts.filter((account) => account.authState === "CONNECTED").length}</b></button>}
          <a className="nav-item" href="#submissions" title="Total journal submission attempts across all papers" onClick={() => { setActiveView("dashboard"); setFilter("all"); setQuery(""); }}><span aria-hidden="true">▤</span> Submissions <b>{submissionStatistics.totalAttempts}</b></a>
          <button className="nav-item" onClick={() => setModal("manuscript")}><span aria-hidden="true">□</span> Manuscripts</button>
          <button className="nav-item" onClick={() => setModal("journal")}><span aria-hidden="true">◇</span> Journals</button>
          <a className="nav-item" href="#timeline" onClick={() => setActiveView("dashboard")}><span aria-hidden="true">◴</span> Timeline</a>
          <a className={`nav-item ${activeView === "analytics" ? "active" : ""}`} href="#analytics" onClick={(event) => { event.preventDefault(); setActiveView("analytics"); window.scrollTo({ top: 0, behavior: "smooth" }); }}><span aria-hidden="true">⌁</span> Analytics</a>
        </nav>
        <div className="sidebar-bottom">
          <div className="privacy-note"><span aria-hidden="true">●</span><div><strong>{desktopBridge ? "Local workspace" : "Private workspace"}</strong><small>{desktopBridge ? "Data and sessions stay on this Mac" : "Owner-only access"}</small></div></div>
          {desktopBridge && <button className="nav-item" onClick={() => void desktopBridge.openUserGuide()}><span aria-hidden="true">?</span> User guide</button>}
          {desktopBridge
            ? <button className="nav-item" onClick={() => void exportBackup()}><span aria-hidden="true">⇩</span> Back up data</button>
            : <a className="nav-item" href="/api/export?format=json"><span aria-hidden="true">⇩</span> Back up data</a>}
        </div>
      </aside>
      <button type="button" className="sidebar-resizer" aria-label="Resize sidebar"
        onPointerDown={(event) => {
          event.preventDefault();
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          const startX = event.clientX;
          const startWidth = sidebarWidth;
          const move = (moveEvent: PointerEvent) => {
            moveEvent.preventDefault();
            setSidebarWidth(Math.max(190, Math.min(380, startWidth + moveEvent.clientX - startX)));
          };
          const finish = (finishEvent?: Event) => {
            finishEvent?.preventDefault();
            document.removeEventListener("pointermove", move, true);
            document.removeEventListener("pointerup", finish, true);
            document.removeEventListener("pointercancel", finish, true);
            window.removeEventListener("blur", finish);
            document.documentElement.classList.remove("is-resizing-sidebar");
            setSidebarWidth((width) => { window.localStorage.setItem("submission-tracker-sidebar-width", String(width)); return width; });
          };
          document.documentElement.classList.add("is-resizing-sidebar");
          window.getSelection()?.removeAllRanges();
          document.addEventListener("pointermove", move, { capture: true, passive: false });
          document.addEventListener("pointerup", finish, { capture: true, passive: false });
          document.addEventListener("pointercancel", finish, { capture: true, passive: false });
          window.addEventListener("blur", finish);
        }}
        onKeyDown={(event) => { if (event.key === "ArrowLeft" || event.key === "ArrowRight") { const next = Math.max(190, Math.min(380, sidebarWidth + (event.key === "ArrowRight" ? 12 : -12))); setSidebarWidth(next); window.localStorage.setItem("submission-tracker-sidebar-width", String(next)); } }} />

      <main id="dashboard">
        <header className="topbar">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className="mobile-brand"><span className="brand-mark" aria-hidden="true"><img src="./brand-logo.png" alt="" /></span><strong>{APP_NAME}</strong></div>
          <label className="search-box">
            <span aria-hidden="true">⌕</span>
            <input value={query} onChange={(event) => { setQuery(event.target.value); if (activeView !== "dashboard" && event.target.value.trim()) setActiveView("dashboard"); }} placeholder="Search manuscripts, journals, IDs…" />
            <kbd>⌘ K</kbd>
          </label>
          <div className="account-area">
            <button className="notification-button" aria-label={`${data.notifications.length} unread notifications`} aria-expanded={notificationsOpen} onClick={() => setNotificationsOpen((open) => !open)}>♢<b>{data.notifications.length}</b></button>
            {notificationsOpen && <div className="notification-popover" role="dialog" aria-label="Notifications">
              <div><strong>Notifications</strong>{data.notifications.length > 0 && <button onClick={() => void submit("markNotificationsRead", {})}>Mark all read</button>}</div>
              {data.notifications.length === 0 ? <p>Nothing needs your attention.</p> : data.notifications.map((notification) => <button key={notification.id} onClick={() => { if (notification.submissionId) setSelectedId(notification.submissionId); void submit("markNotificationsRead", { notificationId: notification.id }); setNotificationsOpen(false); }}><span>{notification.title}</span><small>{notification.body}</small><time>{formatDateTime(notification.createdAt)}</time></button>)}
            </div>}
            <div className="avatar">{initials(data.owner.displayName)}</div>
          </div>
        </header>

        <div className="content">
          {error && <div className="error-banner" role="alert"><span>{error}</span><button onClick={() => setError(null)}>Dismiss</button></div>}
          {notice && <div className="notice-banner" role="status"><span>{notice}</span><button onClick={() => setNotice(null)}>Dismiss</button></div>}
          {activeView === "analytics" ? (
            <AnalyticsView
              data={data}
              now={clockMinute * 60}
              onSelectSubmission={(submissionId) => {
                setSelectedId(submissionId);
                setFilter("all");
                setQuery("");
                setActiveView("dashboard");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
              onBackToDashboard={() => {
                setActiveView("dashboard");
                window.scrollTo({ top: 0, behavior: "smooth" });
              }}
            />
          ) : <>
          <section className="hero-row">
            <div><p className="eyebrow">PERSONAL RESEARCH WORKSPACE</p><h1>Submission overview</h1><p>Track every manuscript, journal decision, and revision deadline in one provenance-first record.</p></div>
            <div className="hero-actions">
              <button className="button secondary" onClick={() => { setActiveView("analytics"); window.scrollTo({ top: 0, behavior: "smooth" }); }}><span>⌁</span> Analytics</button>
              <button className="button secondary" onClick={() => setModal("journal")}><span>＋</span> Add journal site</button>
              <button className="button primary" onClick={() => setModal("submission")}><span>＋</span> New submission</button>
            </div>
          </section>

          <section className="stats-grid" id="summary" aria-label="Submission summary">
            <Stat label="Papers" value={data.summary.papers} tone="blue" note={`${submissionStatistics.totalAttempts} journal submission${submissionStatistics.totalAttempts === 1 ? "" : "s"}`} onClick={() => setFilter("all")} />
            <Stat label="Submission stage" value={submissionStatistics.stages.submitted} tone="teal" note="before external peer review" onClick={() => setFilter("status:submitted")} />
            <Stat label="Review stage" value={submissionStatistics.stages.underReview} tone="amber" note="peer review and revisions" onClick={() => setFilter("status:under-review")} />
            <Stat label="Accepted & published" value={submissionStatistics.stages.completed} tone="violet" note={`${submissionStatistics.stages.accepted} accepted · ${submissionStatistics.stages.production} production · ${submissionStatistics.stages.published} published`} onClick={() => setFilter("status:accepted")} />
          </section>

          {data.summary.attention > 0 && (
            <section className="attention-card" aria-label="Deadlines requiring attention">
              <div className="attention-icon">!</div>
              <div><strong>{data.summary.attention} deadline{data.summary.attention === 1 ? "" : "s"} need attention</strong><p>Due within the next seven days. Open the submission to review the exact date.</p></div>
              <button onClick={() => setFilter("status:under-review")}>Review deadlines →</button>
            </section>
          )}

          <section className="workspace-grid">
            <div className="panel submissions-panel" id="submissions">
              <div className="submission-overview-heading"><div><h2>Submission workbench</h2><p>Calculated locally from saved records · updates automatically after sync</p></div><span className="wait-rule">Long wait: 12 weeks · 2-month grace after a follow-up</span></div>
              <div className="submission-table-statistics" aria-label="Current paper overview">
                <button type="button" className={`action-stat ${filter === "attention:action" ? "selected" : ""}`} aria-pressed={filter === "attention:action"} onClick={() => setFilter(filter === "attention:action" ? "active" : "attention:action")}><span>Action required</span><strong>{attention?.actionPaperIds.length ?? 0}</strong><small>{attention?.dueSoon ?? 0} due 14d · {attention?.overdue ?? 0} overdue</small></button>
                <button
                  type="button"
                  className={`waiting-stat ${filter === "attention:waiting" ? "selected" : ""}`}
                  aria-pressed={filter === "attention:waiting"}
                  title={`12 weeks (84 days) · ${attention?.gracePapers ?? 0} in follow-up grace${attention?.estimatedWaiting ? ` · ${attention.estimatedWaiting} estimated starts` : ""}${attention?.undated ? ` · ${attention.undated} undated excluded` : ""}`}
                  onClick={() => setFilter(filter === "attention:waiting" ? "active" : "attention:waiting")}
                >
                  <span>Long wait (12w+)</span>
                  <strong>{attention?.waitingPaperIds.length ?? 0}</strong>
                  <small>{attention?.gracePapers ?? 0} in grace{attention?.undated ? ` · ${attention.undated} undated` : ""}</small>
                </button>
                {submissionStatistics.quartiles.map((quartile) => <button type="button" className={`quartile-stat ${quartile.label.toLowerCase()} ${filter === `quartile:${quartile.label}` ? "selected" : ""}`} key={quartile.label} aria-pressed={filter === `quartile:${quartile.label}`} onClick={() => setFilter(filter === `quartile:${quartile.label}` ? "active" : `quartile:${quartile.label}`)}><span>JCR {quartile.label}</span><strong>{quartile.papers}</strong><small>{quartile.activePapers} active · {quartile.acceptedPapers} accepted</small></button>)}
              </div>
              <div className="xinrui-filter-bar" aria-label={isZh ? "2026 新锐分区筛选" : "2026 XR-Scholar partition filter"}>
                <span className="xinrui-filter-heading">{isZh ? "2026 新锐分区" : "2026 XR-Scholar"}</span>
                <div className="xinrui-filter-chips">
                  {xinruiStatistics.tiers.map((item) => (
                    <button
                      type="button"
                      key={item.tier}
                      className={`xinrui-filter-chip t${item.tier} ${filter === `xinrui:${item.tier}` ? "selected" : ""}`}
                      aria-pressed={filter === `xinrui:${item.tier}`}
                      title={isZh ? `${item.activePapers} 在投 · ${item.acceptedPapers} 录用/已发表` : `${item.activePapers} active · ${item.acceptedPapers} accepted`}
                      onClick={() => setFilter(filter === `xinrui:${item.tier}` ? "active" : `xinrui:${item.tier}`)}
                    >
                      <span>{formatXinruiTier(item.tier, uiLocale)}</span>
                      <b>{item.papers}</b>
                    </button>
                  ))}
                  <button
                    type="button"
                    className={`xinrui-filter-chip top ${filter === "xinrui:top" ? "selected" : ""}`}
                    aria-pressed={filter === "xinrui:top"}
                    title={isZh ? `${xinruiStatistics.top.activePapers} 在投 · ${xinruiStatistics.top.acceptedPapers} 录用/已发表` : `${xinruiStatistics.top.activePapers} active · ${xinruiStatistics.top.acceptedPapers} accepted`}
                    onClick={() => setFilter(filter === "xinrui:top" ? "active" : "xinrui:top")}
                  >
                    <span>{isZh ? "Top 期刊" : "Top journals"}</span>
                    <b>{xinruiStatistics.top.papers}</b>
                  </button>
                </div>
                <span className="xinrui-filter-meta">XR-Scholar 2026 · JCR 2026 (2025 JIF)</span>
              </div>
              <div className="panel-header workbench-header">
                <div className="workbench-header-top">
                  <div><h2>{filter === "attention:action" ? "Action required" : filter === "attention:waiting" ? "Waiting 12+ weeks · grace periods excluded" : filter.startsWith("quartile:") ? `JCR ${filter.slice(9)} papers` : filter === "xinrui:top" ? (isZh ? "2026 新锐 Top 期刊论文" : "2026 XR-Scholar Top journals") : filter.startsWith("xinrui:") ? (isZh ? `2026 新锐 ${filter.slice(7)}区论文` : `2026 XR-Scholar Tier ${filter.slice(7)}`) : "Papers"}</h2><p>{paperRows.length} paper{paperRows.length === 1 ? "" : "s"} in this view</p></div>
                  <div className="paper-table-actions">
                    {desktopBridge && <button type="button" className="sync-all-active" disabled={bulkSyncing} onClick={() => void syncAllActive()}>{bulkSyncing ? "Syncing…" : "↻ Sync all active"}</button>}
                    <button type="button" className="reset-table-layout" onClick={resetTableLayout}>Reset columns</button>
                  </div>
                </div>
                <div className="paper-table-tools">
                  <div className="filter-row" aria-label="Filter submissions">
                    {filterOptions.map((item) => (
                      <button key={item.key} className={filter === item.key ? "selected" : ""} onClick={() => setFilter(item.key)}>{item.label}<b>{item.count}</b></button>
                    ))}
                  </div>
                </div>
              </div>
              <div className="submission-table" role="table" aria-label="Paper records">
                <div className="table-row table-head" role="row" style={{ ...tableGridStyle, minWidth: tableMinWidth }}>
                  {tableColumnOrder.map((key) => {
                    const column = TABLE_COLUMNS.find((item) => item.key === key)!;
                    const columnLabel = key === "xinrui" ? (isZh ? "新锐 (2026)" : "XR-Scholar (2026)") : column.label;
                    return <span key={key} className="table-column-header" draggable
                      onDragStart={(event: ReactDragEvent<HTMLSpanElement>) => { draggedTableColumn.current = key; event.dataTransfer.effectAllowed = "move"; event.dataTransfer.setData("text/plain", key); }}
                      onDragOver={(event) => { event.preventDefault(); event.dataTransfer.dropEffect = "move"; }}
                      onDrop={(event) => { event.preventDefault(); moveTableColumn(key); }}
                      onDragEnd={() => { draggedTableColumn.current = null; }}
                      title="Drag to reorder this column">
                      <b>{columnLabel}</b>
                      <button type="button" className="column-resizer" aria-label={`Resize ${columnLabel} column`} title={`Resize ${columnLabel}`} onPointerDown={(event) => resizeTableColumn(key, event)} />
                    </span>;
                  })}
                </div>
                {paperRows.length === 0 ? (
                  <div className="empty-state"><strong>No papers match this view.</strong><p>Change the filter or add a paper and submission.</p></div>
                ) : paperRows.map((row) => (
                  <button key={row.paper.id} className={`table-row ${selected?.manuscriptId === row.paper.id ? "current" : ""}`} role="row" style={{ ...tableGridStyle, minWidth: tableMinWidth }} onClick={() => row.current && setSelectedId(row.current.id)}>
                    {tableColumnOrder.map((key) => <span key={key} className={paperTableCellClass(key)}>{paperTableCell(key, row, uiLocale)}{key === "days" && filter === "attention:waiting" && attention?.waits[row.paper.id] && <small className="decision-round-summary" title={waitDescription(attention.waits[row.paper.id])}>Without progress: {attention.waits[row.paper.id].elapsedDays} / {attention.waits[row.paper.id].expectedDays} days</small>}</span>)}
                  </button>
                ))}
              </div>
              {bulkSyncResult && <div className={`bulk-sync-result ${bulkSyncResult.failed || bulkSyncResult.loginRequired ? "warn" : "ok"}`} role="status"><strong>Last all-active sync</strong><span>{bulkSyncResult.accountsRun} accounts checked · {bulkSyncResult.manuscriptsFound} records found · {bulkSyncResult.statusEventsAdded} new status events</span>{bulkSyncResult.loginRequired > 0 && <small>{bulkSyncResult.loginRequired} account{bulkSyncResult.loginRequired === 1 ? " needs" : "s need"} sign-in; other accounts still completed.</small>}</div>}
              <details className="submission-history-totals"><summary>Historical submission totals</summary><p>{submissionStatistics.totalAttempts} journal submissions · {submissionStatistics.uniqueJournals} distinct journals · Most frequent: {submissionStatistics.mostFrequent ? `${submissionStatistics.mostFrequent.label} (${submissionStatistics.mostFrequent.attempts} submissions)` : "Not classified"}</p></details>
            </div>

            <aside className="panel detail-panel" aria-label="Selected submission detail">
              {selected ? <SubmissionDetail
                key={selected.id}
                submission={selected}
                data={data}
                paperSubmissions={distinctSubmissionHistory(data.submissions.filter((submission) => submission.manuscriptId === selected.manuscriptId)).sort((left, right) => paperHistoryDate(right) - paperHistoryDate(left))}
                selectSubmission={setSelectedId}
                setModal={setModal}
                setSelectedEventId={setSelectedEventId}
                perform={submit}
                desktopAccounts={desktopAccounts}
                refresh={refresh}
                saving={saving}
                checkTracking={() => void submit("checkTracking", { submissionId: selected.id })}
                archive={() => void submit(selected.archived ? "restoreSubmission" : "archiveSubmission", { submissionId: selected.id })}
                remove={() => {
                  if (window.confirm(`Permanently delete the submission “${selected.manuscriptTitle}” to ${selected.journalName}? Its status history, deadlines, messages, and tracking records will also be deleted. If this is the paper's last submission, the empty paper record will be deleted instead of being kept as a Draft.`)) {
                    void submit("deleteSubmission", { submissionId: selected.id });
                  }
                }}
              /> : <div className="empty-state"><strong>Select a submission</strong><p>Its history and controls will appear here.</p></div>}
            </aside>
          </section>

          <section className="lower-grid" id="timeline">
            <div className="panel history-panel">
              <div className="panel-header"><div><h2>Submission status history</h2><p>Complete meaningful event history across every manuscript</p></div><span className="provenance-chip">Journal chronology · monitoring noise collapsed</span></div>
              <div className="timeline-list">
                {data.history.map((event) => (
                  <div className="timeline-item" key={event.id}><span className="timeline-dot"></span><time>{formatDate(event.statusAt)}</time><div><strong>{event.manuscriptTitle}</strong><p>{event.rawStatus} <span>→ {humanStatus(event.normalizedStatus)}</span></p><small>{event.journalName} · {event.statusDateSource === "JOURNAL" ? "journal date" : event.statusDateSource === "MANUAL" ? "manually confirmed date" : event.statusDateSource === "SUBMISSION" ? "estimated from the journal's submission date" : "journal date not supplied"} · first detected {formatDateTime(event.detectedAt)}{event.observationCount > 1 ? ` · observed ${event.observationCount} times, last ${formatDateTime(event.lastDetectedAt)}` : ""}{event.manualFields.length ? " · manually corrected" : ""}</small></div><button className="timeline-edit" onClick={() => { setSelectedEventId(event.id); setModal("event"); }}>Edit</button></div>
                ))}
                {data.history.length === 0 && <div className="empty-state"><strong>No status events yet</strong><p>Manual updates and journal observations will appear here.</p></div>}
              </div>
            </div>
            <div className="panel quick-panel" id="identity">
              <div className="panel-header"><div><h2>Connections & data</h2><p>Journal access, external sources, and backups</p></div></div>
              <div className="connection-category"><strong>Journal platforms</strong><small>journal submission and peer-review systems</small></div>
              <ConnectionReadiness label="Editorial Manager / Elsevier" status={connectionDisplay(data, desktopAccounts, "editorial-manager")} tone={connectionTone(data, desktopAccounts, "editorial-manager")} onClick={() => openConnection("editorial-manager")} />
              <ConnectionReadiness label="ScholarOne" status={connectionDisplay(data, desktopAccounts, "scholarone")} tone={connectionTone(data, desktopAccounts, "scholarone")} onClick={() => openConnection("scholarone")} />
              <ConnectionReadiness label="Springer Nature Snapp" status={connectionDisplay(data, desktopAccounts, "snapp")} tone={connectionTone(data, desktopAccounts, "snapp")} onClick={() => openConnection("snapp")} />
              <ConnectionReadiness label="Taylor & Francis" status={connectionDisplay(data, desktopAccounts, "taylor-francis")} tone={connectionTone(data, desktopAccounts, "taylor-francis")} onClick={() => openConnection("taylor-francis")} />
              <ConnectionReadiness label="MDPI SuSy" status={connectionDisplay(data, desktopAccounts, "mdpi")} tone={connectionTone(data, desktopAccounts, "mdpi")} onClick={() => openConnection("mdpi")} />
              <div className="connection-category preprint"><strong>Preprint platforms</strong><small>provider-specific adapters in one source category</small></div>
              <ConnectionReadiness label="Research Square" status={connectionDisplay(data, desktopAccounts, "research-square")} tone={connectionTone(data, desktopAccounts, "research-square")} onClick={() => openConnection("research-square")} />
              <ConnectionReadiness label="SSRN" status={connectionDisplay(data, desktopAccounts, "ssrn")} tone={connectionTone(data, desktopAccounts, "ssrn")} onClick={() => openConnection("ssrn")} />
              <Readiness label="Status history & deadlines" status="On" tone="ok" />
              <Readiness label="Automatic checks" status={desktopBridge ? "Local scheduler active" : "Runs while open"} tone="ok" />
              <button className="account-connect-button" onClick={() => setModal(desktopBridge ? "accounts" : "credential")}>{desktopBridge ? "Manage accounts & sessions" : data.credentials.length ? "Manage journal connections" : "Connect journal platform"}</button>
              <button className="account-connect-button secondary-account-button" onClick={() => setModal("records")}>Manage manuscripts & journals</button>
              <div className="export-actions">{desktopBridge ? <button type="button" onClick={() => void exportBackup()}>Export JSON</button> : <><a href="/api/export?format=json">Export JSON</a><a href="/api/export?format=csv">Export CSV</a></>}<label className="import-action">{saving ? "Working…" : desktopBridge ? "Import existing backup" : "Import JSON"}<input type="file" accept="application/json,.json" disabled={saving} onChange={(event) => void importBackup(event.target.files?.[0])} /></label></div>
            </div>
          </section>
          </>}
          <footer className="author-mark" aria-label="Author and usage notice">
            <strong>{APP_NAME} · {COPYRIGHT_NOTICE}</strong>
            <span>{EVALUATION_NOTICE}</span>
          </footer>
        </div>
      </main>

      {modal === "accounts" && desktopBridge && <DesktopAccountsModal accounts={desktopAccounts} data={data} initialPlatform={connectionPlatform} close={() => setModal(null)} refresh={async () => { await refreshDesktopAccounts(); await refresh(); }} setError={setError} setNotice={setNotice} />}
      {modal && modal !== "accounts" && <ModalForm modal={modal} data={data} selected={selected} selectedEvent={data.history.find((event) => event.id === selectedEventId) ?? null} saving={saving} close={() => setModal(null)} submit={submit} initialConnectionPlatform={connectionPlatform} />}
    </div>
  );
}

type PaperTableRow = {
  paper: DashboardData["manuscripts"][number];
  paperState: DashboardData["paperStates"][number];
  attempts: DashboardSubmission[];
  current: DashboardSubmission | null;
  journalRanking: JournalRanking | null;
};

function paperTableCellClass(key: TableColumnKey): string {
  if (key === "paper") return "manuscript-cell";
  if (key === "journal") return "journal-cell";
  if (key === "status") return "status-cell";
  if (key === "statusDate") return "website-date-cell";
  if (key === "lastChecked") return "date-cell";
  if (key === "days" || key === "attempts") return "number-cell";
  if (key === "jcr" || key === "xinrui") return "ranking-cell";
  return "";
}

export function paperTableCell(key: TableColumnKey, { paper, paperState, attempts, current, journalRanking }: PaperTableRow, locale: UiLocale = "zh"): ReactNode {
  if (key === "paper") return <><b title={paper.title}>{paper.title}</b><small>{paper.reference}{current?.externalSubmissionId ? ` · ${current.externalSubmissionId}` : ""}</small><em>{paperState.reason}</em></>;
  if (key === "journal") return <><b title={current?.journalName}>{current?.journalName ?? "No submission"}</b><small title={current?.platformName ?? undefined}>{current ? current.platformName ?? "Manual tracking" : "Paper record only"}</small></>;
  if (key === "status") return current ? <><StatusPill status={current.normalizedStatus} /><small title={current.rawStatus}>{current.rawStatus}</small></> : <><StatusPill status={paper.status} /><small>Paper status</small></>;
  if (key === "statusDate") return <><b className="date-value">{formatDate(current?.statusDate ?? null)}</b><small>{current ? statusDateSourceLabel(current.statusDateSource) : "No submission date"}{current?.manualFields.includes("statusDate") && <i>Manual</i>}</small></>;
  if (key === "days") return current?.statusDate ? <><b className="metric-num">{daysSince(current.statusDate)}</b><small>days</small></> : <><b className="metric-num">—</b><small>Unavailable</small></>;
  if (key === "attempts") {
    const count = countableJournalAttempts(attempts).length;
    return <><b className="metric-num">{count}</b><small>{count === 1 ? "submission" : "submissions"}</small></>;
  }
  if (key === "lastChecked") return <><b className="date-value">{formatDate(current?.lastCheckedAt ?? null)}</b><small>{current ? adapterStatusLabel(current.adapterStatus) : "not monitored"}</small></>;
  if (key === "xinrui") {
    const xinrui = journalRanking?.xinrui;
    if (!xinrui) return <><b>—</b><small>{current ? (locale === "en" ? "Unlisted (XR-Scholar)" : "2026 新锐未收录") : "No submission"}</small></>;
    const tooltip = formatXinruiTooltip(xinrui, locale);
    return <><span className="xinrui-cell-badges" title={tooltip}><b className={`xinrui-badge t${xinrui.tier}`}>{formatXinruiTier(xinrui.tier, locale)}</b>{xinrui.top && <em className="xinrui-top-pill">Top</em>}</span><small title={tooltip}>{locale === "en" ? (xinrui.categoryEn ?? xinrui.category) : xinrui.category}</small></>;
  }
  const quartile = journalRanking?.quartiles[0];
  if (quartile && journalRanking?.jif != null) {
    const tooltip = formatJcrTooltip(journalRanking);
    return <><span className="jcr-cell-badges" title={tooltip}><b className={`jcr-badge ${quartile.toLowerCase()}`}>{quartile}</b><em className="jif-pill">IF {journalRanking.jif.toFixed(1)}</em></span><small title={tooltip}>{journalRanking.indexes.join(" / ") || "JCR"}</small></>;
  }
  return <>{quartile ? <b className={`jcr-badge ${quartile.toLowerCase()}`}>{quartile}</b> : <b>—</b>}<small>{quartile ? journalRanking?.indexes.join(" / ") || "JCR" : current ? "No JCR quartile recorded" : "No submission"}</small></>;
}

function SubmissionDetail({ submission, data, paperSubmissions, selectSubmission, setModal, setSelectedEventId, perform, desktopAccounts, refresh, saving, checkTracking, archive, remove }: { submission: DashboardSubmission; data: DashboardData; paperSubmissions: DashboardSubmission[]; selectSubmission: (id: string) => void; setModal: (modal: Modal) => void; setSelectedEventId: (id: string) => void; perform: (action: string, values: Record<string, unknown>) => Promise<void>; desktopAccounts: DesktopAccount[]; refresh: () => Promise<void>; saving: boolean; checkTracking: () => void; archive: () => void; remove: () => void }) {
  const [syncingCurrent, setSyncingCurrent] = useState(false);
  const [followUpDate, setFollowUpDate] = useState(() => localDateInput());
  const [editingFollowUpId, setEditingFollowUpId] = useState<string | null>(null);
  const [syncMessage, setSyncMessage] = useState<string | null>(null);
  const uiLocale: UiLocale = useMemo(() => detectUiLocale(), []);
  const isZh = uiLocale === "zh";
  const journal = data.journals.find((item) => item.id === submission.journalId) ?? null;
  const journalRanking = journal?.ranking ?? null;
  const history = data.history.filter((event) => event.submissionId === submission.id);
  const wait = assessSubmissionWait(data, submission);
  const followUps = (data.paperEvents ?? []).filter((event) => event.submissionId === submission.id && ["FOLLOW_UP_SENT", "FOLLOW_UP_REPLY"].includes(event.type))
    .sort((a, b) => b.occurredAt - a.occurredAt);
  const localBridge = typeof window !== "undefined" ? window.submissionManager : undefined;
  const desktopAccount = desktopAccountForSubmission(desktopAccounts, submission);
  const desktopCapability = desktopTrackingCapability(desktopAccount, submission);
  const automaticTrackingAvailable = submission.automaticTrackingAvailable || desktopCapability.available;
  const displayedTrackingMode = desktopCapability.configured ? "Verified platform account" : trackingModeLabel(submission.trackingMode);
  const displayedAccountLabel = desktopAccount?.label ?? submission.trackingCredentialLabel ?? "None";
  const displayedTrackingLabel = desktopCapability.available
    ? desktopAccount?.latestLog?.outcome === "SUCCESS" ? "Synced" : "Connected"
    : desktopCapability.configured && desktopAccount?.authState !== "CONNECTED" ? "Sign-in needed"
      : desktopCapability.configured && desktopAccount && !desktopAccount.enabled ? "Paused"
      : submission.automaticTrackingAvailable ? trackingLabel(submission.tracking?.outcome) : "Unavailable";
  const paperPreprintEvents = data.paperEvents
    .filter((event) => event.manuscriptId === submission.manuscriptId && ["RESEARCH_SQUARE", "SSRN"].includes(event.source) && event.type === "PREPRINT" && isPositivePreprintEvent(event.title))
    .sort((left, right) => right.occurredAt - left.occurredAt);
  const paperHistoryItems: Array<{ kind: "SUBMISSION"; date: number; submission: DashboardSubmission } | { kind: "PREPRINT"; date: number; event: DashboardData["paperEvents"][number] }> = [
    ...paperSubmissions.map((attempt) => ({ kind: "SUBMISSION" as const, date: paperHistoryDate(attempt), submission: attempt })),
    ...paperPreprintEvents.map((event) => ({ kind: "PREPRINT" as const, date: event.occurredAt, event })),
  ].sort((left, right) => right.date - left.date || (left.kind === "PREPRINT" ? -1 : 1));
  async function openOnly() {
    if (!submission.trackingUrl) return;
    if (localBridge && desktopAccount) await localBridge.openUrl(desktopAccount.id, submission.trackingUrl);
    else if (localBridge) await localBridge.openExternal(submission.trackingUrl);
    else window.open(submission.trackingUrl, "_blank", "noopener,noreferrer");
  }
  async function openAndUpdate() {
    if (!submission.trackingUrl || !localBridge || !desktopAccount) { setModal(localBridge ? "accounts" : "scan"); return; }
    await localBridge.openUrl(desktopAccount.id, submission.trackingUrl);
    const log = await localBridge.syncAccount(desktopAccount.id, submission.trackingUrl);
    await refresh();
    if (log.authState !== "CONNECTED") setModal("accounts");
  }
  async function syncCurrentSubmission() {
    if (!localBridge || !desktopAccount) { checkTracking(); return; }
    setSyncingCurrent(true);
    setSyncMessage(null);
    try {
      const log = await localBridge.syncAccount(desktopAccount.id, submission.trackingUrl ?? undefined);
      await refresh();
      if (log.outcome === "SUCCESS") {
        setSyncMessage(`Sync complete · ${log.manuscriptsFound} found · ${log.statusEventsAdded} new status event${log.statusEventsAdded === 1 ? "" : "s"}.`);
      } else {
        setSyncMessage(log.errorMessage ?? "Synchronization needs attention. Open the account settings to sign in again.");
        if (log.authState && log.authState !== "CONNECTED") setModal("accounts");
      }
    } catch (caught) {
      setSyncMessage(caught instanceof Error ? caught.message : "Synchronization could not be completed.");
    } finally {
      setSyncingCurrent(false);
    }
  }
  return <>
    <div className="detail-heading"><span className="journal-monogram">{(submission.journalShortName ?? submission.journalName).slice(0, 2).toUpperCase()}</span><div><p>{submission.journalName}</p><h3>{submission.manuscriptTitle}</h3></div></div>
    <StatusPill status={submission.normalizedStatus} large />
    {submission.trackingUrl && <>
      <div className={`tracking-card ${trackingTone(submission.tracking?.outcome)}`}>
        <div className="tracking-card-head"><div><span className="tracking-signal"></span><strong>Status tracking</strong></div><b>{displayedTrackingLabel}</b></div>
        {submission.tracking ? <>
          <p>{trackingSummary(submission)}</p>
          <dl>
            <div><dt>Platform</dt><dd>{submission.tracking.platformName ?? "Unknown"}</dd></div>
            <div><dt>Last run</dt><dd>{formatDateTime(submission.tracking.checkedAt)}</dd></div>
            {submission.tracking.detectedRawStatus && <div><dt>Observed</dt><dd>{submission.tracking.detectedRawStatus}</dd></div>}
            {submission.tracking.detectedStatusDate && <div><dt>Status date</dt><dd>{formatPublisherDate(submission.tracking.detectedStatusDate)}</dd></div>}
          </dl>
          {submission.tracking.outcome === "CHANGE_DETECTED" && submission.tracking.detectedNormalizedStatus && submission.tracking.detectedNormalizedStatus !== submission.normalizedStatus && <div className="tracking-suggestion"><span>Needs review</span><strong>{humanStatus(submission.tracking.detectedNormalizedStatus)}</strong><small>The saved submission ID could not be matched confidently.</small></div>}
        </> : desktopCapability.configured ? <p>{desktopCapability.available
          ? "This manuscript URL is monitored through the connected platform account. Synchronization updates this submission and its existing timeline."
          : "This manuscript is linked to a platform account, but the account must be signed in again before synchronization can continue."}</p>
          : <p>No public check has been run. The saved URL remains available for manual use.</p>}
        {!automaticTrackingAvailable && <p className="tracking-capability-note">{desktopCapability.reason ?? submission.trackingCapabilityReason} {submission.assistedTrackingAvailable ? "A user-assisted browser update is available." : "You can still open the journal page, edit its tracking information, or record a status manually."}</p>}
        {syncMessage && <p className="tracking-sync-message" role="status">{syncMessage}</p>}
        <div className={`tracking-card-actions ${automaticTrackingAvailable || submission.assistedTrackingAvailable || localBridge ? "" : "single"}`}>
          {automaticTrackingAvailable && <button type="button" className="primary-sync" onClick={() => void syncCurrentSubmission()} disabled={saving || syncingCurrent}>{syncingCurrent ? "Syncing…" : "Sync now"}</button>}
          <button type="button" onClick={() => void openOnly()}>Open only ↗</button>
          {(submission.assistedTrackingAvailable || localBridge) && <button type="button" onClick={() => void openAndUpdate()}>Open & update</button>}
        </div>
      </div>
    </>}
    <div className="detail-metrics-card" aria-label="Journal partition metrics">
      <div className="detail-metric-box">
        <span className="detail-metric-kicker">2026 JCR (2025 JIF)</span>
        {journalRanking?.quartiles[0] ? <>
          <div className="detail-metric-badges" title={formatJcrTooltip(journalRanking)}>
            <b className={`jcr-badge ${journalRanking.quartiles[0].toLowerCase()}`}>{journalRanking.quartiles[0]}</b>
            {journalRanking.jif != null && <em className="jif-pill">IF {journalRanking.jif.toFixed(1)}</em>}
          </div>
          <small className="detail-metric-line">{journalRanking.indexes.join(" / ") || "JCR"}{journalRanking.categoryRank ? ` · #${journalRanking.categoryRank}` : ""}</small>
          {journalRanking.categories && journalRanking.categories.length > 0 ? (
            <small className="detail-metric-sub">
              {journalRanking.categories.map((cat) => `${cat.name}${cat.jifQuartile ? ` ${cat.jifQuartile}` : ""}${cat.rank ? ` (${cat.rank})` : ""}`).join(" · ")}
            </small>
          ) : journalRanking.category ? (
            <small className="detail-metric-sub">{journalRanking.category}</small>
          ) : null}
        </> : <span className="detail-metric-empty">{isZh ? "未收录 / Unclassified" : "Unclassified"}</span>}
      </div>
      <div className="detail-metric-box">
        <span className="detail-metric-kicker">{isZh ? "2026 新锐分区" : "2026 XR-Scholar"}</span>
        {journalRanking?.xinrui ? <>
          <div className="detail-metric-badges" title={formatXinruiTooltip(journalRanking.xinrui, uiLocale)}>
            <b className={`xinrui-badge t${journalRanking.xinrui.tier}`}>{formatXinruiTier(journalRanking.xinrui.tier, uiLocale)}</b>
            {journalRanking.xinrui.top && <em className="xinrui-top-pill">Top</em>}
          </div>
          <small className="detail-metric-line">{isZh ? `大类：${journalRanking.xinrui.category}` : `Field: ${journalRanking.xinrui.categoryEn ?? journalRanking.xinrui.category}`}</small>
          {journalRanking.xinrui.subcategories && journalRanking.xinrui.subcategories.length > 0 && (
            <small className="detail-metric-sub">
              {isZh
                ? `小类：${journalRanking.xinrui.subcategories.map((sub) => `${sub.name} ${sub.tier}区`).join(" · ")}`
                : `Subfields: ${journalRanking.xinrui.subcategories.map((sub) => `${sub.nameEn ?? sub.name} Tier ${sub.tier}`).join(" · ")}`}
            </small>
          )}
        </> : <span className="detail-metric-empty">{isZh ? "2026 新锐未收录" : "Unlisted (2026)"}</span>}
      </div>
    </div>
    <dl className="detail-list">
      <div><dt>Submission ID</dt><dd>{submission.externalSubmissionId ?? "Not recorded"}</dd></div>
      <div><dt>Platform</dt><dd>{submission.platformName ?? "Manual"}</dd></div>
      <div><dt>Site / connection</dt><dd>{submission.siteKey?.toUpperCase() ?? "Journal default"}</dd></div>
      <div><dt>Submitted</dt><dd>{formatDate(submission.submittedAt)}</dd></div>
      <div><dt>Time since submission</dt><dd>{submission.submittedAt ? `${daysSince(submission.submittedAt)} days` : "—"}</dd></div>
      <div><dt>Status date</dt><dd>{formatDate(submission.statusDate)} <small>{statusDateSourceLabel(submission.statusDateSource)}</small>{submission.manualFields.includes("statusDate") && <ManualReset field="statusDate" submissionId={submission.id} saving={saving} perform={perform} />}</dd></div>
      <div><dt>Days in current stage</dt><dd>{submission.statusDate ? `${daysSince(submission.statusDate)} days` : "—"}</dd></div>
      <div><dt>Deadline</dt><dd className={deadlineTone(submission.deadlineAt)}>{formatDate(submission.deadlineAt)} {deadlineLabel(submission.deadlineAt)}</dd></div>
      <div><dt>Source</dt><dd>{submission.confidence === "MANUAL" ? "Manual" : submission.trackingMode === "PUBLIC_URL" ? "Journal URL" : "Journal account"} · {submission.confidence.toLowerCase()}</dd></div>
      <div><dt>Tracking mode</dt><dd>{displayedTrackingMode}</dd></div>
      <div><dt>Journal account</dt><dd>{displayedAccountLabel}</dd></div>
    </dl>
    {wait && <div className="decision-wait-card"><strong>Time without progress · {wait.elapsedDays} / {wait.expectedDays} days</strong><p>{wait.startLabel}: {formatDate(wait.startedAt)}{wait.estimatedStart ? " · estimated start" : ""}</p><p>Long wait starts after 12 weeks (84 days) without workflow progress. New progress resets this clock. An editorial reply starts a two-month follow-up window.</p>{wait.lastFollowUpAt && <p>Follow-up correspondence: {formatDate(wait.lastFollowUpAt)} · {wait.graceActive ? "Grace until" : "Grace ended"} {formatDate(wait.graceUntil)}</p>}<p>Long wait eligible from: {formatDate(wait.nextReminderAt)}</p>
      <form className="follow-up-form" onSubmit={(event) => { event.preventDefault(); void perform("recordFollowUp", { submissionId: submission.id, sentDate: followUpDate, ...(editingFollowUpId ? { eventId: editingFollowUpId } : {}) }); }}>
        <label>Follow-up sent date<input type="date" aria-label="Follow-up sent date" value={followUpDate} max={localDateInput()} required onChange={(event) => setFollowUpDate(event.target.value)} /></label>
        <button type="submit" disabled={saving}>{editingFollowUpId ? "Save corrected date" : "Record follow-up sent"}</button>
        {editingFollowUpId && <button type="button" onClick={() => { setEditingFollowUpId(null); setFollowUpDate(localDateInput()); }}>Cancel correction</button>}
      </form><small>Records an email already sent. Adds 2 calendar months from that date.</small>
      {followUps.length > 0 && <details className="follow-up-history"><summary>Follow-up records ({followUps.length})</summary>{followUps.map((event) => <div key={event.id}><span>{formatDate(event.occurredAt)} · {event.type === "FOLLOW_UP_REPLY" ? "Editorial reply received · two-month grace" : "Status inquiry sent"}</span>{event.type === "FOLLOW_UP_SENT" && <button type="button" disabled={saving} onClick={() => { setEditingFollowUpId(event.id); setFollowUpDate(new Date(event.occurredAt * 1000).toISOString().slice(0, 10)); }}>Correct date</button>}</div>)}</details>}
    </div>}
    {paperHistoryItems.length > 1 && <div className="paper-attempts"><h4>Paper submission history · newest first</h4>{paperHistoryItems.map((item, index) => item.kind === "SUBMISSION"
      ? <button type="button" key={item.submission.id} className={item.submission.id === submission.id ? "selected" : ""} onClick={() => selectSubmission(item.submission.id)}><span>{index + 1}</span><div><strong>{item.submission.journalName}</strong><small>{formatDate(item.submission.submittedAt)} · {humanStatus(item.submission.normalizedStatus)} · latest status {formatDate(item.submission.statusDate)}</small></div>{data.manuscripts.find((paper) => paper.id === submission.manuscriptId)?.currentSubmissionId === item.submission.id && <em>Current</em>}</button>
      : <button type="button" key={item.event.id} className="preprint-record" onClick={() => { if (!item.event.notes) return; if (localBridge) void localBridge.openExternal(item.event.notes); else window.open(item.event.notes, "_blank", "noopener,noreferrer"); }}><span>{index + 1}</span><div><strong>{preprintSourceLabel(item.event.source)} preprint</strong><small>{formatDate(item.event.occurredAt)} · {item.event.title}</small></div><em>Preprint</em></button>)}</div>}
    <div className="mini-timeline"><h4>Submission status timeline · newest first</h4><div className="mini-timeline-list">{history.slice().sort((left, right) => (right.statusAt ?? right.detectedAt) - (left.statusAt ?? left.detectedAt) || right.detectedAt - left.detectedAt).map((event) => <div key={event.id}><span></span><time>{formatDate(event.statusAt)}</time><p>{event.rawStatus}<small>{event.statusDateSource === "JOURNAL" ? "Journal status date" : event.statusDateSource === "MANUAL" ? "Manually confirmed date" : event.statusDateSource === "SUBMISSION" ? "Estimated from the journal's submission date" : "Journal date not supplied"} · first detected {formatDateTime(event.detectedAt)}{event.observationCount > 1 ? ` · ${event.observationCount} observations, last ${formatDateTime(event.lastDetectedAt)}` : ""}{event.manualFields.length ? " · manually corrected" : ""}</small></p><button onClick={() => { setSelectedEventId(event.id); setModal("event"); }}>Edit</button></div>)}</div></div>
    {data.paperEvents.some((event) => event.manuscriptId === submission.manuscriptId && event.source === "RESEARCH_SQUARE") && <div className="mini-timeline"><h4>Research Square paper activity · newest first</h4><div className="mini-timeline-list">{data.paperEvents.filter((event) => event.manuscriptId === submission.manuscriptId && event.source === "RESEARCH_SQUARE").slice().sort((left, right) => right.occurredAt - left.occurredAt).map((event) => <div key={event.id}><span></span><time>{formatDate(event.occurredAt)}</time><p>{event.title}<small>{event.type === "VERSION" ? "Article version" : event.type === "PREPRINT" ? "Preprint activity" : "External progress"} · same paper, separate from journal status</small></p></div>)}</div></div>}
    {data.paperEvents.some((event) => event.manuscriptId === submission.manuscriptId && event.source === "SSRN") && <div className="mini-timeline"><h4>SSRN preprint activity · newest first</h4><div className="mini-timeline-list">{data.paperEvents.filter((event) => event.manuscriptId === submission.manuscriptId && event.source === "SSRN").slice().sort((left, right) => right.occurredAt - left.occurredAt).map((event) => <div key={event.id}><span></span><time>{formatDate(event.occurredAt)}</time><p>{event.title}<small>{event.type === "PREPRINT" ? "Public preprint" : "SSRN progress"} · same paper, separate from journal status</small></p></div>)}</div></div>}
    <div className="detail-actions"><button onClick={() => setModal("edit")}>Edit record</button>{localBridge ? <button onClick={() => setModal("accounts")}>Account & schedule</button> : automaticTrackingAvailable ? <button onClick={() => setModal("tracking")}>Automatic tracking</button> : ["snapp", "scholarone", "editorial-manager"].includes(submission.platformKey ?? "") ? <button onClick={() => setModal("credential")}>Configure tracking</button> : null}<button onClick={() => setModal("status")}>Update status</button><button onClick={() => setModal("deadline")}>Add deadline</button><button onClick={() => setModal("message")}>Add correspondence</button>{data.manuscripts.find((paper) => paper.id === submission.manuscriptId)?.currentSubmissionId !== submission.id && <button onClick={() => void perform("setCurrentSubmission", { submissionId: submission.id })}>Make current</button>}<button className="quiet" onClick={archive}>{submission.archived ? "Restore" : "Archive"}</button><button className="danger" onClick={remove}>Delete permanently</button></div>
  </>;
}

function ModalForm({ modal, data, selected, selectedEvent, saving, close, submit, initialConnectionPlatform }: { modal: Exclude<Modal, null | "accounts">; data: DashboardData; selected: DashboardSubmission | null; selectedEvent: DashboardData["history"][number] | null; saving: boolean; close: () => void; submit: (action: string, values: Record<string, unknown>) => Promise<void>; initialConnectionPlatform: ConnectionPlatform }) {
  const [creatingManuscript, setCreatingManuscript] = useState(false);
  if (modal === "records") return <RecordsModal data={data} saving={saving} close={close} submit={submit} />;
  if (modal === "credential") return <ConnectionModal data={data} saving={saving} close={close} submit={submit} initialPlatform={initialConnectionPlatform} />;
  if (modal === "scan") return selected ? <AssistedScanModal submission={selected} close={close} /> : null;
  const action = ({ manuscript: "createManuscript", journal: "createJournal", submission: "createSubmission", edit: "editSubmission", event: "editStatusEvent", status: "updateStatus", deadline: "createDeadline", message: "addCorrespondence", tracking: "configureTracking" } as const)[modal];
  const selectedPlatform = trackingUrlPlatform(selected?.trackingUrl);
  const trackingOptions = selectedPlatform === "editorial-manager"
    ? [["ACCOUNT_SESSION","Connected Editorial Manager account"],["PUBLIC_URL","Public tracking URL"],["MANUAL","Manual tracking / paused"]]
    : selectedPlatform === "snapp"
      ? [["ACCOUNT_SESSION","Connected Springer Nature account"],["PUBLIC_URL","Public direct URL only"],["MANUAL","Manual tracking / paused"]]
      : selectedPlatform === "scholarone"
        ? [["ACCOUNT_SESSION","Connected ScholarOne Author account"],["PUBLIC_URL","ScholarOne URL only"],["MANUAL","Manual tracking / paused"]]
        : [["PUBLIC_URL","Public tracking URL"],["MANUAL","Manual tracking / paused"]];
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    void submit(action, values);
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <div className="modal-header"><div><p className="eyebrow">SUBMISSION WORKFLOW</p><h2 id="modal-title">{modalTitle(modal)}</h2></div><button type="button" onClick={close} aria-label="Close dialog">×</button></div>
      <form onSubmit={onSubmit}>
        {modal === "manuscript" && <><Field label="Internal reference" name="reference" placeholder="e.g. AK-2026-01" required /><Field label="Manuscript title" name="title" placeholder="Full working title" required /><Field label="Manuscript type" name="type" placeholder="Research Article" /><TextArea label="Notes" name="notes" /></>}
        {modal === "journal" && <><Field label="Journal name" name="name" required /><div className="form-grid"><Field label="Short name" name="shortName" /><Field label="Publisher" name="publisher" /></div><Select label="Platform" name="platform" options={[["manual","Manual / unknown"],["scholarone","ScholarOne Manuscripts"],["editorial-manager","Editorial Manager / Elsevier"],["snapp","Springer Nature Snapp"],["taylor-francis","Taylor & Francis Submission Portal"],["mdpi","MDPI SuSy"],["ojs","OJS"],["custom","Custom system"]]} /><Field label="Submission URL" name="submissionUrl" type="url" placeholder="https://…" /><p className="form-note">Recognized URL families include manuscriptcentral.com, editorialmanager.com (including Elsevier journals), submission.springernature.com, rp.tandfonline.com, and susy.mdpi.com.</p></>}
        {modal === "submission" && <><label className="field"><span>Manuscript<i>*</i></span><select name="manuscriptId" required onChange={(event) => setCreatingManuscript(event.target.value === "__new__")}><option value="">Select a manuscript</option>{data.manuscripts.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.reference} · {item.title}</option>)}<option value="__new__">＋ Create a new manuscript…</option></select></label>{creatingManuscript && <Field label="New manuscript title" name="newManuscriptTitle" placeholder="Full working title" required />}<Select label="Journal" name="journalId" required options={data.journals.filter((item) => !item.archived).map((item) => [item.id, item.name])} /><div className="form-grid"><Field label="Submission ID" name="externalId" /><Field label="Submission date" name="submittedAt" type="date" /></div><Field label="Tracking URL" name="trackingUrl" type="url" placeholder="Journal submission or tracking URL" /><div className="form-grid"><Field label="Current journal status" name="rawStatus" defaultValue="Submitted" required /><StatusSelect /></div><p className="form-note">Select an existing paper or create a new local paper by title. The paper does not need to exist on an external platform first.</p></>}
        {modal === "edit" && selected && <><input type="hidden" name="submissionId" value={selected.id} /><Select label="Underlying paper" name="manuscriptId" defaultValue={selected.manuscriptId} options={data.manuscripts.filter((item) => !item.archived).map((item) => [item.id, `${item.reference} · ${item.title}`])} /><Field label="Manuscript title" name="manuscriptTitle" defaultValue={selected.manuscriptTitle} /><Select label="Journal" name="journalId" defaultValue={selected.journalId} options={data.journals.filter((item) => !item.archived).map((item) => [item.id, item.name])} /><div className="form-grid"><Field label="Submission ID" name="externalId" defaultValue={selected.externalSubmissionId ?? ""} /><Field label="Submission date" name="submittedAt" type="date" defaultValue={dateInputValue(selected.submittedAt)} /></div><Field label="Tracking URL" name="trackingUrl" type="url" defaultValue={selected.trackingUrl ?? ""} /><div className="form-grid"><Field label="Raw journal status" name="rawStatus" defaultValue={selected.rawStatus} /><StatusSelect defaultValue={selected.normalizedStatus} /></div><div className="form-grid"><Field label="Status date" name="statusDate" type="date" defaultValue={dateInputValue(selected.statusDate)} /><Field label="Revision deadline" name="deadlineDate" type="date" defaultValue={dateInputValue(selected.deadlineAt)} /></div><Field label="Decision" name="decisionType" placeholder="e.g. Reject, Accept, Revise" /><label className="checkbox-field"><input type="checkbox" name="makeCurrent" defaultChecked={Boolean(data.manuscripts.find((paper) => paper.id === selected.manuscriptId)?.currentSubmissionManuallySelected && data.manuscripts.find((paper) => paper.id === selected.manuscriptId)?.currentSubmissionId === selected.id)} /><span>Lock this as the paper&apos;s current submission</span></label>{(selected.manualFields.length > 0 || data.manuscripts.find((paper) => paper.id === selected.manuscriptId)?.manualFields.includes("title")) && <div className="manual-overrides"><strong>Manual corrections</strong><p>These values will survive refresh. Restore any field to its latest imported value:</p><div>{selected.manualFields.map((field) => <button type="button" key={field} disabled={saving} onClick={() => void submit("resetSubmissionField", { submissionId: selected.id, fieldName: field })}>{editableFieldLabel(field)} · restore automatic</button>)}{data.manuscripts.find((paper) => paper.id === selected.manuscriptId)?.manualFields.includes("title") && <button type="button" disabled={saving} onClick={() => void submit("resetSubmissionField", { submissionId: selected.id, fieldName: "title" })}>Title · restore automatic</button>}</div></div>}<p className="form-note">Blank fields do not erase saved information. Only values that actually changed become manual corrections; those values take precedence over future imports.</p></>}
        {modal === "event" && selectedEvent && <><input type="hidden" name="eventId" value={selectedEvent.id} /><Field label="Timeline date" name="statusDate" type="date" defaultValue={dateInputValue(selectedEvent.statusAt)} /><Field label="Raw platform status" name="rawStatus" defaultValue={selectedEvent.rawStatus} /><StatusSelect defaultValue={selectedEvent.normalizedStatus} /><TextArea label="Correction note" name="notes" />{selectedEvent.manualFields.length > 0 && <div className="manual-overrides"><strong>Manual timeline corrections</strong><p>Restore a field to the latest value captured from the journal:</p><div>{selectedEvent.manualFields.map((field) => <button type="button" key={field} disabled={saving} onClick={() => void submit("resetStatusEventField", { eventId: selectedEvent.id, fieldName: field })}>{editableFieldLabel(field)} · restore automatic</button>)}</div></div>}<p className="form-note">This corrects the event in place and preserves its imported identity, so refresh will not create a duplicate event.</p></>}
        {modal === "status" && <><input type="hidden" name="submissionId" value={selected?.id ?? ""} /><Field label="Status date" name="statusDate" type="date" defaultValue={dateInputValue(selected?.statusDate ?? null)} /><Field label="Raw platform status" name="rawStatus" defaultValue={selected?.rawStatus} required /><StatusSelect defaultValue={selected?.normalizedStatus} /><TextArea label="Notes / manual interpretation" name="notes" /><p className="form-note">This appends a new event to the same submission. The date and status remain manually authoritative during refresh.</p></>}
        {modal === "deadline" && <><input type="hidden" name="submissionId" value={selected?.id ?? ""} /><Field label="Deadline" name="dueDate" type="date" required /><Field label="Revision type" name="revisionType" placeholder="Minor revision" /><TextArea label="Notes" name="notes" /></>}
        {modal === "message" && <><input type="hidden" name="submissionId" value={selected?.id ?? ""} /><Select label="Correspondence type" name="type" options={[["DECISION_LETTER","Decision letter"],["TECHNICAL_CHECK","Technical check request"],["REVISION_REQUEST","Revision request"],["ACCEPTANCE","Acceptance email"],["EDITORIAL","Editorial correspondence"],["REVIEWER_REPORT","Reviewer report"]]} /><div className="form-grid"><Field label="Subject" name="subject" /><Field label="Sender" name="sender" /></div><TextArea label="Original message" name="body" required rows={8} /><p className="form-note">Original text is preserved. No extracted value becomes authoritative without confirmation.</p></>}
        {modal === "tracking" && <><input type="hidden" name="submissionId" value={selected?.id ?? ""} /><Select label="Tracking method" name="mode" defaultValue={["editorial-manager", "scholarone", "snapp"].includes(selectedPlatform) ? selected?.trackingMode : selected?.trackingMode === "MANUAL" ? "MANUAL" : "PUBLIC_URL"} options={trackingOptions} />{["editorial-manager", "scholarone", "snapp"].includes(selectedPlatform) && <Select label="Journal account" name="credentialId" defaultValue={selected?.trackingCredentialId ?? ""} options={[["","No account selected"], ...data.credentials.filter((credential) => credential.platformKey === selectedPlatform && credential.kind !== "DIRECT_URL").map((credential) => [credential.id, credential.label])]} />}<Select label="Check interval" name="intervalMinutes" defaultValue={String(selected?.trackingIntervalMinutes ?? 1440)} options={[["1440","Every 24 hours"],["720","Every 12 hours"],["4320","Every 3 days"],["10080","Every 7 days"],["0","Check only when I ask"]]} /><p className="form-note">{selectedPlatform === "snapp" ? "The reusable Springer Nature account authenticates first; this submission keeps its own direct URL. Normal email → password → manuscript redirects are allowed, and Show history remains available as a browser supplement when the page renders history only after a click." : selectedPlatform === "scholarone" ? "Select the connected ScholarOne Author account to scan Submitted Manuscripts and match the saved submission ID. URL-only mode remains available when the page is public." : "Due checks run while the dashboard is open. When the saved submission ID is matched confidently, status changes are added to the timeline automatically."}</p></>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Cancel</button><button className="button primary" disabled={saving}>{saving ? "Saving…" : "Save record"}</button></div>
      </form>
    </section>
  </div>;
}

const SCHOLARONE_JOURNALS: ReadonlyArray<readonly [string, string]> = [];

const SNAPP_SUBMISSIONS: readonly string[] = [];

function DesktopAccountsModal({ accounts, data, initialPlatform, close, refresh, setError, setNotice }: {
  accounts: DesktopAccount[]; data: DashboardData; initialPlatform: ConnectionPlatform; close: () => void; refresh: () => Promise<void>;
  setError: (value: string | null) => void; setNotice: (value: string | null) => void;
}) {
  const [platform, setPlatform] = useState<DesktopPlatformKey>(initialPlatform);
  const [busy, setBusy] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [modalNotice, setModalNotice] = useState<string | null>(null);
  const scholarOneSites = data.journals
    .filter((journal) => !journal.archived && journal.platformKey === "scholarone" && journal.submissionUrl)
    .map((journal) => [journal.submissionUrl!, journal.name] as const);
  // The desktop connector is journal-agnostic. Suggestions come only from the
  // researcher's Journal database; the three legacy demo sites below remain
  // confined to the older assisted web workflow.
  const availableScholarOneSites = [...new Map(
    scholarOneSites.map(([url, name]) => [scholarOneSiteIdentity(url), [url, name] as const]),
  ).values()];
  const nextScholarOneSite = availableScholarOneSites.find(([url]) => !accounts.some((account) => account.platformKey === "scholarone" && scholarOneSiteIdentity(account.loginUrl) === scholarOneSiteIdentity(url)))
    ?? availableScholarOneSites[0];
  const nextPlatformAccountNumber = accounts.filter((account) => account.platformKey === platform).length + 1;
  const defaults = desktopPlatformDefaults(platform, nextScholarOneSite, nextPlatformAccountNumber);
  async function action(label: string, callback: () => Promise<unknown>, success?: string): Promise<boolean> {
    setBusy(label); setError(null); setModalError(null); setModalNotice(null);
    try {
      await callback();
      await refresh();
      if (success) { setNotice(success); setModalNotice(success); }
      return true;
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "The local connector action failed.";
      setError(message);
      setModalError(message);
      return false;
    } finally { setBusy(null); }
  }
  async function synchronizeAccount(account: DesktopAccount, targetUrl?: string) {
    const log = await window.submissionManager!.syncAccount(account.id, targetUrl);
    if (log.outcome === "SUCCESS") return log;
    if (log.outcome === "LOGIN_REQUIRED" || log.authState === "LOGIN_REQUIRED" || log.authState === "SESSION_EXPIRED") {
      throw new Error(`${account.label} needs sign-in. Use Re-login; normal synchronization will stay in the background.`);
    }
    throw new Error(log.errorMessage ?? `${account.label} could not be synchronized.`);
  }
  function connect(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const input: CreateDesktopAccountInput = {
      platformKey: String(form.get("platformKey")) as DesktopPlatformKey,
      label: String(form.get("label") ?? "").trim(),
      loginUrl: String(form.get("loginUrl") ?? "").trim(),
      dashboardUrl: String(form.get("dashboardUrl") ?? "").trim() || null,
      intervalMinutes: Number(form.get("intervalMinutes") ?? 720),
      username: String(form.get("username") ?? "").trim() || null,
      password: String(form.get("password") ?? "") || null,
      targetUrls: String(form.get("targetUrls") ?? "").split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
    };
    void action("create", () => window.submissionManager!.connectAccount(input), "A private browser profile was created. Complete the normal platform login, then choose Finish login.");
  }
  function updateAccount(event: FormEvent<HTMLFormElement>, account: DesktopAccount) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const clearCredentials = form.get("clearCredentials") === "1";
    const password = String(form.get("password") ?? "") || null;
    void action(account.id, () => window.submissionManager!.updateAccount(account.id, {
      label: String(form.get("label") ?? "").trim(),
      loginUrl: String(form.get("loginUrl") ?? "").trim(),
      dashboardUrl: String(form.get("dashboardUrl") ?? "").trim() || null,
      username: String(form.get("username") ?? "").trim() || null,
      password,
      clearCredentials,
      targetUrls: String(form.get("targetUrls") ?? "").split(/\r?\n/).map((value) => value.trim()).filter(Boolean),
    }), clearCredentials
      ? `${account.label} saved password was removed.`
      : password
        ? `${account.label} password and connection details were updated.`
        : `${account.label} connection details were updated.`).then((ok) => { if (ok) setEditingId(null); });
  }
  async function disconnectAccount(account: DesktopAccount) {
    setBusy(`disconnect:${account.id}`); setError(null);
    try {
      const impact = await window.submissionManager!.previewDisconnect(account.id);
      const detail = impact.submissions > 0
        ? `This will permanently delete ${impact.submissions} submission record${impact.submissions === 1 ? "" : "s"}, ${impact.statusEvents} status event${impact.statusEvents === 1 ? "" : "s"}, ${impact.deadlines} deadline${impact.deadlines === 1 ? "" : "s"}, and ${impact.correspondence} correspondence item${impact.correspondence === 1 ? "" : "s"}. Papers that have no other journal submissions will also be deleted. This cannot be undone.`
        : "No tracked journal submissions are linked to this account. Its saved browser session and credentials will be removed.";
      if (!window.confirm(`Disconnect ${account.label}?\n\n${detail}`)) return;
      await window.submissionManager!.disconnectAccount(account.id);
      await refresh();
      setNotice(`${account.label} was disconnected and its linked submission records were removed.`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "The account could not be disconnected.");
    } finally { setBusy(null); }
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal records-modal desktop-accounts-modal" role="dialog" aria-modal="true" aria-labelledby="desktop-accounts-title">
      <div className="modal-header"><div><p className="eyebrow">LOCAL BROWSER CONNECTIONS</p><h2 id="desktop-accounts-title">Accounts & authenticated sessions</h2></div><button type="button" onClick={close} aria-label="Close dialog">×</button></div>
      {modalError && <div className="banner error" role="alert"><span>{modalError}</span><button type="button" onClick={() => setModalError(null)}>×</button></div>}
      {modalNotice && <div className="banner" role="status"><span>{modalNotice}</span><button type="button" onClick={() => setModalNotice(null)}>×</button></div>}
      <div className="desktop-account-intro"><strong>Use the managed verification window, or save credentials for supported automatic login.</strong><p>Saved credentials are encrypted by macOS and never appear in status history, logs, or backups. Detecting a successful login updates the connection and starts a background synchronization, but the verification website remains open until you choose Hide &amp; return or close it yourself.</p></div>
      <div className="connected-accounts desktop-account-list">
        <strong>Configured accounts</strong>
        {accounts.length === 0 && <p className="form-note">No local browser account has been configured yet.</p>}
        {accounts.map((account) => <div className="desktop-account-row" key={account.id}>
          <div><span className={`desktop-auth-state ${desktopAuthTone(account.authState)}`}>{desktopAuthLabel(account.authState)}</span><strong>{account.label}</strong><small>{desktopPlatformCategory(account.platformKey) === "PREPRINT" ? "Preprint platform" : "Journal platform"} · {desktopPlatformLabel(account.platformKey)} · {account.lastSuccessfulSyncAt ? `last synced ${formatDateTime(account.lastSuccessfulSyncAt)}` : "never synced"}</small>{account.platformKey === "scholarone" && <small>Independent cookie session · {scholarOneSiteLabel(account.loginUrl)}</small>}{account.platformKey === "taylor-francis" && <small>Independent Taylor &amp; Francis session · {account.linkedSubmissionIds?.length ?? 0} linked submission{account.linkedSubmissionIds?.length === 1 ? "" : "s"}</small>}{account.lastErrorMessage && <em>{account.lastErrorCode}: {account.lastErrorMessage}</em>}</div>
          <aside>
            <button type="button" disabled={Boolean(busy)} onClick={() => void action(account.id, () => window.submissionManager!.openAccount(account.id))}>Open</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => setEditingId((value) => value === account.id ? null : account.id)}>Edit</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void action(account.id,
              () => synchronizeAccount(account),
              `${account.label} background synchronization finished.`)}>{busy === account.id ? "Starting…" : "Sync now"}</button>
            <button type="button" disabled={Boolean(busy)} onClick={() => void action(account.id, () => window.submissionManager!.reloginAccount(account.id))}>Re-login</button>
            {account.authState !== "CONNECTED" && <button type="button" disabled={Boolean(busy)} onClick={() => void action(account.id, () => window.submissionManager!.finishLogin(account.id), `${account.label} authentication was checked.`)}>Finish login</button>}
            <button type="button" className="danger-link" disabled={Boolean(busy)} onClick={() => void disconnectAccount(account)}>Disconnect</button>
          </aside>
          {editingId === account.id && <form className="desktop-account-edit" onSubmit={(event) => updateAccount(event, account)}>
            <Field label="Account label" name="label" defaultValue={account.label} required />
            <div className="form-grid"><Field label="Login URL" name="loginUrl" type="url" defaultValue={account.loginUrl} required /><Field label={account.platformKey === "snapp" ? "SNAPP platform page" : "Author dashboard URL"} name="dashboardUrl" type="url" defaultValue={account.dashboardUrl ?? ""} /></div>
            <div className="form-grid"><Field label={account.hasStoredCredentials ? `${account.platformKey === "research-square" ? "Research Square email" : account.platformKey === "ssrn" ? "SSRN email" : "Username or email"} (leave blank to keep saved)` : account.platformKey === "research-square" ? "Research Square email" : account.platformKey === "ssrn" ? "SSRN email" : "Username or email"} name="username" placeholder={account.usernameHint ?? "Account username"} autoComplete="username" /><Field label={account.hasStoredCredentials ? "New password (leave blank to keep saved password)" : "Password"} name="password" type="password" autoComplete="new-password" /></div>
            {account.hasStoredCredentials && <label className="desktop-schedule"><input type="checkbox" name="clearCredentials" value="1" /><span>Remove saved password (stop auto-filling on login)</span></label>}
            {account.platformKey === "snapp" && <label className="field"><span>SNAPP manuscript URLs — one per line</span><textarea name="targetUrls" rows={4} defaultValue={account.targetUrls.join("\n")} /></label>}
            <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setEditingId(null)}>Cancel</button><button className="button primary" disabled={Boolean(busy)}>Save account</button></div>
          </form>}
          {account.platformKey === "snapp" && account.targetUrls.length > 0 && (() => {
            const snappRows = account.targetUrls.map((targetUrl) => {
              const submission = data.submissions.find((item) => sameSnappTarget(item.trackingUrl, targetUrl));
              const skippedInAutoSync = Boolean(submission && (submission.archived || ["REJECTED", "WITHDRAWN", "PUBLISHED"].includes(submission.normalizedStatus)));
              return { targetUrl, submission, skippedInAutoSync };
            });
            const activeCount = snappRows.filter((row) => !row.skippedInAutoSync).length;
            const skippedCount = snappRows.length - activeCount;
            return <div className="snapp-target-list">
              <strong>SNAPP submissions tracked with this account · {snappRows.length} ({activeCount} active{skippedCount > 0 ? ` · ${skippedCount} closed skipped in auto-sync` : ""})</strong>
              {snappRows.map(({ targetUrl, submission, skippedInAutoSync }) => <div className="snapp-target-row" key={targetUrl}>
                <div><b>{submission?.journalName ?? "Journal will be read from this submission page"}</b><span>{submission?.manuscriptTitle ?? snappTargetId(targetUrl)}</span><small>{submission ? `${submission.rawStatus} · ${formatDate(submission.statusDate)}${skippedInAutoSync ? " · Auto-sync skipped" : ""}` : snappTargetId(targetUrl)}</small></div>
                <aside><button type="button" disabled={Boolean(busy)} onClick={() => void action(`${account.id}:open:${targetUrl}`, () => window.submissionManager!.openUrl(account.id, targetUrl))}>Open</button><button type="button" disabled={Boolean(busy)} onClick={() => void action(`${account.id}:sync:${targetUrl}`, () => synchronizeAccount(account, targetUrl), `${submission?.journalName ?? "SNAPP submission"} synchronization finished.`)}>Sync this</button></aside>
              </div>)}
            </div>;
          })()}
          {account.authState === "CONNECTED" && <label className="desktop-schedule"><input type="checkbox" checked={account.enabled} onChange={(event) => void action(account.id, () => window.submissionManager!.updateSchedule(account.id, account.intervalMinutes, event.target.checked))} /><span>Scheduled sync</span><select value={account.intervalMinutes} onChange={(event) => void action(account.id, () => window.submissionManager!.updateSchedule(account.id, Number(event.target.value), account.enabled))}><option value="360">Every 6 hours</option><option value="720">Every 12 hours</option><option value="1440">Every 24 hours</option><option value="4320">Every 3 days</option></select></label>}
          {account.latestLog && <DesktopSyncSummary log={account.latestLog} />}
        </div>)}
      </div>
      <form className="desktop-account-form" onSubmit={connect}>
        <strong>Add persistent browser account</strong>
        <label className="field"><span>Platform<i>*</i></span><select name="platformKey" value={platform} onChange={(event) => setPlatform(event.target.value as DesktopPlatformKey)}><optgroup label="Journal platforms"><option value="scholarone">ScholarOne Manuscripts</option><option value="snapp">Springer Nature SNAPP</option><option value="editorial-manager">Editorial Manager / Elsevier</option><option value="taylor-francis">Taylor &amp; Francis Submission Portal</option><option value="mdpi">MDPI SuSy</option></optgroup><optgroup label="Preprint platforms"><option value="research-square">Research Square</option><option value="ssrn">SSRN</option></optgroup></select></label>
        <div className="platform-preset-row">{(["research-square","ssrn","scholarone","snapp","editorial-manager","taylor-francis","mdpi"] as DesktopPlatformKey[]).map((key) => <button type="button" key={key} className={platform === key ? "selected" : ""} onClick={() => setPlatform(key)}>{desktopPlatformLabel(key)}</button>)}</div>
        <Field key={`${platform}-${defaults.loginUrl}-label`} label="Account label" name="label" defaultValue={defaults.label} required />
        <Field key={`${platform}-${defaults.loginUrl}-login`} label="Login URL" name="loginUrl" type="url" defaultValue={defaults.loginUrl} placeholder={platform === "editorial-manager" ? "https://www.editorialmanager.com/<journal-code>/default2.aspx" : platform === "scholarone" ? "https://mc.manuscriptcentral.com/<journal-code>" : "https://…"} required />
        <Field key={`${platform}-${defaults.loginUrl}-dashboard`} label={platform === "snapp" ? "SNAPP platform page" : "Author dashboard URL"} name="dashboardUrl" type="url" defaultValue={defaults.dashboardUrl} placeholder={platform === "editorial-manager" ? "https://www.editorialmanager.com/<journal-code>/default2.aspx" : platform === "scholarone" ? "https://mc.manuscriptcentral.com/<journal-code>" : "https://…"} />
        <div className="form-grid"><Field key={`${platform}-username`} label={platform === "snapp" ? "Springer Nature email" : platform === "research-square" ? "Research Square email" : platform === "ssrn" ? "SSRN email" : `${desktopPlatformLabel(platform)} username`} name="username" autoComplete="username" /><Field key={`${platform}-password`} label={`${desktopPlatformLabel(platform)} password`} name="password" type="password" autoComplete="current-password" /></div>
        {platform === "snapp" && <label className="field"><span>SNAPP manuscript URLs — one per line</span><textarea name="targetUrls" rows={4} defaultValue={SNAPP_SUBMISSIONS.join("\n")} placeholder="https://submission.springernature.com/submission-details/<uuid>" /></label>}
        <Select label="Sync interval" name="intervalMinutes" defaultValue="720" options={[["360","Every 6 hours"],["720","Every 12 hours"],["1440","Every 24 hours"],["4320","Every 3 days"]]} />
        <p className="form-note">All platform verification stays inside the application&apos;s managed website window. Each ScholarOne journal site and each Taylor &amp; Francis account gets a separate persistent Cookie and browser-storage profile. Taylor &amp; Francis submissions discovered by a synchronization are bound to the account that found them, so another account cannot take ownership of or delete those records. Normal and scheduled updates reuse the saved profile silently; they do not open a website. If a session really expires or MFA/CAPTCHA is required, the account is marked for attention and Re-login opens the manual flow.</p>
        <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Close</button><button className="button primary" disabled={Boolean(busy)}>{busy === "create" ? "Opening login…" : "Create profile & sign in"}</button></div>
      </form>
    </section>
  </div>;
}

function DesktopSyncSummary({ log }: { log: DesktopSyncLog }) {
  return <div className={`desktop-sync-summary ${log.outcome === "SUCCESS" ? "ok" : log.outcome === "RUNNING" ? "running" : "error"}`}><strong>{log.outcome === "SUCCESS" ? "Last synchronization" : log.outcome === "RUNNING" ? "Synchronization running" : "Last synchronization needs attention"}</strong><span>{formatDateTime(log.startedAt)} · {log.stage ?? "connector"}</span><small>Found {log.manuscriptsFound} · matched {log.matched} · unmatched {log.unmatched} · status events {log.statusEventsFound}{log.errorMessage ? ` · ${log.errorMessage}` : ""}</small></div>;
}

function desktopPlatformDefaults(platform: DesktopPlatformKey, scholarOneSite?: readonly [string, string], accountNumber = 1) {
  if (platform === "research-square") return { label: "Research Square", loginUrl: "https://www.researchsquare.com/login?redirect=%2Fhome", dashboardUrl: "https://www.researchsquare.com/home" };
  if (platform === "ssrn") return { label: "SSRN", loginUrl: "https://hq.ssrn.com/submissions/MyPapers.cfm", dashboardUrl: "https://hq.ssrn.com/submissions/MyPapers.cfm" };
  if (platform === "scholarone") {
    const [loginUrl, label] = scholarOneSite ?? ["", "ScholarOne journal"];
    return { label, loginUrl, dashboardUrl: loginUrl };
  }
  if (platform === "snapp") return { label: "Springer Nature / SNAPP", loginUrl: "https://submission.springernature.com/", dashboardUrl: "https://submission.springernature.com/" };
  if (platform === "taylor-francis") return { label: `Taylor & Francis account ${accountNumber}`, loginUrl: "https://rp.tandfonline.com/", dashboardUrl: "https://rp.tandfonline.com/" };
  if (platform === "mdpi") return { label: "MDPI SuSy", loginUrl: "https://susy.mdpi.com/", dashboardUrl: "https://susy.mdpi.com/user/manuscripts/status" };
  return { label: "Editorial Manager journal", loginUrl: "", dashboardUrl: "" };
}

function scholarOneSiteIdentity(value: string): string {
  try {
    const url = new URL(value);
    const site = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase() ?? "";
    return `${url.hostname.toLowerCase()}/${site}`;
  } catch { return value.trim().toLowerCase(); }
}

function scholarOneSiteLabel(value: string): string {
  try {
    const url = new URL(value);
    const site = url.pathname.split("/").filter(Boolean)[0] ?? "journal site";
    return `${url.hostname}/${site}`;
  } catch { return "journal site"; }
}

function ConnectionModal({ data, saving, close, submit, initialPlatform }: { data: DashboardData; saving: boolean; close: () => void; submit: (action: string, values: Record<string, unknown>) => Promise<void>; initialPlatform: ConnectionPlatform }) {
  const configuredScholarOne = data.journals.filter((journal) => !journal.archived && journal.platformKey === "scholarone" && journal.submissionUrl);
  const scholarOneOptions = configuredScholarOne.length
    ? configuredScholarOne.map((journal) => [journal.submissionUrl!, journal.name] as const)
    : SCHOLARONE_JOURNALS;
  const [platform, setPlatform] = useState<ConnectionPlatform>(initialPlatform);
  const [editorialManagerUrl, setEditorialManagerUrl] = useState<string>("");
  const [scholarOneUrl, setScholarOneUrl] = useState<string>(scholarOneOptions[0]?.[0] ?? "");
  const [snappUrl, setSnappUrl] = useState<string>(SNAPP_SUBMISSIONS[0] ?? "");
  const [snappSubmissionId, setSnappSubmissionId] = useState("");
  const [browserAccountKey, setBrowserAccountKey] = useState("primary");
  const platformName = scannerPlatformLabel(platform);
  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    if (["editorial-manager", "scholarone", "snapp"].includes(platform)) void submit("connectJournalPlatform", values);
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal connection-modal" role="dialog" aria-modal="true" aria-labelledby="connection-modal-title">
      <div className="modal-header"><div><p className="eyebrow">SUBMISSION WORKFLOW</p><h2 id="connection-modal-title">Connect & import journal platform</h2></div><button type="button" onClick={close} aria-label="Close dialog">×</button></div>
      <form onSubmit={onSubmit}>
        <input type="hidden" name="platform" value={platform} />
        <div className="platform-switcher" role="tablist" aria-label="Journal platform">
          {(["editorial-manager", "scholarone", "snapp", "taylor-francis", "mdpi", "research-square", "ssrn"] as ConnectionPlatform[]).map((key) => <button key={key} type="button" role="tab" aria-selected={platform === key} className={platform === key ? "selected" : ""} onClick={() => setPlatform(key)}>{scannerPlatformLabel(key)}</button>)}
        </div>

        {platform === "editorial-manager" && <>
          <p className="form-note connection-warning"><strong>Connect the journal Author account.</strong> The tracker opens non-empty Author folders and imports the manuscript rows it can identify.</p>
          <Field label="Editorial Manager login URL" name="loginUrl" type="url" value={editorialManagerUrl} onChange={(event) => setEditorialManagerUrl(event.target.value)} placeholder="https://www.editorialmanager.com/<journal-code>/default2.aspx" required />
          <Field label="Editorial Manager username" name="username" autoComplete="username" required />
          <Field label="Editorial Manager password" name="password" type="password" autoComplete="current-password" required />
          <p className="form-note secure-note">Verifies the Author account, opens non-empty Author folders such as Submissions Being Processed, and imports every recognized row. The password is discarded after login; only the encrypted journal session is retained.</p>
          <div className="browser-scan-steps">
            {editorialManagerUrl && <a className="journal-platform-link" href={editorialManagerUrl} target="_blank" rel="noreferrer">Open Editorial Manager in the browser ↗</a>}
            {editorialManagerUrl && <ScannerBookmarklet platform="editorial-manager" expectedUrl={editorialManagerUrl} />}
            <p>If the server connection cannot pass SSO, MFA, or a browser-only page, sign in normally, open a non-empty Author folder, and scan the visible rows. The same Editorial Manager parser and timeline reconciliation are used.</p>
          </div>
        </>}

        {platform === "scholarone" && <>
          <p className="form-note connection-warning"><strong>ScholarOne journals often require browser verification.</strong> Sign in in the journal tab, open Author Center → Submitted Manuscripts, then run the scanner below. It reads the visible rows without copying your password or login cookie.</p>
          {scholarOneOptions.length > 0 ? (
            <label className="field"><span>ScholarOne journal/site</span><select name="loginUrl" value={scholarOneUrl} onChange={(event) => setScholarOneUrl(event.target.value)}>{scholarOneOptions.map(([url, name]) => <option key={url} value={url}>{name}</option>)}</select></label>
          ) : (
            <Field label="ScholarOne journal URL" name="loginUrl" type="url" value={scholarOneUrl} onChange={(event) => setScholarOneUrl(event.target.value)} placeholder="https://mc.manuscriptcentral.com/<journal-code>" required />
          )}
          <small className="journal-only-note">Saved ScholarOne sites appear here automatically. Journal names and ScholarOne site codes remain separate.</small>
          <div className="browser-scan-steps">
            {scholarOneUrl && <a className="journal-platform-link" href={scholarOneUrl} target="_blank" rel="noreferrer">1. Open selected journal and sign in ↗</a>}
            {scholarOneUrl && <ScannerBookmarklet platform="scholarone" expectedUrl={scholarOneUrl} />}
            <p>2. Scan <strong>Author Center → Submitted Manuscripts</strong>, then also scan <strong>Manuscripts with Decisions</strong> so rejections and dated decisions remain in the same submission history.<br />3. Click the saved <strong>Scan ScholarOne → tracker</strong> bookmark on each folder page.</p>
          </div>
          <p className="form-note secure-note">The scan preserves the exact status wording, the original submission date, and the status date shown by ScholarOne. Re-running it updates an existing submission and appends a status event only when the status changes.</p>
          <details className="standard-login-fallback"><summary>Standard username/password login fallback</summary><div><Field label="ScholarOne username" name="username" autoComplete="username" /><Field label="ScholarOne password" name="password" type="password" autoComplete="current-password" /><button className="button secondary" disabled={saving}>{saving ? "Connecting…" : "Try standard ScholarOne login"}</button><small>If a journal shows browser verification before its login form, use the desktop browser account or scanner route instead.</small></div></details>
        </>}

        {platform === "snapp" && <>
          <p className="form-note direct-link-note"><strong>Save the manuscript link first.</strong> A direct SNAPP URL identifies one submission and does not require account credentials. Add the reusable Springer Nature account below only when you want background authentication.</p>
          <Field label="SNAPP direct submission URL" name="trackingUrl" type="url" value={snappUrl} onChange={(event) => setSnappUrl(event.target.value)} list="known-snapp-submissions" placeholder="https://submission.springernature.com/submission-details/…" required />
          <datalist id="known-snapp-submissions">{SNAPP_SUBMISSIONS.map((url) => <option key={url} value={url} />)}{data.submissions.filter((submission) => trackingUrlPlatform(submission.trackingUrl) === "snapp" && submission.trackingUrl).map((submission) => <option key={submission.id} value={submission.trackingUrl!}>{submission.manuscriptTitle}</option>)}</datalist>
          <label className="field"><span>Link to an existing submission (optional)</span><select name="submissionId" value={snappSubmissionId} onChange={(event) => setSnappSubmissionId(event.target.value)}><option value="">Match by URL</option>{data.submissions.map((submission) => <option key={submission.id} value={submission.id}>{submission.manuscriptTitle} · {submission.journalShortName ?? submission.journalName}</option>)}</select></label>
          <button type="button" className="button secondary" disabled={saving} onClick={() => void submit("saveSnappDirect", { trackingUrl: snappUrl, submissionId: snappSubmissionId || undefined })}>Save direct link without account</button>
          <div className="connector-divider"><span>optional reusable account</span></div>
          <p className="form-note direct-link-note">SNAPP signs in sequentially: email → Continue → password → normal redirects → the saved manuscript URL. The tracker waits for each stage.</p>
          <Field label="Springer Nature account email" name="email" type="email" autoComplete="username" required />
          <Field label="Springer Nature password" name="password" type="password" autoComplete="current-password" required />
          <div className="browser-scan-steps">
            <a className="journal-platform-link" href={snappUrl} target="_blank" rel="noreferrer">Open this SNAPP submission in the browser ↗</a>
            <ScannerBookmarklet platform="snapp" expectedUrl={snappUrl} submissionId={snappSubmissionId} />
            <p>Automatic account tracking reads the authenticated manuscript page. If Springer Nature renders the history only after a browser click, choose <strong>Progress so far → Show history</strong>, leave <strong>Submission status history</strong> open, then run the scanner to supplement the same event log.</p>
          </div>
          <p className="form-note secure-note">The account and password are encrypted before storage and never displayed again, logged, exported, or written into Timeline events. One account can be selected for several SNAPP manuscripts; each manuscript retains its own direct URL. MFA, CAPTCHA, and browser verification are never bypassed.</p>
        </>}

        {platform === "research-square" && <ResearchSquareConnection data={data} saving={saving} submit={submit} />}

        {platform === "ssrn" && <>
          <p className="form-note connection-warning"><strong>Import your signed-in SSRN My Papers view.</strong> The website reuses the App&apos;s SSRN parser and paper-matching rules without receiving your login session.</p>
          <div className="browser-scan-steps">
            <a className="journal-platform-link" href="https://hq.ssrn.com/submissions/MyPapers.cfm" target="_blank" rel="noreferrer">1. Open SSRN My Papers and sign in ↗</a>
            <ScannerBookmarklet platform="ssrn" expectedUrl="https://hq.ssrn.com/submissions/MyPapers.cfm" />
            <p>2. Scan each visible My Papers category. Approved public papers become Paper-level preprint events; they are not mislabelled as journal submissions.</p>
          </div>
        </>}

        {(platform === "taylor-francis" || platform === "mdpi") && <>
          <p className="form-note connection-warning"><strong>Use the normal signed-in publisher dashboard.</strong> The scanner sends only visible structured fields to the private tracker; passwords, cookies, and full HTML are not sent.</p>
          <Field label="Account label for matching" name="browserAccountKey" value={browserAccountKey} onChange={(event) => setBrowserAccountKey(event.target.value)} placeholder="primary" required />
          <p className="form-note">Use the same non-sensitive label for later scans from this account. It keeps submissions from separate publisher identities apart when their visible IDs overlap.</p>
          <div className="browser-scan-steps">
            <a className="journal-platform-link" href={platform === "taylor-francis" ? "https://rp.tandfonline.com/" : "https://susy.mdpi.com/user/manuscripts/status"} target="_blank" rel="noreferrer">1. Open {platformName} and sign in ↗</a>
            <ScannerBookmarklet platform={platform} expectedUrl={platform === "taylor-francis" ? "https://rp.tandfonline.com/" : "https://susy.mdpi.com/user/manuscripts/status"} accountKey={browserAccountKey} />
            <p>2. Leave the manuscript list visible. For Taylor &amp; Francis, expand a submission when you want its dated timeline included; for MDPI, scan each needed status category.</p>
          </div>
        </>}

        {platform !== "research-square" && data.credentials.filter((credential) => credential.platformKey === platform).length > 0 && <div className="connected-accounts"><strong>Connected accounts & direct links</strong>{data.credentials.filter((credential) => credential.platformKey === platform).map((credential) => <div key={credential.id}><span><b>{credential.label}</b><small>{credential.platformName} · {credential.expiresAt ? `session refreshed until ${formatDateTime(credential.expiresAt)}` : credential.kind === "DIRECT_URL" ? "direct link" : "connected"}</small></span><div className="connected-account-actions"><button className="sync-account" type="button" onClick={() => void submit("syncTrackingCredential", { credentialId: credential.id })}>{credential.platformKey === "snapp" ? "Check linked submissions" : "Scan & sync"}</button><button type="button" onClick={() => { if (window.confirm(`Disconnect ${credential.label}?`)) void submit("disconnectTrackingCredential", { credentialId: credential.id }); }}>Disconnect</button></div></div>)}</div>}
        <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Close</button>{["editorial-manager", "snapp"].includes(platform) && <button className="button primary" disabled={saving}>{saving ? "Connecting…" : platform === "snapp" ? "Connect optional SNAPP account" : `Connect & import ${platformName}`}</button>}</div>
      </form>
    </section>
  </div>;
}

type ScannerPlatform = BrowserScanPlatform;

function AssistedScanModal({ submission, close }: { submission: DashboardSubmission; close: () => void }) {
  const platform = (submission.platformKey ?? trackingUrlPlatform(submission.trackingUrl)) as ScannerPlatform;
  const instruction = platform === "snapp"
    ? "In SNAPP, open Progress so far → Show history and leave Submission status history visible before running the scanner."
    : platform === "scholarone"
      ? "Open the relevant Author Center folder or manuscript detail page before running the scanner."
      : platform === "taylor-francis"
        ? "Open My Articles and expand this submission so its dated status timeline is visible."
        : platform === "mdpi"
          ? "Open the relevant Submitted Manuscripts category and leave this manuscript visible."
      : "Open the Author submission folder or manuscript detail page before running the scanner.";
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal connection-modal" role="dialog" aria-modal="true" aria-labelledby="scan-modal-title">
      <div className="modal-header"><div><p className="eyebrow">USER-ASSISTED UPDATE</p><h2 id="scan-modal-title">Open & update {submission.manuscriptTitle}</h2></div><button type="button" onClick={close} aria-label="Close dialog">×</button></div>
      <p className="form-note connection-warning">Opening the journal is read-only. The tracker is updated only after you run the scanner on the visible, signed-in page.</p>
      <div className="browser-scan-steps"><a className="journal-platform-link" href={submission.trackingUrl!} target="_blank" rel="noreferrer">1. Open journal page ↗</a><p>2. {instruction}</p><ScannerBookmarklet platform={platform} expectedUrl={submission.trackingUrl ?? undefined} submissionId={submission.id} manuscriptId={submission.manuscriptId} /></div>
      <div className="modal-actions"><button type="button" className="button secondary" onClick={close}>Close</button></div>
    </section>
  </div>;
}

function ResearchSquareConnection({ data, saving, submit }: { data: DashboardData; saving: boolean; submit: (action: string, values: Record<string, unknown>) => Promise<void> }) {
  const records = data.externalSourceRecords.filter((record) => record.platformKey === "research-square");
  return <>
    <p className="form-note connection-warning"><strong>Find articles from your signed-in Research Square account.</strong> Open My Articles, then run the scanner. It discovers article titles and detail links; it does not copy your browser cookie.</p>
    <div className="browser-scan-steps"><a className="journal-platform-link" href="https://www.researchsquare.com/" target="_blank" rel="noreferrer">1. Open Research Square and choose My Articles ↗</a><ScannerBookmarklet platform="research-square" /><p>2. Run the scanner while the article list is visible.<br />3. Open each discovered detail page, follow Peer Review Timeline if available, and run the same scanner again to import dated progress and version events.</p></div>
    {records.length > 0 && <div className="connected-accounts"><strong>Discovered Research Square articles</strong>{records.map((record) => <ResearchSquareRecordRow key={record.id} record={record} data={data} saving={saving} submit={submit} />)}</div>}
  </>;
}

function ResearchSquareRecordRow({ record, data, saving, submit }: { record: DashboardData["externalSourceRecords"][number]; data: DashboardData; saving: boolean; submit: (action: string, values: Record<string, unknown>) => Promise<void> }) {
  const [paperId, setPaperId] = useState(record.manuscriptId ?? "");
  const paper = data.manuscripts.find((item) => item.id === record.manuscriptId);
  return <div className="external-source-row"><span><b>{record.title}</b><small>{record.journalName ?? record.currentRawStatus ?? record.latestProgress ?? "Article found"} · {paper ? `linked to ${paper.reference}` : "needs paper match"}</small></span><div className="connected-account-actions"><a href={record.detailUrl} target="_blank" rel="noreferrer">Open detail ↗</a>{!paper && <><select aria-label={`Paper for ${record.title}`} value={paperId} onChange={(event) => setPaperId(event.target.value)}><option value="">Select paper</option>{data.manuscripts.filter((item) => !item.archived).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}</select><button type="button" disabled={saving || !paperId} onClick={() => void submit("linkExternalSourceRecord", { recordId: record.id, manuscriptId: paperId })}>Link</button></>}</div></div>;
}

function ScannerBookmarklet({ platform, expectedUrl, submissionId, manuscriptId, accountKey }: { platform: ScannerPlatform; expectedUrl?: string; submissionId?: string; manuscriptId?: string; accountKey?: string }) {
  const linkRef = useRef<HTMLAnchorElement>(null);
  const [copied, setCopied] = useState(false);
  const bookmarklet = useMemo(() => buildScannerBookmarklet(platform, expectedUrl, submissionId, manuscriptId, accountKey), [platform, expectedUrl, submissionId, manuscriptId, accountKey]);
  useEffect(() => { linkRef.current?.setAttribute("href", bookmarklet); }, [bookmarklet]);
  return <div className="bookmarklet-row">
    <a ref={linkRef} href="#install-scanner" onClick={(event) => event.preventDefault()} className="scanner-bookmarklet" draggable title="Drag this button to the browser bookmarks bar">↗ Scan {scannerPlatformLabel(platform)} → tracker</a>
    <button type="button" onClick={async () => { await navigator.clipboard.writeText(bookmarklet); setCopied(true); window.setTimeout(() => setCopied(false), 2000); }}>{copied ? "Copied" : "Copy scanner"}</button>
    <small>Drag the green button to your bookmarks bar once. “Copy scanner” is the fallback for creating a bookmark manually.</small>
  </div>;
}

export function buildScannerBookmarklet(platform: ScannerPlatform, expectedUrl?: string, submissionId?: string, manuscriptId?: string, accountKey?: string): string {
  const trackerOrigin = typeof window === "undefined" ? "" : window.location.origin;
  const configuration = JSON.stringify({ platform, trackerOrigin, expectedUrl, accountKey: accountKey?.trim() || undefined, submissionId: submissionId || undefined, manuscriptId: manuscriptId || undefined });
  const script = `(function(){var c=${configuration};var clean=function(v,n){return String(v||'').replace(/\\s+/g,' ').trim().slice(0,n||500)};var lines=function(v){return String(v||'').split(/\\r?\\n/).map(function(x){return clean(x)}).filter(Boolean).slice(0,30)};var link=function(a){return{text:clean(a.innerText||a.textContent),href:a.href}};var tables=Array.from(document.querySelectorAll('table')).slice(0,25).map(function(t){return Array.from(t.rows).slice(0,200).map(function(r){return Array.from(r.cells).slice(0,25).map(function(cell){var a=cell.querySelector('a[href]');return{text:clean(cell.innerText),lines:lines(cell.innerText),href:a?a.href:null}})})});var links=Array.from(document.querySelectorAll('a[href]')).filter(function(a){return a.offsetParent!==null}).slice(0,500).map(link);var blocks=Array.from(document.querySelectorAll('article,section,li,[role=row],[class*=card],[class*=article]')).filter(function(e){return e.offsetParent!==null&&clean(e.innerText,4000).length>10}).slice(0,300).map(function(e){return{text:clean(e.innerText,4000),links:Array.from(e.querySelectorAll('a[href]')).slice(0,20).map(link)}});var payload={platform:c.platform,expectedUrl:c.expectedUrl,accountKey:c.accountKey,submissionId:c.submissionId,manuscriptId:c.manuscriptId,pageUrl:location.href,pageTitle:document.title,pageText:String(document.body&&document.body.innerText||'').slice(0,120000),tables:tables,links:links,blocks:blocks,capturedAt:new Date().toISOString()};var target=c.trackerOrigin+'/browser-scan#'+encodeURIComponent(JSON.stringify(payload));window.open(target,'_blank','noopener,noreferrer')})()`;
  return `javascript:${script}`;
}

function RecordsModal({ data, saving, close, submit }: { data: DashboardData; saving: boolean; close: () => void; submit: (action: string, values: Record<string, unknown>) => Promise<void> }) {
  const [selectedPapers, setSelectedPapers] = useState<string[]>([]);
  const [targetPaper, setTargetPaper] = useState("");
  const [editingJournalId, setEditingJournalId] = useState<string | null>(null);
  const selectedRecords = data.manuscripts.filter((paper) => selectedPapers.includes(paper.id));
  const editingJournal = data.journals.find((journal) => journal.id === editingJournalId) ?? null;
  function preferredTarget(paperIds: string[]): string {
    return preferredMergeTarget(paperIds, data.submissions) ?? paperIds[0] ?? "";
  }
  function togglePaper(paperId: string) {
    setSelectedPapers((current) => {
      const next = current.includes(paperId) ? current.filter((id) => id !== paperId) : [...current, paperId];
      setTargetPaper((selectedTarget) => next.includes(selectedTarget) ? selectedTarget : preferredTarget(next));
      return next;
    });
  }
  function merge(targetManuscriptId: string, sourceManuscriptIds: string[]) {
    if (!sourceManuscriptIds.length) return;
    const target = data.manuscripts.find((paper) => paper.id === targetManuscriptId);
    const sources = data.manuscripts.filter((paper) => sourceManuscriptIds.includes(paper.id));
    if (window.confirm(`Merge ${sources.length + 1} paper records into “${target?.title ?? "the selected paper"}”? The newest journal submission will remain current. Earlier submissions, rejections, and status histories will be moved into this paper in chronological order.`)) {
      void submit("mergeManuscripts", { targetManuscriptId, sourceManuscriptIds });
    }
  }
  function saveJournal(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit("createJournal", Object.fromEntries(new FormData(event.currentTarget)));
  }
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) close(); }}>
    <section className="modal records-modal" role="dialog" aria-modal="true" aria-labelledby="records-modal-title">
      <div className="modal-header"><div><p className="eyebrow">YOUR RECORDS</p><h2 id="records-modal-title">Manage manuscripts & journals</h2></div><button type="button" onClick={close} aria-label="Close dialog">×</button></div>
      <div className="records-content">
        {data.duplicateSuggestions.length > 0 && <RecordSection title="Possible duplicate / resubmission suggestions">
          {data.duplicateSuggestions.map((suggestion) => <div className="duplicate-suggestion" key={`${suggestion.leftManuscriptId}:${suggestion.rightManuscriptId}`}><div><strong>{suggestion.leftTitle}</strong><small>{suggestion.leftLatest ? `${suggestion.leftLatest.journalName} · ${humanStatus(suggestion.leftLatest.status)} · ${formatDate(suggestion.leftLatest.statusDate)}` : "No submission"}</small><span>↓ possibly the same paper · {suggestion.reason}</span><strong>{suggestion.rightTitle}</strong><small>{suggestion.rightLatest ? `${suggestion.rightLatest.journalName} · ${humanStatus(suggestion.rightLatest.status)} · ${formatDate(suggestion.rightLatest.statusDate)}` : "No submission"}</small></div><aside><button type="button" disabled={saving} onClick={() => { const ids = [suggestion.leftManuscriptId, suggestion.rightManuscriptId]; const target = preferredTarget(ids); merge(target, ids.filter((paperId) => paperId !== target)); }}>Merge as same paper</button><button type="button" className="quiet" disabled={saving} onClick={() => void submit("dismissDuplicateSuggestion", { manuscriptAId: suggestion.leftManuscriptId, manuscriptBId: suggestion.rightManuscriptId })}>Keep separate</button></aside></div>)}
        </RecordSection>}
        <RecordSection title="Merge duplicate paper records">
          <div className="merge-picker"><p>Select two or more paper records. The paper containing the newest journal submission is selected by default; earlier journal submissions remain separate chronological attempts.</p>{data.manuscripts.map((paper) => <label key={paper.id}><input type="checkbox" aria-label={`Select ${paper.title} for merging`} checked={selectedPapers.includes(paper.id)} onChange={() => togglePaper(paper.id)} /><span><strong>{paper.title}</strong><small>{paper.reference} · {paper.submissionCount} submission{paper.submissionCount === 1 ? "" : "s"}</small></span></label>)}{selectedRecords.length >= 2 && <div className="merge-controls"><label><span>Paper record to keep</span><select value={selectedRecords.some((paper) => paper.id === targetPaper) ? targetPaper : preferredTarget(selectedPapers)} onChange={(event) => setTargetPaper(event.target.value)}>{selectedRecords.map((paper) => <option key={paper.id} value={paper.id}>{paper.title}</option>)}</select></label><button type="button" disabled={saving} onClick={() => { const target = selectedRecords.some((paper) => paper.id === targetPaper) ? targetPaper : preferredTarget(selectedPapers); merge(target, selectedPapers.filter((id) => id !== target)); }}>Merge selected papers</button></div>}</div>
        </RecordSection>
        <RecordSection title="Manuscripts">
          {data.manuscripts.map((record) => <RecordRow key={record.id} title={record.title} subtitle={`${record.reference} · ${record.submissionCount} submission${record.submissionCount === 1 ? "" : "s"}`} archived={record.archived} saving={saving}
            archive={() => void submit(record.archived ? "restoreManuscript" : "archiveManuscript", { manuscriptId: record.id })}
            remove={() => { if (window.confirm(`Permanently delete manuscript “${record.title}” and all ${record.submissionCount} linked journal submission record${record.submissionCount === 1 ? "" : "s"}? Status history, deadlines, correspondence, and tracking data will also be deleted. This cannot be undone.`)) void submit("deleteManuscript", { manuscriptId: record.id }); }}
            canDelete />)}
        </RecordSection>
        <RecordSection title="Journals">
          {editingJournal && <form className="record-edit-form" onSubmit={saveJournal}>
            <input type="hidden" name="journalId" value={editingJournal.id} />
            <Field label="Journal name" name="name" defaultValue={editingJournal.name} required />
            <div className="form-grid"><Field label="Short name" name="shortName" defaultValue={editingJournal.shortName ?? ""} /><Select label="Platform" name="platform" defaultValue={editingJournal.platformKey ?? "manual"} options={[["manual","Manual / unknown"],["scholarone","ScholarOne Manuscripts"],["editorial-manager","Editorial Manager"],["snapp","Springer Nature Snapp"],["ojs","OJS"],["custom","Custom system"]]} /></div>
            <Field label="Submission site URL" name="submissionUrl" type="url" defaultValue={editingJournal.submissionUrl ?? ""} />
            <div className="modal-actions"><button type="button" className="button secondary" onClick={() => setEditingJournalId(null)}>Cancel edit</button><button className="button primary" disabled={saving}>{saving ? "Saving…" : "Save journal site"}</button></div>
          </form>}
          {data.journals.map((record) => <RecordRow
            key={record.id}
            title={record.name}
            subtitle={`${record.platform ?? "Manual"} · ${record.submissionCount} submission${record.submissionCount === 1 ? "" : "s"}`}
            badges={renderJournalCatalogBadges(record.ranking)}
            archived={record.archived}
            saving={saving}
            edit={() => setEditingJournalId(record.id)}
            archive={() => void submit(record.archived ? "restoreJournal" : "archiveJournal", { journalId: record.id })}
            remove={() => { if (window.confirm(`Permanently delete journal “${record.name}”?`)) void submit("deleteJournal", { journalId: record.id }); }}
            canDelete={record.submissionCount === 0} />)}
        </RecordSection>
      </div>
    </section>
  </div>;
}

function RecordSection({ title, children }: { title: string; children: React.ReactNode }) { return <section className="record-section"><h3>{title}</h3><div>{children}</div></section>; }
function RecordRow({ title, subtitle, badges, archived, saving, edit, archive, remove, canDelete }: { title: string; subtitle: string; badges?: React.ReactNode; archived: boolean; saving: boolean; edit?: () => void; archive: () => void; remove: () => void; canDelete: boolean }) {
  return <div className={`record-row ${archived ? "archived" : ""}`}><div><strong>{title}</strong><small>{subtitle}{archived ? " · archived" : ""}</small>{badges}</div><span>{edit && <button type="button" disabled={saving} onClick={edit}>Edit</button>}<button type="button" disabled={saving} onClick={archive}>{archived ? "Restore" : "Archive"}</button><button type="button" className="danger-link" disabled={saving || !canDelete} title={canDelete ? "Delete permanently" : "Delete linked submissions first"} onClick={remove}>{canDelete ? "Delete" : "In use"}</button></span></div>;
}

function renderJournalCatalogBadges(ranking: JournalRanking | null): ReactNode {
  if (!ranking?.quartiles[0] && !ranking?.xinrui) return null;
  const q = ranking.quartiles[0];
  const xr = ranking.xinrui;
  return (
    <div className="record-ranking-pills">
      {q && (
        <span className="record-ranking-group" title={formatJcrTooltip(ranking)}>
          <b className={`jcr-badge ${q.toLowerCase()}`}>{q}</b>
          {ranking.jif != null && <em className="jif-pill">IF {ranking.jif.toFixed(1)}</em>}
          {ranking.indexes.length > 0 && <span className="record-ranking-meta">{ranking.indexes.join("/")}</span>}
        </span>
      )}
      {xr && (
        <span className="record-ranking-group" title={formatXinruiTooltip(xr)}>
          <b className={`xinrui-badge t${xr.tier}`}>{formatXinruiTier(xr.tier)}</b>
          {xr.top && <em className="xinrui-top-pill">Top</em>}
          <span className="record-ranking-meta">{xr.category}</span>
        </span>
      )}
    </div>
  );
}

function Field({ label, name, required, ...props }: React.InputHTMLAttributes<HTMLInputElement> & { label: string; name: string }) { return <label className="field"><span>{label}{required && <i>*</i>}</span><input name={name} required={required} {...props} /></label>; }
function TextArea({ label, name, required, rows = 4 }: { label: string; name: string; required?: boolean; rows?: number }) { return <label className="field"><span>{label}{required && <i>*</i>}</span><textarea name={name} required={required} rows={rows} /></label>; }
function Select({ label, name, options, required, defaultValue }: { label: string; name: string; options: string[][]; required?: boolean; defaultValue?: string }) { return <label className="field"><span>{label}{required && <i>*</i>}</span><select name={name} required={required} defaultValue={defaultValue}>{options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}</select></label>; }
function StatusSelect({ defaultValue = "SUBMITTED" }: { defaultValue?: string }) { return <label className="field"><span>Normalized status<i>*</i></span><select name="normalizedStatus" required defaultValue={defaultValue}>{STATUS_OPTIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>; }

function Stat({ label, value, note, tone, onClick }: { label: string; value: number; note: string; tone: string; onClick: () => void }) { return <button type="button" className={`stat-card ${tone}`} onClick={onClick} aria-label={`Show ${label.toLowerCase()} papers`}><div className="stat-icon" aria-hidden="true">{tone === "blue" ? "Σ" : tone === "teal" ? "↗" : tone === "amber" ? "↺" : "✓"}</div><div><span>{label}</span><strong>{value}</strong><small>{note}</small></div></button>; }
function Readiness({ label, status, tone }: { label: string; status: string; tone: string }) { return <div className="readiness"><span>{label}</span><b className={tone}>{status}</b></div>; }
function ConnectionReadiness({ label, status, tone, onClick }: { label: string; status: string; tone: string; onClick: () => void }) { return <button type="button" className="readiness connection-readiness" onClick={onClick}><span>{label}</span><b className={tone}>{status} →</b></button>; }
function StatusPill({ status, large = false }: { status: string; large?: boolean }) { return <span className={`status-pill ${statusTone(status)} ${large ? "large" : ""}`}><i></i>{humanStatus(status)}</span>; }

{/* eslint-disable-next-line @next/next/no-img-element */}
function LoadingState() { return <div className="loading-screen"><div className="brand-mark"><img src="./brand-logo.png" alt="" /></div><strong>Preparing your submission workspace</strong><span></span></div>; }
function ErrorState({ message, retry }: { message: string; retry: () => void }) { return <div className="loading-screen"><div className="brand-mark error">!</div><strong>{message}</strong><button className="button primary" onClick={retry}>Try again</button></div>; }
function initials(name: string) { return name.split(/\s+/).map((part) => part[0]).join("").slice(0, 2).toUpperCase() || "R"; }
function connectionCount(data: DashboardData, platformKey: string) { return data.credentials.filter((credential) => credential.platformKey === platformKey).length; }
function connectionDisplay(data: DashboardData, desktopAccounts: DesktopAccount[], platformKey: ConnectionPlatform) {
  if (typeof window !== "undefined" && window.submissionManager) {
    const accounts = desktopAccounts.filter((account) => account.platformKey === platformKey);
    if (!accounts.length) return "Set up";
    const connected = accounts.filter((account) => account.authState === "CONNECTED").length;
    if (connected) return `${connected} connected`;
    if (accounts.some((account) => account.authState === "SESSION_EXPIRED")) return "Login required";
    return desktopAuthLabel(accounts[0].authState);
  }
  if (platformKey === "research-square" || platformKey === "ssrn") return data.sourceConnections.some((source) => source.platformKey === platformKey) ? `${data.externalSourceRecords.filter((record) => record.platformKey === platformKey).length} found` : "Find manuscripts";
  if (platformKey === "taylor-francis" || platformKey === "mdpi") {
    const tracked = data.submissions.filter((submission) => submission.platformKey === platformKey).length;
    return tracked ? `${tracked} tracked` : "Open & update";
  }
  return connectionCount(data, platformKey) ? `${connectionCount(data, platformKey)} connected` : platformKey === "scholarone" ? "Open & update" : "Set up";
}
function connectionTone(data: DashboardData, desktopAccounts: DesktopAccount[], platformKey: ConnectionPlatform) {
  if (typeof window !== "undefined" && window.submissionManager) return desktopAccounts.some((account) => account.platformKey === platformKey && account.authState === "CONNECTED") ? "ok" : "warn";
  if (platformKey === "research-square" || platformKey === "ssrn") return data.sourceConnections.some((source) => source.platformKey === platformKey) ? "ok" : "warn";
  if (platformKey === "taylor-francis" || platformKey === "mdpi") return data.submissions.some((submission) => submission.platformKey === platformKey) ? "ok" : "warn";
  return connectionCount(data, platformKey) ? "ok" : "warn";
}
function desktopAuthLabel(state: DesktopAccount["authState"]) { return ({ CONNECTED: "Connected", LOGIN_REQUIRED: "Login required", SESSION_EXPIRED: "Session expired", AUTHENTICATION_FAILED: "Authentication failed", UNSUPPORTED: "Unsupported", NEVER_CONFIGURED: "Never configured" })[state]; }
function desktopAuthTone(state: DesktopAccount["authState"]) { return state === "CONNECTED" ? "ok" : state === "NEVER_CONFIGURED" ? "neutral" : "warn"; }
function desktopPlatformLabel(platform: DesktopPlatformKey) { return ({ "research-square": "Research Square", ssrn: "SSRN", scholarone: "ScholarOne", snapp: "SNAPP", "editorial-manager": "Editorial Manager / Elsevier", "taylor-francis": "Taylor & Francis", mdpi: "MDPI", "tracking-url": "Tracking URL" })[platform]; }
function scannerPlatformLabel(platform: ScannerPlatform) { return ({ "research-square": "Research Square", ssrn: "SSRN", scholarone: "ScholarOne", snapp: "SNAPP", "editorial-manager": "Editorial Manager", "taylor-francis": "Taylor & Francis", mdpi: "MDPI SuSy" })[platform]; }
function preprintSourceLabel(source: string) { return source === "SSRN" ? "SSRN" : source === "RESEARCH_SQUARE" ? "Research Square" : "Preprint"; }
export function desktopPlatformCategory(platform: DesktopPlatformKey): "JOURNAL" | "PREPRINT" | "UTILITY" {
  if (platform === "research-square" || platform === "ssrn") return "PREPRINT";
  if (platform === "tracking-url") return "UTILITY";
  return "JOURNAL";
}

export function buildSubmissionStatistics(data: DashboardData) {
  const stages = { submitted: 0, underReview: 0, completed: 0, accepted: 0, production: 0, published: 0 };
  for (const state of data.paperStates) {
    if (state.archived) continue;
    const key = paperWorkflowFilterKey(data, state);
    if (key === "submitted") stages.submitted++;
    if (key === "under-review") stages.underReview++;
    if (key === "accepted") stages.completed++;
    if (state.normalizedStatus === "ACCEPTED") stages.accepted++;
    if (state.normalizedStatus === "PRODUCTION") stages.production++;
    if (state.normalizedStatus === "PUBLISHED") stages.published++;
  }
  const attempts = countableJournalAttempts(data.submissions);
  const journalById = new Map(data.journals.map((journal) => [journal.id, journal]));
  const usedJournalKeys = new Set(attempts.map((submission) => canonicalJournalKey(journalById.get(submission.journalId), submission.journalId)));
  const attemptsByJournal = new Map<string, number>();
  for (const submission of attempts) attemptsByJournal.set(submission.journalId, (attemptsByJournal.get(submission.journalId) ?? 0) + 1);
  const quartileLabels: JournalQuartile[] = ["Q1", "Q2", "Q3", "Q4"];
  const quartiles = quartileLabels.map((label) => ({ label, papers: 0, activePapers: 0, acceptedPapers: 0, journals: 0 }));
  const classifications = new Map<string, number>();
  for (const journal of data.journals) {
    const attempts = attemptsByJournal.get(journal.id) ?? 0;
    if (!attempts || !journal.ranking) continue;
    // Portfolio totals use the best verified JCR category once per journal so
    // a multi-category journal does not inflate the number of submissions.
    const classification = primaryJournalClassification(journal.ranking);
    if (classification) classifications.set(classification, (classifications.get(classification) ?? 0) + attempts);
  }
  const currentJournalsByQuartile = new Map<JournalQuartile, Set<string>>(quartileLabels.map((label) => [label, new Set()]));
  for (const paperState of data.paperStates) {
    if (paperState.archived || !paperState.currentSubmissionId
      || (!paperState.active && !["ACCEPTED", "PRODUCTION", "PUBLISHED"].includes(paperState.normalizedStatus))) continue;
    const current = data.submissions.find((submission) => submission.id === paperState.currentSubmissionId);
    const journal = current ? journalById.get(current.journalId) ?? null : null;
    const best = journal?.ranking?.quartiles[0];
    if (!best) continue;
    const quartile = quartiles.find((item) => item.label === best);
    if (!quartile || !journal) continue;
    quartile.papers += 1;
    if (paperState.active) quartile.activePapers += 1;
    else quartile.acceptedPapers += 1;
    currentJournalsByQuartile.get(best)?.add(canonicalJournalKey(journal, journal.id));
  }
  for (const quartile of quartiles) quartile.journals = currentJournalsByQuartile.get(quartile.label)?.size ?? 0;
  const mostFrequent = [...classifications.entries()]
    .map(([label, attempts]) => ({ label, attempts }))
    .sort((left, right) => right.attempts - left.attempts || left.label.localeCompare(right.label))[0] ?? null;
  return {
    totalAttempts: attempts.length,
    uniqueJournals: usedJournalKeys.size,
    mostFrequent,
    quartiles,
    stages,
  };
}

// Hide a legacy date-only ID only when exactly one formal record matches.
export function distinctSubmissionHistory(submissions: DashboardSubmission[]) {
  return submissions.filter((row) => !matchingFormalSubmission(row, submissions));
}

function matchingFormalSubmission(row: DashboardSubmission, submissions: DashboardSubmission[]) {
  const dateOnlyId = /^(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[-_/]\d{4}$/i;
  if (!row.externalSubmissionId || !dateOnlyId.test(row.externalSubmissionId) || row.submittedAt == null) return null;
  const peers = submissions.filter((peer) => !peer.archived && peer.manuscriptId === row.manuscriptId
    && peer.journalId === row.journalId && peer.submittedAt === row.submittedAt
    && peer.externalSubmissionId && !dateOnlyId.test(peer.externalSubmissionId));
  return peers.length === 1 ? peers[0] : null;
}

export function countableJournalAttempts(submissions: DashboardSubmission[]) {
  return distinctSubmissionHistory(submissions).filter((row) => !row.archived && row.normalizedStatus !== "DRAFT");
}

function emptySubmissionStatistics() {
  return { totalAttempts: 0, uniqueJournals: 0, mostFrequent: null as { label: string; attempts: number } | null,
    stages: { submitted: 0, underReview: 0, completed: 0, accepted: 0, production: 0, published: 0 },
    quartiles: (["Q1", "Q2", "Q3", "Q4"] as JournalQuartile[]).map((label) => ({ label, papers: 0, activePapers: 0, acceptedPapers: 0, journals: 0 })) };
}

export function buildXinruiStatistics(data: DashboardData) {
  const tierValues: XinruiTier[] = [1, 2, 3, 4];
  const tiers = tierValues.map((tier) => ({ tier, papers: 0, activePapers: 0, acceptedPapers: 0 }));
  const top = { papers: 0, activePapers: 0, acceptedPapers: 0 };
  const journalById = new Map(data.journals.map((journal) => [journal.id, journal]));
  const submissionById = new Map(data.submissions.map((submission) => [submission.id, submission]));
  for (const paperState of data.paperStates) {
    if (paperState.archived || !paperState.currentSubmissionId
      || (!paperState.active && !["ACCEPTED", "PRODUCTION", "PUBLISHED"].includes(paperState.normalizedStatus))) continue;
    const current = submissionById.get(paperState.currentSubmissionId);
    const xinrui = current ? journalById.get(current.journalId)?.ranking?.xinrui ?? null : null;
    if (!xinrui) continue;
    const bucket = tiers.find((item) => item.tier === xinrui.tier);
    if (bucket) {
      bucket.papers += 1;
      if (paperState.active) bucket.activePapers += 1;
      else bucket.acceptedPapers += 1;
    }
    if (xinrui.top) {
      top.papers += 1;
      if (paperState.active) top.activePapers += 1;
      else top.acceptedPapers += 1;
    }
  }
  return { tiers, top };
}

function emptyXinruiStatistics() {
  return {
    tiers: ([1, 2, 3, 4] as XinruiTier[]).map((tier) => ({ tier, papers: 0, activePapers: 0, acceptedPapers: 0 })),
    top: { papers: 0, activePapers: 0, acceptedPapers: 0 },
  };
}
function paperHistoryDate(submission: Pick<DashboardSubmission, "statusDate" | "submittedAt" | "statusSince">) {
  return Math.max(submission.statusDate ?? 0, submission.submittedAt ?? 0, submission.statusSince ?? 0);
}
function isPositivePreprintEvent(title: string) {
  return !/\b(?:no\s+preprint|not\s+preprinted)\b/i.test(title)
    && /\b(?:preprint\s+(?:posted|published|available)|posted\s+as\s+(?:a\s+)?preprint|published\s+on\s+research\s+square)\b/i.test(title);
}
// Calendar-date fields (submission dates, status dates, deadlines, follow-ups)
// are stored as UTC calendar timestamps and must render in UTC so a date never
// shifts by ±1 day in positive/negative offsets (e.g. UTC+8 or UTC+14).
const DATE_FORMATTER = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
const DATE_TIME_FORMATTER = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
function daysSince(timestamp: number) { return Math.max(0, Math.floor((Date.now() / 1000 - timestamp) / 86400)); }
function formatDate(timestamp: number | null) { return timestamp ? DATE_FORMATTER.format(new Date(timestamp * 1000)) : "—"; }
function formatDateTime(timestamp: number | null) { return timestamp ? DATE_TIME_FORMATTER.format(new Date(timestamp * 1000)) : "—"; }
function formatPublisherDate(value: string | null) { if (!value) return "—"; const timestamp = Date.parse(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T12:00:00Z` : value); return Number.isNaN(timestamp) ? value : DATE_FORMATTER.format(new Date(timestamp)); }
function dateInputValue(timestamp: number | null | undefined) { return timestamp ? new Date(timestamp * 1000).toISOString().slice(0, 10) : ""; }
function statusDateSourceLabel(source: DashboardSubmission["statusDateSource"]) { return source === "JOURNAL" ? "shown by journal" : source === "SUBMISSION" ? "estimated from journal submission date" : source === "HISTORY" ? "from timeline history" : "estimated from first detection"; }
function trackingUrlPlatform(value: string | null | undefined): "editorial-manager" | "scholarone" | "snapp" | "taylor-francis" | "mdpi" | "other" {
  if (!value) return "other";
  try {
    const hostname = new URL(value).hostname.toLowerCase();
    if (hostname === "editorialmanager.com" || hostname.endsWith(".editorialmanager.com")) return "editorial-manager";
    if (hostname === "manuscriptcentral.com" || hostname.endsWith(".manuscriptcentral.com") || hostname.includes("scholarone")) return "scholarone";
    if (["submission.springernature.com", "submission.nature.com", "editorial.springernature.com"].includes(hostname)) return "snapp";
    if (hostname === "tandfonline.com" || hostname.endsWith(".tandfonline.com") || hostname === "taylorandfrancis.com" || hostname.endsWith(".taylorandfrancis.com")) return "taylor-francis";
    if (hostname === "mdpi.com" || hostname.endsWith(".mdpi.com")) return "mdpi";
  } catch { /* The server validates saved URLs; keep an unknown local display for malformed legacy data. */ }
  return "other";
}

function snappTargetId(value: string | null | undefined): string {
  if (!value) return "Unknown SNAPP submission";
  try { return new URL(value).pathname.match(/\/submission-details\/([0-9a-f-]{36})/i)?.[1] ?? value; }
  catch { return value; }
}

function sameSnappTarget(left: string | null | undefined, right: string | null | undefined): boolean {
  const leftId = snappTargetId(left).toLowerCase();
  const rightId = snappTargetId(right).toLowerCase();
  return leftId !== "unknown snapp submission" && leftId === rightId;
}

export function desktopAccountForSubmission(accounts: DesktopAccount[], submission: DashboardSubmission): DesktopAccount | undefined {
  const platform = submission.platformKey ?? trackingUrlPlatform(submission.trackingUrl);
  const platformAccounts = accounts.filter((account) => account.platformKey === platform);
  const explicitlyLinked = platformAccounts.filter((account) => account.linkedSubmissionIds?.includes(submission.id));
  if (explicitlyLinked.length) return explicitlyLinked.find((account) => account.authState === "CONNECTED") ?? explicitlyLinked[0];
  if (["snapp", "research-square"].includes(platform)) {
    return platformAccounts.find((account) => account.authState === "CONNECTED") ?? platformAccounts[0];
  }
  const trackingSite = platformSiteIdentity(submission.trackingUrl, platform);
  if (!trackingSite) return undefined;
  const scoped = platformAccounts.filter((account) => [account.dashboardUrl, account.loginUrl]
    .some((value) => platformSiteIdentity(value, platform) === trackingSite));
  return scoped.find((account) => account.authState === "CONNECTED") ?? scoped[0];
}

export function desktopTrackingCapability(account: DesktopAccount | undefined, submission: DashboardSubmission) {
  const configured = Boolean(account && submission.trackingUrl);
  if (!configured || !account) {
    return { configured: false, available: false, reason: null as string | null };
  }
  if (account.authState !== "CONNECTED") {
    return { configured: true, available: false, reason: "The matching platform account must be signed in before automatic tracking can run." };
  }
  if (!account.enabled) {
    return { configured: true, available: false, reason: "Scheduled synchronization is paused for the matching platform account." };
  }
  return { configured: true, available: true, reason: null as string | null };
}

function platformSiteIdentity(value: string | null | undefined, platform: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    if (platform === "scholarone" || platform === "editorial-manager") {
      const site = url.pathname.split("/").filter(Boolean)[0]?.toLowerCase();
      return site ? `${url.hostname.toLowerCase()}/${site}` : null;
    }
    return url.hostname.toLowerCase();
  } catch { return null; }
}
function humanStatus(status: string) { return STATUS_LABELS[status as keyof typeof STATUS_LABELS] ?? status.replaceAll("_", " ").toLowerCase().replace(/(^|\s)\w/g, (char) => char.toUpperCase()); }
function statusTone(status: string) { if (status.includes("REVISION") || status === "TECHNICAL_CHECK") return "amber"; if (["UNDER_REVIEW", "REVIEWER_INVITATION", "REVIEWS_COMPLETED"].includes(status)) return "blue"; if (["ACCEPTED", "PRODUCTION", "PUBLISHED"].includes(status)) return "green"; if (["REJECTED", "WITHDRAWN"].includes(status)) return "red"; return "slate"; }
function deadlineTone(timestamp: number | null) { if (!timestamp) return ""; const days = Math.ceil((timestamp * 1000 - Date.now()) / 86400000); return days < 0 ? "deadline overdue" : days <= 3 ? "deadline urgent" : days <= 7 ? "deadline soon" : "deadline"; }
function deadlineLabel(timestamp: number | null) { if (!timestamp) return "No open deadline"; const days = Math.ceil((timestamp * 1000 - Date.now()) / 86400000); return days < 0 ? `${Math.abs(days)}d overdue` : days === 0 ? "due today" : `${days}d remaining`; }
function paperWorkflowFilterKey(data: DashboardData, state: DashboardData["paperStates"][number]) {
  const reviewed = (data.history ?? []).some((event) => event.submissionId === state.currentSubmissionId
    && ["REVIEWER_INVITATION", "UNDER_REVIEW", "REVIEWS_COMPLETED", "MINOR_REVISION", "MAJOR_REVISION"].includes(event.normalizedStatus));
  return workflowCategory(state.normalizedStatus, reviewed).toLowerCase().replaceAll("_", "-");
}
function workflowFilterLabel(key: string) {
  const category = key.toUpperCase().replaceAll("-", "_") as keyof typeof WORKFLOW_CATEGORY_LABELS;
  return WORKFLOW_CATEGORY_LABELS[category] ?? key;
}
function editableFieldLabel(field: string) { return ({ externalSubmissionId: "Submission ID", submittedAt: "Submission date", journalId: "Journal", trackingUrl: "Tracking URL", rawStatus: "Raw status", normalizedStatus: "Status", statusDate: "Status date", decisionType: "Decision", title: "Title" } as Record<string, string>)[field] ?? field; }

function parseTableColumnOrder(value: string | null): TableColumnKey[] | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    if (!Array.isArray(parsed)) return null;
    const values = parsed.map((key) => key === "deadline" ? "jcr" : key)
      .filter((key): key is TableColumnKey => typeof key === "string" && DEFAULT_TABLE_COLUMN_ORDER.includes(key as TableColumnKey));
    const unique = [...new Set(values)];
    if (unique.length === DEFAULT_TABLE_COLUMN_ORDER.length) return unique;
    // Migrate saved 8-column layouts cleanly by inserting "xinrui" right after "jcr".
    if (!unique.includes("xinrui") && unique.length === DEFAULT_TABLE_COLUMN_ORDER.length - 1) {
      const jcrIndex = unique.indexOf("jcr");
      if (jcrIndex >= 0) {
        unique.splice(jcrIndex + 1, 0, "xinrui");
        return unique;
      }
    }
    return null;
  } catch { return null; }
}

function parseTableColumnWidths(value: string | null): Record<TableColumnKey, number> | null {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as Record<string, unknown>;
    const widths = { ...DEFAULT_TABLE_COLUMN_WIDTHS };
    for (const key of DEFAULT_TABLE_COLUMN_ORDER) {
      const raw = parsed[key] ?? (key === "jcr" ? parsed.deadline : undefined);
      if (raw === undefined && key === "xinrui") continue;
      const width = Number(raw);
      if (!Number.isFinite(width)) return null;
      widths[key] = Math.max(90, Math.min(620, width));
    }
    return widths;
  } catch { return null; }
}

export function preferredMergeTarget(paperIds: string[], submissions: Array<Pick<DashboardSubmission, "manuscriptId" | "submittedAt" | "statusDate" | "statusSince">>): string | null {
  const candidates = new Set(paperIds);
  let selected: { manuscriptId: string; submittedAt: number; fallbackAt: number } | null = null;
  for (const submission of submissions) {
    if (!candidates.has(submission.manuscriptId)) continue;
    const candidate = {
      manuscriptId: submission.manuscriptId,
      submittedAt: submission.submittedAt ?? 0,
      fallbackAt: submission.statusDate ?? submission.statusSince ?? 0,
    };
    if (!selected || candidate.submittedAt > selected.submittedAt
      || (candidate.submittedAt === selected.submittedAt && candidate.fallbackAt > selected.fallbackAt)) selected = candidate;
  }
  return selected?.manuscriptId ?? paperIds[0] ?? null;
}
function localDateInput(): string { const date = new Date(); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`; }
function waitDescription(wait: SubmissionWait): string { return `${wait.metricLabel}: ${wait.elapsedDays} / ${wait.expectedDays} days. From ${wait.startLabel}, ${formatDate(wait.startedAt)}${wait.estimatedStart ? " (estimated)" : ""}. Long wait eligible from ${formatDate(wait.nextReminderAt)}${wait.lastFollowUpAt ? `; follow-up sent ${formatDate(wait.lastFollowUpAt)}, 2-month grace until ${formatDate(wait.graceUntil)}` : ""}.`; }
function modalTitle(modal: Exclude<Modal, null | "records" | "accounts">) { return ({ manuscript: "Add manuscript", journal: "Add journal site", submission: "Create or update submission", edit: "Edit submission record", event: "Correct timeline event", status: "Record a status change", deadline: "Add revision deadline", message: "Attach correspondence", credential: "Connect & import journal platform", tracking: "Choose tracking options", scan: "Open & update" })[modal]; }
function ManualReset({ field, submissionId, saving, perform }: { field: string; submissionId: string; saving: boolean; perform: (action: string, values: Record<string, unknown>) => Promise<void> }) { return <button type="button" className="manual-reset" disabled={saving} onClick={() => void perform("resetSubmissionField", { submissionId, fieldName: field })}>Manual · restore imported</button>; }
function trackingModeLabel(mode: DashboardSubmission["trackingMode"]) { return ({ PUBLIC_URL: "Public URL", ACCOUNT_SESSION: "Verified account session", BROWSER_SESSION: "Browser-verified page scan", MANUAL: "Manual / paused" })[mode]; }
function adapterStatusLabel(status: string) { if (status === "MANUAL_ONLY") return "manual tracking"; if (status === "BROWSER_SCAN") return "browser-verified scan"; if (status === "AUTH_REQUIRED") return "sign-in needed"; if (status === "TEMPORARILY_UNAVAILABLE") return "temporarily unavailable"; return "connected tracking"; }
function trackingTone(outcome: string | undefined) { if (!outcome) return "neutral"; if (outcome === "CHANGE_DETECTED") return "attention"; if (["FAILED", "AUTH_REQUIRED"].includes(outcome)) return "error"; return "healthy"; }
function trackingLabel(outcome: string | undefined) { return ({ CHANGE_APPLIED: "Status updated", CHANGE_DETECTED: "Review change", UNCHANGED: "No change", SUCCESS_NO_STATUS: "Page reached", AUTH_REQUIRED: "Sign-in needed", FAILED: "Unavailable" } as Record<string, string>)[outcome ?? ""] ?? "Not checked"; }
function trackingSummary(submission: DashboardSubmission) {
  const tracking = submission.tracking;
  if (!tracking) return "No public check has been run.";
  if (tracking.error) return `${tracking.error} Existing submission data was preserved.`;
  if (tracking.outcome === "CHANGE_APPLIED") return "A journal status change was matched to this submission and added to the timeline.";
  if (tracking.outcome === "CHANGE_DETECTED") return "A possible status change was found. It has not replaced your manually confirmed status.";
  if (tracking.outcome === "UNCHANGED") return "The explicit public status agrees with the current normalized record.";
  if (tracking.loginRequired) return "The URL resolves to a journal sign-in page, so public inspection is paused.";
  return "The page is reachable, but no explicit status field was exposed.";
}
