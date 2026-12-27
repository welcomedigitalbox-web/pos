"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";

type Sup = { id: string; name: string };
type Po = { id: string; po_number: string; supplier_id: string | null };
type Req = { id: string; amount: number; request_date: string; source: string; status: string; reject_reason: string | null; suppliers: { name: string } | null };

function errMsg(e: unknown) {
  if (e && typeof e === "object") {
    const x = e as { message?: string; details?: string };
    return x.message || x.details || JSON.stringify(e);
  }
  return String(e);
}

// Money handed to a supplier before the bill exists. Merchandising files it
// here with the receipt photo; finance confirms it and only then does it hit
// the books.
export default function DepositRequest({ suppliers, pos, fixed, onClose, onDone }: {
  suppliers: Sup[]; pos: Po[]; fixed?: { po_id: string; supplier_id: string }; onClose: () => void; onDone: (m: string) => void;
}) {
  const [supplier, setSupplier] = useState(fixed?.supplier_id || "");
  const [po, setPo] = useState(fixed?.po_id || "");
  const [amount, setAmount] = useState("");
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const source = "staff";
  const [staff, setStaff] = useState("");
  const [note, setNote] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [mine, setMine] = useState<Req[]>([]);

  async function loadMine() {
    const { data } = await supabase
      .from("supplier_deposit_requests")
      .select("id,amount,request_date,source,status,reject_reason,suppliers(name)")
      .order("requested_at", { ascending: false })
      .limit(20);
    setMine((data as unknown as Req[]) || []);
  }
  // What is left of that person's cash advance, so nobody pays out more than they hold.
  // Names that hold a cash advance, with what is left of each.
  const [advs, setAdvs] = useState<{ staff: string; balance: number }[]>([]);
  useEffect(() => {
    supabase.from("fin_staff_advance_balance").select("staff,balance").order("staff").then(({ data }) => setAdvs((data as { staff: string; balance: number }[]) || []));
  }, []);
  // The merchandising team itself, so everyone is on the list before finance has given them an advance.
  const [team, setTeam] = useState<string[]>([]);
  useEffect(() => {
    supabase.rpc("merch_staff_list").then(({ data }) => setTeam(((data as { email: string }[]) || []).map((r) => r.email)));
  }, []);
  const names = Array.from(new Set([...team, ...advs.map((a) => a.staff)]));
  const hit = advs.find((a) => a.staff.toLowerCase() === staff.trim().toLowerCase());
  const bal = hit ? Number(hit.balance) : null;
  useEffect(() => { loadMine(); }, []);

  async function save() {
    const amt = Number(amount);
    if (!supplier) return setErr("Choose the supplier");
    if (!(amt > 0)) return setErr("Enter the amount");
    if (source === "staff" && !staff.trim()) return setErr("Whose advance paid it?");
    if (!file) return setErr("Add a photo of the receipt or transfer slip");
    if (file.size > 10 * 1024 * 1024) return setErr("File is over 10 MB");
    setErr(""); setBusy(true);
    try {
      const safe = file.name.replace(/[^A-Za-z0-9._-]+/g, "_");
      const path = `deposits/${crypto.randomUUID()}/${Date.now()}-${safe}`;
      const up = await supabase.storage.from("po-docs").upload(path, file, { contentType: file.type || "application/octet-stream" });
      if (up.error) throw up.error;
      const { error } = await supabase.rpc("request_supplier_deposit", {
        p: { supplier_id: supplier, po_id: po || null, amount: amt, date, source, staff: source === "staff" ? staff.trim() : null, note: note.trim() || null, file_path: path, file_name: file.name },
      });
      if (error) { await supabase.storage.from("po-docs").remove([path]); throw error; }
      onDone("Deposit sent to finance to confirm");
      setAmount(""); setNote(""); setPo(""); setFile(null);
      await loadMine();
    } catch (e) { setErr(errMsg(e)); } finally { setBusy(false); }
  }

  const ordersOf = pos.filter((p) => p.supplier_id === supplier);
  const box = "w-full border border-slate-200 rounded-lg px-3 py-2 text-sm mt-1 mb-3";
  return (
    <div className="fixed inset-0 bg-black/40 flex items-start justify-center overflow-y-auto z-50 p-4">
      <div className="bg-white rounded-2xl w-full max-w-md p-5 mt-6">
        <h3 className="text-lg font-semibold mb-1">Deposit request</h3>
        <p className="text-xs text-slate-500 mb-4">Money already given to a supplier before their bill. Finance checks the receipt and confirms it.</p>
        <label className="text-sm text-slate-600">Supplier</label>
        <select className={box} disabled={!!fixed} value={supplier} onChange={(e) => { setSupplier(e.target.value); setPo(""); }}>
          <option value="">Choose…</option>
          {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        {supplier && ordersOf.length > 0 && (<>
          <label className="text-sm text-slate-600">Order (optional)</label>
          <select className={box} disabled={!!fixed} value={po} onChange={(e) => setPo(e.target.value)}>
            <option value="">No order</option>
            {ordersOf.map((p) => <option key={p.id} value={p.id}>{p.po_number}</option>)}
          </select>
        </>)}
        <div className="flex gap-3">
          <div className="flex-1"><label className="text-sm text-slate-600">Amount (MMK)</label>
            <input type="number" className={box} value={amount} onChange={(e) => setAmount(e.target.value)} /></div>
          <div className="flex-1"><label className="text-sm text-slate-600">Date</label>
            <input type="date" className={box} value={date} onChange={(e) => setDate(e.target.value)} /></div>
        </div>
        {(<>
          <label className="text-sm text-slate-600">Whose cash advance? (name)</label>
          {names.length > 0 ? (<select className={box} value={staff} onChange={(e) => setStaff(e.target.value)}><option value="">Choose…</option>{names.map((n) => <option key={n} value={n}>{n}</option>)}</select>) : (<input className={box} value={staff} onChange={(e) => setStaff(e.target.value)} />)}
          {staff.trim() && bal === null && advs.length > 0 && (<div className="text-xs -mt-2 mb-3 text-slate-500">No advance given to this name yet</div>)}
          {bal !== null && (<div className={"text-xs -mt-2 mb-3 " + (Number(amount) > bal ? "text-red-600" : "text-slate-500")}>Advance left: {Math.round(bal).toLocaleString()} MMK{Number(amount) > bal ? " · this is more than the advance" : ""}</div>)}
        </>)}
        <label className="text-sm text-slate-600">Note</label>
        <input className={box} value={note} onChange={(e) => setNote(e.target.value)} />
        <label className="text-sm text-slate-600">Photo of receipt or transfer slip *</label>
        <input type="file" accept="image/*,application/pdf" className={box} onChange={(e) => setFile(e.target.files?.[0] || null)} />
        {err && <div className="text-sm text-red-700 mb-3">{err}</div>}
        <div className="flex gap-2 mb-5">
          <button onClick={onClose} className="flex-1 py-2.5 border border-slate-200 rounded-lg text-sm font-medium">Close</button>
          <button onClick={save} disabled={busy} className="flex-1 py-2.5 bg-slate-900 disabled:bg-slate-300 text-white rounded-lg text-sm font-semibold">{busy ? "..." : "Send to finance"}</button>
        </div>
        <h4 className="font-semibold text-sm mb-2">Recent requests</h4>
        <div className="border border-slate-200 rounded-xl overflow-x-auto">
          <table className="w-full text-sm"><tbody>
            {mine.length === 0 && <tr><td className="text-center text-slate-400 py-4">None</td></tr>}
            {mine.map((r) => (
              <tr key={r.id} className="border-t first:border-t-0 border-slate-100">
                <td className="px-3 py-2">{r.suppliers?.name}<div className="text-xs text-slate-400">{r.request_date}</div></td>
                <td className="px-3 py-2 text-right">{Math.round(Number(r.amount)).toLocaleString()}</td>
                <td className="px-3 py-2 text-xs">
                  {r.status === "pending" ? "Waiting" : r.status === "confirmed" ? "✅ Confirmed" : "❌ " + (r.reject_reason || "Rejected")}
                </td>
              </tr>
            ))}
          </tbody></table>
        </div>
      </div>
    </div>
  );
}
