import { reviewFact } from "@/lib/db";
import type { VerificationStatus } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const ALLOWED: VerificationStatus[] = ["unverified", "verified", "corrected", "rejected"];

/**
 * Records a human review decision on one fact.
 *
 * A correction is stored beside the machine output, never over it — the
 * database refuses an update to `value` outright, so a bug here cannot destroy
 * what extraction originally produced.
 */
export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;

  let body: { status?: unknown; correctedValue?: unknown; note?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Send a JSON body." }, { status: 400 });
  }

  const status = body.status;
  if (typeof status !== "string" || !ALLOWED.includes(status as VerificationStatus)) {
    return Response.json({ error: `status must be one of: ${ALLOWED.join(", ")}` }, { status: 400 });
  }
  if (body.correctedValue !== undefined && body.correctedValue !== null && typeof body.correctedValue !== "string") {
    return Response.json({ error: "correctedValue must be a string." }, { status: 400 });
  }
  if (body.note !== undefined && body.note !== null && typeof body.note !== "string") {
    return Response.json({ error: "note must be a string." }, { status: 400 });
  }

  const ok = reviewFact(id, {
    status: status as VerificationStatus,
    correctedValue: typeof body.correctedValue === "string" ? body.correctedValue.slice(0, 2000) : null,
    note: typeof body.note === "string" ? body.note.slice(0, 1000) : null,
  });

  if (!ok) return Response.json({ error: "No such fact." }, { status: 404 });
  return Response.json({ ok: true });
}
