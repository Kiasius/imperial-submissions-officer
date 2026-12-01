import { ensureRuntimeSchema, exportData, getDashboard, resolveOwner } from "../../../lib/server/store";
import { jsonError } from "../../../lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await ensureRuntimeSchema();
    const owner = await resolveOwner(request);
    const format = new URL(request.url).searchParams.get("format") ?? "json";
    const stamp = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      const dashboard = await getDashboard(owner);
      const headers = ["paper_reference", "paper_title", "journal", "submission_id", "raw_status", "normalized_status", "confidence", "submission_date", "status_date", "last_checked_at", "deadline_at", "tracking_url", "archived"];
      const rows = dashboard.submissions.map((submission) => [
        submission.manuscriptReference, submission.manuscriptTitle, submission.journalName,
        submission.externalSubmissionId ?? "", submission.rawStatus, submission.normalizedStatus,
        submission.confidence, iso(submission.submittedAt), iso(submission.statusDate), iso(submission.lastCheckedAt), iso(submission.deadlineAt),
        submission.trackingUrl ?? "", submission.archived ? "true" : "false",
      ]);
      const csv = [headers, ...rows].map((row) => row.map(csvCell).join(",")).join("\r\n");
      return new Response(csv, { headers: {
        "content-type": "text/csv; charset=utf-8",
        "content-disposition": `attachment; filename="academic-submissions-${stamp}.csv"`,
        "x-content-type-options": "nosniff",
      }});
    }
    return new Response(JSON.stringify(await exportData(owner), null, 2), { headers: {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="academic-submissions-${stamp}.json"`,
      "x-content-type-options": "nosniff",
    }});
  } catch (error) {
    return jsonError(error);
  }
}

function iso(value: number | null) { return value ? new Date(value * 1000).toISOString() : ""; }
function csvCell(value: string) {
  const safe = /^[=+\-@]/.test(value) ? `'${value}` : value;
  return `"${safe.replaceAll('"', '""')}"`;
}
