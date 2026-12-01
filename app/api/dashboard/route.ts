import { ensureRuntimeSchema, getDashboard, resolveOwner, runDueTrackingChecks } from "../../../lib/server/store";
import { jsonError } from "../../../lib/server/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  try {
    await ensureRuntimeSchema();
    const owner = await resolveOwner(request);
    await runDueTrackingChecks(owner);
    return Response.json(await getDashboard(owner), {
      headers: { "cache-control": "no-store" },
    });
  } catch (error) {
    return jsonError(error);
  }
}
