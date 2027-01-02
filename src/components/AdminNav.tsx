"use client";

import { startVisiblePolling } from "@/lib/visiblePolling";
import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { LucideIcon } from "lucide-react";
import { ShieldCheck, LayoutDashboard, Layers, Users, Plug, Coins, Newspaper, Database, ScrollText, ArrowLeft, Menu, X, Headset, HeartHandshake, SlidersHorizontal, ChevronDown, ChevronRight, FileText, PanelLeftClose, PanelLeftOpen, Megaphone, TrendingUp, Sparkles, BarChart3, Flame, Download } from "lucide-react";
import clsx from "clsx";
import { useI18n } from "@/lib/i18n/provider";
import { useSidebar } from "@/lib/sidebar/provider";
import NotificationBell from "@/components/NotificationBell";

// Навигация админ-панели. Раздел отделён от пользовательского дашборда: своя
// шапка, доступ только администраторам (см. admin/layout.tsx).
//
// Пункт меню — либо ссылка, либо раскрывающаяся группа со вложенными ссылками.
type NavLink = { href: string; key: string; icon: LucideIcon; exact?: boolean };
type NavGroup = { key: string; icon: LucideIcon; children: NavLink[] };
type NavItem = NavLink | NavGroup;

// Порядок — по смыслу, не по дате добавления: сначала обзор, затем разделы
// приложения в том же порядке, что и в пользовательском меню (контент → карты
// → форекс → рекомендации), затем общие переключатели прочих фич,
// затем управление людьми/биржами, затем коммуникация с пользователями,
// затем эксплуатация/мониторинг — от самого частого к самому редкому.
const LINKS: NavItem[] = [
  { href: "/admin", key: "admin.nav.overview", icon: LayoutDashboard, exact: true },

  // Разделы приложения — у каждого свой переключатель включения/выключения
  // прямо на его странице (FeatureAccessToggle), а не в общих «Функциях».
  { href: "/admin/content", key: "admin.nav.content", icon: Newspaper },
  { href: "/admin/collector", key: "admin.nav.collector", icon: Layers },
  { href: "/admin/liqmap", key: "admin.nav.liqmap", icon: Flame },
  { href: "/admin/forex", key: "admin.nav.forex", icon: TrendingUp },
  { href: "/admin/recommendations", key: "admin.nav.recommendations", icon: Sparkles },

  // Переключатели и лимиты фич БЕЗ своей отдельной страницы.
  { href: "/admin/features", key: "admin.nav.features", icon: SlidersHorizontal },

  // Люди и биржевые интеграции.
  { href: "/admin/users", key: "admin.nav.users", icon: Users },
  { href: "/admin/accounts", key: "admin.nav.accounts", icon: Plug },
  { href: "/admin/exchanges", key: "admin.nav.exchanges", icon: Coins },

  // Коммуникация с пользователями.
  { href: "/admin/announcements", key: "admin.nav.announcements", icon: Megaphone },
  { href: "/admin/support", key: "admin.nav.support", icon: Headset },
  { href: "/admin/donate", key: "admin.nav.donate", icon: HeartHandshake },

  // Эксплуатация и мониторинг — смотрят реже остального.
  { href: "/admin/downloads", key: "admin.nav.downloads", icon: Download },
  { href: "/admin/traffic", key: "admin.nav.traffic", icon: BarChart3 },
  { href: "/admin/logs", key: "admin.nav.logs", icon: FileText },
  { href: "/admin/audit", key: "admin.nav.audit", icon: ScrollText },
  {
    key: "admin.nav.database",
    icon: Database,
    children: [
      { href: "/admin/system", key: "admin.nav.system", icon: Database },
      { href: "/admin/backup", key: "admin.nav.backup", icon: Database },
    ],
  },
];

const POLL_MS = 30_000;

export default function AdminNav({ email }: { email: string }) {
  const pathname = usePathname();
  const { t, locale } = useI18n();
  const { collapsed, toggle } = useSidebar();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [supportUnread, setSupportUnread] = useState(0);
  const [errorsUnread, setErrorsUnread] = useState(0);

  useEffect(() => {
    let alive = true;
    const poll = async () => {
      try {
        const [s, e] = await Promise.all([
          fetch("/api/admin/support/unread"),
          fetch("/api/admin/errors/unread"),
        ]);
        if (s.ok && alive) setSupportUnread((await s.json()).count ?? 0);
        if (e.ok && alive) setErrorsUnread((await e.json()).count ?? 0);
      } catch {
        // тихо игнорируем
      }
    };
    const stop = startVisiblePolling(poll, POLL_MS);
    return () => {
      alive = false;
      stop();
    };
  }, []);

  const isActive = (href: string, exact?: boolean) =>
    exact ? pathname === href : pathname.startsWith(href);

  const toggleGroup = (key: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const isGroupOpen = (key: string) => expanded.has(key);

  const hasChildren = (item: NavItem): item is NavGroup =>
    "children" in item && item.children.length > 0;

  const body = (onNavigate: () => void) => (
    <>
      <div className={clsx("flex items-center shrink-0 border-b border-border", collapsed ? "flex-col h-auto py-2 gap-1" : "h-16 px-3 gap-2")}>
        {collapsed ? (
          <>
            <button
              onClick={toggle}
              className="p-1.5 text-muted hover:text-fg transition"
              aria-label={locale === "ru" ? "Развернуть боковую панель" : "expand sidebar"}
            >
              <PanelLeftOpen size={18} />
            </button>
            <NotificationBell collapsed />
          </>
        ) : (
          <>
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-accent/15 text-accent shrink-0">
              <ShieldCheck size={18} />
            </span>
            <span className="font-semibold">{t("admin.title")}</span>
            <div className="flex-1" />
            <NotificationBell />
            <button
              onClick={toggle}
              className="p-1.5 text-muted hover:text-fg transition shrink-0"
              aria-label={locale === "ru" ? "Свернуть боковую панель" : "collapse sidebar"}
            >
              <PanelLeftClose size={16} />
            </button>
          </>
        )}
      </div>

      <nav className={clsx("flex-1 space-y-1 overflow-y-auto", collapsed ? "p-2" : "p-3")}>
        {LINKS.map((l) => {
          if (hasChildren(l)) {
            const item = l;
            return (
              <div key={item.key}>
                <button
                  type="button"
                  aria-expanded={isGroupOpen(item.key)}
                  onClick={() => toggleGroup(item.key)}
                  className={clsx("flex w-full items-center py-2 rounded-lg text-sm text-muted hover:text-fg hover:bg-surface-2 transition", collapsed ? "px-1.5 gap-0" : "px-3 gap-3")}
                  title={collapsed ? t(item.key) : undefined}
                >
                  <item.icon size={18} />
                  <span className={clsx("transition-opacity duration-300", collapsed ? "opacity-0 w-0 overflow-hidden" : "flex-1 text-left")}>{t(item.key)}</span>
                  <span className={clsx("transition-opacity duration-300 shrink-0", collapsed && "opacity-0")}>
                    {isGroupOpen(item.key) ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                  </span>
                </button>
                {isGroupOpen(item.key) && (
                  <div className={clsx("mt-1 space-y-1", collapsed ? "ml-0 pl-0" : "ml-4 pl-2 border-l border-border")}>
                    {item.children.map((c) => {
                      const link = c;
                      return (
                        <Link
                          key={link.href}
                          href={link.href}
                          onClick={onNavigate}
                          className={clsx(
                            "flex items-center py-2 rounded-lg text-sm transition",
                            collapsed ? "px-1.5 gap-0" : "px-3 gap-3",
                            isActive(link.href, link.exact)
                              ? "bg-accent/15 text-accent"
                              : "text-muted hover:text-fg hover:bg-surface-2",
                          )}
                          title={collapsed ? t(link.key) : undefined}
                        >
                          <link.icon size={16} />
                          <span className={clsx("transition-opacity duration-300", collapsed ? "opacity-0 w-0 overflow-hidden" : "")}>{t(link.key)}</span>
                        </Link>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          }

          // Regular Link
          const link = l;
          return (
            <Link
              key={link.href}
              href={link.href}
              onClick={onNavigate}
              className={clsx(
                "flex items-center py-2 rounded-lg text-sm transition",
                collapsed ? "px-1.5 gap-0" : "px-3 gap-3",
                isActive(link.href, link.exact)
                  ? "bg-accent/15 text-accent"
                  : "text-muted hover:text-fg hover:bg-surface-2",
              )}
              title={collapsed ? t(l.key) : undefined}
            >
              <span className="relative inline-flex">
                <l.icon size={18} />
                {(() => {
                  const n =
                    l.href === "/admin/support"
                      ? supportUnread
                      : l.href === "/admin/logs"
                        ? errorsUnread
                        : 0;
                  if (n === 0) return null;
                  return (
                    <span className="absolute -top-1.5 -right-1.5 min-w-[15px] h-[15px] px-[3px] rounded-full bg-loss text-white text-[9px] font-semibold leading-[15px] text-center">
                      {n > 99 ? "99+" : n}
                    </span>
                  );
                })()}
              </span>
              <span className={clsx("transition-opacity duration-300", collapsed ? "opacity-0 w-0 overflow-hidden" : "")}>{t(l.key)}</span>
            </Link>
          );
        })}
      </nav>

      <div className={clsx("border-t border-border shrink-0", collapsed ? "p-2" : "p-3")}>
        <div className={clsx("text-xs text-faint truncate", collapsed ? "px-1.5 py-1" : "px-3 py-2")}>
          <span className={clsx("transition-opacity duration-300", collapsed ? "opacity-0 w-0 overflow-hidden" : "")}>{email}</span>
        </div>
        <Link
          href="/dashboard"
          onClick={onNavigate}
          className={clsx("flex w-full items-center py-2 rounded-lg text-sm text-muted hover:text-fg hover:bg-surface-2 transition", collapsed ? "px-1.5 gap-0" : "px-3 gap-3")}
          title={collapsed ? t("admin.backToApp") : undefined}
        >
          <ArrowLeft size={18} />
          <span className={clsx("transition-opacity duration-300", collapsed ? "opacity-0 w-0 overflow-hidden" : "")}>{t("admin.backToApp")}</span>
        </Link>
      </div>
    </>
  );

  return (
    <>
      <div className="md:hidden sticky top-0 z-30 flex items-center gap-3 h-14 px-4 border-b border-border glass-panel">
        <button
          onClick={() => setMobileOpen(true)}
          className="p-1.5 -ml-1.5 text-muted hover:text-fg"
          aria-label={locale === "ru" ? "Меню" : "menu"}
        >
          <Menu size={20} />
        </button>
        <span className="font-semibold flex items-center gap-2">
          <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-accent/15 text-accent">
            <ShieldCheck size={15} />
          </span>
          {t("admin.title")}
        </span>
      </div>

      <aside className={clsx(
          "hidden md:flex shrink-0 border-r border-border glass-panel flex-col h-screen sticky top-0 z-50 transition-[width] duration-300 ease-premium overflow-hidden",
          collapsed ? "w-14" : "w-60",
        )}>
        {body(() => {})}
      </aside>

      {mobileOpen && (
        <div className="md:hidden fixed inset-0 z-50">
          <div className="absolute inset-0 bg-black/50" onClick={() => setMobileOpen(false)} />
          <aside className="absolute inset-y-0 left-0 w-64 max-w-[80%] bg-bg border-r border-border flex flex-col">
            <button
              onClick={() => setMobileOpen(false)}
              className="absolute top-4 right-3 z-10 text-faint hover:text-fg"
              aria-label={locale === "ru" ? "Закрыть меню" : "close menu"}
            >
              <X size={18} />
            </button>
            {body(() => setMobileOpen(false))}
          </aside>
        </div>
      )}
    </>
  );
}
