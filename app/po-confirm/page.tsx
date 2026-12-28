"use client";

// =====================================================================
// Counting in what the office says has arrived, one purchase order at a time.
//
// The office writes down what the supplier's bill promises. Nothing moves
// until somebody here opens the cartons and says how many are actually
// in them. That number is what goes on the shelf, and the gap between the
// two - if there is one - stays on the record with a name against it.
//
// An order can have forty lines, so the page is one card per order with every
// line in a table. The count starts as what was declared; type only where it
// differs, untick what has not arrived yet, and confirm the order once.
// =====================================================================

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { supabase, describeError } from "@/lib/supabase";
import { useAuth } from "../auth-context";
import { hasPermission } from "../permissions";

type Row = {
  id: string;
  po_id: string;
  po_item_id: string;
  store_id: string;
  qty: number;
  unit_cost: number;
  expiry_date: string | null;
  declared_by: string | null;
  declared_at: string;
  status: string;
  confirmed_qty: number | null;
  confirmed_by: string | null;
  confirmed_at: string | null;
  note: string | null;
};

const money = (n: number) =>
  new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }).format(Math.round(n || 0));

const when = (s: string | null) =>
  s
    ? new Date(s).toLocaleString(undefined, {
        month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
        timeZone: "Asia/Yangon",
      })
    : "-";

export default function PoConfirmPage() {
  const { profile } = useAuth();
  const allowed = hasPermission(profile, "po-confirm");

  const [rows, setRows] = useState<Row[]>([]);
  const [done, setDone] = useState<Row[]>([]);
  const [names, setNames] = useState<Record<string, { product: string; sku: string; po: string }>>({});
  const [skip, setSkip] = useState<Record<string, boolean>>({});
  const [q, setQ] = useState<Record<string, string>>({});
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [counted, setCounted] = useState<Record<string, string>>({});
  const [note, setNote] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState("");
  const [msg, setMsg] = useState("");
  const [err, setErr] = useState("");

  const load = useCallback(async () => {
    const { data } = await supabase
      .from("po_receipt_declarations")
      .select("*")
      .order("declared_at", { ascending: false })
      .limit(200);
    const all = (data as Row[]) || [];
    setRows(all.filter((r) => r.status === "pending"));
    setDone(all.filter((r) => r.status !== "pending").slice(0, 25));

    // What each line is, in words: the product and the order it came from.
    const itemIds = Array.from(new Set(all.map((r) => r.po_item_id)));
    if (itemIds.length === 0) return;
    const { data: items } = await supabase
      .from("purchase_order_items")
      .select("id, po_id, products(name, sku), purchase_orders(po_number)")
      .in("id", itemIds);
    const by: Record<string, { product: string; sku: string; po: string }> = {};
    for (const i of (items as unknown as {
      id: string;
      products: { name: string; sku: string | null } | null;
      purchase_orders: { po_number: string } | null;
    }[]) || []) {
      by[i.id] = {
        product: i.products?.name || "-",
        sku: i.products?.sku || "",
        po: i.purchase_orders?.po_number || "",
      };
    }
    setNames(by);
  }, []);

  useEffect(() => { if (allowed) load(); }, [allowed, load]);

  const groups = useMemo(() => {
    const m = new Map<string, { po_id: string; po: string; rows: Row[]; stores: Set<string>; by: string | null; at: string }>();
    for (const r of rows) {
      let g = m.get(r.po_id);
      if (!g) {
        g = { po_id: r.po_id, po: names[r.po_item_id]?.po || "", rows: [], stores: new Set(), by: r.declared_by, at: r.declared_at };
        m.set(r.po_id, g);
      }
      if (!g.po) g.po = names[r.po_item_id]?.po || "";
      g.rows.push(r);
      g.stores.add(r.store_id);
      if (r.declared_at > g.at) g.at = r.declared_at;
    }
    const list = Array.from(m.values());
    for (const g of list) {
      g.rows.sort((a, b) => (names[a.po_item_id]?.product || "").localeCompare(names[b.po_item_id]?.product || ""));
    }
    return list.sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [rows, names]);

  const qtyOf = (r: Row) => {
    const raw = counted[r.id];
    return raw === undefined || raw === "" ? Number(r.qty) : Number(raw);
  };

  async function confirmPo(g: { po_id: string; po: string; rows: Row[] }) {
    const lines = g.rows.filter((r) => !skip[r.id]);
    if (lines.length === 0) return setErr("Tick the lines that have arrived.");
    for (const r of lines) {
      const n = qtyOf(r);
      if (isNaN(n) || n < 0) return setErr(`How many did you count of ${names[r.po_item_id]?.product || "a line"}?`);
    }
    for (const r of lines) {
      if (qtyOf(r) < Number(r.qty) && !(note[r.id] || "").trim()) {
        return setErr(`${names[r.po_item_id]?.product || "A line"} is short: write why in the note.`);
      }
    }
    const short = lines.reduce((s, r) => s + Math.max(0, Number(r.qty) - qtyOf(r)), 0);
    const over = lines.reduce((s, r) => s + Math.max(0, qtyOf(r) - Number(r.qty)), 0);
    const differ = lines.filter((r) => qtyOf(r) !== Number(r.qty)).length;
    if (differ > 0 && !window.confirm(
      `${differ} line(s) differ from what was declared (${short} short, ${over} over). Confirm ${lines.length} line(s) of ${g.po || "this order"}?`
    )) return;
    setBusy(g.po_id); setErr(""); setMsg("");
    const { data, error } = await supabase.rpc("confirm_po_receipt_batch", {
      p_lines: lines.map((r) => ({ id: r.id, qty: qtyOf(r), note: (note[r.id] || "").trim() })),
    });
    setBusy("");
    if (error) { setErr(describeError(error)); return; }
    const res = (data as { lines?: number; short?: number }) || {};
    setMsg(
      Number(res.short || 0) > 0
        ? `${g.po}: ${res.lines} line(s) counted, ${res.short} piece(s) short of what was declared`
        : `${g.po}: ${res.lines} line(s) counted, on the shelf now`
    );
    setCounted((m) => { const n = { ...m }; for (const r of lines) delete n[r.id]; return n; });
    setNote((m) => { const n = { ...m }; for (const r of lines) delete n[r.id]; return n; });
    load();
  }

  const totalWaiting = useMemo(
    () => rows.reduce((n, r) => n + Number(r.qty || 0), 0),
    [rows]
  );

  if (!allowed) {
    return (
      <main className="p-6">
        <p className="text-sm text-slate-600">
          Counting goods in belongs to the warehouse. Ask IT if you need it.
        </p>
        <Link href="/" className="text-sm text-blue-600">Back</Link>
      </main>
    );
  }

  const field = "border border-slate-300 rounded px-2 py-1 text-sm";

  return (
    <main className="p-4 sm:p-6 max-w-6xl mx-auto">
      <h1 className="text-lg font-semibold">Receive &amp; count</h1>
      <p className="text-xs text-slate-500 mb-4">
        One card per purchase order. The count starts as what the office declared:
        change it only where it differs, untick lines that have not arrived, then
        confirm the order. Nothing is on the shelf until you confirm.
      </p>

      {err && <p className="text-sm text-red-600 mb-3">{err}</p>}
      {msg && <p className="text-sm text-green-700 mb-3">{msg}</p>}

      {groups.length === 0 ? (
        <p className="text-sm text-slate-400">Nothing waiting.</p>
      ) : (
        <>
          <p className="text-xs text-slate-500 mb-2">
            {groups.length} order(s), {rows.length} line(s), {money(totalWaiting)} piece(s) declared
          </p>
          <div className="space-y-4">
            {groups.map((g) => {
              const term = (q[g.po_id] || "").trim().toLowerCase();
              const shown = g.rows.filter((r) => {
                if (!term) return true;
                const n = names[r.po_item_id];
                return `${n?.product || ""} ${n?.sku || ""}`.toLowerCase().includes(term);
              });
              const here = g.rows.filter((r) => !skip[r.id]);
              const differ = here.filter((r) => qtyOf(r) !== Number(r.qty)).length;
              const isOpen = open[g.po_id] ?? groups.length === 1;
              const pieces = g.rows.reduce((n, r) => n + Number(r.qty || 0), 0);
              return (
                <section key={g.po_id} className="border border-slate-200 rounded-lg bg-white">
                  <button
                    type="button"
                    onClick={() => setOpen((m) => ({ ...m, [g.po_id]: !isOpen }))}
                    className="w-full flex flex-wrap items-center gap-x-3 gap-y-1 p-3 text-left"
                  >
                    <span className="text-slate-400 w-4">{isOpen ? "▾" : "▸"}</span>
                    <span className="font-semibold">{g.po || "Purchase order"}</span>
                    <span className="text-xs text-slate-500">→ {Array.from(g.stores).join(", ")}</span>
                    <span className="text-xs text-slate-400">{g.rows.length} line(s) · {money(pieces)} piece(s)</span>
                    <span className="ml-auto text-xs text-slate-400">{g.by} · {when(g.at)}</span>
                  </button>
                  {isOpen && (<div className="border-t border-slate-100">

                  <div className="flex flex-wrap items-center gap-2 px-3 pt-3">
                    <input
                      className={field + " w-64"}
                      placeholder="Find a product or SKU in this order"
                      value={q[g.po_id] ?? ""}
                      onChange={(e) => setQ((m) => ({ ...m, [g.po_id]: e.target.value }))}
                    />
                    <button
                      className="text-xs text-blue-700 underline"
                      onClick={() => setSkip((m) => { const n = { ...m }; for (const r of g.rows) delete n[r.id]; return n; })}
                    >All here</button>
                    <button
                      className="text-xs text-slate-500 underline"
                      onClick={() => setSkip((m) => { const n = { ...m }; for (const r of g.rows) n[r.id] = true; return n; })}
                    >None here</button>
                  </div>

                  <div className="overflow-x-auto p-3">
                    <table className="min-w-full text-sm">
                      <thead>
                        <tr className="text-left text-[11px] text-slate-500 border-b">
                          <th className="py-1 pr-2 w-8">Here</th>
                          <th className="py-1 pr-3">Product</th>
                          <th className="py-1 pr-3 text-right">Declared</th>
                          <th className="py-1 pr-3">Expiry</th>
                          <th className="py-1 pr-3 text-right">Counted</th>
                          <th className="py-1">Note (only if it differs)</th>
                        </tr>
                      </thead>
                      <tbody>
                        {shown.map((r) => {
                          const off = !!skip[r.id];
                          const n = qtyOf(r);
                          const diff = !off && n !== Number(r.qty);
                          return (
                            <tr key={r.id} className={`border-b last:border-0 ${off ? "opacity-40" : ""} ${diff ? "bg-amber-50" : ""}`}>
                              <td className="py-1 pr-2">
                                <input type="checkbox" checked={!off}
                                  onChange={(e) => setSkip((m) => ({ ...m, [r.id]: !e.target.checked }))} />
                              </td>
                              <td className="py-1 pr-3">
                                <div>{names[r.po_item_id]?.product || "-"}</div>
                                {names[r.po_item_id]?.sku && (
                                  <div className="text-[11px] text-slate-400">{names[r.po_item_id]?.sku}</div>
                                )}
                              </td>
                              <td className="py-1 pr-3 text-right font-medium">{Number(r.qty)}</td>
                              <td className="py-1 pr-3 text-slate-500">{r.expiry_date || "-"}</td>
                              <td className="py-1 pr-3 text-right">
                                <input
                                  type="number" min="0" disabled={off}
                                  className={field + " w-24 text-right"}
                                  placeholder={String(r.qty)}
                                  value={counted[r.id] ?? ""}
                                  onChange={(e) => setCounted((m) => ({ ...m, [r.id]: e.target.value }))}
                                />
                              </td>
                              <td className="py-1">
                                <input
                                  disabled={off}
                                  className={field + " w-full min-w-[180px]"}
                                  value={note[r.id] ?? ""}
                                  onChange={(e) => setNote((m) => ({ ...m, [r.id]: e.target.value }))}
                                  placeholder={diff ? "what happened?" : ""}
                                />
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 p-3 border-t border-slate-100">
                    <span className="text-xs text-slate-500">
                      {here.length} of {g.rows.length} line(s) here
                      {differ > 0 && <span className="text-amber-700"> · {differ} differ from declared</span>}
                    </span>
                    <button
                      onClick={() => confirmPo(g)}
                      disabled={busy === g.po_id || here.length === 0}
                      className="ml-auto px-4 py-2 rounded-lg bg-slate-900 text-white text-sm disabled:opacity-50"
                    >
                      {busy === g.po_id ? "Working..." : `Confirm ${here.length} line(s)`}
                    </button>
                  </div>
                  </div>)}
                </section>
              );
            })}
          </div>
        </>
      )}

      {done.length > 0 && (
        <section className="mt-8">
          <h2 className="text-sm font-semibold text-slate-700 mb-2">Counted earlier</h2>
          <div className="overflow-x-auto">
            <table className="min-w-full text-sm">
              <thead>
                <tr className="text-left text-[11px] text-slate-500 border-b">
                  <th className="py-1 pr-3">When</th>
                  <th className="py-1 pr-3">Product</th>
                  <th className="py-1 pr-3">Where</th>
                  <th className="py-1 pr-3 text-right">Declared</th>
                  <th className="py-1 pr-3 text-right">Counted</th>
                  <th className="py-1 pr-3">By</th>
                  <th className="py-1">Note</th>
                </tr>
              </thead>
              <tbody>
                {done.map((r) => {
                  const short = Number(r.qty) - Number(r.confirmed_qty ?? 0);
                  return (
                    <tr key={r.id} className="border-b last:border-0">
                      <td className="py-1 pr-3 whitespace-nowrap">{when(r.confirmed_at)}</td>
                      <td className="py-1 pr-3">{names[r.po_item_id]?.product || "-"}</td>
                      <td className="py-1 pr-3">{r.store_id}</td>
                      <td className="py-1 pr-3 text-right text-slate-400">{Number(r.qty)}</td>
                      <td className={`py-1 pr-3 text-right ${short > 0 ? "text-red-600 font-medium" : ""}`}>
                        {r.status === "cancelled" ? "withdrawn" : Number(r.confirmed_qty ?? 0)}
                      </td>
                      <td className="py-1 pr-3 text-slate-500 text-xs">{r.confirmed_by}</td>
                      <td className="py-1 text-slate-500 text-xs">{r.note}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </main>
  );
}
