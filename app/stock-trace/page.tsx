"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { supabase } from "@/lib/supabase";
import { useStore } from "../store-context";
import { useAuth } from "../auth-context";
import { hasPermission } from "../permissions";

type Row = {
  at: string; kind: string; qty: number; balance: number; total: number;
  on_hand: number; ref: string; who: string | null; note: string | null; variant: string;
};
type Prod = { id: string; name: string; sku: string | null };

const iso = (d: Date) => d.toISOString().slice(0, 10);
const daysAgo = (k: number) => { const d = new Date(); d.setDate(d.getDate() - k); return iso(d); };
const LABEL: Record<string, string> = {
  received: "Received", sold: "Sold", transfer_in: "Transfer in", transfer_out: "Transfer out",
  damaged: "Damage", adjusted: "Adjusted", online: "Online order",
};

export default function StockTracePage() {
  const { storeId, stores } = useStore();
  const { profile } = useAuth();
  const router = useRouter();
  const [locId, setLocId] = useState("");
  const [q, setQ] = useState("");
  const [found, setFound] = useState<Prod[]>([]);
  const [prod, setProd] = useState<Prod | null>(null);
  const [from, setFrom] = useState(daysAgo(90));
  const [to, setTo] = useState(iso(new Date()));
  const [rows, setRows] = useState<Row[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  useEffect(() => {
    if (profile && !hasPermission(profile, "ledger")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);
  useEffect(() => { if (!locId && storeId) setLocId(storeId); }, [storeId, locId]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2 || prod) { setFound([]); return; }
    let live = true;
    const h = setTimeout(async () => {
      const safe = term.replace(/[%,()]/g, " ");
      const { data } = await supabase.from("products").select("id,name,sku")
        .or(`name.ilike.%${safe}%,sku.ilike.%${safe}%`).limit(15);
      if (live) setFound((data as Prod[]) || []);
    }, 250);
    return () => { live = false; clearTimeout(h); };
  }, [q, prod]);

  useEffect(() => {
    if (!prod || !locId) { setRows([]); return; }
    let live = true;
    setBusy(true); setErr("");
    supabase.rpc("stock_trace", { p_product: prod.id, p_store: locId, p_from: from, p_to: to })
      .then(({ data, error }) => {
        if (!live) return;
        if (error) setErr(error.message);
        setRows((data as Row[]) || []);
        setBusy(false);
      });
    return () => { live = false; };
  }, [prod, locId, from, to]);

  const last = rows[rows.length - 1];
  const onHand = last ? Number(last.on_hand) : null;
  const total = last ? Number(last.total) : null;
  const gap = onHand !== null && total !== null ? onHand - total : null;
  const fmt = (v: number) => Number(v).toLocaleString();

  return (
    <div className="mx-auto max-w-5xl p-4">
      <h1 className="mb-1 text-xl font-semibold">Stock trace</h1>
      <p className="mb-4 text-sm text-gray-500">
        Every movement of one product in one store, oldest first. Use it when a count does not match.
      </p>

      <div className="mb-3 flex flex-wrap items-end gap-2">
        <label className="text-sm">Store
          <select className="ml-1 rounded border p-1" value={locId} onChange={(e) => setLocId(e.target.value)}>
            {stores.map((s) => <option key={s.id} value={s.id}>{s.name || s.id}</option>)}
          </select>
        </label>
        <label className="text-sm">From
          <input type="date" className="ml-1 rounded border p-1" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="text-sm">To
          <input type="date" className="ml-1 rounded border p-1" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
      </div>

      <div className="relative mb-4">
        <input
          className="w-full rounded border p-2"
          placeholder="Product name or SKU"
          value={prod ? `${prod.name}${prod.sku ? " (" + prod.sku + ")" : ""}` : q}
          onChange={(e) => { setProd(null); setQ(e.target.value); }}
        />
        {found.length > 0 && (
          <div className="absolute z-10 mt-1 w-full rounded border bg-white shadow">
            {found.map((p) => (
              <button key={p.id} className="block w-full px-3 py-2 text-left text-sm hover:bg-orange-50"
                onClick={() => { setProd(p); setFound([]); }}>
                {p.name} <span className="text-gray-400">{p.sku}</span>
              </button>
            ))}
          </div>
        )}
      </div>

      {err && <p className="mb-2 text-sm text-red-600">{err}</p>}
      {busy && <p className="text-sm text-gray-500">Loading...</p>}

      {prod && !busy && rows.length === 0 && !err && (
        <p className="text-sm text-gray-500">No movement in this period.</p>
      )}

      {last && (
        <div className="mb-3 grid grid-cols-3 gap-2 text-sm">
          <div className="rounded border p-2">On hand now<div className="text-lg font-semibold">{fmt(onHand!)}</div></div>
          <div className="rounded border p-2">Records add up to<div className="text-lg font-semibold">{fmt(total!)}</div></div>
          <div className={"rounded border p-2 " + (gap !== 0 ? "border-red-300 bg-red-50" : "")}>
            Not explained by records
            <div className="text-lg font-semibold">{fmt(gap!)}</div>
          </div>
        </div>
      )}

      {rows.length > 0 && (
        <div className="overflow-x-auto rounded border">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-left">
              <tr><th className="p-2">When</th><th className="p-2">What</th><th className="p-2 text-right">Qty</th>
                <th className="p-2 text-right">Running</th><th className="p-2">Ref</th><th className="p-2">By</th><th className="p-2">Note</th></tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t">
                  <td className="p-2 whitespace-nowrap">{new Date(r.at).toLocaleString()}</td>
                  <td className="p-2">{LABEL[r.kind] || r.kind}{r.variant ? " - " + r.variant : ""}</td>
                  <td className={"p-2 text-right " + (r.qty < 0 ? "text-red-600" : "text-green-700")}>
                    {r.qty > 0 ? "+" : ""}{fmt(r.qty)}</td>
                  <td className="p-2 text-right">{fmt(r.balance)}</td>
                  <td className="p-2">{r.ref}</td>
                  <td className="p-2">{r.who || ""}</td>
                  <td className="p-2">{r.note || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
