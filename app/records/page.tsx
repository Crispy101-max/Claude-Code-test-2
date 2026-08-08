import Link from "next/link";
import { listRecords } from "@/lib/db";

export const dynamic = "force-dynamic";

export default function RecordsPage() {
  const records = listRecords();

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-[22px] font-semibold tracking-tight text-ink">Stored records</h1>
        <p className="mt-1 text-[13px] text-ink-soft">
          Every discovery run writes one record. Later stages check their claims against these.
        </p>
      </header>

      {records.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line-strong px-6 py-14 text-center">
          <p className="text-[14px] text-ink-soft">No records yet.</p>
          <Link href="/" className="mt-2 inline-block text-[13px] text-accent hover:underline">
            Run your first discovery →
          </Link>
        </div>
      ) : (
        <ul className="overflow-hidden rounded-xl border border-line bg-surface">
          {records.map((r) => (
            <li key={r.id} className="border-b border-line last:border-b-0">
              <Link href={`/records/${r.id}`} className="block px-5 py-4 transition-colors hover:bg-sunken">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-[15px] font-medium text-ink">{r.productName ?? "Unnamed product"}</span>
                  {r.brand && <span className="text-[13px] text-ink-muted">{r.brand}</span>}
                  {r.category && (
                    <span className="rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-medium text-accent-ink">
                      {r.category}
                    </span>
                  )}
                </div>
                <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[11px] text-ink-muted">
                  <span>{r.host}</span>
                  <span>{new Date(r.createdAt).toLocaleString()}</span>
                  <span>
                    {r.factCount} facts · {r.verifiedCount} verified
                  </span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
