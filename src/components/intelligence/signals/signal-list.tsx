import { CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import type { Signal, SignalSeverity } from "@/lib/intelligence/observations";
import { SIGNAL_LABELS, SIGNAL_SEVERITY_LABELS, SIGNAL_VALUE_LABELS, describeSignalChange, formatSignalDate, signalTone, sortSignals } from "@/lib/intelligence/signals";
import { ConfidenceBadge } from "@/components/intelligence/shared";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/**
 * Presentational list of detected signals. Server-safe (no client state): evidence sits in
 * a native <details>. Signals are shown newest first, most severe first within a day.
 */

const SEVERITY_ICON: Record<SignalSeverity, LucideIcon> = { positive: CircleCheck, info: Info, warning: TriangleAlert, critical: OctagonAlert };
const SEVERITY_TEXT: Record<SignalSeverity, string> = { positive: "text-good", info: "text-info", warning: "text-warn", critical: "text-bad" };

export function SignalTypeBadge({ signal, className }: { signal: Pick<Signal, "type" | "severity">; className?: string }) {
  return (
    <Badge variant={signalTone(signal.severity)} title={SIGNAL_SEVERITY_LABELS[signal.severity]} className={cn("text-[10px] font-semibold tracking-wide uppercase", className)}>
      {SIGNAL_LABELS[signal.type] ?? signal.type}
    </Badge>
  );
}

function SignalRow({ s, currency, compact }: { s: Signal; currency: string; compact: boolean }) {
  const Icon = SEVERITY_ICON[s.severity] ?? Info;
  const change = describeSignalChange(s, currency);
  const valueLabel = SIGNAL_VALUE_LABELS[s.type];
  const period = s.fromObservedAt && s.fromObservedAt !== s.toObservedAt ? `${formatSignalDate(s.fromObservedAt)} → ${formatSignalDate(s.toObservedAt)}` : formatSignalDate(s.detectedAt);
  return (
    <li className={cn("rounded-lg border", compact ? "px-3 py-2" : "space-y-2 p-3")}>
      <div className="flex flex-wrap items-center gap-2">
        <Icon aria-hidden className={cn("size-3.5 shrink-0", SEVERITY_TEXT[s.severity])} />
        <SignalTypeBadge signal={s} />
        {s.isDemo ? (
          <Badge variant="excellent" className="text-[10px] tracking-wide uppercase">
            Demo
          </Badge>
        ) : null}
        <span className="text-[11px] text-muted-foreground tabular">{period}</span>
        <ConfidenceBadge confidence={s.confidence} className="ml-auto" />
      </div>
      <p className={cn("font-medium", compact ? "mt-1 text-xs" : "text-sm")}>{s.title}</p>
      {change ? (
        <p className="text-xs tabular">
          {valueLabel && valueLabel !== "Reference → observed" ? <span className="text-muted-foreground">{valueLabel}: </span> : null}
          {s.type === "PRICE_ANOMALY" ? <span className="text-muted-foreground">Reference → observed: </span> : null}
          {change}
        </p>
      ) : null}
      {!compact ? (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">{s.detail}</p>
          {s.evidence.length ? (
            <details className="group">
              <summary className="cursor-pointer text-xs font-medium text-primary select-none">Evidence</summary>
              <ul className="mt-1.5 space-y-0.5 text-xs text-muted-foreground">
                {s.evidence.map((ev, i) => (
                  <li key={`${s.key}-ev-${i}`}>• {ev}</li>
                ))}
              </ul>
            </details>
          ) : null}
        </>
      ) : null}
    </li>
  );
}

export function SignalList({
  signals,
  currency,
  compact = false,
  max,
  emptyMessage = "No signals yet. Signals appear when Arbitra has stored two observations of a product that differ meaningfully, or when a relevant seasonal window opens or closes.",
  className,
}: {
  signals: Signal[];
  currency: string;
  compact?: boolean;
  /** Show at most this many (newest first). */
  max?: number;
  emptyMessage?: string;
  className?: string;
}) {
  const sorted = sortSignals(Array.isArray(signals) ? signals.filter(Boolean) : []);
  const shown = max && max > 0 ? sorted.slice(0, max) : sorted;
  if (!shown.length) return <p className={cn("text-sm text-muted-foreground", className)}>{emptyMessage}</p>;
  const hidden = sorted.length - shown.length;
  return (
    <div className={cn("space-y-2", className)}>
      <ul className={cn(compact ? "space-y-1.5" : "space-y-2")}>
        {shown.map((s) => (
          <SignalRow key={s.key} s={s} currency={currency} compact={compact} />
        ))}
      </ul>
      {hidden > 0 ? <p className="text-xs text-muted-foreground">and {hidden} older signal{hidden === 1 ? "" : "s"}</p> : null}
    </div>
  );
}
