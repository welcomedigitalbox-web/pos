"use client";

import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/lib/supabase";
import Receipt, { ReceiptData } from "../receipt";
import { useStore } from "../store-context";
import { useAuth } from "../auth-context";
import { useRouter } from "next/navigation";
import { useLanguage } from "../language-context";
import { hasPermission, isManagerTier, APPROVER_ROLES } from "../permissions";

function fmt(n: number) {
  return Number(n || 0).toLocaleString() + " MMK";
}

type PeriodKey = "today" | "this_month" | "last_month" | "this_year" | "all" | "custom";

function resolvePeriod(key: PeriodKey, from?: string, to?: string) {
  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const dayMs = 86400000;
  switch (key) {
    case "today":
      return { from: startOfToday, to: now };
    case "this_month":
      return { from: new Date(now.getFullYear(), now.getMonth(), 1), to: now };
    case "last_month":
      return {
        from: new Date(now.getFullYear(), now.getMonth() - 1, 1),
        to: new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, -1),
      };
    case "this_year":
      return { from: new Date(now.getFullYear(), 0, 1), to: now };
    case "custom":
      return {
        from: from ? new Date(from) : null,
        to: to ? new Date(new Date(to).getTime() + dayMs - 1) : now,
      };
    default:
      return { from: null, to: null };
  }
}

type SaleRow = {
  id: string;
  sale_ref: string | null;
  created_at: string;
  store_id: string;
  cashier_email: string | null;
  sale_rep_name: string | null;
  customer_name: string | null;
  payment_method: string | null;
  order_type: string;
  channel: string | null;
  total: number;
};

type RefundRow = {
  id: string;
  return_number: string;
  created_at: string;
  store_id: string;
  requested_by: string | null;
  refund_amount: number;
};

export default function HistoryPage() {
  const { storeId, stores } = useStore();
  const { profile } = useAuth();
  const { t } = useLanguage();
  const router = useRouter();

  // Cashiers see only their own store's sales for today; wider access needs a
  // manager role, so the filters below are deliberately locked down for them.
  const isManagerLevel =
    profile?.role === "sale_manager" ||
    isManagerTier(profile?.role) ||
    profile?.role === "owner" ||
    profile?.role === "admin";

  const [sales, setSales] = useState<SaleRow[]>([]);
  const [refunds, setRefunds] = useState<RefundRow[]>([]);
  const [refundBySale, setRefundBySale] = useState<Map<string, number>>(new Map());
  const [receipt, setReceipt] = useState<ReceiptData | null>(null);
  const [printing, setPrinting] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [period, setPeriod] = useState<PeriodKey>("today");
  const [customFrom, setCustomFrom] = useState("");
  const [customTo, setCustomTo] = useState("");
  const [storeFilter, setStoreFilter] = useState("current");
  const [cashierFilter, setCashierFilter] = useState("all");

  useEffect(() => {
    if (profile && !hasPermission(profile, "history")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [storeId, period, customFrom, customTo, storeFilter]);

  // Opened from the global search: /history?sale=<id> shows that receipt.
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get("sale");
    if (!id) return;
    supabase.from("sales").select("*").eq("id", id).maybeSingle().then(({ data }) => {
      if (data) reprint(data as SaleRow);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Hooks must run on every render, so the guard is applied just before the JSX.
  const pageBlocked = !profile || !hasPermission(profile, "history");

  async function load() {
    setLoading(true);

    const effectivePeriod: PeriodKey = isManagerLevel ? period : "today";
    const { from, to } = resolvePeriod(effectivePeriod, customFrom, customTo);

    let saleQuery = supabase.from("sales").select("*").order("created_at", { ascending: false }).limit(500);
    let refundQuery = supabase
      .from("sale_returns")
      .select("id, return_number, created_at, store_id, requested_by, refund_amount, refund_payment_method, refund_method")
      .eq("status", "approved")
      .order("created_at", { ascending: false })
      .limit(500);

    // Store scope: managers may look across stores, everyone else is pinned
    if (!isManagerLevel || storeFilter === "current") {
      saleQuery = saleQuery.eq("store_id", storeId);
      refundQuery = refundQuery.eq("store_id", storeId);
    } else if (storeFilter !== "all") {
      saleQuery = saleQuery.eq("store_id", storeFilter);
      refundQuery = refundQuery.eq("store_id", storeFilter);
    }

    if (from) {
      saleQuery = saleQuery.gte("created_at", from.toISOString());
      refundQuery = refundQuery.gte("created_at", from.toISOString());
    }
    if (to) {
      saleQuery = saleQuery.lte("created_at", to.toISOString());
      refundQuery = refundQuery.lte("created_at", to.toISOString());
    }

    const [{ data: saleData }, { data: refundData }] = await Promise.all([saleQuery, refundQuery]);
    setSales((saleData as SaleRow[]) || []);

    // Mark which orders have an approved return so staff can spot them at a glance
    const { data: returnedSales } = await supabase
      .from("sale_returns")
      .select("original_sale_id, refund_amount")
      .eq("status", "approved");
    const refundMap = new Map<string, number>();
    for (const r of (returnedSales as any[]) || []) {
      if (!r.original_sale_id) continue;
      refundMap.set(r.original_sale_id, (refundMap.get(r.original_sale_id) || 0) + Number(r.refund_amount));
    }
    setRefundBySale(refundMap);
    setRefunds((refundData as RefundRow[]) || []);
    setLoading(false);
  }

  async function reprint(sale: SaleRow) {
    setPrinting(sale.id);
    try {
      const [{ data: items }, { data: settings }, { data: payLines }, { data: methods }] =
        await Promise.all([
          supabase.from("sale_items").select("*").eq("sale_id", sale.id).order("created_at"),
          supabase.from("store_settings").select("*").eq("store_id", sale.store_id).maybeSingle(),
          // A reprint has to show the same split the customer was given.
          supabase
            .from("sale_payment_lines")
            .select("method_code, amount")
            .eq("sale_id", sale.id)
            .order("sort_order"),
          supabase.from("pay_methods_v").select("code,name"),
        ]);
      const methodName = new Map(
        ((methods as { code: string; name: string }[]) || []).map((m) => [m.code, m.name])
      );

      const full = sale as any;
      // The till's slip names the promotion; a reprint reads the names
      // back from the ids saved on the lines.
      const promoIds = Array.from(
        new Set(((items as any[]) || []).map((i: any) => i.promotion_id).filter(Boolean))
      );
      let promoLabel = "";
      if (promoIds.length) {
        const { data: promoRows } = await supabase
          .from("promotions").select("name").in("id", promoIds as string[]);
        promoLabel = ((promoRows as { name: string }[]) || [])
          .map((x) => x.name).filter(Boolean).join(", ");
      }
      setReceipt({
        storeId: sale.store_id,
        businessName: settings?.business_name || null,
        phone: settings?.phone || null,
        address: settings?.address || null,
        footerText: settings?.receipt_footer || null,
        logoText: settings?.logo_text || null,
        saleRef: sale.sale_ref || sale.id.slice(0, 8).toUpperCase(),
        createdAt: sale.created_at,
        items: ((items as any[]) || []).map((i) => ({
          unit: (i as any).uom_name ?? null,
          name: (i as any).is_free_gift ? `${i.product_name} (FOC)` : i.product_name,
          qty: Number(i.qty),
          price: (i as any).is_free_gift ? 0 : Number(i.unit_price),
          lineTotal: Number(i.line_total),
        })),
        subtotal: Number(full.subtotal || 0),
        promoDiscount: ((items as any[]) || []).reduce(
          (n: number, i: any) => n + Number(i.promo_discount || 0), 0),
        promoLabel,
        lineDiscount: ((items as any[]) || []).reduce(
          (n: number, i: any) => n + Number(i.line_discount || 0), 0),
        discountLabel:
          full.discount_type === "percent"
            ? `${full.discount_value}%`
            : Number(full.discount_amount || 0).toLocaleString(),
        discountAmount: Number(full.discount_amount || 0),
        vatPercent: Number(full.vat_percent || 0),
        vatAmount: Number(full.vat_amount || 0),
        roundingAdjustment: Number(full.rounding_adjustment || 0),
        grandTotal: Number(full.total || 0),
        // Same wording as the slip printed at the till: the method's name,
        // not its code, and "Split" when more than one was used.
        paymentMethod:
          ((payLines as unknown[]) || []).length > 1
            ? "Split"
            : methodName.get(full.payment_method) || full.payment_method || "",
        paymentLines: ((payLines as { method_code: string; amount: number }[]) || []).map(
          (p) => ({
            method: methodName.get(p.method_code) || p.method_code,
            amount: Number(p.amount),
          })
        ),
        amountReceived: Number(full.amount_received || 0),
        change: Number(full.change_amount || 0),
        advancePayment: Number(full.advance_payment || 0),
        balanceDue: Number(full.balance_due || 0),
        note: full.note || "",
        customerName: full.customer_name || "",
        cashierEmail: full.cashier_email || "",
        saleRepName: full.sale_rep_name || "",
      });

      // The receipt renders off-screen; give React a tick before printing,
      // and inject the thermal-roll page size just for this print
      setTimeout(() => {
        const style = document.createElement("style");
        style.textContent = "@page { size: 80mm auto; margin: 0; }";
        document.head.appendChild(style);
        window.print();
        setTimeout(() => {
          style.remove();
          setReceipt(null);
          setPrinting(null);
        }, 500);
      }, 300);
    } catch {
      setPrinting(null);
    }
  }

  // Built from the loaded rows so the list only ever offers cashiers that
  // actually have sales in the current scope
  const cashiers = useMemo(() => {
    const set = new Set<string>();
    for (const s of sales) if (s.cashier_email) set.add(s.cashier_email);
    return Array.from(set).sort();
  }, [sales]);

  const filteredSales = useMemo(
    () => (cashierFilter === "all" ? sales : sales.filter((s) => s.cashier_email === cashierFilter)),
    [sales, cashierFilter]
  );

  const filteredRefunds = useMemo(
    () => (cashierFilter === "all" ? refunds : refunds.filter((r) => r.requested_by === cashierFilter)),
    [refunds, cashierFilter]
  );

  const summary = useMemo(
    () => ({
      totalSale: filteredSales.reduce((s, r) => s + Number(r.total), 0),
      totalOrders: filteredSales.length,
      totalRefund: filteredRefunds.reduce((s, r) => s + Number(r.refund_amount), 0),
      refundOrders: filteredRefunds.length,
    }),
    [filteredSales, filteredRefunds]
  );

  const netSale = summary.totalSale - summary.totalRefund;

  // Owners reconcile against bank and wallet statements, so the split by tender
  // matters as much as the total
  const byMethod = useMemo(() => {
    const map = new Map<string, { sales: number; refunds: number; orders: number }>();

    for (const s of filteredSales) {
      const m = (s.payment_method || "unknown").toLowerCase();
      const cur = map.get(m) || { sales: 0, refunds: 0, orders: 0 };
      cur.sales += Number(s.total);
      cur.orders += 1;
      map.set(m, cur);
    }

    for (const r of filteredRefunds) {
      const m = ((r as any).refund_payment_method || "cash").toLowerCase();
      const cur = map.get(m) || { sales: 0, refunds: 0, orders: 0 };
      cur.refunds += Number(r.refund_amount);
      map.set(m, cur);
    }

    return Array.from(map.entries())
      .map(([method, v]) => ({ method, ...v }))
      .sort((a, b) => b.sales - a.sales);
  }, [filteredSales, filteredRefunds]);

  if (pageBlocked) return null;

  return (
    <div className="pt-4">
      <h2 className="font-semibold text-lg mb-1">{t("nav_history")}</h2>
      <p className="text-sm text-slate-500 mb-4">
        {isManagerLevel ? t("history_managerSubtitle") : t("history_cashierSubtitle")}
      </p>

      <div className="flex flex-wrap gap-2 mb-4">
        {isManagerLevel && (
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm"
            value={storeFilter} onChange={(e) => setStoreFilter(e.target.value)}>
            <option value="current">{t("history_currentStore")}</option>
            <option value="all">{t("warehouse_allStores")}</option>
            {stores.filter((s) => !s.is_warehouse).map((s) => (
              <option key={s.id} value={s.id}>{s.name}</option>
            ))}
          </select>
        )}

        {isManagerLevel ? (
          <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm"
            value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)}>
            <option value="today">{t("ledger_periodToday")}</option>
            <option value="this_month">{t("ledger_periodThisMonth")}</option>
            <option value="last_month">{t("ledger_periodLastMonth")}</option>
            <option value="this_year">{t("ledger_periodThisYear")}</option>
            <option value="all">{t("ledger_periodAll")}</option>
            <option value="custom">{t("ledger_periodCustom")}</option>
          </select>
        ) : (
          <span className="border border-slate-200 rounded-lg px-3 py-2 text-sm bg-slate-50 text-slate-600">
            🔒 {t("ledger_periodToday")}
          </span>
        )}

        {isManagerLevel && period === "custom" && (
          <>
            <input type="date" className="border border-slate-200 rounded-lg px-3 py-2 text-sm"
              value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} />
            <span className="self-center text-slate-400 text-sm">→</span>
            <input type="date" className="border border-slate-200 rounded-lg px-3 py-2 text-sm"
              value={customTo} onChange={(e) => setCustomTo(e.target.value)} />
          </>
        )}

        <select className="border border-slate-200 rounded-lg px-3 py-2 text-sm"
          value={cashierFilter} onChange={(e) => setCashierFilter(e.target.value)}>
          <option value="all">{t("history_allCashiers")}</option>
          {cashiers.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3 mb-4">
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("history_totalSale")}</div>
          <div className="text-lg font-bold mt-1">{fmt(summary.totalSale)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("history_totalOrders")}</div>
          <div className="text-xl font-bold mt-1">{summary.totalOrders}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("history_totalRefund")}</div>
          <div className="text-lg font-bold mt-1 text-red-600">{fmt(summary.totalRefund)}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("history_refundOrders")}</div>
          <div className="text-xl font-bold mt-1 text-red-600">{summary.refundOrders}</div>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-3">
          <div className="text-xs text-slate-500 uppercase">{t("history_netSale")}</div>
          <div className="text-lg font-bold mt-1 text-green-700">{fmt(netSale)}</div>
        </div>
      </div>

      {byMethod.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto mb-4">
          <div className="px-4 py-2 font-semibold text-sm border-b border-slate-100">
            {t("drawer_byMethod")}
          </div>
          <table className="w-full text-sm min-w-[560px]">
            <thead className="bg-slate-50 text-slate-500">
              <tr>
                <th className="text-left px-3 py-2">{t("pos_paymentMethod")}</th>
                <th className="text-left px-3 py-2">{t("history_totalOrders")}</th>
                <th className="text-left px-3 py-2">{t("history_totalSale")}</th>
                <th className="text-left px-3 py-2">{t("history_totalRefund")}</th>
                <th className="text-left px-3 py-2">{t("history_netSale")}</th>
                <th className="text-left px-3 py-2">%</th>
              </tr>
            </thead>
            <tbody>
              {byMethod.map((m) => {
                const net = m.sales - m.refunds;
                const share = netSale > 0 ? (net / netSale) * 100 : 0;
                return (
                  <tr key={m.method} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium uppercase">{m.method}</td>
                    <td className="px-3 py-2 text-slate-500">{m.orders}</td>
                    <td className="px-3 py-2">{fmt(m.sales)}</td>
                    <td className="px-3 py-2 text-red-600">{m.refunds ? `-${fmt(m.refunds)}` : "-"}</td>
                    <td className="px-3 py-2 font-medium">{fmt(net)}</td>
                    <td className="px-3 py-2">
                      <div className="flex items-center gap-1.5">
                        <div className="w-12 h-1.5 bg-slate-100 rounded overflow-hidden">
                          <div className="h-full bg-blue-500" style={{ width: `${Math.min(Math.max(share, 0), 100)}%` }} />
                        </div>
                        <span className="text-xs">{share.toFixed(0)}%</span>
                      </div>
                    </td>
                  </tr>
                );
              })}
              <tr className="border-t-2 border-slate-300 font-bold">
                <td className="px-3 py-2">{t("pos_total")}</td>
                <td className="px-3 py-2">{byMethod.reduce((s, m) => s + m.orders, 0)}</td>
                <td className="px-3 py-2">{fmt(byMethod.reduce((s, m) => s + m.sales, 0))}</td>
                <td className="px-3 py-2 text-red-600">
                  -{fmt(byMethod.reduce((s, m) => s + m.refunds, 0))}
                </td>
                <td className="px-3 py-2">
                  {fmt(byMethod.reduce((s, m) => s + m.sales - m.refunds, 0))}
                </td>
                <td className="px-3 py-2"></td>
              </tr>
            </tbody>
          </table>
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm min-w-[860px]">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left px-3 py-2">{t("orderLookup_orderId")}</th>
              <th className="text-left px-3 py-2">{t("history_time")}</th>
              {isManagerLevel && <th className="text-left px-3 py-2">{t("admin_store")}</th>}
              <th className="text-left px-3 py-2">{t("pos_customer")}</th>
              <th className="text-left px-3 py-2">{t("pos_cashier")}</th>
              <th className="text-left px-3 py-2">{t("pos_salesRep")}</th>
              <th className="text-left px-3 py-2">{t("pos_paymentMethod")}</th>
              <th className="text-left px-3 py-2">{t("pos_total")}</th>
              <th className="text-left px-3 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={9} className="text-center text-slate-400 py-8">...</td></tr>}
            {!loading && filteredSales.map((s) => (
              <tr key={s.id} className="border-t border-slate-100">
                <td className="px-3 py-2 font-mono text-xs">
                  {s.sale_ref || s.id.slice(0, 8).toUpperCase()}
                  {refundBySale.has(s.id) && (
                    <span className="ml-1 px-1.5 py-0.5 rounded text-[10px] bg-red-100 text-red-700 font-medium">
                      {t("returns_returnedBadge")}
                    </span>
                  )}
                </td>
                <td className="px-3 py-2">{new Date(s.created_at).toLocaleString()}</td>
                {isManagerLevel && <td className="px-3 py-2 text-slate-500">{s.store_id}</td>}
                <td className="px-3 py-2">{s.customer_name || "-"}</td>
                <td className="px-3 py-2 text-slate-500 text-xs">{s.cashier_email || "-"}</td>
                <td className="px-3 py-2 text-slate-500">{s.sale_rep_name || "-"}</td>
                <td className="px-3 py-2 text-xs">{s.payment_method || "-"}</td>
                <td className="px-3 py-2 font-medium">
                  {refundBySale.has(s.id) ? (
                    <>
                      <span className="line-through text-slate-300">{fmt(s.total)}</span>
                      <div className="text-green-700">
                        {fmt(Number(s.total) - (refundBySale.get(s.id) || 0))}
                      </div>
                    </>
                  ) : (
                    fmt(s.total)
                  )}
                </td>
                <td className="px-3 py-2 text-right">
                  <button onClick={() => reprint(s)} disabled={printing === s.id}
                    className="text-blue-600 text-xs font-medium disabled:text-slate-300">
                    {printing === s.id ? "..." : t("history_reprint")}
                  </button>
                </td>
              </tr>
            ))}
            {!loading && filteredSales.length === 0 && (
              <tr><td colSpan={9} className="text-center text-slate-400 py-8">-</td></tr>
            )}
          </tbody>
        </table>
      </div>

      <Receipt data={receipt} />

      {filteredRefunds.length > 0 && (
        <>
          <h3 className="font-semibold mt-6 mb-2">{t("history_refundList")}</h3>
          <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
            <table className="w-full text-sm min-w-[560px]">
              <thead className="bg-slate-50 text-slate-500">
                <tr>
                  <th className="text-left px-3 py-2">{t("returns_number")}</th>
                  <th className="text-left px-3 py-2">{t("history_time")}</th>
                  {isManagerLevel && <th className="text-left px-3 py-2">{t("admin_store")}</th>}
                  <th className="text-left px-3 py-2">{t("returns_requestedBy")}</th>
                  <th className="text-left px-3 py-2">{t("returns_refundAmount")}</th>
                </tr>
              </thead>
              <tbody>
                {filteredRefunds.map((r) => (
                  <tr key={r.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-mono text-xs">{r.return_number}</td>
                    <td className="px-3 py-2">{new Date(r.created_at).toLocaleString()}</td>
                    {isManagerLevel && <td className="px-3 py-2 text-slate-500">{r.store_id}</td>}
                    <td className="px-3 py-2 text-slate-500 text-xs">{r.requested_by || "-"}</td>
                    <td className="px-3 py-2 font-medium text-red-600">-{fmt(Number(r.refund_amount))}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
