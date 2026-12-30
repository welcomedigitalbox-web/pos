"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import * as XLSX from "xlsx";
import { supabase } from "@/lib/supabase";
import { useStore } from "../store-context";
import { useAuth } from "../auth-context";
import { hasPermission, seesCost, seesCustomers } from "../permissions";
import { type Cust, type Line, type Head, type Move, type StockNow, type Batch, type Rec, type Prc, type Mvd, type Rord, type Req, type Hist, type Pay, type Ret, type Agg, type Col, dmy, today, MOVE_KINDS, DEFS } from "./defs";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const empty = (a: Line): Agg => ({ a, n: 0, qty: 0, amount: 0, cost: 0, retQty: 0, retAmt: 0, retCost: 0 });

async function pull<T>(fn: string, args: Record<string, unknown>): Promise<T[]> {
  // The server may send fewer rows than asked for, so move on by what
  // actually arrived and stop only when a page comes back empty.
  const out: T[] = [];
  for (let page = 0; page < 300; page++) {
    const { data, error } = await supabase.rpc(fn, args).range(out.length, out.length + 999);
    if (error) throw new Error(error.message);
    const rows = (data as T[]) || [];
    if (rows.length === 0) return out;
    out.push(...rows);
  }
  throw new Error("Too many rows for one report. Pick a shorter period or one store.");
}

export default function ReportCenterPage() {
  const { stores } = useStore();
  const { profile } = useAuth();
  const router = useRouter();
  const canCost = seesCost(profile);
  const canPii = seesCustomers(profile);
  const defs = DEFS.filter((d) => (!d.cost || canCost) && (!d.pii || canPii));

  const [grp, setGrp] = useState(DEFS[0].group);
  const [id, setId] = useState(DEFS[0].id);
  const [store, setStore] = useState("");
  const [from, setFrom] = useState(iso(new Date()));
  const [to, setTo] = useState(iso(new Date()));
  const [topN, setTopN] = useState("");
  // Arriving from the global search: ?r=<report id> opens that report ready to run.
  useEffect(() => {
    const d = DEFS.find((x) => x.id === new URLSearchParams(window.location.search).get("r"));
    if (!d) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setGrp(d.group);
    setId(d.id);
  }, []);
  const [lines, setLines] = useState<Line[]>([]);
  const [rets, setRets] = useState<Ret[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [shown, setShown] = useState<{ from: string; to: string; store: string; printed: string } | null>(null);

  useEffect(() => {
    if (profile && !hasPermission(profile, "report-center")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const inGroup = defs.filter((d) => d.group === grp);
  const def = inGroup.find((d) => d.id === id) || inGroup[0] || defs[0];

  async function run() {
    setBusy(true); setErr("");
    try {
      const shopIds = stores.filter((x) => !x.is_warehouse && x.is_active !== false).map((x) => x.id);
      const args = { p_from: from, p_to: to, p_stores: store === "__shops__" ? shopIds : store ? [store] : null };
      const heads = def.src === "heads" ? await pull<Head>("rpt_sale_heads", args) : [];
      const cus = def.src === "customers" ? await pull<Cust>("rpt_customers", args) : [];
      const pays = def.src === "payments" ? await pull<Pay>("rpt_payment_lines", args) : [];
      const moves = def.src && MOVE_KINDS.includes(def.src)
        ? await pull<Move>("rpt_move_lines", { ...args, p_kind: def.src }) : [];
      const snapArgs = { p_stores: args.p_stores };
      const stk = def.src === "stock" ? await pull<StockNow>("rpt_stock_now", snapArgs) : [];
      const bat = def.src === "batches" ? await pull<Batch>("rpt_stock_batches", snapArgs) : [];
      const rec = def.src === "receivable" || def.src === "onlinear"
        ? await pull<Rec>(def.src === "onlinear" ? "rpt_online_receivables" : "rpt_receivables", snapArgs) : [];
      const prc = def.src === "pricechg" ? await pull<Prc>("rpt_price_changes", args) : [];
      const mvd = def.src === "movedetail" ? await pull<Mvd>("rpt_stock_moves_detail", args) : [];
      const rord = def.src === "reorder" ? await pull<Rord>("rpt_reorder", snapArgs) : [];
      const req = def.src === "request" ? await pull<Req>("rpt_requests", args) : [];
      const hist = def.src === "history" ? await pull<Hist>("rpt_stock_history", args) : [];
      const l = def.src === "online" ? await pull<Line>("rpt_online_lines", args)
        : def.src ? [] : await pull<Line>("rpt_sales_lines", args);
      const r = def.returns || def.src === "returns" ? await pull<Ret>("rpt_return_lines", args) : [];
      setLines([
        ...cus.map((c): Line => ({
          sale_id: c.customer_id, sale_ref: "", sale_date: c.last_sale || "", store_id: c.store_id,
          cashier: c.phone, salesman: c.address, customer: c.name, payment_method: c.tier, channel: c.store_id,
          sku: null, item: c.name, category: null, qty: Number(c.orders), unit_price: 0, amount: Number(c.amount),
          cost: null, is_foc: false, extra: [Number(c.stickers_left), Number(c.points_left), Number(c.store_credit)],
        })),
        ...heads.map((h): Line => ({
          sale_id: h.sale_id, sale_ref: h.sale_ref, sale_date: h.sale_date, store_id: h.store_id,
          cashier: h.cashier, salesman: h.salesman, customer: h.customer, payment_method: null, channel: null,
          sku: null, item: "", category: null, qty: 1, unit_price: Number(h.subtotal), amount: Number(h.subtotal), cost: null, is_foc: false,
          extra: [Number(h.foc), Number(h.discount), Number(h.tax), Number(h.cash), Number(h.other), Number(h.credit)],
        })),
        ...moves.map((m, i): Line => ({
          sale_id: String(i), sale_ref: m.doc_ref, sale_date: m.move_date, store_id: m.store_id,
          cashier: m.who, salesman: null, customer: m.party, payment_method: m.other_store, channel: m.note,
          sku: m.sku, item: m.item, category: m.category, qty: Number(m.qty), unit_price: Number(m.unit_cost || 0),
          amount: Number(m.amount || 0), cost: null, is_foc: false,
        })),
        ...stk.map((r, i): Line => {
          const q = Number(r.qty);
          return {
            sale_id: String(i), sale_ref: "", sale_date: today(), store_id: r.store_id, cashier: null, salesman: null, customer: null,
            payment_method: null, channel: null, sku: r.sku, item: r.item, category: r.category,
            qty: q, unit_price: 0, amount: 0, cost: null, is_foc: false,
            extra: [q * Number(r.avg_cost || 0), q * Number(r.price || 0)],
          };
        }),
        ...bat.map((r, i): Line => ({
          sale_id: String(i), sale_ref: "", sale_date: r.received, store_id: r.store_id, cashier: null, salesman: null, customer: r.supplier,
          payment_method: r.expiry, channel: null, sku: r.sku, item: r.item, category: r.category,
          qty: Number(r.qty), unit_price: Number(r.unit_cost || 0), amount: Number(r.qty) * Number(r.unit_cost || 0), cost: null, is_foc: false,
        })),
        ...rec.map((r): Line => {
          const d = Number(r.days), b = Number(r.balance);
          return {
            sale_id: r.sale_id, sale_ref: r.sale_ref, sale_date: r.sale_date, store_id: r.store_id, cashier: null, salesman: r.salesman,
            customer: r.customer, payment_method: r.status || null, channel: String(d), sku: null, item: r.customer, category: null,
            qty: 1, unit_price: Number(r.total), amount: b, cost: null, is_foc: false,
            extra: [Number(r.total), Number(r.paid), b, d <= 30 ? b : 0, d > 30 && d <= 60 ? b : 0, d > 60 && d <= 90 ? b : 0, d > 90 ? b : 0],
          };
        }),
        ...prc.map((r, i): Line => ({
          sale_id: String(i), sale_ref: "", sale_date: r.effective_on, store_id: "", cashier: null, salesman: null, customer: null,
          payment_method: null, channel: r.status, sku: r.sku, item: r.item, category: r.category,
          qty: 1, unit_price: 0, amount: 0, cost: null, is_foc: false,
          extra: [r.old_price, r.new_price, r.old_ws ?? 0, r.new_ws ?? 0].map(Number),
        })),
        ...mvd.map((m, i): Line => ({
          sale_id: String(i), sale_ref: m.ref, sale_date: m.move_date, store_id: m.store_id, cashier: null, salesman: null, customer: null,
          payment_method: null, channel: m.kind, sku: m.sku, item: m.item, category: m.category,
          qty: Number(m.qty), unit_price: 0, amount: 0, cost: null, is_foc: false,
          extra: [Number(m.balance), Number(m.qty) > 0 ? Number(m.qty) : 0, Number(m.qty) < 0 ? -Number(m.qty) : 0],
        })),
        ...rord.map((r, i): Line => ({
          sale_id: String(i), sale_ref: "", sale_date: today(), store_id: "", cashier: null, salesman: null, customer: r.last_supplier,
          payment_method: null, channel: r.is_low ? "Low" : "", sku: r.sku, item: r.item, category: r.category,
          qty: Number(r.total_qty), unit_price: 0, amount: 0, cost: null, is_foc: false,
          extra: [Number(r.reorder_level), Number(r.total_qty), Math.max(Number(r.reorder_level) - Number(r.total_qty), 0)],
        })),
        ...req.map((r, i): Line => ({
          sale_id: String(i), sale_ref: r.request_no, sale_date: r.request_date, store_id: r.store_id, cashier: r.requested_by, salesman: null, customer: null,
          payment_method: r.warehouse, channel: r.status, sku: r.sku, item: r.item, category: r.category,
          qty: Number(r.requested), unit_price: 0, amount: 0, cost: null, is_foc: false,
          extra: [Number(r.requested), Number(r.received), Math.max(Number(r.requested) - Number(r.received), 0)],
        })),
        ...hist.map((h, i): Line => ({
          sale_id: String(i), sale_ref: "", sale_date: to, store_id: h.store_id, cashier: null, salesman: null, customer: null,
          payment_method: null, channel: null, sku: h.sku, item: h.item, category: h.category,
          qty: Number(h.closing), unit_price: 0, amount: 0, cost: null, is_foc: false,
          extra: [h.opening, h.purchase, h.sale, h.sale_return, h.trf_in, h.trf_out, h.damage, h.adjust, h.online].map(Number),
        })),
        ...pays.map((p, i): Line => ({
          sale_id: String(i), sale_ref: p.sale_ref, sale_date: p.paid_at.slice(0, 10), store_id: p.store_id,
          cashier: p.cashier, salesman: null, customer: null, payment_method: p.paid_at, channel: p.method,
          sku: null, item: p.trans_no, category: null, qty: 1, unit_price: Number(p.amount), amount: Number(p.amount), cost: null, is_foc: false,
        })),
        ...l.map((x) => ({ ...x, qty: Number(x.qty), unit_price: Number(x.unit_price), amount: Number(x.amount), cost: x.cost === null ? null : Number(x.cost) })),
      ]);
      setRets(r.map((x) => ({ ...x, qty: Number(x.qty), amount: Number(x.amount), cost: x.cost === null ? null : Number(x.cost) })));
      setShown({ from, to, store, printed: new Date().toLocaleString("sv-SE", { timeZone: "Asia/Yangon" }) });
    } catch (e) { setErr(e instanceof Error ? e.message : String(e)); }
    setBusy(false);
  }

  // Build the printed rows for the chosen report.
  const view = useMemo(() => {
    const labels = def.pivot?.by === "store" ? Array.from(new Set(lines.map((l) => l.store_id))).sort() : [];
    const base: Line[] = def.src === "returns"
      ? rets.map((r) => ({
          sale_id: r.return_no, sale_ref: r.return_no, sale_date: r.return_date, store_id: r.store_id,
          cashier: null, salesman: null, customer: r.customer, payment_method: null,
          channel: r.good ? "Good" : "Damaged", sku: r.sku, item: r.item, category: r.category,
          qty: r.qty, unit_price: r.qty ? r.amount / r.qty : 0, amount: r.amount, cost: r.cost, is_foc: false,
        }))
      : lines;
    const src = def.where ? base.filter(def.where) : base;
    const map = new Map<string, Agg>();
    src.forEach((l, i) => {
      const k = def.key ? def.key(l) : String(i);
      let g = map.get(k);
      if (!g) { g = empty(l); map.set(k, g); }
      g.n += 1; g.qty += l.qty; g.amount += l.amount; g.cost += l.cost || 0;
      if (l.extra) { g.x = g.x || new Array(l.extra.length).fill(0); l.extra.forEach((v, k) => { g.x![k] += v; }); }
      if (def.pivot) {
        const at = def.pivot.by === "store" ? labels.indexOf(l.store_id)
          : def.pivot.by === "month" ? Number(l.sale_date.slice(5, 7)) - 1 : Number(l.sale_date.slice(8, 10)) - 1;
        g.pv = g.pv || new Array(def.pivot.by === "store" ? labels.length : def.pivot.by === "month" ? 12 : 31).fill(0);
        g.pv[at] += def.pivot.val(l);
      }
    });
    if (def.returns) {
      rets.forEach((r) => {
        const asLine = { sku: r.sku, item: r.item, category: r.category, customer: r.customer } as Line;
        const k = def.key ? def.key(asLine) : "";
        const g = map.get(k);
        if (g) { g.retQty += r.qty; g.retAmt += r.amount; g.retCost += r.cost || 0; }
        else if (def.key) {
          const e = empty(asLine); e.retQty = r.qty; e.retAmt = r.amount; e.retCost = r.cost || 0; map.set(k, e);
        }
      });
    }
    let rows = Array.from(map.values());
    if (def.sort) rows.sort(def.sort);
    else if (def.key) rows.sort((x, y) => (x.a.sku || x.a.item || "").localeCompare(y.a.sku || y.a.item || ""));
    if (def.top && Number(topN) > 0) rows = rows.slice(0, Number(topN));

    const groups = new Map<string, Agg[]>();
    rows.forEach((g) => {
      const h = def.heading ? def.heading(g.a) : "";
      groups.set(h, [...(groups.get(h) || []), g]);
    });
    const sum = (list: Agg[]): Agg => list.reduce((t, g) => {
      t.n += g.n; t.qty += g.qty; t.amount += g.amount; t.cost += g.cost;
      t.retQty += g.retQty; t.retAmt += g.retAmt; t.retCost += g.retCost;
      if (g.x) { t.x = t.x || new Array(g.x.length).fill(0); g.x.forEach((v, k) => { t.x![k] += v; }); }
      if (g.pv) { t.pv = t.pv || new Array(g.pv.length).fill(0); g.pv.forEach((v, k) => { t.pv![k] += v; }); }
      return t;
    }, empty(list[0]?.a || ({ item: "" } as Line)));
    const ordered = Array.from(groups.entries()).sort((x, y) => x[0].localeCompare(y[0]));
    return { groups: ordered.map(([h, list]) => ({ h, list, total: sum(list) })), grand: sum(rows), count: rows.length, labels };
  }, [lines, rets, def, topN]);

  const cols = (def.dynCols ? def.dynCols(view.labels) : def.cols).filter((c) => !c.cost || canCost);

  const totalLabel = def.totalLabel || "Category Total";
  const grouped = view.groups.some((gr) => gr.h);

  const storeName = (sid: string) =>
    sid === "__shops__" ? "All shops" : stores.find((s) => s.id === sid)?.name || sid || "All stores";

  function exportXlsx() {
    const grand = view.grand;
    const totalRow = (label: string, t: Agg) => cols.map((c, i) => (i === 0 ? label : c.total ? c.get(t, 0, grand) : ""));
    const aoa: (string | number)[][] = [
      ["Edu Baby Shop"], [def.title],
      ["Printed Date", shown?.printed || ""],
      def.snapshot ? ["Stock as of now", "", "", "", "Location", storeName(shown?.store || "")]
        : ["From", dmy(shown?.from || ""), "To", dmy(shown?.to || ""), "Location", storeName(shown?.store || "")],
      cols.map((c) => c.label), ["MMK"],
    ];
    view.groups.forEach((gr) => {
      if (gr.h) aoa.push([gr.h]);
      gr.list.forEach((g, i) => aoa.push(cols.map((c) => c.get(g, i, grand))));
      if (gr.h) aoa.push(totalRow(totalLabel, gr.total));
    });
    if (grouped) aoa.push(totalRow("Currency Total", grand));
    aoa.push(totalRow("Grand Total", grand));
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws["!cols"] = cols.map((c, i) => ({ wch: c.right ? 14 : i === 0 ? 16 : 34 }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, def.title.replace(/[\\/?*[\]:]/g, " ").slice(0, 31));
    XLSX.writeFile(wb, `${def.title.replace(/[^\w ()-]/g, "")} ${shown?.from} to ${shown?.to}.xlsx`);
  }

  // A4 with "Page X of Y" in the footer. @page cannot be scoped to a class,
  // so the rule is added for the print and removed afterwards.
  function printReport() {
    const st = document.createElement("style");
    st.textContent = `@page { size: ${def.pivot ? "A4 landscape" : "A4"}; margin: 12mm 10mm 16mm; @bottom-right { content: "Page " counter(page) " of " counter(pages); font-size: 9pt; } }`;
    document.head.appendChild(st);
    const done = () => { st.remove(); window.removeEventListener("afterprint", done); };
    window.addEventListener("afterprint", done);
    window.print();
  }

  const groupsOfDefs = Array.from(new Set(defs.map((d) => d.group)));

  const inp = "h-9 rounded-lg border border-gray-200 bg-white px-2.5 text-sm text-gray-800 outline-none focus:border-orange-400 focus:ring-2 focus:ring-orange-100";
  const th = "px-3 py-2 text-xs font-medium uppercase tracking-wide text-gray-400 ";
  const tdc = (right?: boolean) => "px-3 py-2 " + (right ? "text-right tabular-nums" : "");

  return (
    <div className="mx-auto max-w-6xl bg-white px-6 py-6">
      <div className="print:hidden">
        <h1 className="text-lg font-semibold text-gray-900">Report Center</h1>
        <div className="mt-5 flex flex-wrap items-end gap-3">
          <Field label="Group">
            <select className={inp} value={grp}
              onChange={(e) => { setGrp(e.target.value); setId(defs.find((d) => d.group === e.target.value)?.id || ""); }}>
              {groupsOfDefs.map((g) => <option key={g} value={g}>{g}</option>)}
            </select>
          </Field>
          <Field label="Report">
            <select className={inp + " min-w-[240px]"} value={def.id} onChange={(e) => setId(e.target.value)}>
              {inGroup.map((d) => <option key={d.id} value={d.id}>{d.title}</option>)}
            </select>
          </Field>
          <Field label="Store">
            <select className={inp} value={store} onChange={(e) => setStore(e.target.value)}>
              <option value="">All stores</option>
              <option value="__shops__">All shops (no warehouse)</option>
              {stores.filter((s) => s.is_active !== false && s.id !== "TRANSIT_WH").map((s) => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
            </select>
          </Field>
          {!def.snapshot && (
            <>
              <Field label="From"><input type="date" className={inp} value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
              <Field label="To"><input type="date" className={inp} value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            </>
          )}
          {def.top && (
            <Field label={def.id.startsWith("bottom") || def.id.startsWith("least") ? "Bottom" : "Top"}>
              <input type="number" min={1} placeholder="All" className={inp + " w-20"} value={topN} onChange={(e) => setTopN(e.target.value)} />
            </Field>
          )}
          <button disabled={busy} onClick={run}
            className="h-9 rounded-lg bg-orange-600 px-5 text-sm font-medium text-white hover:bg-orange-700 disabled:opacity-50">
            {busy ? "Loading..." : "Run"}
          </button>
          {shown && view.count > 0 && (
            <>
              <button onClick={exportXlsx} className="h-9 rounded-lg px-3 text-sm text-gray-600 hover:bg-gray-100">Excel</button>
              <button onClick={printReport} className="h-9 rounded-lg px-3 text-sm text-gray-600 hover:bg-gray-100">Print</button>
            </>
          )}
        </div>
      </div>

      {err && <p className="mt-4 text-sm text-red-600 print:hidden">{err}</p>}
      {!shown && !busy && <p className="mt-16 text-center text-sm text-gray-400 print:hidden">Pick a report and press Run.</p>}
      {shown && view.count === 0 && !busy && <p className="mt-16 text-center text-sm text-gray-400 print:hidden">No data for this report in that period.</p>}

      {shown && view.count > 0 && (
        <div className="po-print mt-8">
          <div className="mb-4 text-center">
            <div className="text-base font-bold text-gray-900">Edu Baby Shop</div>
            <div className="text-sm font-semibold text-gray-800">{def.title}</div>
            <div className="mt-0.5 text-xs text-gray-500">
              {def.snapshot ? "Stock as of now" : `From ${dmy(shown.from)} To ${dmy(shown.to)}`} &nbsp;·&nbsp; {storeName(shown.store)} &nbsp;·&nbsp; Printed Date {shown.printed}
            </div>
          </div>
          <div className="overflow-x-auto">
            <table className={"w-full " + (def.pivot ? "text-xs" : "text-sm")}>
              <thead>
                <tr className="border-b border-gray-200 text-left">
                  {cols.map((c) => <th key={c.label} className={th + (c.right ? "text-right" : "")}>{c.label}</th>)}
                </tr>
              </thead>
              <tbody className="text-gray-800">
                <tr><td colSpan={cols.length} className="px-3 pt-3 text-xs text-gray-400">MMK</td></tr>
                {view.groups.map((gr) => (
                  <GroupRows key={gr.h} gr={gr} cols={cols} grand={view.grand} label={totalLabel} tdc={tdc} />
                ))}
                {grouped && (
                  <tr className="border-t border-gray-200 font-semibold">
                    {cols.map((c, i) => (
                      <td key={c.label} className={tdc(c.right)}>
                        {i === 0 ? "Currency Total" : c.total ? c.get(view.grand, 0, view.grand) : ""}
                      </td>
                    ))}
                  </tr>
                )}
                <tr className="border-t-2 border-gray-800 font-bold">
                  {cols.map((c, i) => (
                    <td key={c.label} className={tdc(c.right)}>
                      {i === 0 ? "Grand Total" : c.total ? c.get(view.grand, 0, view.grand) : ""}
                    </td>
                  ))}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="mt-3 text-xs text-gray-400 print:hidden">{view.count} row(s)</div>
        </div>
      )}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="text-xs text-gray-400">{label}</span>
      {children}
    </label>
  );
}

function GroupRows({ gr, cols, grand, label, tdc }: {
  gr: { h: string; list: Agg[]; total: Agg }; cols: Col[]; grand: Agg; label: string;
  tdc: (right?: boolean) => string;
}) {
  return (
    <>
      {gr.h && (
        <tr><td colSpan={cols.length} className="px-3 pb-1 pt-5 text-xs font-semibold uppercase tracking-wide text-orange-700">{gr.h}</td></tr>
      )}
      {gr.list.map((g, i) => (
        <tr key={i} className="border-b border-gray-100 hover:bg-gray-50 print:hover:bg-transparent">
          {cols.map((c) => <td key={c.label} className={tdc(c.right)}>{c.get(g, i, grand)}</td>)}
        </tr>
      ))}
      {gr.h && (
        <tr className="font-medium text-gray-900">
          {cols.map((c, i) => (
            <td key={c.label} className={tdc(c.right)}>
              {i === 0 ? label : c.total ? c.get(gr.total, 0, grand) : ""}
            </td>
          ))}
        </tr>
      )}
    </>
  );
}
