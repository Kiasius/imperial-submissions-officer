import { assertSameOrigin, jsonError } from "../../../lib/server/http";
import { ensureRuntimeSchema, importData, resolveOwner } from "../../../lib/server/store";

export async function POST(request: Request) {
  try {
    assertSameOrigin(request);
    const length = Number(request.headers.get("content-length") ?? 0);
    if (length > 20 * 1024 * 1024) throw new Error("Backup is too large. The limit is 20 MB.");
    await ensureRuntimeSchema();
    const owner = await resolveOwner(request);
    const result = await importData(owner, await request.json());
    return Response.json({ ok: true, ...result });
  } catch (error) {
    return jsonError(error);
  }
}
