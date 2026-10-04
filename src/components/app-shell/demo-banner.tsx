import Link from "next/link";
import { FlaskConical } from "lucide-react";

export function DemoBanner({ reason }: { reason?: string }) {
  return (
    <div className="border-b border-excellent/30 bg-excellent/10 px-4 py-2 text-center text-xs text-excellent md:px-6" role="status">
      <FlaskConical className="mr-1.5 inline size-3.5 -translate-y-px" />
      <strong className="font-semibold tracking-wider">DEMO DATA</strong>
      <span className="mx-2 opacity-60">·</span>
      Everything shown is generated sample data, not real Amazon or eBay data{reason ? ` (${reason})` : ""}.{" "}
      <Link href="/settings#data-sources" className="font-medium underline underline-offset-2">
        Connect eBay for live data
      </Link>
    </div>
  );
}
