"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { api } from "@/lib/client-api";

export function AuthForm({ mode, authMode }: { mode: "login" | "signup"; authMode: "local" | "supabase" }) {
  const router = useRouter();
  const params = useSearchParams();
  const [error, setError] = useState<string | null>(() =>
    params.get("error") === "link" ? "That sign-in link is invalid or has expired. Sign in below, or create your account again to get a new link." : null,
  );
  const [info, setInfo] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setPending(true);
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "");
    const password = String(form.get("password") ?? "");
    const displayName = String(form.get("displayName") ?? "");
    try {
      if (authMode === "supabase") {
        const { createSupabaseBrowserClient } = await import("@/lib/auth/supabase-browser");
        const supabase = createSupabaseBrowserClient();
        if (mode === "signup") {
          const { data, error } = await supabase.auth.signUp({
            email,
            password,
            options: { data: { display_name: displayName || null }, emailRedirectTo: `${window.location.origin}/auth/callback` },
          });
          if (error) throw error;
          if (!data.session) {
            setInfo("Check your email to confirm your account, then sign in.");
            return;
          }
        } else {
          const { error } = await supabase.auth.signInWithPassword({ email, password });
          if (error) throw error;
        }
      } else {
        await api(`/api/auth/${mode}`, { body: { email, password, ...(mode === "signup" ? { displayName } : {}) } });
      }
      const next = params.get("next");
      router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : "/dashboard");
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Sign-in failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{mode === "login" ? "Sign in" : "Create your account"}</CardTitle>
        <CardDescription>{mode === "login" ? "Welcome back." : "Start researching products in under a minute."}</CardDescription>
      </CardHeader>
      <CardContent>
        {/* method="post": if the page's JavaScript hasn't loaded, a native submit must never put the password in the URL or server logs. */}
        <form onSubmit={onSubmit} method="post" className="space-y-4">
          {mode === "signup" ? (
            <div className="space-y-1.5">
              <Label htmlFor="displayName">Name (optional)</Label>
              <Input id="displayName" name="displayName" autoComplete="name" />
            </div>
          ) : null}
          <div className="space-y-1.5">
            <Label htmlFor="email">Email</Label>
            <Input id="email" name="email" type="email" required autoComplete="email" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="password">Password</Label>
            <Input id="password" name="password" type="password" required minLength={8} autoComplete={mode === "login" ? "current-password" : "new-password"} />
            {mode === "signup" ? <p className="text-[11px] text-muted-foreground">At least 8 characters.</p> : null}
          </div>
          {error ? (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          ) : null}
          {info ? (
            <Alert variant="info">
              <AlertDescription>{info}</AlertDescription>
            </Alert>
          ) : null}
          <Button type="submit" className="w-full" disabled={pending}>
            {pending ? <Loader2 className="animate-spin" /> : null}
            {mode === "login" ? "Sign in" : "Create account"}
          </Button>
          <p className="text-center text-sm text-muted-foreground">
            {mode === "login" ? (
              <>
                New here?{" "}
                <Link href="/signup" className="font-medium text-foreground underline-offset-4 hover:underline">
                  Create an account
                </Link>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <Link href="/login" className="font-medium text-foreground underline-offset-4 hover:underline">
                  Sign in
                </Link>
              </>
            )}
          </p>
          {authMode === "local" ? (
            <p className="text-center text-[11px] text-muted-foreground">Local accounts are stored in this app&apos;s database (development mode).</p>
          ) : null}
        </form>
      </CardContent>
    </Card>
  );
}
