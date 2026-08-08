import Link from "next/link";
import { notFound } from "next/navigation";
import { getRecord } from "@/lib/db";
import { RecordView } from "@/components/RecordView";

export const dynamic = "force-dynamic";

export default async function RecordPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const record = getRecord(id);
  if (!record) notFound();

  return (
    <div className="space-y-4">
      <Link href="/records" className="inline-block text-[12px] text-ink-muted hover:text-accent">
        ← All records
      </Link>
      <RecordView record={record} />
    </div>
  );
}
