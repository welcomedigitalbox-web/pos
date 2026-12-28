"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { supabase, Supplier, PoStatus, PaymentTerm, describeError } from "@/lib/supabase";
import { useAuth } from "../auth-context";
import { useRouter } from "next/navigation";
import { useLanguage } from "../language-context";
import { hasPermission } from "../permissions";

function fmt(n: number) {
  return n.toLocaleString() + " MMK";
}

type PoRow = {
  id: string;
  po_number: string;
  status: PoStatus;
  payment_term: PaymentTerm;
  order_date: string;
  supplierName: string;
  total: number;
  paid: number;
  payStatus: string;
  voucherNo: string | null;
  lastPaidOn: string | null;
};

const statusColor: Record<PoStatus, string> = {
  draft: "bg-slate-100 text-slate-600",
  ordered: "bg-blue-100 text-blue-700",
  partial: "bg-yellow-100 text-yellow-700",
  received: "bg-green-100 text-green-700",
  cancelled: "bg-red-100 text-red-700",
};

export default function PurchaseOrdersPage() {
  const { profile } = useAuth();
  const { t } = useLanguage();
  const router = useRouter();

  const [rows, setRows] = useState<PoRow[]>([]);
  // Whether this person can sign orders off. A manager who is not told which
  // orders are waiting will not go looking for them.
  const [canApprove, setCanApprove] = useState(false);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [toast, setToast] = useState("");

  const [showForm, setShowForm] = useState(false);
  const [supplierId, setSupplierId] = useState("");
  const [paymentTerm, setPaymentTerm] = useState<PaymentTerm>("credit");
  const [origin, setOrigin] = useState<"local" | "overseas">("local");
  const [expectedDate, setExpectedDate] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    supabase.rpc("can_approve_dept", { p_department: "merchandising" })
      .then(({ data }) => setCanApprove(!!data));
    if (profile && !hasPermission(profile, "purchase-orders")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!profile || !hasPermission(profile, "purchase-orders")) return null;

  async function load() {
    setLoading(true);
    const { data: sups } = await supabase.from("suppliers").select("*").eq("is_active", true).order("name");
    setSuppliers((sups as Supplier[]) || []);

    const { data: pos } = await supabase
      .from("purchase_orders")
      .select("*, suppliers(name), purchase_order_items(qty, unit_cost)")
      .order("created_at", { ascending: false });

    // What was actually paid lives in finance, not in this app's own
    // po_payments table - reading that one is why a paid bill still looked due.
    // Freight and an order discount belong in the figure the supplier is
    // owed, so the list shows the grand total rather than the goods alone.
    const { data: totalRows } = await supabase
      .from("po_totals")
      .select("po_id, grand_total");
    const totalByPo = new Map<string, number>();
    for (const r of (totalRows as any[]) || []) totalByPo.set(r.po_id, Number(r.grand_total || 0));

    const { data: payRows } = await supabase
      .from("po_payment_status")
      .select("po_id, paid_amount, pay_status, voucher_no, last_paid_on");
    const payByPo = new Map<string, any>();
    for (const p of (payRows as any[]) || []) payByPo.set(p.po_id, p);

    setRows(
      ((pos as any[]) || []).map((po) => ({
        id: po.id,
        po_number: po.po_number,
        status: po.status,
        payment_term: po.payment_term,
        order_date: po.order_date,
        supplierName: po.suppliers?.name || "-",
        total:
          totalByPo.get(po.id) ??
          (po.purchase_order_items || []).reduce(
            (s: number, i: any) => s + Number(i.qty) * Number(i.unit_cost), 0),
        paid: Number(payByPo.get(po.id)?.paid_amount || 0),
        payStatus: payByPo.get(po.id)?.pay_status || "no_bill",
        voucherNo: payByPo.get(po.id)?.voucher_no || null,
        lastPaidOn: payByPo.get(po.id)?.last_paid_on || null,
      }))
    );
    setLoading(false);
  }

  function showToast(msg: string) {
    setToast(msg);
    setTimeout(() => setToast(""), 3000);
  }

  async function createPo(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const poNumber = `PO-${Date.now().toString().slice(-8)}`;
      const { data, error } = await supabase
        .from("purchase_orders")
        .insert({
          po_number: poNumber,
          supplier_id: supplierId || null,
          payment_term: paymentTerm,
          origin,
          expected_date: expectedDate || null,
          note: note.trim() || null,
          created_by: profile?.email || null,
        })
        .select()
        .single();
      if (error) throw error;
      setShowForm(false);
      router.push(`/purchase-orders/${data.id}`);
    } catch (err) {
      showToast("❌ " + describeError(err));
    } finally {
      setSaving(false);
    }
  }

  // Status and search both narrow the same list. They used to narrow two
  // different lists, and the table showed the one the search box never
  // touched — so typing in it did nothing at all.
  // Drafts are the ones that need a signature; everything else is under way.
  const waiting = rows.filter(
    (r) => r.status === "draft" && !(r as { is_consignment?: boolean }).is_consignment
  ).length;

  const q = search.trim().toLowerCase();
  const filtered = rows
    .filter((r) => statusFilter === "all" || r.status === statusFilter)
    // Consigned orders are not purchases; they live under Consignment.
    .filter((r) => !(r as { is_consignment?: boolean }).is_consignment)
    .filter(
      (po) =>
        !q ||
        po.po_number.toLowerCase().includes(q) ||
        (po.supplierName || "").toLowerCase().includes(q)
    );

  return (
    <div className="pt-4">
      <div className="flex justify-between items-center mb-3">
        <h2 className="font-semibold text-lg">{t("nav_purchaseOrders")}</h2>
        <button onClick={() => setShowForm(true)} className="bg-blue-600 text-white text-sm px-4 py-2 rounded-lg font-medium">
          {t("po_addNew")}
        </button>
      </div>

      {canApprove && waiting > 0 && (
        <button onClick={() => setStatusFilter("draft")}
          className="w-full sm:w-auto flex items-center gap-2 mb-4 px-4 py-2.5 rounded-xl border border-amber-200 bg-amber-50 text-sm text-amber-800">
          <span className="w-5 h-5 rounded-full bg-amber-500 text-white text-xs font-semibold flex items-center justify-center">
            {waiting}
          </span>
          {waiting === 1 ? "order waiting for your approval" : "orders waiting for your approval"}
        </button>
      )}

      <select
        className="border border-slate-200 rounded-lg px-3 py-2 text-sm mb-4"
        value={statusFilter}
        onChange={(e) => setStatusFilter(e.target.value)}
      >
        <option value="all">{t("warehouse_allStock")}</option>
        <option value="draft">{t("po_status_draft")}</option>
        <option value="ordered">{t("po_status_ordered")}</option>
        <option value="partial">{t("po_status_partial")}</option>
        <option value="received">{t("po_status_received")}</option>
        <option value="cancelled">{t("po_status_cancelled")}</option>
      </select>

      <input
        className="w-full sm:w-96 border border-slate-200 rounded-lg px-3 py-2 text-sm mb-4"
        placeholder={t("po_searchPlaceholder")}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />

      <div className="bg-white border border-slate-200 rounded-xl overflow-x-auto">
        <table className="w-full text-sm min-w-[800px]">
          <thead className="bg-slate-50 text-slate-500">
            <tr>
              <th className="text-left px-4 py-2">{t("po_number")}</th>
              <th className="text-left px-4 py-2">{t("nav_suppliers")}</th>
              <th className="text-left px-4 py-2">{t("po_orderDate")}</th>
              <th className="text-left px-4 py-2">{t("po_paymentTerm")}</th>
              <th className="text-left px-4 py-2">{t("pos_total")}</th>
              <th className="text-left px-4 py-2">{t("po_balance")}</th>
              <th className="text-left px-4 py-2">{t("saleOrder_status")}</th>
              <th className="text-left px-4 py-2">Payment</th>
              <th className="text-left px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {loading && <tr><td colSpan={9} className="text-center text-slate-400 py-8">...</td></tr>}
            {!loading && filtered.map((r) => {
              const balance = r.total - r.paid;
              return (
                <tr key={r.id} className="border-t border-slate-100">
                  <td className="px-4 py-2 font-medium">{r.po_number}</td>
                  <td className="px-4 py-2">{r.supplierName}</td>
                  <td className="px-4 py-2 text-slate-400">{r.order_date}</td>
                  <td className="px-4 py-2 text-xs">{t(`po_term_${r.payment_term}` as any)}</td>
                  <td className="px-4 py-2">{fmt(r.total)}</td>
                  <td className={`px-4 py-2 font-medium ${balance > 0 ? "text-orange-600" : "text-green-700"}`}>
                    {fmt(balance)}
                  </td>
                  <td className="px-4 py-2">
                    <span className={`px-2 py-0.5 rounded text-xs font-medium ${statusColor[r.status]}`}>
                      {t(`po_status_${r.status}` as any)}
                    </span>
                  </td>
                  <td className="px-4 py-2">
                    {r.payStatus === "no_bill" ? (
                      <span className="text-xs text-slate-400">no bill yet</span>
                    ) : (
                      <>
                        <span className={`px-2 py-0.5 rounded text-xs font-medium ${
                          r.payStatus === "paid" ? "bg-green-100 text-green-700"
                          : r.payStatus === "partial" ? "bg-yellow-100 text-yellow-700"
                          : "bg-red-100 text-red-700"}`}>
                          {r.payStatus}
                        </span>
                        <div className="text-[10px] text-slate-400">
                          {r.voucherNo}{r.lastPaidOn ? ` \u00b7 ${r.lastPaidOn}` : ""}
                        </div>
                      </>
                    )}
                  </td>
                  <td className="px-4 py-2 text-right">
                    <Link href={`/purchase-orders/${r.id}`} className="text-blue-600 text-xs font-medium">
                      {t("products_view")}
                    </Link>
                  </td>
                </tr>
              );
            })}
            {!loading && filtered.length === 0 && (
              <tr><td colSpan={9} className="text-center text-slate-400 py-8">-</td></tr>
            )}
          </tbody>
        </table>
      </div>

      {showForm && (
        <div className="fixed inset-0 bg-black/30 flex items-center justify-center z-50 p-4">
          <form onSubmit={createPo} className="bg-white rounded-2xl p-6 w-full max-w-sm shadow-lg">
            <h3 className="font-semibold text-lg mb-4">{t("po_addNew")}</h3>

            <label className="text-sm text-slate-600">{t("nav_suppliers")}</label>
            <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={supplierId} onChange={(e) => setSupplierId(e.target.value)} required>
              <option value="">{t("stockIn_selectPlaceholder")}</option>
              {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>

            <label className="text-sm text-slate-600">Where from</label>
            <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={origin} onChange={(e) => setOrigin(e.target.value as "local" | "overseas")}>
              <option value="local">Local (goes straight to the main warehouse)</option>
              <option value="overseas">Overseas / China (arrives in Transit WH first)</option>
            </select>

            <label className="text-sm text-slate-600">{t("po_paymentTerm")}</label>
            <select className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={paymentTerm} onChange={(e) => setPaymentTerm(e.target.value as PaymentTerm)}>
              <option value="advance">{t("po_term_advance")}</option>
              <option value="cod">{t("po_term_cod")}</option>
              <option value="credit">{t("po_term_credit")}</option>
              <option value="paid">{t("po_term_paid")}</option>
            </select>

            <label className="text-sm text-slate-600">{t("po_expectedDate")}</label>
            <input type="date" className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3"
              value={expectedDate} onChange={(e) => setExpectedDate(e.target.value)} />

            <label className="text-sm text-slate-600">{t("pos_note")}</label>
            <textarea className="w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-4" rows={2}
              value={note} onChange={(e) => setNote(e.target.value)} />

            <div className="flex gap-2">
              <button type="button" onClick={() => setShowForm(false)}
                className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-medium">
                {t("products_cancel")}
              </button>
              <button type="submit" disabled={saving}
                className="flex-1 py-2.5 bg-green-600 disabled:bg-slate-300 text-white rounded-lg text-sm font-semibold">
                {saving ? "..." : t("products_save")}
              </button>
            </div>
          </form>
        </div>
      )}

      {toast && (
        <div className="fixed bottom-6 left-1/2 -translate-x-1/2 bg-slate-900 text-white px-5 py-2.5 rounded-lg text-sm z-50">
          {toast}
        </div>
      )}
    </div>
  );
}
