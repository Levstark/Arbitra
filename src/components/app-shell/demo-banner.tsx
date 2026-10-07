import Link from "next/link";
import { FlaskConical } from "lucide-react";

export function DemoBanner({ reason }: { reason?: string }) {
  return (
    <div className="border-b border-excellent/25 bg-excellent/[0.07] px-4 py-1.5 text-center text-[11.5px] text-excellent md:px-6" role="status">
      <FlaskConical className="mr-1.5 inline size-3.5 -translate-y-px" aria-hidden />
      <strong className="font-mono font-semibold tracking-[0.14em]">DEMO DATA</strong>
      <span className="mx-2 opacity-60">·</span>
      Everything shown is generated sample data, not real Amazon or eBay data{reason ? ` (${reason})` : ""}.{" "}
      <Link href="/settings#data-sources" className="font-medium underline underline-offset-2">
        Connect eBay for live data
      </Link>
    </div>
  );
}
