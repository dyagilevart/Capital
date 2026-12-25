import { useState } from "react";
import { NavLink, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import {
  CalendarDays,
  Landmark,
  LayoutDashboard,
  Moon,
  Settings,
  Sparkles,
  Sun,
  Wallet,
} from "lucide-react";
import { api, setCsrf } from "./api";
import { Button } from "./ui";
import { LoginPage } from "./pages/LoginPage";
import { DashboardPage } from "./pages/DashboardPage";
import { BanksPage } from "./pages/BanksPage";
import { BankDetailPage } from "./pages/BankDetailPage";
import { OperationsPage } from "./pages/OperationsPage";
import { CalendarPage } from "./pages/CalendarPage";
import { AiPage } from "./pages/AiPage";
import { SettingsPage } from "./pages/SettingsPage";

const NAV = [
  { to: "/", label: "Обзор", icon: LayoutDashboard },
  { to: "/banks", label: "Банки", icon: Landmark },
  { to: "/operations", label: "Операции", icon: Wallet },
  { to: "/calendar", label: "Календарь", icon: CalendarDays },
  { to: "/ai", label: "AI-контекст", icon: Sparkles },
  { to: "/settings", label: "Настройки", icon: Settings },
];

interface AuthStatus {
  authenticated: boolean;
  csrfToken: string | null;
  oidcConfigured: boolean;
  devLoginEnabled: boolean;
  loginPath: string;
}

export function App() {
  const location = useLocation();
  const auth = useQuery({
    queryKey: ["auth"],
    queryFn: async () => {
      const status = await api<AuthStatus>("/api/v1/auth/status");
      if (status.csrfToken) setCsrf(status.csrfToken);
      return status;
    },
  });

  if (auth.isLoading) {
    return <div className="p-8 muted">Загрузка…</div>;
  }
  if (auth.isError) {
    return <div className="p-8">Не удалось связаться с сервером.</div>;
  }
  if (!auth.data?.authenticated) {
    return (
      <LoginPage
        oidcConfigured={Boolean(auth.data?.oidcConfigured)}
        devLoginEnabled={Boolean(auth.data?.devLoginEnabled)}
      />
    );
  }

  return (
    <div className="min-h-screen pb-24 md:pb-8">
      <header className="sticky top-0 z-20 border-b border-[var(--line)] bg-[color-mix(in_srgb,var(--bg)_88%,transparent)] backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div>
            <div className="text-xs uppercase tracking-[0.18em] muted">Family Capital</div>
            <div className="text-lg font-semibold">Семейный капитал</div>
          </div>
          <nav className="hidden gap-1 md:flex">
            {NAV.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.to === "/"}
                className={({ isActive }) =>
                  `rounded-xl px-3 py-2 text-sm ${isActive ? "bg-[var(--bg-elev)] shadow-sm" : "muted"}`
                }
              >
                {item.label}
              </NavLink>
            ))}
          </nav>
          <ThemeToggle />
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/banks" element={<BanksPage />} />
          <Route path="/banks/:id" element={<BankDetailPage />} />
          <Route path="/operations" element={<OperationsPage />} />
          <Route path="/calendar" element={<CalendarPage />} />
          <Route path="/ai" element={<AiPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>
      <nav className="fixed inset-x-0 bottom-0 z-20 border-t border-[var(--line)] bg-[var(--bg-elev)] md:hidden">
        <div className="grid grid-cols-6">
          {NAV.map((item) => {
            const Icon = item.icon;
            const active = item.to === "/" ? location.pathname === "/" : location.pathname.startsWith(item.to);
            return (
              <NavLink key={item.to} to={item.to} className="flex flex-col items-center gap-1 py-2 text-[10px]">
                <Icon size={18} className={active ? "text-[var(--accent)]" : "muted"} />
                <span className={active ? "" : "muted"}>{item.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}

function ThemeToggle() {
  const [dark, setDark] = useState(() => document.documentElement.classList.contains("dark"));
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      aria-label="Переключить тему"
      onClick={() => {
        const next = !document.documentElement.classList.contains("dark");
        document.documentElement.classList.toggle("dark", next);
        localStorage.setItem("fc-theme", next ? "dark" : "light");
        setDark(next);
      }}
    >
      {dark ? <Sun size={18} /> : <Moon size={18} />}
    </Button>
  );
}
