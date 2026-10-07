import { Logo } from "@/components/app-shell/sidebar";

/** Sign in / sign up: the console, quiet — one clear task, with what Arbitra is and isn't. */
export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="bg-console relative flex min-h-dvh flex-col items-center justify-center px-4 py-10">
      <div className="pointer-events-none absolute inset-x-0 top-0 h-80 bg-[radial-gradient(ellipse_at_top,color-mix(in_oklch,var(--core)_14%,transparent),transparent_65%)]" aria-hidden />
      <main id="main" className="relative w-full max-w-sm space-y-7">
        <div className="flex flex-col items-center gap-3">
          <Logo />
          <p className="label-caps text-center">Private commerce intelligence</p>
        </div>
        <div className="surface-panel rounded-xl p-5 sm:p-6">{children}</div>
        <ul className="grid grid-cols-3 gap-2 text-center text-[10.5px] text-muted-foreground">
          <li className="rounded-md border border-border/70 bg-surface-1/50 px-2 py-2">Every figure shows its source</li>
          <li className="rounded-md border border-border/70 bg-surface-1/50 px-2 py-2">Unknown data says UNAVAILABLE</li>
          <li className="rounded-md border border-border/70 bg-surface-1/50 px-2 py-2">No paid AI needed</li>
        </ul>
      </main>
    </div>
  );
}
