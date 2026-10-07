import Link from "next/link";
import { Compass } from "lucide-react";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <div className="bg-console flex min-h-[70dvh] flex-col items-center justify-center gap-4 px-4 text-center">
      <div className="flex size-11 items-center justify-center rounded-md border border-border bg-surface-2">
        <Compass className="size-5 text-core" aria-hidden />
      </div>
      <p className="label-caps">404 · not found</p>
      <h1 className="text-xl font-semibold">We couldn&apos;t find that page</h1>
      <p className="max-w-sm text-sm text-muted-foreground">It may have been deleted, or the link is wrong.</p>
      <Button asChild>
        <Link href="/dashboard">Back to the Command Center</Link>
      </Button>
    </div>
  );
}
