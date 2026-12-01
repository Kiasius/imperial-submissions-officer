"use client";

import { useMemo, useState } from "react";
import { detectUiLocale, formatXinruiTier } from "../lib/journal-ranking";
import type { DashboardData } from "../lib/server/store";
import { buildSubmissionAnalytics, type CadenceMonth, type DurationSummary } from "../lib/submission-analytics";

export function AnalyticsView({
  data,
  now,
  onSelectSubmission,
  onBackToDashboard,
}: {
  data: DashboardData;
  now: number;
  onSelectSubmission: (submissionId: string) => void;
  onBackToDashboard: () => void;
}) {
  const uiLocale = useMemo(() => detectUiLocale(), []);
  const isZh = uiLocale === "zh";
  const [cadenceRange, setCadenceRange] = useState<"12m" | "all">("12m");
  const [selectedIndex, setSelectedIndex] = useState<string | null | undefined>(undefined);
  const [showUnclassified, setShowUnclassified] = useState<boolean>(true);
  const analytics = useMemo(() => buildSubmissionAnalytics(data, now), [data, now]);
  const activeIndex = selectedIndex === undefined
    ? (analytics.indexes.some((item) => item.index === "ESCI") ? "ESCI" : null)
    : selectedIndex;
  const hasScopusQ1Unclassified = analytics.unclassifiedDetails.some((item) => item.externalRating?.includes("Scopus / SJR Q1"));
  const cadenceSeries = cadenceRange === "12m" ? analytics.cadence.last12Months : analytics.cadence.allMonths;
  const maxQuartileAttempts = Math.max(1, ...analytics.quartiles.map((row) => row.attempts));
  const maxXinruiAttempts = Math.max(1, ...analytics.xinruiTiers.map((row) => row.attempts));
  const maxWaitBucket = Math.max(1, ...analytics.waiting.buckets.map((bucket) => bucket.count));

  const reviewRate = formatRate(analytics.funnel.reachedReview, analytics.funnel.submitted);
  const acceptRate = formatRate(analytics.totals.acceptedAttempts, analytics.totals.decidedAttempts);

  return (
    <section className="analytics-view" id="analytics" aria-label="Submission analytics">
      <div className="hero-row">
        <div>
          <p className="eyebrow">PORTFOLIO INTELLIGENCE · LOCAL ONLY</p>
          <h1>Submission analytics</h1>
          <p>Computed offline from real journal dates and confirmed manual records. Polling timestamps never distort durations.</p>
        </div>
        <div className="hero-actions">
          <button type="button" className="button secondary" onClick={onBackToDashboard}>← Back to workbench</button>
        </div>
      </div>

      <section className="analytics-kpi-grid" aria-label="Key performance metrics">
        <div className="stat-card blue">
          <span>Peer-review reach</span>
          <strong>{reviewRate.percent}</strong>
          <small>
            {analytics.funnel.reachedReview} / {analytics.funnel.submitted} confirmed in review or beyond
            {analytics.funnel.unverifiedRejected > 0 ? ` · ${analytics.funnel.unverifiedRejected} stage unrecorded` : ""}
          </small>
        </div>
        <div className="stat-card violet">
          <span>Acceptance rate (decided)</span>
          <strong>{acceptRate.percent}</strong>
          <small>
            {analytics.totals.acceptedAttempts} accepted · {analytics.totals.rejectedAttempts} rejected · {analytics.totals.activeAttempts} active
            {analytics.totals.withdrawnAttempts > 0 ? ` · ${analytics.totals.withdrawnAttempts} withdrawn` : ""}
          </small>
        </div>
        <div className="stat-card teal">
          <span>Median first decision</span>
          <strong>{formatMedianDays(analytics.turnaround.overallDecision)}</strong>
          <small>{analytics.turnaround.overallDecision.count > 0 ? `Mean ${analytics.turnaround.overallDecision.meanDays}d · n = ${analytics.turnaround.overallDecision.count} dated first decisions` : "Needs dated submission & decision events"}</small>
        </div>
        <div className="stat-card amber">
          <span>Attempts per paper</span>
          <strong>{analytics.resubmissions.averageAttemptsPerPaper != null ? analytics.resubmissions.averageAttemptsPerPaper.toFixed(1) : "—"}</strong>
          <small>{analytics.resubmissions.multiAttemptPapers} / {analytics.resubmissions.papersWithAttempts} resubmitted{analytics.resubmissions.averageAttemptsToAcceptance != null ? ` · avg ${analytics.resubmissions.averageAttemptsToAcceptance.toFixed(1)} to accept` : ""}</small>
        </div>
      </section>

      <div className="analytics-grid two-col">
        <article className="panel analytics-card">
          <div className="panel-header">
            <div>
              <h2>Submission funnel &amp; outcomes</h2>
              <p>Cumulative milestones across {analytics.totals.attempts} countable journal submission{analytics.totals.attempts === 1 ? "" : "s"} in {analytics.totals.uniqueJournals} journal{analytics.totals.uniqueJournals === 1 ? "" : "s"}</p>
            </div>
            <span className="provenance-chip">
              Cumulative · non-exclusive
              {analytics.totals.excludedDrafts > 0 ? ` · ${analytics.totals.excludedDrafts} incomplete draft excluded` : ""}
            </span>
          </div>
          <div className="funnel-list">
            {[
              { label: "Total submissions", count: analytics.funnel.submitted, tone: "blue" },
              { label: "Reached external review", count: analytics.funnel.reachedReview, tone: "teal" },
              { label: "Invited for revision", count: analytics.funnel.revisionInvited, tone: "amber" },
              { label: "Accepted & published", count: analytics.funnel.acceptedOrPublished, tone: "violet" },
            ].map((step) => {
              const pct = analytics.funnel.submitted > 0 ? Math.round((step.count / analytics.funnel.submitted) * 100) : 0;
              return (
                <div className="funnel-row" key={step.label}>
                  <div className="funnel-row-head">
                    <strong>{step.label}</strong>
                    <span><b>{step.count}</b> / {analytics.funnel.submitted} ({pct}%)</span>
                  </div>
                  <div className="bar-track">
                    <div className={`bar-fill ${step.tone}`} style={{ width: `${step.count > 0 ? Math.max(4, pct) : 0}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
          <div className="analytics-subhead"><strong>Current status breakdown</strong><small>Mutually exclusive · sums to {analytics.totals.attempts}</small></div>
          <div className="outcome-chips" aria-label="Outcome breakdown">
            <div className="outcome-chip"><span>Submission stage</span><strong>{analytics.funnel.inSubmissionStage}</strong></div>
            <div className="outcome-chip"><span>Active in review</span><strong>{analytics.funnel.inReviewStage}</strong></div>
            <div className="outcome-chip success"><span>Accepted &amp; published</span><strong>{analytics.funnel.acceptedOrPublished}</strong></div>
            <div className="outcome-chip warn"><span>Desk / pre-review reject</span><strong>{analytics.funnel.deskRejected}</strong></div>
            <div className="outcome-chip danger"><span>Post-review reject</span><strong>{analytics.funnel.postReviewRejected}</strong></div>
            {analytics.funnel.unverifiedRejected > 0 && (
              <div className="outcome-chip muted"><span>Reject (stage unrecorded)</span><strong>{analytics.funnel.unverifiedRejected}</strong></div>
            )}
            {(analytics.funnel.withdrawn > 0 || analytics.funnel.unverifiedRejected === 0) && (
              <div className="outcome-chip muted"><span>Withdrawn</span><strong>{analytics.funnel.withdrawn}</strong></div>
            )}
          </div>
          <p className="analytics-note">Funnel milestones are cumulative (not mutually exclusive): invited revisions and acceptances always count in external review, and accepted papers with recorded revisions or .R1+ IDs also count in Invited for revision. Technical and pre-review revisions are excluded; historical or manual rejections without pre-decision history are separated as stage unrecorded.</p>
        </article>

        <article className="panel analytics-card">
          <div className="panel-header">
            <div>
              <h2>Turnaround &amp; active waiting queue</h2>
              <p>Verified journal &amp; manual decision durations (excluding inferred or submission-date fallbacks) and current waiting age</p>
            </div>
            {analytics.turnaround.undatedDecisions > 0 && (
              <span className="provenance-chip">{analytics.turnaround.undatedDecisions} undated excluded</span>
            )}
          </div>
          <div className="turnaround-grid">
            <TurnaroundTile label="Confirmed desk reject" summary={analytics.turnaround.deskReject} />
            <TurnaroundTile label="First reviewed decision" summary={analytics.turnaround.firstReviewedDecision} />
            <TurnaroundTile label="Initial submission → Accept" summary={analytics.turnaround.acceptance} />
            <TurnaroundTile label="All first decisions" summary={analytics.turnaround.overallDecision} />
          </div>
          <div className="analytics-subhead">
            <strong>Active waiting distribution ({analytics.waiting.activeWaitingTotal} waiting · {analytics.waiting.actionRequiredCount} author tasks · {analytics.waiting.graceCount} in grace)</strong>
          </div>
          <div className="wait-buckets">
            {analytics.waiting.buckets.map((bucket) => (
              <div className="wait-bucket-row" key={bucket.key}>
                <span>{bucket.label}</span>
                <div className="bar-track">
                  <div className={`bar-fill ${bucket.tone}`} style={{ width: `${bucket.count > 0 ? Math.max(6, Math.round((bucket.count / maxWaitBucket) * 100)) : 0}%` }} />
                </div>
                <b>{bucket.count}</b>
              </div>
            ))}
          </div>
          {analytics.waiting.longestWaiting.length > 0 && (
            <div className="analytics-rank-section">
              <div className="analytics-subhead"><strong>Longest without workflow progress</strong><small>Click a row to inspect</small></div>
              <div className="analytics-rank-list">
                {analytics.waiting.longestWaiting.map((row) => (
                  <button type="button" className="analytics-rank-row" key={row.submissionId} onClick={() => onSelectSubmission(row.submissionId)}>
                    <div>
                      <b title={row.title}>{row.title}</b>
                      <small>
                        {row.journalName} · {row.rawStatus}
                        {row.benchmark ? ` · Ref: ${row.benchmark.days}d ${row.benchmark.sourceLabel.toLowerCase()}` : ""}
                        {row.estimatedStart ? " · estimated start" : ""}
                      </small>
                    </div>
                    <aside>
                      <span className={`wait-badge ${row.daysOver >= 0 ? "danger" : row.graceActive ? "grace" : row.elapsedDays >= 60 ? "warn" : "ok"}`}>
                        {row.elapsedDays}d
                      </span>
                      {row.graceActive && row.graceUntil != null && <small>Grace → {formatShortDate(row.graceUntil)}</small>}
                    </aside>
                  </button>
                ))}
              </div>
            </div>
          )}
        </article>
      </div>

      <article className="panel analytics-card">
        <div className="panel-header">
          <div>
            <h2>Monthly submission &amp; decision cadence</h2>
            <p>Initial submissions, post-review revision resubmissions, and verified editorial decisions by calendar month</p>
          </div>
          <div className="analytics-cadence-controls">
            <div className="cadence-legend" aria-label="Chart legend">
              <span><i className="dot submitted" />Submitted</span>
              <span><i className="dot revisions" />Revisions</span>
              <span><i className="dot decisions" />Decisions</span>
            </div>
            <div className="cadence-toggle" role="group" aria-label="Time range">
              <button type="button" className={cadenceRange === "12m" ? "selected" : ""} onClick={() => setCadenceRange("12m")}>Last 12 months</button>
              <button type="button" className={cadenceRange === "all" ? "selected" : ""} onClick={() => setCadenceRange("all")}>All time</button>
            </div>
          </div>
        </div>
        <CadenceChart months={cadenceSeries} />
      </article>

      <div className="analytics-grid two-col">
        <article className="panel analytics-card">
          <div className="panel-header">
            <div>
              <h2>Journal tier, index &amp; JIF portfolio</h2>
              <p>{isZh ? "2026 JCR (2025 JIF) 与 2026 新锐期刊分区表 across attempts, active papers, and acceptances" : "2026 JCR (2025 JIF) & 2026 XR-Scholar partitions across attempts, active papers, and acceptances"}</p>
            </div>
          </div>
          <div className="analytics-subhead">
            <strong>2026 JCR Quartiles (2025 JIF)</strong>
            <div className="subhead-action-group">
              <small>Best verified category quartile per journal</small>
              {analytics.unclassifiedDetails.length > 0 && (
                <button
                  type="button"
                  className={`subhead-toggle-btn ${showUnclassified ? "active" : ""}`}
                  onClick={() => setShowUnclassified((prev) => !prev)}
                  title={isZh ? "点击展开或收起未收录期刊与稿件说明" : "Show or hide unclassified journals & submissions"}
                >
                  {isZh ? `未收录明细 (${analytics.unclassifiedDetails.length})` : `Unclassified (${analytics.unclassifiedDetails.length})`} {showUnclassified ? "▴" : "▾"}
                </button>
              )}
            </div>
          </div>
          <div className="tier-table" role="table" aria-label="JCR quartile breakdown">
            <div className="tier-row tier-head" role="row">
              <span>{isZh ? "JCR 分区" : "JCR Quartile"}</span>
              <span>Attempts</span>
              <span className="num-col">Active</span>
              <span className="num-col">Accepted</span>
              <span className="num-col">Accept / Decided</span>
            </div>
            {analytics.quartiles.map((row) => {
              const isUnclassified = row.label === "Unclassified" && analytics.unclassifiedDetails.length > 0;
              return (
                <div
                  className={`tier-row ${isUnclassified ? "tier-row-interactive" : ""} ${isUnclassified && showUnclassified ? "selected" : ""}`}
                  role={isUnclassified ? "button" : "row"}
                  tabIndex={isUnclassified ? 0 : undefined}
                  key={row.label}
                  onClick={isUnclassified ? () => setShowUnclassified((prev) => !prev) : undefined}
                  onKeyDown={isUnclassified ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShowUnclassified((prev) => !prev); } } : undefined}
                  title={isUnclassified ? (isZh ? "点击展开/收起未收录期刊与稿件明细" : "Click to inspect unclassified journals") : undefined}
                >
                  <span className="xinrui-tier-label-cell">
                    {row.label === "Unclassified" ? (
                      <>
                        <b className="jcr-badge unclassified">Unclassified</b>
                        {hasScopusQ1Unclassified && (
                          <small className="tier-helper-pill" title={isZh ? "Scopus / SJR Q1 · 非 WoS 核心合集收录" : "Scopus / SJR Q1 · Not indexed in WoS Core Collection"}>Scopus Q1</small>
                        )}
                      </>
                    ) : (
                      <b className={`jcr-badge ${row.label.toLowerCase()}`}>{row.label}</b>
                    )}
                  </span>
                  <span className="tier-bar-cell">
                    <b>{row.attempts}</b>
                    <div className="bar-track compact">
                      <div className={`bar-fill ${row.label === "Q1" ? "violet" : row.label === "Q2" ? "blue" : row.label === "Q3" ? "teal" : row.label === "Q4" ? "amber" : "muted"}`}
                        style={{ width: `${row.attempts > 0 ? Math.max(6, Math.round((row.attempts / maxQuartileAttempts) * 100)) : 0}%` }} />
                    </div>
                  </span>
                  <span className="num-col"><b>{row.activePapers}</b></span>
                  <span className="num-col"><b>{row.acceptedPapers}</b></span>
                  <span className="tier-rate num-col">
                    {row.decidedAttempts > 0
                      ? `${row.acceptedAttempts}/${row.decidedAttempts} (${Math.round((row.acceptedAttempts / row.decidedAttempts) * 100)}%)`
                      : "—"}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="analytics-subblock">
            <div className="analytics-subhead">
              <strong>{isZh ? "2026 新锐期刊分区表" : "2026 XR-Scholar Partition Table"}</strong>
              <small>
                {analytics.xinruiTop.attempts > 0
                  ? isZh
                    ? `Top 期刊：${analytics.xinruiTop.activePapers} 在投 · ${analytics.xinruiTop.acceptedPapers} 录用 · ${analytics.xinruiTop.attempts} 次投稿（${analytics.xinruiTop.journals} 本）`
                    : `Top journals: ${analytics.xinruiTop.activePapers} active · ${analytics.xinruiTop.acceptedPapers} accepted · ${analytics.xinruiTop.attempts} attempts (${analytics.xinruiTop.journals} journals)`
                  : isZh ? "按大类新锐分区统计" : "Grouped by major XR-Scholar tier"}
              </small>
            </div>
            <div className="tier-table" role="table" aria-label={isZh ? "2026 新锐期刊分区分布" : "2026 XR-Scholar partition breakdown"}>
              <div className="tier-row tier-head" role="row">
                <span>{isZh ? "新锐分区" : "XR-Scholar Tier"}</span>
                <span>Attempts</span>
                <span className="num-col">Active</span>
                <span className="num-col">Accepted</span>
                <span className="num-col">Accept / Decided</span>
              </div>
              {analytics.xinruiTiers.map((row) => {
                const isUnclassified = row.tier === null && analytics.unclassifiedDetails.length > 0;
                const tierBadgeLabel = row.tier ? formatXinruiTier(row.tier, uiLocale) : (isZh ? "未收录" : "Unlisted");
                return (
                  <div
                    className={`tier-row ${isUnclassified ? "tier-row-interactive" : ""} ${isUnclassified && showUnclassified ? "selected" : ""}`}
                    role={isUnclassified ? "button" : "row"}
                    tabIndex={isUnclassified ? 0 : undefined}
                    key={row.label}
                    onClick={isUnclassified ? () => setShowUnclassified((prev) => !prev) : undefined}
                    onKeyDown={isUnclassified ? (e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setShowUnclassified((prev) => !prev); } } : undefined}
                    title={isUnclassified ? (isZh ? "点击展开/收起未收录期刊与稿件明细" : "Click to inspect unlisted journals") : undefined}
                  >
                    <span className="xinrui-tier-label-cell">
                      <b className={`xinrui-badge ${row.tier ? `t${row.tier}` : "unclassified"}`}>{tierBadgeLabel}</b>
                      {row.topAttempts > 0 && <em className="xinrui-top-pill" title={isZh ? `${row.topAttempts} 次投稿属于 Top 期刊` : `${row.topAttempts} attempts in Top journals`}>{row.topAttempts} Top</em>}
                      {isUnclassified && hasScopusQ1Unclassified && (
                        <small className="tier-helper-pill" title={isZh ? "Scopus / SJR Q1 · 未进入 2026 新锐分区表" : "Scopus / SJR Q1 · Not listed in 2026 XR-Scholar"}>Scopus Q1</small>
                      )}
                    </span>
                    <span className="tier-bar-cell">
                      <b>{row.attempts}</b>
                      <div className="bar-track compact">
                        <div className={`bar-fill ${row.tier === 1 ? "danger" : row.tier === 2 ? "blue" : row.tier === 3 ? "teal" : row.tier === 4 ? "amber" : "muted"}`}
                          style={{ width: `${row.attempts > 0 ? Math.max(6, Math.round((row.attempts / maxXinruiAttempts) * 100)) : 0}%` }} />
                      </div>
                    </span>
                    <span className="num-col"><b>{row.activePapers}</b></span>
                    <span className="num-col"><b>{row.acceptedPapers}</b></span>
                    <span className="tier-rate num-col">
                      {row.decidedAttempts > 0
                        ? `${row.acceptedAttempts}/${row.decidedAttempts} (${Math.round((row.acceptedAttempts / row.decidedAttempts) * 100)}%)`
                        : "—"}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>

          {showUnclassified && analytics.unclassifiedDetails.length > 0 && (
            <div className="analytics-drilldown-card unclassified-card" role="region" aria-label={isZh ? "未收录期刊与稿件明细" : "Unclassified journals & submissions"}>
              <div className="drilldown-header">
                <div>
                  <strong>
                    {isZh ? "Unclassified / 未收录期刊说明与投稿明细" : "Unclassified / Unlisted journals"}
                    <span className="drilldown-count">({analytics.unclassifiedDetails.length}{isZh ? " 篇" : ""})</span>
                  </strong>
                  <p>
                    {isZh
                      ? "非 Web of Science 核心合集收录期刊，无 Clarivate 官方 JCR 影响因子与 2026 新锐分区，但在 Scopus / SJR 等国际权威数据库中具备高分区评价。"
                      : "Journals outside the Web of Science Core Collection have no official Clarivate JIF or 2026 XR-Scholar tier, though they may carry separate Scopus / SJR rankings."}
                  </p>
                </div>
                <button type="button" className="drilldown-close" onClick={() => setShowUnclassified(false)} aria-label={isZh ? "收起未收录明细" : "Close unclassified details"}>✕</button>
              </div>
              <div className="analytics-rank-list compact">
                {analytics.unclassifiedDetails.map((item) => (
                  <button
                    type="button"
                    key={item.submissionId}
                    className="analytics-rank-row"
                    onClick={() => onSelectSubmission(item.submissionId)}
                    title={isZh ? "点击在工作台中查看此投稿" : "Open submission in workbench"}
                  >
                    <div>
                      <b title={item.title}>{item.title}</b>
                      <div className="drilldown-meta-line">
                        <span className="journal-name"><strong>{item.journalName}</strong></span>
                        {item.externalRating && <span className="external-rating-badge">{item.externalRating}</span>}
                        {item.externalSubmissionId && <small className="mono-id">{item.externalSubmissionId}</small>}
                      </div>
                      <small className="drilldown-reason">
                        {isZh
                          ? item.reason
                          : item.missingJcr && item.missingXinrui
                            ? (item.externalRating
                              ? "Not indexed in Web of Science Core Collection (SCIE/SSCI/AHCI/ESCI); no JCR JIF or 2026 XR-Scholar tier (publisher lists Scopus/SCImago metrics)."
                              : "Not indexed in Web of Science Core Collection; no JCR quartile or 2026 XR-Scholar tier recorded.")
                            : item.missingJcr
                              ? "No 2026 JCR quartile recorded."
                              : "Not listed in the 2026 XR-Scholar partition table."}
                      </small>
                    </div>
                    <aside>
                      <span className={`wait-badge ${item.normalizedStatus === "ACCEPTED" ? "ok" : item.normalizedStatus === "REJECTED" ? "danger" : "info"}`}>
                        {item.rawStatus}
                      </span>
                      <small>{isZh ? "查看投稿 ↗" : "Open ↗"}</small>
                    </aside>
                  </button>
                ))}
              </div>
            </div>
          )}

          {analytics.indexes.length > 0 && (
            <div className="analytics-subblock">
              <div className="analytics-subhead">
                <strong>Index coverage</strong>
                <div className="subhead-action-group">
                  <small>Click any index chip to inspect journals &amp; submissions</small>
                  {analytics.indexes.some((item) => item.index === "ESCI") && (
                    <button
                      type="button"
                      className={`subhead-toggle-btn ${activeIndex === "ESCI" ? "active" : ""}`}
                      onClick={() => setSelectedIndex(activeIndex === "ESCI" ? null : "ESCI")}
                      title={isZh ? "点击展开或收起 ESCI 收录期刊与稿件明细" : "Show or hide ESCI journals & submissions"}
                    >
                      {isZh ? "ESCI 明细" : "ESCI details"} {activeIndex === "ESCI" ? "▴" : "▾"}
                    </button>
                  )}
                </div>
              </div>
              <div className="index-chips">
                {analytics.indexes.map((item) => {
                  const isSelected = activeIndex === item.index;
                  const inlineJournals = item.journalNames.length > 0 && item.journalNames.length <= 2
                    ? ` · ${item.journalNames.join(", ")}`
                    : "";
                  return (
                    <button
                      type="button"
                      className={`index-chip selectable ${isSelected ? "selected" : ""}`}
                      key={item.index}
                      onClick={() => setSelectedIndex(isSelected ? null : item.index)}
                      title={isZh
                        ? `点击查看 ${item.index} 收录期刊与投稿明细${item.journalNames.length ? `（${item.journalNames.join("、")}）` : ""}`
                        : `Inspect ${item.index} journals & submissions${item.journalNames.length ? ` (${item.journalNames.join(", ")})` : ""}`}
                    >
                      <strong>{item.index} {isSelected ? "▴" : "▾"}</strong>
                      <span>{item.attempts} attempts · {item.activePapers} active · {item.acceptedPapers} accepted</span>
                      <small title={item.journalNames.join(", ")}>
                        {item.journals} journal{item.journals === 1 ? "" : "s"}{inlineJournals}
                      </small>
                    </button>
                  );
                })}
              </div>

              {activeIndex && (() => {
                const indexRow = analytics.indexes.find((i) => i.index === activeIndex);
                if (!indexRow) return null;
                return (
                  <div className="analytics-drilldown-card index-card" role="region" aria-label={isZh ? `${activeIndex} 收录期刊与投稿明细` : `${activeIndex} indexed journals & submissions`}>
                    <div className="drilldown-header">
                      <div>
                        <strong>
                          {isZh ? `${activeIndex} 收录期刊与投稿明细` : `${activeIndex} journals & submissions`}
                          <span className="drilldown-count">
                            {isZh
                              ? `(${indexRow.attempts} 次投稿 · ${indexRow.journals} 本期刊)`
                              : `(${indexRow.attempts} attempt${indexRow.attempts === 1 ? "" : "s"} · ${indexRow.journals} journal${indexRow.journals === 1 ? "" : "s"})`}
                          </span>
                        </strong>
                        <p>
                          {activeIndex === "ESCI"
                            ? (isZh
                              ? "Emerging Sources Citation Index · Web of Science 核心合集新兴与跨学科期刊（拥有正式 JIF 与 JCR 分区，且已纳入 2026 新锐分区表）。"
                              : "Emerging Sources Citation Index · Web of Science Core Collection emerging and interdisciplinary journals (carry official JIF/JCR quartiles and 2026 XR-Scholar tiers).")
                            : activeIndex === "SSCI"
                              ? (isZh ? "Social Sciences Citation Index · Web of Science 核心合集社会科学收录期刊。" : "Social Sciences Citation Index · Web of Science Core Collection social sciences journals.")
                              : activeIndex === "AHCI"
                                ? (isZh ? "Arts & Humanities Citation Index · Web of Science 核心合集艺术与人文收录期刊。" : "Arts & Humanities Citation Index · Web of Science Core Collection arts & humanities journals.")
                                : activeIndex === "SCIE"
                                  ? (isZh ? "Science Citation Index Expanded · Web of Science 核心合集自然科学与工程收录期刊。" : "Science Citation Index Expanded · Web of Science Core Collection science & engineering journals.")
                                  : (isZh ? `${activeIndex} 收录期刊及其实际投稿情况。` : `Journals and submissions indexed in ${activeIndex}.`)}
                        </p>
                      </div>
                      <button type="button" className="drilldown-close" onClick={() => setSelectedIndex(null)} aria-label={isZh ? "收起明细" : "Close details"}>✕</button>
                    </div>

                    <div className="analytics-rank-list compact">
                      {indexRow.submissions.map((sub) => (
                        <button
                          type="button"
                          className="analytics-rank-row"
                          key={sub.submissionId}
                          onClick={() => onSelectSubmission(sub.submissionId)}
                          title={isZh ? "点击在工作台中查看此投稿" : "Open submission in workbench"}
                        >
                          <div>
                            <b title={sub.title}>{sub.title}</b>
                            <div className="drilldown-meta-line">
                              <span className="journal-name"><strong>{sub.journalName}</strong></span>
                              {sub.quartile !== "Unclassified" && (
                                <b className={`jcr-badge ${sub.quartile.toLowerCase()}`}>{sub.quartile}</b>
                              )}
                              {sub.jif != null && <em className="jif-pill">IF {sub.jif.toFixed(1)}</em>}
                              {sub.xinruiTier && (
                                <b className={`xinrui-badge t${sub.xinruiTier}`}>{isZh ? `新锐 ${sub.xinruiTier}区` : `XR Tier ${sub.xinruiTier}`}</b>
                              )}
                              {sub.xinruiTop && <em className="xinrui-top-pill">Top</em>}
                              {sub.externalSubmissionId && <small className="mono-id">{sub.externalSubmissionId}</small>}
                            </div>
                          </div>
                          <aside>
                            <span className={`wait-badge ${sub.normalizedStatus === "ACCEPTED" ? "ok" : sub.normalizedStatus === "REJECTED" ? "danger" : "info"}`}>
                              {sub.rawStatus}
                            </span>
                            <small>{isZh ? "查看投稿 ↗" : "Open ↗"}</small>
                          </aside>
                        </button>
                      ))}

                      {(indexRow.draftSubmissions ?? []).map((draft) => (
                        <button
                          type="button"
                          className="analytics-rank-row draft-row"
                          key={draft.submissionId}
                          onClick={() => onSelectSubmission(draft.submissionId)}
                          title={isZh ? "点击在工作台中查看此草稿" : "Open draft in workbench"}
                        >
                          <div>
                            <b title={draft.title}>{draft.title}</b>
                            <div className="drilldown-meta-line">
                              <span className="journal-name"><strong>{draft.journalName}</strong></span>
                              {draft.quartile !== "Unclassified" && (
                                <b className={`jcr-badge ${draft.quartile.toLowerCase()}`}>{draft.quartile}</b>
                              )}
                              {draft.jif != null && <em className="jif-pill">IF {draft.jif.toFixed(1)}</em>}
                              {draft.xinruiTier && (
                                <b className={`xinrui-badge t${draft.xinruiTier}`}>{isZh ? `新锐 ${draft.xinruiTier}区` : `XR Tier ${draft.xinruiTier}`}</b>
                              )}
                              <span className="draft-pill">{isZh ? "草稿 · 未计入有效投稿" : "Draft · excluded from attempts"}</span>
                            </div>
                          </div>
                          <aside>
                            <span className="wait-badge muted">Draft</span>
                            <small>{isZh ? "查看草稿 ↗" : "Open ↗"}</small>
                          </aside>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          <div className="analytics-subblock">
            <div className="analytics-subhead"><strong>Journal Impact Factor (JIF)</strong><small>Based on verified local journal catalogue</small></div>
            <div className="jif-grid">
              <div className="jif-tile">
                <span>Active papers</span>
                <strong>
                  {analytics.jif.activePapers.mean != null
                    ? analytics.jif.activePapers.knownCount === 1
                      ? `JIF ${analytics.jif.activePapers.mean.toFixed(1)}`
                      : `Mean ${analytics.jif.activePapers.mean.toFixed(1)}`
                    : "—"}
                </strong>
                <small>
                  {analytics.jif.activePapers.knownCount > 1
                    ? `Median ${analytics.jif.activePapers.median?.toFixed(1)} · Max ${analytics.jif.activePapers.max?.toFixed(1)} (${analytics.jif.activePapers.maxJournalName}) · n=${analytics.jif.activePapers.knownCount}/${analytics.jif.activePapers.totalCount}`
                    : analytics.jif.activePapers.knownCount === 1
                      ? `${analytics.jif.activePapers.maxJournalName} · n=1/${analytics.jif.activePapers.totalCount}`
                      : "No JIF recorded for active journals"}
                </small>
              </div>
              <div className="jif-tile">
                <span>Accepted &amp; published</span>
                <strong>
                  {analytics.jif.acceptedPapers.mean != null
                    ? analytics.jif.acceptedPapers.knownCount === 1
                      ? `JIF ${analytics.jif.acceptedPapers.mean.toFixed(1)}`
                      : `Mean ${analytics.jif.acceptedPapers.mean.toFixed(1)}`
                    : "—"}
                </strong>
                <small>
                  {analytics.jif.acceptedPapers.knownCount > 1
                    ? `Median ${analytics.jif.acceptedPapers.median?.toFixed(1)} · Max ${analytics.jif.acceptedPapers.max?.toFixed(1)} (${analytics.jif.acceptedPapers.maxJournalName}) · n=${analytics.jif.acceptedPapers.knownCount}/${analytics.jif.acceptedPapers.totalCount}`
                    : analytics.jif.acceptedPapers.knownCount === 1
                      ? `${analytics.jif.acceptedPapers.maxJournalName} · n=1/${analytics.jif.acceptedPapers.totalCount}`
                      : "No JIF recorded for accepted journals"}
                </small>
              </div>
            </div>
          </div>
        </article>

        <article className="panel analytics-card">
          <div className="panel-header">
            <div>
              <h2>Platforms, resubmissions &amp; follow-ups</h2>
              <p>Publisher platform volume, multi-attempt papers, and inquiry grace tracking</p>
            </div>
          </div>

          <div className="platform-table" role="table" aria-label="Platform breakdown">
            <div className="platform-row platform-head" role="row">
              <span>Platform</span>
              <span className="num-col">Attempts</span>
              <span className="num-col">Active</span>
              <span className="num-col">Review</span>
              <span className="num-col">Accepted</span>
              <span className="num-col">Median decision</span>
            </div>
            {analytics.platforms.length === 0 ? (
              <div className="empty-state"><strong>No platform submissions yet</strong><p>Connect accounts or add submissions to compare platform turnaround.</p></div>
            ) : analytics.platforms.map((platform) => (
              <div className="platform-row" role="row" key={platform.key}>
                <b title={platform.label}>{platform.label}</b>
                <span className="num-col">{platform.attempts}</span>
                <span className="num-col">{platform.active}</span>
                <span className="num-col">{platform.reachedReview}</span>
                <span className="num-col">{platform.accepted}</span>
                <span className="num-col">{platform.decisionTurnaround.count > 0 ? `${platform.decisionTurnaround.medianDays}d (n=${platform.decisionTurnaround.count})` : "—"}</span>
              </div>
            ))}
          </div>

          <div className="analytics-subblock">
            <div className="analytics-subhead"><strong>Follow-up &amp; correspondence</strong></div>
            <div className="outcome-chips">
              <div className="outcome-chip"><span>Inquiries sent</span><strong>{analytics.followUps.inquiriesSent}</strong></div>
              <div className="outcome-chip"><span>Replies logged</span><strong>{analytics.followUps.repliesLogged}</strong></div>
              <div className="outcome-chip"><span>Active 2-month grace</span><strong>{analytics.followUps.papersInGrace}</strong></div>
            </div>
            {analytics.followUps.gracePapers.length > 0 && (
              <div className="analytics-rank-list compact">
                {analytics.followUps.gracePapers.map((item) => (
                  <button type="button" className="analytics-rank-row" key={item.submissionId} onClick={() => onSelectSubmission(item.submissionId)}>
                    <div><b title={item.title}>{item.title}</b><small>{item.journalName} · Follow-up {formatShortDate(item.lastFollowUpAt)}</small></div>
                    <aside><span className="wait-badge grace">Until {formatShortDate(item.graceUntil)}</span></aside>
                  </button>
                ))}
              </div>
            )}
          </div>

          {analytics.resubmissions.topMultiAttempt.length > 0 && (
            <div className="analytics-subblock">
              <div className="analytics-subhead"><strong>Multi-journal resubmissions</strong><small>Papers with 2+ journal attempts</small></div>
              <div className="analytics-rank-list compact">
                {analytics.resubmissions.topMultiAttempt.map((paper) => (
                  <button type="button" className="analytics-rank-row" key={paper.manuscriptId}
                    disabled={!paper.currentSubmissionId}
                    onClick={() => paper.currentSubmissionId && onSelectSubmission(paper.currentSubmissionId)}>
                    <div>
                      <b title={paper.title}>{paper.title}</b>
                      <small>Current: {paper.currentJournal} · {paper.currentStatus}</small>
                    </div>
                    <aside>
                      <span className="wait-badge info">{paper.attempts} tries</span>
                      {paper.rejectedAttempts > 0 && <small>{paper.rejectedAttempts} rejected</small>}
                    </aside>
                  </button>
                ))}
              </div>
            </div>
          )}
        </article>
      </div>
    </section>
  );
}

function TurnaroundTile({ label, summary }: { label: string; summary: DurationSummary }) {
  return (
    <div className="turnaround-tile">
      <span>{label}</span>
      <strong>{formatMedianDays(summary)}</strong>
      <small>
        {summary.count > 1
          ? `Range ${summary.minDays}–${summary.maxDays}d · n=${summary.count}`
          : summary.count === 1
            ? "Single dated record · n=1"
            : "No dated records"}
      </small>
    </div>
  );
}

function CadenceChart({ months }: { months: CadenceMonth[] }) {
  const maxValue = Math.max(1, ...months.flatMap((m) => [m.submitted, m.revisions, m.decisions]));
  const totalActivity = months.reduce((sum, m) => sum + m.submitted + m.revisions + m.decisions, 0);
  if (totalActivity === 0) {
    return <div className="empty-state"><strong>No dated activity in this window</strong><p>Add submission dates or journal status events to view monthly trends.</p></div>;
  }

  const width = Math.max(640, months.length * 52);
  const height = 210;
  const padLeft = 32;
  const padRight = 14;
  const padTop = 18;
  const padBottom = 34;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const slotW = plotW / Math.max(1, months.length);
  const barW = Math.max(4, Math.min(11, (slotW - 10) / 3));
  const yTicks = [0, Math.ceil(maxValue / 2), maxValue];
  const labelStep = months.length > 18 ? Math.ceil(months.length / 12) : 1;

  return (
    <div className="cadence-chart-wrap">
      <svg className="cadence-chart" viewBox={`0 0 ${width} ${height}`} role="img" aria-label="Monthly submission, revision, and decision bar chart">
        {yTicks.map((tick) => {
          const y = padTop + plotH - (tick / maxValue) * plotH;
          return (
            <g key={tick}>
              <line x1={padLeft} y1={y} x2={width - padRight} y2={y} className="cadence-grid-line" />
              <text x={padLeft - 8} y={y + 4} textAnchor="end" className="cadence-axis-label">{tick}</text>
            </g>
          );
        })}
        {months.map((month, index) => {
          const groupCenter = padLeft + index * slotW + slotW / 2;
          const groupStart = groupCenter - (barW * 3 + 4) / 2;
          const bars = [
            { value: month.submitted, cls: "submitted", name: "Submitted" },
            { value: month.revisions, cls: "revisions", name: "Revisions" },
            { value: month.decisions, cls: "decisions", name: "Decisions" },
          ];
          return (
            <g key={month.month}>
              <title>{`${month.label}: ${month.submitted} submitted, ${month.revisions} revisions, ${month.decisions} decisions`}</title>
              {bars.map((bar, barIndex) => {
                const barH = bar.value > 0 ? Math.max(3, (bar.value / maxValue) * plotH) : 0;
                const x = groupStart + barIndex * (barW + 2);
                const y = padTop + plotH - barH;
                return barH > 0 ? (
                  <rect key={bar.name} x={x} y={y} width={barW} height={barH} rx={2.5} className={`cadence-bar ${bar.cls}`} />
                ) : null;
              })}
              {(index % labelStep === 0 || index === months.length - 1) && (
                <text x={groupCenter} y={height - 10} textAnchor="middle" className="cadence-axis-label">{month.label}</text>
              )}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

function formatRate(numerator: number, denominator: number): { percent: string } {
  if (denominator <= 0) return { percent: "—" };
  return { percent: `${Math.round((numerator / denominator) * 100)}%` };
}

function formatMedianDays(summary: DurationSummary): string {
  return summary.medianDays != null ? `${summary.medianDays}d` : "—";
}

const SHORT_UTC_DATE_FORMATTER = new Intl.DateTimeFormat("en-GB", { day: "2-digit", month: "short", year: "numeric", timeZone: "UTC" });

function formatShortDate(timestamp: number): string {
  return SHORT_UTC_DATE_FORMATTER.format(new Date(timestamp * 1000));
}
