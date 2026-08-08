import { getRecord } from "@/lib/db";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }): Promise<Response> {
  const { id } = await params;
  const record = getRecord(id);
  if (!record) return Response.json({ error: "No such record." }, { status: 404 });
  return Response.json({ record });
}
