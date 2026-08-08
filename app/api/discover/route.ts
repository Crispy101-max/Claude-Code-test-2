import { runDiscovery } from "@/lib/discovery/pipeline";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// A discovery run makes up to eleven outbound requests plus one model call.
export const maxDuration = 300;

/**
 * Runs discovery and streams progress as newline-delimited JSON.
 *
 * Streaming rather than a single response is deliberate: the run takes tens of
 * seconds and the operator should be able to see which page is being read and
 * where it stalls, not watch a spinner.
 */
export async function POST(request: Request): Promise<Response> {
  let url: unknown;
  try {
    ({ url } = await request.json());
  } catch {
    return Response.json({ error: "Send a JSON body containing a url." }, { status: 400 });
  }

  if (typeof url !== "string" || url.trim().length === 0) {
    return Response.json({ error: "A product URL is required." }, { status: 400 });
  }
  if (url.length > 2048) {
    return Response.json({ error: "That URL is too long." }, { status: 400 });
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for await (const event of runDiscovery(url.trim())) {
          controller.enqueue(encoder.encode(JSON.stringify(event) + "\n"));
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : "The discovery run failed.";
        controller.enqueue(encoder.encode(JSON.stringify({ type: "error", message }) + "\n"));
      } finally {
        controller.close();
      }
    },
  });

  return new Response(stream, {
    headers: {
      "content-type": "application/x-ndjson; charset=utf-8",
      "cache-control": "no-store, no-transform",
    },
  });
}
