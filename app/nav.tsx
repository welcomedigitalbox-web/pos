"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import {
  Bell, Gift, ShoppingCart, Users, Package, Factory, Tag, BarChart3, FileSpreadsheet, Wrench,
  Settings, Bot, User, MessageCircle, FileText, Wallet, Lock, Menu, type LucideIcon,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { useStore } from "./store-context";
import { useAuth } from "./auth-context";
import { useLanguage } from "./language-context";
import { supabase } from "@/lib/supabase";
import { PAGE_OPTIONS, GROUP_LABELS, PageGroup, hasPermission } from "./permissions";
import { APP_URL, canAccess, type AppKey } from "@/lib/apps";
import GlobalSearch from "./global-search";

type DeptKey = PageGroup | "admin";

const DEPARTMENTS: { key: DeptKey; icon: LucideIcon; labelKey: string }[] = [
  { key: "sale", icon: ShoppingCart, labelKey: "dept_sale" },
  { key: "customer", icon: Users, labelKey: "dept_customer" },
  { key: "inventory", icon: Package, labelKey: "dept_inventory" },
  { key: "warehouse", icon: Factory, labelKey: "dept_warehouse" },
  { key: "merchandising", icon: Tag, labelKey: "dept_merchandising" },
  { key: "reports", icon: BarChart3, labelKey: "dept_reports" },
  { key: "report-manager", icon: FileSpreadsheet, labelKey: "dept_reportManager" },
  { key: "setup", icon: Wrench, labelKey: "dept_setup" },
  { key: "admin", icon: Settings, labelKey: "nav_admin" },
  { key: "ai-agent", icon: Bot, labelKey: "dept_aiAgent" },
  { key: "profile", icon: User, labelKey: "dept_profile" },
];

// The other Edu Baby House apps. They sign in off the same session, so these
// are plain links — no second login on the way over. Each only shows for
// someone whose department covers it, since landing on a "no access" page is
// a worse answer than never seeing the icon.
const SIBLING_APPS: { key: AppKey; icon: LucideIcon; labelKey: string }[] = [
  { key: "onlineorder", icon: MessageCircle, labelKey: "dept_onlineOrder" },
  { key: "report", icon: FileText, labelKey: "dept_dailyReport" },
  { key: "finance", icon: Wallet, labelKey: "dept_finance" },
];

// How many things are sitting there waiting for this person to sign them off.
// Managers were opening five screens to find out; now the number follows them
// around and a click goes straight to the list.
function ApprovalBell() {
  const [count, setCount] = useState(0);
  const { profile } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    if (!profile) return;
    let live = true;

    async function tally() {
      const may = await Promise.all(
        (["merchandising", "sale", "warehouse"] as const).map((d) =>
          supabase.rpc("can_approve_dept", { p_department: d }).then(({ data }) => !!data)
        )
      );
      const [merch, sale, wh] = may;
      const { data: dmg } = await supabase.rpc("can_approve_damage");

      // Counting only: head:true asks the database for the number and sends
      // no rows back, so this can run on every page without costing anything.
      const head = { count: "exact" as const, head: true };
      const parts = await Promise.all([
        merch
          ? supabase.from("purchase_orders").select("id", head).eq("status", "draft")
          : null,
        sale
          ? supabase.from("sale_returns").select("id", head).eq("status", "pending")
          : null,
        wh
          ? supabase.from("stock_requests").select("id", head).eq("status", "pending")
          : null,
        dmg
          ? supabase.from("stock_damages").select("id", head).eq("status", "pending")
          : null,
        wh
          ? supabase
              .from("stock_transfers")
              .select("id", head)
              .in("status", ["pending_approval", "discrepancy"])
          : null,
      ]);

      if (live) setCount(parts.reduce((t2, r) => t2 + (r?.count || 0), 0));
    }

    tally();
    const t = setInterval(tally, 60000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [profile?.id, pathname]);

  if (count === 0) return null;

  return (
    <Link
      href="/approvals"
      title="Waiting for your approval"
      aria-label={`${count} waiting for your approval`}
      className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:border-amber-300 hover:text-amber-700 transition"
    >
      <Bell size={17} strokeWidth={1.75} />
      <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-amber-500 text-white text-[10px] font-bold leading-none">
        {count > 99 ? "99+" : count}
      </span>
    </Link>
  );
}

// Free goods from a finished promotion are still out in the shops until
// somebody brings them back, so the reminder sits next to the approvals.
function FocBell() {
  const [count, setCount] = useState(0);
  const { profile } = useAuth();
  const pathname = usePathname();

  useEffect(() => {
    if (!profile) return;
    let live = true;

    async function tally() {
      const { data } = await supabase.rpc("promo_foc_pending_count");
      if (live) setCount(Number(data || 0));
    }

    tally();
    const t = setInterval(tally, 300000);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [profile?.id, pathname]);

  if (count === 0) return null;

  return (
    <Link
      href="/promo-reclaim"
      title="Promotion ended - free stock still in the shops"
      aria-label={`${count} promotion(s) with free stock to collect`}
      className="relative inline-flex items-center justify-center w-9 h-9 rounded-lg border border-slate-200 text-slate-600 hover:border-purple-300 hover:text-purple-700 transition"
    >
      <Gift size={17} strokeWidth={1.75} />
      <span className="absolute -top-1.5 -right-1.5 min-w-[18px] h-[18px] px-1 grid place-items-center rounded-full bg-purple-500 text-white text-[10px] font-bold leading-none">
        {count > 99 ? "99+" : count}
      </span>
    </Link>
  );
}

type Noti = {
  id: string;
  kind: string;
  title: string;
  body: string | null;
  href: string | null;
  created_at: string;
  read: boolean;
};

// The bell. What the system has to say to this person, newest first,
// with the unread ones counted on the badge.
function NotificationBell() {
  const [open, setOpen] = useState(false);
  const [rows, setRows] = useState<Noti[]>([]);

  async function load() {
    const { data } = await supabase.rpc("my_notifications_json");
    setRows((data as Noti[]) || []);
  }

  useEffect(() => {
    load();
    // Checking every few minutes is enough for things a day old.
    const t = setInterval(load, 5 * 60 * 1000);
    return () => clearInterval(t);
  }, []);

  const unread = rows.filter((r) => !r.read).length;

  async function openOne(n: Noti) {
    if (!n.read) {
      await supabase.rpc("mark_notification_read", { p_id: n.id });
      setRows((xs) => xs.map((x) => (x.id === n.id ? { ...x, read: true } : x)));
    }
    if (n.href) window.location.href = n.href;
  }

  async function readAll() {
    await supabase.rpc("mark_all_notifications_read");
    setRows((xs) => xs.map((x) => ({ ...x, read: true })));
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="relative px-2 py-1 text-slate-500 hover:text-slate-700 leading-none"
        aria-label="Notifications"
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
             stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"
             strokeLinejoin="round" aria-hidden="true">
          <path d="M21 12a8 8 0 0 1-8 8H7l-4 3V12a8 8 0 0 1 8-8h2a8 8 0 0 1 8 8z" />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 bg-red-600 text-white text-[10px] rounded-full px-1.5 py-0.5">
            {unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 mt-2 w-80 max-h-96 overflow-y-auto bg-white border border-slate-200 rounded-xl shadow-lg z-50">
          <div className="flex items-center justify-between px-3 py-2 border-b border-slate-100">
            <span className="text-sm font-medium text-slate-700">Notifications</span>
            {unread > 0 && (
              <button type="button" onClick={readAll} className="text-xs text-blue-600">
                Mark all read
              </button>
            )}
          </div>
          {rows.length === 0 && (
            <div className="px-3 py-8 text-center text-sm text-slate-400">-</div>
          )}
          {rows.map((n) => (
            <button
              key={n.id}
              type="button"
              onClick={() => openOne(n)}
              className={`w-full text-left px-3 py-2 border-b border-slate-50 hover:bg-slate-50 ${
                n.read ? "opacity-60" : ""
              }`}
            >
              <div className="text-sm text-slate-800">{n.title}</div>
              {n.body && <div className="text-xs text-slate-500 mt-0.5">{n.body}</div>}
              <div className="text-[10px] text-slate-400 mt-1">
                {String(n.created_at).slice(0, 10)}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Nav() {
  const pathname = usePathname();
  const { storeId, setStoreId, stores, isStoreLocked } = useStore();
  const { profile, signOut } = useAuth();
  const { lang, setLang, t } = useLanguage();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [navHidden, setNavHidden] = useState(false);

  useEffect(() => setMobileOpen(false), [pathname]);

  // Remember whether the side menu is tucked away (desktop only).
  useEffect(() => {
    try { setNavHidden(localStorage.getItem("nav-hidden") === "1"); } catch {}
  }, []);
  useEffect(() => {
    document.documentElement.setAttribute("data-nav", navHidden ? "hidden" : "shown");
    try { localStorage.setItem("nav-hidden", navHidden ? "1" : "0"); } catch {}
  }, [navHidden]);

  if (pathname === "/login" || !profile) return null;

  const activePage = PAGE_OPTIONS.find((p) => p.href === pathname);
  // A detail screen such as /products/<id>/edit is not in the list, so the
  // trail falls back to the longest page whose address it starts with.
  const trailPage =
    activePage ||
    PAGE_OPTIONS.filter((p) => p.href !== "/" && pathname.startsWith(p.href + "/")).sort(
      (a2, b2) => b2.href.length - a2.href.length
    )[0];
  let activeDept: DeptKey | null = (trailPage?.group as DeptKey) || null;
  if (pathname.startsWith("/admin")) activeDept = "admin";

  const visibleDepartments = DEPARTMENTS.filter((d) => {
    if (d.key === "admin") return profile.role === "admin";
    return PAGE_OPTIONS.some((p) => p.group === d.key && hasPermission(profile, p.key));
  });

  const visibleApps = SIBLING_APPS.filter((a) => canAccess(a.key, profile));

  function deptHref(deptKey: DeptKey): string {
    if (deptKey === "admin") return "/admin/users";
    const firstPage = PAGE_OPTIONS.find((p) => p.group === deptKey && hasPermission(profile, p.key));
    return firstPage?.href || "/";
  }

  const subPages =
    activeDept && activeDept !== "admin"
      ? PAGE_OPTIONS.filter((p) => p.group === activeDept && hasPermission(profile, p.key))
      : [];

  // Which branch you are working in decides what every page shows and where
  // a sale lands, so it belongs on screen everywhere, not only on the home
  // page. A cashier could not see which shop the till was ringing up.
  // A buyer works across every shop at once - the pages he opens carry their
  // own location picker - so the one in the bar only invites a wrong choice.
  // The warehouse side picks its location on the page it is working on,
  // so the one in the bar only invites a wrong choice - same as the buyer.
  const showStoreSelector =
    !/^(merchandising|warehouse)/.test(profile.role || "") &&
    !isStoreLocked &&
    (activeDept === "sale" || activeDept === "inventory") &&
    pathname !== "/inventory";

  return (
    <>
      {mobileOpen && (
        <div className="fixed inset-0 bg-black/30 z-40 sm:hidden" onClick={() => setMobileOpen(false)} />
      )}

      {/* Sidebar */}
      <aside
        className={`nav-side fixed top-0 left-0 h-screen z-50 sm:z-30 bg-white border-r border-slate-200 flex flex-col items-stretch py-3 gap-0.5 overflow-y-auto transition-transform duration-200 w-56 ${
          mobileOpen ? "translate-x-0" : "-translate-x-full sm:translate-x-0"
        }`}
      >

        {visibleDepartments.map((d) => (
          <Link
            key={d.key}
            href={deptHref(d.key)}
            className={`flex items-center gap-3 px-5 py-2.5 text-sm shrink-0 border-l-[3px] ${
              activeDept === d.key ? "border-blue-600 bg-blue-600/10 text-blue-700 font-semibold" : "border-transparent text-slate-700 hover:bg-slate-50 hover:text-blue-700"
            }`}
          >
            <d.icon size={20} strokeWidth={1.5} className="text-blue-600 shrink-0" />
            <span className="leading-tight">{t(d.labelKey as any)}</span>
          </Link>
        ))}

        {visibleApps.length > 0 && (
          <div className="mx-5 border-t border-slate-200 my-2 shrink-0" />
        )}
        {visibleApps.map((a) => (
          <a
            key={a.key}
            href={APP_URL[a.key]}
            className="flex items-center gap-3 px-5 py-2.5 text-sm shrink-0 border-l-[3px] border-transparent text-slate-700 hover:bg-slate-50 hover:text-blue-700"
          >
            <a.icon size={20} strokeWidth={1.5} className="text-blue-600 shrink-0" />
            <span className="leading-tight">{t(a.labelKey as any)}</span>
          </a>
        ))}
      </aside>

      {/* Top bar + sub-page header */}
      <button
        type="button"
        onClick={() => setNavHidden((v) => !v)}
        title={navHidden ? "Show menu" : "Hide menu"}
        className="nav-toggle hidden sm:flex fixed top-3 z-40 h-7 w-7 items-center justify-center rounded-full border border-slate-200 bg-white text-slate-500 hover:text-orange-600 shadow-sm print:hidden"
      >
        {navHidden ? "›" : "‹"}
      </button>

      <div className="nav-shift sm:ml-56 sticky top-0 z-20 bg-white print:static">
        <div className="border-b border-slate-200">
          <div className="px-3 sm:px-4 py-2 sm:py-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <button className="sm:hidden text-xl leading-none shrink-0" onClick={() => setMobileOpen(true)}>
                <Menu size={22} strokeWidth={1.5} />
              </button>
              <Link href="/" className="font-semibold text-base sm:text-lg truncate">
                <span className="inline-flex flex-col leading-tight"><span className="inline-flex items-center gap-1.5"><span className="bg-blue-600 text-white px-2 py-0.5 rounded font-bold tracking-wide">EBH</span><span className="text-blue-600 font-bold">Business</span></span><span className="text-[10px] font-normal text-slate-400 mt-0.5">Developed By Thukha</span></span>
              </Link>
            </div>
            <GlobalSearch />
            <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
              {showStoreSelector &&
                (isStoreLocked ? (
                  <span className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs sm:text-sm bg-slate-50 text-slate-600">
                    <Lock size={12} className="inline -mt-0.5 mr-1" />{stores.find((s) => s.id === storeId)?.name || storeId}
                  </span>
                ) : (
                  <select
                    className="border border-slate-200 rounded-lg px-2 py-1.5 text-xs sm:text-sm"
                    value={storeId}
                    onChange={(e) => setStoreId(e.target.value)}
                  >
                    {!storeId && <option value="">{t("store_choose")}</option>}
                    {stores.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.is_warehouse ? "\u{1F3ED} " : ""}{s.name}
                      </option>
                    ))}
                  </select>
                ))}

              <ApprovalBell />
              <FocBell />

              <div className="hidden sm:flex border border-slate-200 rounded-lg overflow-hidden text-xs">
                <button
                  onClick={() => setLang("my")}
                  className={`px-2 py-1.5 ${lang === "my" ? "bg-blue-600 text-white" : "bg-white text-slate-500"}`}
                >
                  မြန်မာ
                </button>
                <button
                  onClick={() => setLang("en")}
                  className={`px-2 py-1.5 ${lang === "en" ? "bg-blue-600 text-white" : "bg-white text-slate-500"}`}
                >
                  EN
                </button>
              </div>

              <span className="text-xs text-slate-400 hidden md:inline">
                {profile.email} ({profile.role})
              </span>
              <NotificationBell />
              <button
                onClick={signOut}
                className="hidden sm:inline-block text-xs text-slate-500 border border-slate-200 rounded-lg px-2 py-1.5"
              >
                {t("logout")}
              </button>
            </div>
          </div>

          {/* Where you are. Staff were landing on a sub-page from a link and
              had no idea which part of the system they were in. */}
          {pathname !== "/" && (trailPage || activeDept) && (
            <div className="px-3 sm:px-4 pb-1.5 flex items-center gap-1 text-[11px] text-slate-400">
              <Link href="/" className="hover:text-slate-600">
                {t("nav_home")}
              </Link>
              {activeDept && activeDept !== "admin" && (
                <>
                  <span>/</span>
                  <Link href={deptHref(activeDept)} className="hover:text-slate-600">
                    {t(GROUP_LABELS[activeDept as PageGroup] as never)}
                  </Link>
                </>
              )}
              {activeDept === "admin" && (
                <>
                  <span>/</span>
                  <span>{t("nav_admin")}</span>
                </>
              )}
              {trailPage && (
                <>
                  <span>/</span>
                  <span className="text-slate-600 font-medium">
                    {t(trailPage.labelKey as never)}
                  </span>
                </>
              )}
              {!activePage && trailPage && (
                <>
                  <span>/</span>
                  <span className="text-slate-600 font-medium">
                    {pathname.endsWith("/edit") ? "Edit" : pathname.endsWith("/new") ? "New" : "Detail"}
                  </span>
                </>
              )}
            </div>
          )}

          {subPages.length > 0 && (
            <div className="px-3 sm:px-4 flex gap-1 overflow-x-auto scrollbar-none">
              {subPages.map((p) => (
                <Link
                  key={p.href}
                  href={p.href}
                  className={`px-3 py-2 text-sm whitespace-nowrap ${
                    pathname === p.href
                      ? "text-blue-600 font-semibold border-b-2 border-blue-600"
                      : "text-slate-500"
                  }`}
                >
                  {t(p.labelKey as any)}
                </Link>
              ))}
            </div>
          )}

          {activeDept === "admin" && (
            <div className="px-3 sm:px-4 flex gap-1 overflow-x-auto scrollbar-none">
              {[
                { href: "/admin/users", label: t("admin_users_title") },
                { href: "/admin/org", label: "Organization" },
                { href: "/admin/uoms", label: "Units" },
                { href: "/admin/role-pages", label: "Role Pages" },
                { href: "/admin/acting", label: "Acting" },
                { href: "/admin/stores", label: t("admin_stores_title") },
                { href: "/admin/settings", label: t("admin_settings_title") },
              ].map((tab) => (
                <Link
                  key={tab.href}
                  href={tab.href}
                  className={`px-3 py-2 text-sm whitespace-nowrap ${
                    pathname === tab.href
                      ? "text-blue-600 font-semibold border-b-2 border-blue-600"
                      : "text-slate-500"
                  }`}
                >
                  {tab.label}
                </Link>
              ))}
            </div>
          )}
        </div>
      </div>
    </>
  );
}
