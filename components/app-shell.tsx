"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { timeAgo } from "@/lib/format";
import { AppProvider, useApp, useNow } from "./app-context";
import { ChatPanel } from "./chat-panel";
import { ChatIcon, MoonIcon, RefreshIcon, SettingsIcon, SunIcon } from "./icons";
import { SettingsModal } from "./settings-modal";
import { SyncPanel } from "./sync-panel";
import { Button, cx } from "./ui";

function ThemeToggle() {
  const [dark, setDark] = useState(false);
  // The class is set before paint by the inline script in layout.tsx; mirror it here.
  useEffect(() => setDark(document.documentElement.classList.contains("dark")), []);

  const toggle = () => {
    const next = !dark;
    setDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      localStorage.setItem("study-hub:theme", next ? "dark" : "light");
    } catch {
      // ignore
    }
  };
  return (
    <Button variant="ghost" onClick={toggle} aria-label={dark ? "Switch to light mode" : "Switch to dark mode"}>
      {dark ? <SunIcon /> : <MoonIcon />}
    </Button>
  );
}

function Header() {
  const { refresh, pending, lastUpdated, chatOpen, setChatOpen, setSettingsOpen } = useApp();
  const now = useNow(30_000);
  const loading = pending > 0;

  return (
    <header className="sticky top-0 z-20 border-b border-zinc-200 bg-white/85 backdrop-blur dark:border-zinc-800 dark:bg-zinc-950/85">
      <div
        className={cx(
          "mx-auto flex max-w-[110rem] items-center justify-between gap-3 px-4 py-2.5 transition-[padding] duration-200 sm:px-6",
          chatOpen && "xl:pr-[27.5rem]",
        )}
      >
        <Link href="/" className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-600 text-sm font-bold text-white">
            S
          </span>
          <span className="hidden text-sm font-semibold tracking-tight text-zinc-900 sm:block dark:text-zinc-100">
            Study Hub
          </span>
        </Link>

        <div className="flex items-center gap-1.5">
          {lastUpdated && (
            <span className="mr-1 hidden text-xs text-zinc-500 lg:block">Updated {timeAgo(lastUpdated, now)}</span>
          )}
          <Button onClick={refresh} disabled={loading} title="Reload everything from Canvas">
            <RefreshIcon size={15} className={cx(loading && "animate-spin")} />
            <span className="hidden sm:inline">Refresh data</span>
          </Button>
          <SyncPanel />
          <Button variant={chatOpen ? "secondary" : "primary"} onClick={() => setChatOpen(!chatOpen)} aria-pressed={chatOpen}>
            <ChatIcon size={15} />
            <span className="hidden sm:inline">AI Tutor</span>
          </Button>
          <Button variant="ghost" onClick={() => setSettingsOpen(true)} aria-label="Settings">
            <SettingsIcon />
          </Button>
          <ThemeToggle />
        </div>
      </div>
    </header>
  );
}

function Frame({ children }: { children: ReactNode }) {
  const { chatOpen } = useApp();
  return (
    <div className="flex min-h-dvh flex-col bg-zinc-50 text-zinc-900 dark:bg-zinc-950 dark:text-zinc-100">
      <Header />
      {/* On wide screens the chat docks beside the content instead of covering it. */}
      <main
        className={cx(
          "mx-auto w-full max-w-[110rem] flex-1 px-4 py-6 transition-[padding] duration-200 sm:px-6",
          chatOpen && "xl:pr-[27.5rem]",
        )}
      >
        {children}
      </main>
      <ChatPanel />
      <SettingsModal />
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <AppProvider>
      <Frame>{children}</Frame>
    </AppProvider>
  );
}
