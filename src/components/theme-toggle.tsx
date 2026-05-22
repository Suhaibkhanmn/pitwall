"use client";

import { Moon, SunMedium } from "lucide-react";
import { useSyncExternalStore } from "react";

import { useThemeState } from "@/components/theme-provider";

export function ThemeToggle() {
  const { theme, setTheme } = useThemeState();
  const mounted = useSyncExternalStore(
    () => () => undefined,
    () => true,
    () => false,
  );
  const visibleTheme = mounted ? theme : "dark";

  return (
    <button
      type="button"
      onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
      className="inline-flex items-center gap-2 rounded-full border border-[var(--line)] bg-[var(--panel)] px-4 py-2 text-sm text-[var(--muted)] transition hover:bg-[var(--panel-strong)]"
    >
      {visibleTheme === "dark" ? <SunMedium className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      {visibleTheme === "dark" ? "Light mode" : "Dark mode"}
    </button>
  );
}
