"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { useRouter } from "next/navigation";
import { useAuth } from "../auth-context";
import { hasPermission } from "../permissions";
import * as XLSX from "xlsx";

type Draft = {
  sku: string; name: string; category: string; price: number;
  min_price: number | null; allow_discount: boolean | null; allow_promotion: boolean | null;
  reorder_level: number | null; internal_barcode: string; supplier_codes: string;
  store: string; qty: number; unit_cost: number; expiry: string;
  status: "new" | "update" | "skip"; reason?: string;
};

const HEADERS = ["SKU", "Product Name", "Category Name", "Retail Price (MMK)",
  "Min Price", "Allow Discount", "Allow Promotion", "Reorder Level",
  "Internal Barcode", "Supplier Code(s)", "Store", "Qty", "Unit Cost", "Expiry Date"];

// Left blank means "leave as it is" on an update and "yes" on a new product.
const yesNo = (v: unknown): boolean | null => {
  const t = String(v ?? "").trim().toLowerCase();
  if (t === "") return null;
  return !(t === "no" || t === "n" || t === "false" || t === "0");
};
const num = (v: unknown) => {
  const t = String(v ?? "").replace(/[, ]/g, "");
  return t === "" ? null : Number(t);
};
// Excel hands dates back as a serial number unless the cell is text.
const asDate = (v: unknown) => {
  if (v === "" || v == null) return "";
  if (typeof v === "number") {
    const d = XLSX.SSF.parse_date_code(v);
    if (!d) return "";
    const p = (n: number) => String(n).padStart(2, "0");
    return `${d.y}-${p(d.m)}-${p(d.d)}`;
  }
  const t = String(v).trim();
  return /^\d{4}-\d{2}-\d{2}$/.test(t) ? t : "";
};
const text = (v: unknown) => String(v ?? "").trim();

export default function ProductImportPage() {
  // A page nobody navigated to can still be typed into the address bar,
  // so the page checks for itself.
  const { profile } = useAuth();
  const router = useRouter();
  const pageBlocked = !profile || !hasPermission(profile, "product-import");
  useEffect(() => {
    if (profile && !hasPermission(profile, "product-import")) router.replace("/");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile]);

  const [rows, setRows] = useState<Draft[]>([]);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [fileName, setFileName] = useState("");

  async function pageAll<T>(table: string, cols: string): Promise<T[]> {
    const out: T[] = [];
    for (let from = 0; ; from += 1000) {
      const { data } = await supabase.from(table).select(cols).order(cols.split(",")[0].trim())
        .range(from, from + 999);
      const page = (data as unknown as T[]) || [];
      out.push(...page);
      if (page.length < 1000) break;
    }
    return out;
  }

  async function pick(file: File) {
    setMsg(""); setFileName(file.name);
    const wb = XLSX.read(await file.arrayBuffer());
    // The template puts products on a sheet of that name; any other workbook
    // falls back to its first sheet.
    const sheet = wb.Sheets["Products"] || wb.Sheets[wb.SheetNames[0]];
    const raw = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: "" });

    const [existing, cats, stores, costs] = await Promise.all([
      pageAll<{ sku: string | null }>("products", "sku"),
      pageAll<{ name: string }>("product_categories", "name"),
      pageAll<{ id: string }>("stores", "id"),
      pageAll<{ sku: string | null; cost: number | null }>("product_cost_reference", "sku, cost"),
    ]);
    const known = new Set(existing.filter((p) => p.sku).map((p) => String(p.sku).trim().toLowerCase()));
    const catNames = new Set(cats.map((c) => c.name.trim().toLowerCase()));
    const storeIds = new Set(stores.map((s) => s.id));
    // A shop counts quantities, not costs. Where the sheet leaves the cost
    // blank, the agreed cost list fills it in.
    const refCost = new Map<string, number>();
    for (const c of costs) {
      const k = String(c.sku || "").trim().toLowerCase();
      if (k && Number(c.cost) > 0 && !refCost.has(k)) refCost.set(k, Number(c.cost));
    }

    const seen = new Set<string>();
    const codesSeen = new Set<string>();
    const out: Draft[] = [];
    for (const r of raw) {
      const sku = text(r["SKU"] ?? r["sku"]);
      const name = text(r["Product Name"] ?? r["name"] ?? r["Description"]);
      const price = num(r["Retail Price (MMK)"] ?? r["price"] ?? r["Price"]);
      const category = text(r["Category Name"] ?? r["Category"]);
      if (!sku && !name) continue;

      const qty = num(r["Qty"] ?? r["qty"]) ?? 0;
      const store = text(r["Store"] ?? r["store"]);
      const d: Draft = {
        sku, name, category,
        price: price ?? 0,
        min_price: num(r["Min Price"] ?? r["min_price"]),
        allow_discount: yesNo(r["Allow Discount"]),
        allow_promotion: yesNo(r["Allow Promotion"]),
        reorder_level: num(r["Reorder Level"]),
        internal_barcode: text(r["Internal Barcode"]),
        supplier_codes: text(r["Supplier Code(s)"] ?? r["Supplier Code"]),
        store, qty,
        unit_cost: num(r["Unit Cost"] ?? r["unit_cost"]) || refCost.get(sku.toLowerCase()) || 0,
        expiry: asDate(r["Expiry Date"] ?? r["expiry"]),
        status: known.has(sku.toLowerCase()) ? "update" : "new",
      };
      const key = sku.toLowerCase();
      if (!sku) { d.status = "skip"; d.reason = "SKU missing"; }
      else if (!name) { d.status = "skip"; d.reason = "Name missing"; }
      else if (price == null || isNaN(price)) { d.status = "skip"; d.reason = "Price missing"; }
      else if (seen.has(key)) { d.status = "skip"; d.reason = "SKU repeated in file"; }
      else if (qty > 0 && !storeIds.has(store)) { d.status = "skip"; d.reason = `Qty given but store "${store}" is unknown`; }
      else if (qty > 0 && d.unit_cost <= 0) { d.status = "skip"; d.reason = "Qty given but no cost on the sheet or in the cost list"; }
      if (d.status !== "skip") {
        const mine = [d.internal_barcode, ...d.supplier_codes.split(/[,;\n]/)]
          .map((c) => c.trim().toUpperCase().replace(/ /g, "")).filter(Boolean);
        const dup = mine.find((c) => codesSeen.has(c));
        if (dup) { d.status = "skip"; d.reason = `Code ${dup} is used twice in the file`; }
        else mine.forEach((c) => codesSeen.add(c));
      }
      seen.add(key);
      if (d.status !== "skip" && category && !catNames.has(category.toLowerCase()))
        d.reason = "new category will be created";
      out.push(d);
    }
    setRows(out);
    setMsg(`${out.length} rows read · ${out.filter((x) => x.status === "new").length} new · ` +
           `${out.filter((x) => x.status === "update").length} updates · ` +
           `${out.filter((x) => x.status === "skip").length} skipped`);
  }

  async function run() {
    const work = rows.filter((r) => r.status !== "skip");
    if (work.length === 0) return setMsg("Nothing to import");
    const withStock = work.filter((r) => r.qty > 0).length;
    if (withStock > 0 && !confirm(
      `${withStock} rows carry stock. Importing the same file twice adds that stock twice. Continue?`)) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("import_products", {
      p_rows: work.map((r) => ({
        sku: r.sku, name: r.name, category: r.category, price: r.price,
        min_price: r.min_price, allow_discount: r.allow_discount,
        allow_promotion: r.allow_promotion, reorder_level: r.reorder_level,
        internal_barcode: r.internal_barcode, supplier_codes: r.supplier_codes,
        store: r.store, qty: r.qty, unit_cost: r.unit_cost, expiry: r.expiry,
      })),
      p_file: fileName || null,
    });
    setBusy(false);
    if (error) return setMsg(error.message);
    const res = data as {
      created: number; updated: number; failed: number;
      errors: { sku: string; why: string }[];
      stock: { imported: number; failed: number; errors: { sku: string; why: string }[] } | null;
    };
    const bad = [...(res.errors || []), ...(res.stock?.errors || [])];
    setMsg(
      `${res.created} added · ${res.updated} updated` +
      (res.stock ? ` · stock on ${res.stock.imported} rows` : "") +
      (bad.length ? ` · ${bad.length} failed: ` + bad.slice(0, 8).map((e) => `${e.sku} (${e.why})`).join("; ") : ""));
    setRows([]);
  }

  // The blank workbook, with one example row showing the expected shape.
  function template() {
    const rowsOut = [
      HEADERS,
      ["EB-1001", "Baby Llama Milk Powder 400g", "Milk Powder", 28500, 24000, "Yes", "Yes", 10,
        "", "8850001234567, 8850001234574", "BAK_STORE", 120, 22000, "2027-06-30"],
    ];
    const ws = XLSX.utils.aoa_to_sheet(rowsOut);
    ws["!cols"] = [16, 42, 22, 18, 12, 15, 16, 14, 16, 30, 14, 8, 12, 14].map((wch) => ({ wch }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Products");
    XLSX.writeFile(wb, "product-import-template.xlsx");
  }

  const tone: Record<Draft["status"], string> = {
    new: "bg-green-50 text-green-700",
    update: "bg-blue-50 text-blue-700",
    skip: "bg-red-50 text-red-600",
  };

  if (pageBlocked) return null;

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6">
      <h1 className="text-xl font-semibold mb-1">Import Products</h1>
      <p className="text-sm text-slate-500 mb-5">
        An .xlsx or .csv file. Products are matched by SKU — a known SKU is updated, a new one is added.
        Nothing is ever deleted.
      </p>

      <div className="bg-white border border-slate-200 rounded-xl p-5 mb-5">
        <div className="text-xs text-slate-500 mb-2">Expected columns</div>
        <div className="flex flex-wrap gap-2 mb-3">
          {HEADERS.map((h) => (
            <span key={h} className="text-xs px-2 py-1 rounded bg-slate-100 text-slate-600">{h}</span>
          ))}
        </div>
        <ul className="text-xs text-slate-500 mb-4 list-disc pl-5 space-y-1">
          <li>Internal Barcode: leave blank and the system issues an EDU code. A code typed here replaces the product&apos;s current internal code.</li>
          <li>Supplier Code(s): the codes scanned at the till. Several codes are separated by a comma.</li>
          <li>Store, Qty, Unit Cost, Expiry Date: fill them only for rows that bring opening stock. Blank cost is taken from the cost list.</li>
          <li>On an existing SKU, a blank Min Price, Allow Discount, Allow Promotion or Reorder Level keeps the current value.</li>
        </ul>
        <button onClick={template}
          className="px-3 py-2 border border-slate-200 rounded-lg text-sm mb-4 block">
          Download template
        </button>
        <input type="file" accept=".xlsx,.xls,.csv"
          onChange={(e) => e.target.files?.[0] && pick(e.target.files[0])}
          className="text-sm" />
        {fileName && <span className="text-xs text-slate-400 ml-2">{fileName}</span>}
      </div>

      {msg && <div className="mb-4 text-sm px-3 py-2 rounded-lg bg-slate-100 text-slate-700">{msg}</div>}

      {rows.length > 0 && (
        <>
          <div className="flex items-center justify-between mb-3">
            <span className="text-sm text-slate-500">Check the rows below, then import.</span>
            <div className="flex gap-2">
              <button onClick={() => { setRows([]); setMsg(""); setFileName(""); }}
                className="px-3 py-2 border border-slate-200 rounded-lg text-sm">Cancel</button>
              <button onClick={run} disabled={busy}
                className="px-4 py-2 bg-slate-900 text-white rounded-lg text-sm font-semibold disabled:opacity-40">
                {busy ? "Importing…" : "Import"}
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-auto max-h-[60vh]">
            <table className="w-full text-xs min-w-[1100px]">
              <thead className="bg-slate-50 text-slate-500 sticky top-0">
                <tr>
                  {["", "SKU", "Name", "Category", "Price", "Internal code", "Supplier codes",
                    "Store", "Qty", "Cost", "Expiry", "Note"].map((h) => (
                    <th key={h} className="px-3 py-2 text-left font-medium">{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((r, i) => (
                  <tr key={i} className="border-t border-slate-100">
                    <td className="px-3 py-1.5">
                      <span className={"px-2 py-0.5 rounded " + tone[r.status]}>{r.status}</span>
                    </td>
                    <td className="px-3 py-1.5">{r.sku || "-"}</td>
                    <td className="px-3 py-1.5">{r.name || "-"}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.category || "-"}</td>
                    <td className="px-3 py-1.5 text-right">{r.price.toLocaleString()}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.internal_barcode || "auto"}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.supplier_codes || "-"}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.qty > 0 ? r.store : "-"}</td>
                    <td className="px-3 py-1.5 text-right">{r.qty > 0 ? r.qty.toLocaleString() : "-"}</td>
                    <td className="px-3 py-1.5 text-right text-slate-500">{r.qty > 0 ? r.unit_cost.toLocaleString() : "-"}</td>
                    <td className="px-3 py-1.5 text-slate-500">{r.qty > 0 ? r.expiry || "-" : "-"}</td>
                    <td className="px-3 py-1.5 text-slate-400">{r.reason || ""}</td>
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
