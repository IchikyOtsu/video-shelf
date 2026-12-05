"use client";
import { useEffect, useState, type ReactNode } from "react";
import { blocked, type FocusState } from "@/lib/focus";
import { request, ApiError } from "@/lib/client";

// Mount media only after the account policy is known. Server time is advanced
// with a monotonic clock so changing the device clock cannot reopen a tab.
export function FocusGuard({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let cancelled = false,
      sequence = 0;
    let timer: ReturnType<typeof setTimeout>;
    let policy: FocusState | null = null,
      server = 0,
      received = 0;
    function evaluate() {
      if (cancelled || !policy) return;
      const now = server + performance.now() - received;
      clearTimeout(timer);
      if (blocked(policy, now)) {
        setReady(false);
        location.replace("/focus");
        return;
      }
      setReady(true);
      const boundary = Math.min(
        60000 - (now % 60000),
        policy.appliesAt && policy.appliesAt > now
          ? policy.appliesAt - now
          : Infinity,
      );
      timer = setTimeout(evaluate, boundary + 2);
    }
    async function refresh() {
      const id = ++sequence;
      try {
        const data = await request("/api/account/schedule", {
          cache: "no-store",
        });
        if (cancelled || id !== sequence) return;
        policy = data.focus;
        server = data.serverNow;
        received = performance.now();
        evaluate();
      } catch (e) {
        if (cancelled || id !== sequence) return;
        if (e instanceof ApiError && e.status === 401)
          location.replace("/signin");
        else if (
          e instanceof ApiError &&
          e.code === "EMAIL_VERIFICATION_REQUIRED"
        )
          location.replace("/onboarding");
        else {
          clearTimeout(timer);
          policy = null;
          setReady(false);
        }
      }
    }
    function resume() {
      evaluate();
      void refresh();
    }
    const channel = new BroadcastChannel("shelf-schedule");
    channel.onmessage = resume;
    window.addEventListener("pageshow", resume);
    document.addEventListener("visibilitychange", resume);
    const poll = setInterval(refresh, 30000);
    void refresh();
    return () => {
      cancelled = true;
      clearTimeout(timer);
      clearInterval(poll);
      channel.close();
      window.removeEventListener("pageshow", resume);
      document.removeEventListener("visibilitychange", resume);
    };
  }, []);
  return ready ? (
    children
  ) : (
    <main className="settings-status">Vérification des horaires…</main>
  );
}
