"use client";

import Link from "next/link";
import { AlertOctagon, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <div className="mx-auto max-w-lg py-16">
      <div role="alert" className="surface-panel relative overflow-hidden rounded-lg p-6 text-center before:absolute before:inset-x-0 before:top-0 before:h-0.5 before:bg-bad">
        <div className="mx-auto flex size-11 items-center justify-center rounded-md border border-bad/35 bg-bad/10">
          <AlertOctagon className="size-5 text-bad" aria-hidden />
        </div>
        <p className="label-caps mt-4">System · Error</p>
        <h1 className="mt-1 text-lg font-semibold">This page couldn&apos;t load</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Your saved evidence is safe. Please retry. If this continues after an update, check that database migrations have been applied.
        </p>
        {error.digest ? <p className="mt-2 font-mono text-xs text-subtle">Reference: {error.digest}</p> : null}
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <Button onClick={reset}>
            <RotateCcw /> Try again
          </Button>
          <Button asChild variant="outline">
            <Link href="/dashboard">Command Center</Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
