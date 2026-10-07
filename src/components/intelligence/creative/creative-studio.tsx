"use client";

import { useMemo, useState } from "react";
import { Copy, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { EMPTY_CHECKS, IMAGE_SIZE_RULES, scoreImage, type CreativePrompt, type ImageChecks, type ImageMetrics } from "@/lib/intelligence/creative";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ExplainedScoreView, Note } from "@/components/intelligence/shared";
import { measureImage } from "./measure-image";

function copy(text: string) {
  void navigator.clipboard?.writeText(text).then(
    () => toast.success("Copied"),
    () => toast.error("Couldn't copy — select the text instead"),
  );
}

export function PromptList({ prompts }: { prompts: CreativePrompt[] }) {
  return (
    <ul className="grid gap-3 md:grid-cols-2">
      {prompts.map((p) => (
        <li key={p.shot} className="space-y-2 rounded-md border border-border/70 bg-surface-1/50 p-3 text-sm">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium">{p.title}</span>
            <Button type="button" size="sm" variant="ghost" onClick={() => copy(`${p.prompt}\n\nNegative prompt: ${p.negativePrompt}`)} aria-label={`Copy ${p.title} prompt`}>
              <Copy />
            </Button>
          </div>
          <p>{p.prompt}</p>
          <p className="text-xs text-muted-foreground">
            <span className="font-medium">Negative:</span> {p.negativePrompt}
          </p>
          <details>
            <summary className="cursor-pointer font-mono text-[10.5px] tracking-[0.08em] text-core uppercase select-none">Notes</summary>
            <ul className="mt-1 space-y-0.5 text-[11px] text-muted-foreground">
              {p.notes.map((n) => (
                <li key={n}>• {n}</li>
              ))}
            </ul>
          </details>
        </li>
      ))}
    </ul>
  );
}

const CHECK_LABELS: Array<{ key: keyof ImageChecks; label: string }> = [
  { key: "accuratelyRepresentsItem", label: "Shows the real item accurately (colour, parts, proportions)" },
  { key: "hasAddedText", label: "Has added text or captions" },
  { key: "hasWatermark", label: "Has a watermark" },
  { key: "hasBorder", label: "Has a border or frame" },
  { key: "hasAddedLogoOrBadge", label: "Has an added logo or badge" },
  { key: "hasFlag", label: "Has a flag graphic" },
  { key: "showsScaleReference", label: "Shows a scale reference" },
  { key: "isAiGenerated", label: "AI-generated or AI-edited" },
];

/** Analyse one of the user's images locally: measured metrics + their declarations → IMAGE QUALITY SCORE. */
export function ImageAnalyser() {
  const [metrics, setMetrics] = useState<ImageMetrics | null>(null);
  const [checks, setChecks] = useState<ImageChecks>(EMPTY_CHECKS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const result = useMemo(() => (metrics ? scoreImage({ ...metrics, ...checks }) : null), [metrics, checks]);

  async function onFile(file: File | undefined) {
    if (!file) return;
    if (!file.type.startsWith("image/")) return setError("Choose an image file (JPEG, PNG or WebP).");
    setBusy(true);
    setError(null);
    try {
      setMetrics(await measureImage(file));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't analyse that image.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      <Note>
        Your image is analysed in your browser and never uploaded. eBay needs at least {IMAGE_SIZE_RULES.minLongestSide}px on the longest side; {IMAGE_SIZE_RULES.recommendedLongestSide}px or more allows zoom. Use photos you have the rights to.
      </Note>
      <div className="flex flex-wrap items-center gap-3">
        <Input type="file" accept="image/*" aria-label="Choose an image to analyse" className="max-w-sm" onChange={(e) => void onFile(e.target.files?.[0])} />
        {busy ? <span role="status" className="inline-flex items-center gap-1.5 text-xs text-muted-foreground"><Loader2 className="size-4 animate-spin text-core motion-reduce:animate-none" aria-hidden /> Measuring image…</span> : null}
        {error ? <span className="text-xs text-bad">{error}</span> : null}
      </div>
      <fieldset className="grid gap-2 sm:grid-cols-2">
        <legend className="mb-1 label-caps">Your checklist (unanswered = unknown, never assumed)</legend>
        {CHECK_LABELS.map((c) => (
          <div key={c.key} className="flex items-center justify-between gap-2 rounded-md border border-border/70 bg-surface-1/40 px-2.5 py-1.5">
            <Label htmlFor={`ck-${c.key}`} className="text-xs font-normal">{c.label}</Label>
            <select
              id={`ck-${c.key}`}
              className="h-8 shrink-0 rounded-md border border-input bg-surface-2/70 px-1.5 text-xs focus-visible:border-core/60 focus-visible:ring-2 focus-visible:ring-core/30 focus-visible:outline-none"
              value={checks[c.key] === null ? "" : checks[c.key] ? "yes" : "no"}
              onChange={(e) => setChecks((x) => ({ ...x, [c.key]: e.target.value === "" ? null : e.target.value === "yes" }))}
            >
              <option value="">Not sure</option>
              <option value="yes">Yes</option>
              <option value="no">No</option>
            </select>
          </div>
        ))}
      </fieldset>
      {result && metrics ? (
        <div className="space-y-3">
          <ExplainedScoreView s={result.score} open />
          <div className="flex flex-wrap gap-2 text-xs">
            <Badge variant={result.policyRisk === "none" ? "good" : result.policyRisk === "low" ? "warn" : result.policyRisk === "high" ? "bad" : "muted"}>Policy risk: {result.policyRisk}</Badge>
            <span className="text-muted-foreground">
              {metrics.width}×{metrics.height}px · fill {Math.round(metrics.subjectFillRatio * 100)}% · brightness {metrics.meanLuminance}/255
            </span>
          </div>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">Choose an image to see its IMAGE QUALITY SCORE.</p>
      )}
    </div>
  );
}
