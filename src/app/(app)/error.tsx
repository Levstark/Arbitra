"use client";

import { useEffect } from "react";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <div className="mx-auto flex max-w-lg flex-col items-center gap-4 py-20 text-center">
      <div className="flex size-12 items-center justify-center rounded-full bg-bad/15">
        <AlertTriangle className="size-6 text-bad" />
      </div>
      <h1 className="text-lg font-semibold">This page couldn&apos;t load</h1>
      <p className="text-sm text-muted-foreground">
        {error.message && !error.message.includes("Server Components") ? error.message : "The server hit an unexpected error while loading this page. The details were logged in the server console."}
      </p>
      {error.digest ? <p className="font-mono text-xs text-muted-foreground">Reference: {error.digest}</p> : null}
      <Button onClick={reset}>
        <RotateCcw /> Try again
      </Button>
    </div>
  );
}
