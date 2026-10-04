import { Logo } from "@/components/app-shell/sidebar";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="relative flex min-h-screen flex-col items-center justify-center px-4 py-12">
      <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,color-mix(in_oklch,var(--primary)_18%,transparent),transparent_60%)]" />
      <div className="relative w-full max-w-sm space-y-8">
        <div className="flex justify-center">
          <Logo />
        </div>
        {children}
        <p className="text-center text-xs text-muted-foreground">Product research for marketplace sellers. Honest numbers, clearly labelled sources.</p>
      </div>
    </div>
  );
}
