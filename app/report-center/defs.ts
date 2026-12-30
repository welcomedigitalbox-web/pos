// Every Report Center report: its data shapes, columns and the DEFS list.
// The page runs them and the global search lists them, both from here.

// ---------- data shapes ----------
export type Line = {
  sale_id: string; sale_ref: string; sale_date: string; store_id: string;
  cashier: string | null; salesman: string | null; customer: string | null;
  payment_method: string | null; channel: string | null;
  sku: string | null; item: string; category: string | null;
  qty: number; unit_price: number; amount: number; cost: number | null; is_foc: boolean;
  extra?: number[];                      // payment reports: foc, discount, tax, cash, other, credit
};
export type Head = {
  sale_id: string; sale_ref: string; sale_date: string; store_id: string;
  cashier: string | null; salesman: string | null; customer: string | null;
  subtotal: number; foc: number; discount: number; tax: number; cash: number; other: number; credit: number;
};
export type Move = {
  doc_ref: string; move_date: string; store_id: string; other_store: string | null; party: string | null; who: string | null;
  sku: string | null; item: string; category: string | null; qty: number; unit_cost: number | null; amount: number | null; note: string | null;
};
export type StockNow = { store_id: string; sku: string | null; item: string; category: string | null; qty: number; avg_cost: number | null; price: number };
export type Batch = { store_id: string; sku: string | null; item: string; category: string | null; received: string; expiry: string | null; qty: number; unit_cost: number | null; supplier: string | null };
export type Rec = {
  sale_id: string; sale_ref: string; store_id: string; sale_date: string;
  customer: string; salesman: string | null; total: number; paid: number; balance: number; days: number; status?: string;
};
export type Prc = {
  effective_on: string; sku: string | null; item: string; category: string | null;
  old_price: number; new_price: number; old_ws: number | null; new_ws: number | null; status: string;
};
export type Mvd = {
  store_id: string; sku: string | null; item: string; category: string | null;
  move_date: string; kind: string; ref: string; qty: number; balance: number;
};
export type Rord = {
  sku: string | null; item: string; category: string | null; last_supplier: string;
  reorder_level: number; total_qty: number; is_low: boolean;
};
export type Req = {
  request_no: string; request_date: string; store_id: string; warehouse: string; requested_by: string;
  sku: string | null; item: string; category: string | null; requested: number; received: number; status: string;
};
export type Hist = {
  store_id: string; sku: string | null; item: string; category: string | null;
  opening: number; purchase: number; sale: number; sale_return: number;
  trf_in: number; trf_out: number; damage: number; adjust: number; online: number; closing: number;
};
export type Pay = {
 sale_ref: string; cashier: string | null; store_id: string; paid_at: string; trans_no: string; method: string; amount: number };
export type Ret = {
  return_no: string; return_date: string; store_id: string; customer: string | null;
  sku: string | null; item: string; category: string | null;
  qty: number; amount: number; cost: number | null; good: boolean;
};

// One printed row. Detail reports have one per sale line; the others sum many.
export type Agg = {
  a: Line; n: number; qty: number; amount: number; cost: number;
  retQty: number; retAmt: number; retCost: number;
  pv?: number[];                         // month (12) or day (31) buckets
  x?: number[];                          // sums of Line.extra
};
export type Col = { label: string; right?: boolean; total?: boolean; cost?: boolean; get: (g: Agg, i: number, grand: Agg) => string | number };
export type Def = {
  id: string; group: string; title: string;
  cost?: boolean; returns?: boolean; top?: boolean;
  pii?: boolean;                         // customer contact details: sale, management, finance, admin only
  where?: (l: Line) => boolean;
  src?: "returns" | "heads" | "payments" | "purchase" | "adjust" | "transfer" | "stock" | "batches" | "history" | "receivable" | "onlinear" | "online" | "pricechg" | "movedetail" | "reorder" | "request" | "customers"; // read something other than the sale lines
  pivot?: { by: "month" | "day" | "store"; val: (l: Line) => number };
  dynCols?: (labels: string[]) => Col[]; // columns that depend on the data (one per store)
  snapshot?: boolean;                    // stock right now, so the dates do not apply
  key?: (l: Line) => string;            // sum lines sharing this key; none = one row per line
  heading?: (l: Line) => string;        // group heading
  totalLabel?: string;                  // BI wording for each group total
  sort?: (x: Agg, y: Agg) => number;
  cols: Col[];
};

export const n0 = (v: number) => Math.round(v).toLocaleString();
export const q2 = (v: number) => Number(v.toFixed(2)).toLocaleString();
export const pct = (v: number) => (Number.isFinite(v) ? v.toFixed(1) + "%" : "");
export const code = (g: Agg) => g.a.sku || "";
export const cat = (l: Line) => l.category || "No category";
export const dmy = (d: string) => d.split("-").reverse().join("-");
export const share = (v: number, t: number) => pct(t ? (v * 100) / t : NaN);

export const C = {
  code: { label: "Code", get: code } as Col,
  desc: { label: "Description", get: (g: Agg) => g.a.item } as Col,
  qty: { label: "Qty", right: true, total: true, get: (g: Agg) => q2(g.qty) } as Col,
  price: { label: "Sale Price", right: true, get: (g: Agg) => n0(g.qty ? g.amount / g.qty : 0) } as Col,
  amount: { label: "Amount", right: true, total: true, get: (g: Agg) => n0(g.amount) } as Col,
  type: { label: "Type", right: true, get: (g: Agg, _i: number, t: Agg) => share(g.amount, t.amount) } as Col,
};
// The BI sales layout: Qty, Sale Price, Amount, Type (share of the total).
// Qty is already in the smallest stock unit, which is what BI calls SQty.
export const biSale: Col[] = [C.code, C.desc, C.qty, C.price, C.amount, C.type];
export const sale = (g: Agg) => g.amount - g.retAmt;
export const costOf = (g: Agg) => g.cost - g.retCost;
export const gpCols = (first: Col[]): Col[] => [
  ...first,
  { label: "Qty", right: true, total: true, get: (g) => q2(g.qty - g.retQty) },
  { label: "Sale Amount", right: true, total: true, get: (g) => n0(sale(g)) },
  { label: "Cost Amount", right: true, total: true, get: (g) => n0(costOf(g)) },
  { label: "Profit", right: true, total: true, get: (g) => n0(sale(g) - costOf(g)) },
  { label: "Margin", right: true, total: true, get: (g) => pct(sale(g) ? ((sale(g) - costOf(g)) * 100) / sale(g) : NaN) },
  { label: "%", right: true, get: (g, _i, t) => { const tp = sale(t) - costOf(t); return pct(tp ? ((sale(g) - costOf(g)) * 100) / tp : NaN); } },
];

export const xv = (k: number) => (g: Agg) => n0(g.x?.[k] || 0);
export const xcol = (label: string, k: number): Col => ({ label, right: true, total: true, get: xv(k) });
export const FOC = xcol("FOC", 0), DISC = xcol("Discount", 1), TAX = xcol("Tax", 2), CASH = xcol("Cash", 3), OTHER = xcol("Other Pay", 4), CREDIT = xcol("Credit", 5);
export const TOTAL: Col = { label: "Total Amount", right: true, total: true, get: (g) => n0(g.amount) };
export const PAID: Col = { label: "Paid Amount", right: true, total: true, get: (g) => n0((g.x?.[3] || 0) + (g.x?.[4] || 0)) };
export const dayDiff = (a: string, b: string) => Math.round((new Date(a).getTime() - new Date(b).getTime()) / 86400000);
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Yangon" });
export const sx = (k: number) => (g: Agg) => g.x?.[k] || 0;                 // 0 = stock at cost, 1 = stock at sale price
export const costPrice: Col = { label: "Pur Price", right: true, cost: true, get: (g) => n0(g.qty ? sx(0)(g) / g.qty : 0) };
export const costAmt: Col = { label: "Pur Amount", right: true, total: true, cost: true, get: (g) => n0(sx(0)(g)) };
export const salePrice: Col = { label: "Sale Price", right: true, get: (g) => n0(g.qty ? sx(1)(g) / g.qty : 0) };
export const saleAmt: Col = { label: "Amount", right: true, total: true, get: (g) => n0(sx(1)(g)) };
export const balance: Col = { label: "Balance", right: true, total: true, get: (g) => q2(g.qty) };
export const MOVE_KINDS = ["purchase", "adjust", "transfer"];
export const purPrice: Col = { label: "Pur Price", right: true, get: (g) => n0(g.qty ? g.amount / g.qty : 0) };
export const sign = (l: Line) => (l.qty < 0 ? "Decrease" : "Increase");
export const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
export const pvCols = (labels: string[], fmt: (v: number) => string): Col[] => [
  ...labels.map((m, i) => ({ label: m, right: true, total: true, get: (g: Agg) => { const v = g.pv?.[i] || 0; return v ? fmt(v) : ""; } }) as Col),
  { label: "Total", right: true, total: true, get: (g: Agg) => fmt((g.pv || []).reduce((a, b) => a + b, 0)) } as Col,
];
export const DAYS = Array.from({ length: 31 }, (_, i) => String(i + 1));
export const qtyOf = (l: Line) => l.qty;
export const profitOf = (l: Line) => l.amount - (l.cost || 0);
export const arCol = (label: string, k: number): Col => ({ label, right: true, total: true, get: (g) => n0(g.x?.[k] || 0) });
export const AR_TOTAL = arCol("Invoice Total", 0), AR_PAID = arCol("Paid", 1), AR_BAL = arCol("Outstanding", 2);
export const prcCol = (label: string, k: number): Col => ({ label, right: true, get: (g) => n0(g.x?.[k] || 0) });
export const PRC_COLS: Col[] = [
  { label: "Date", get: (g) => dmy(g.a.sale_date) }, C.code, C.desc,
  prcCol("Old Price", 0), prcCol("New Price", 1),
  { label: "Change %", right: true, get: (g) => { const o = g.x?.[0] || 0; return o ? pct(((g.x?.[1] || 0) - o) * 100 / o) : ""; } },
  prcCol("Old Wholesale", 2), prcCol("New Wholesale", 3),
  { label: "Status", get: (g) => g.a.channel || "" },
];
export const qx = (label: string, k: number, total = true): Col => ({ label, right: true, total, get: (g) => q2(g.x?.[k] || 0) });
export const MOVE_COLS: Col[] = [
  { label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Type", get: (g) => g.a.channel || "" },
  { label: "Reference", get: (g) => g.a.sale_ref }, qx("In", 1), qx("Out", 2), qx("Balance", 0, false),
];
export const REORDER_COLS: Col[] = [C.code, C.desc, { label: "Last Supplier", get: (g) => g.a.customer || "" },
  qx("Reorder Level", 0, false), qx("Stock", 1), qx("To Order", 2)];
export const rq = (label: string, k: number): Col => ({ label, right: true, total: true, get: (g) => q2(g.x?.[k] || 0) });
export const REQ_NUMS: Col[] = [rq("Requested", 0), rq("Received", 1), rq("Short", 2)];
export const hq = (label: string, k: number): Col => ({ label, right: true, total: true, get: (g) => q2(g.x?.[k] || 0) });
export const HIST_COLS: Col[] = [
  hq("Opening", 0), hq("Purchase", 1), hq("Sale", 2), hq("Return", 3), hq("Transfer In", 4),
  hq("Transfer Out", 5), hq("Damage", 6), hq("Adjust", 7), hq("Online", 8),
  { label: "Closing", right: true, total: true, get: (g) => q2(g.qty) },
];

export const DEFS: Def[] = [
  { id: "sales-code", group: "Sales", title: "Sales (By Code)", key: (l) => l.sku || l.item, heading: cat,
    cols: biSale },
  { id: "sales-detail", group: "Sales", title: "Sales (By Detail)", heading: cat,
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, C.code, C.desc, C.qty, C.price, C.amount,
      { label: "Type", get: (g) => (g.a.is_foc ? "FOC" : "") }] },
  { id: "sales-invoice", group: "Sales", title: "Sales (By Each Invoice)",
    totalLabel: "Invoice Total",
    heading: (l) => `${l.sale_ref}  |  ${dmy(l.sale_date)}  |  ${l.customer || ""}  |  ${l.payment_method || ""}  |  ${l.salesman || ""}`,
    cols: [C.code, C.desc, C.qty, C.price, C.amount] },
  { id: "sales-customer", group: "Sales", title: "Sales (By Customer)", key: (l) => (l.customer || "") + "|" + (l.sku || l.item),
    totalLabel: "Customer Total", heading: (l) => l.customer || "Walk-in customer", cols: biSale },
  { id: "sales-salesman", group: "Sales", title: "Sales (By Salesman)", key: (l) => (l.salesman || "") + "|" + (l.sku || l.item),
    totalLabel: "Salesman Total", heading: (l) => l.salesman || "No salesman", cols: biSale },
  { id: "sales-foc", group: "Sales", title: "Sale By FOC", where: (l) => l.is_foc, key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, C.qty, { ...C.amount, label: "FOC Amount" }] },
  { id: "sales-net", group: "Sales", title: "Sales By Net", returns: true, key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc,
      { label: "Sales Qty", right: true, total: true, get: (g) => q2(g.qty) },
      { label: "Return Qty", right: true, total: true, get: (g) => q2(g.retQty) },
      { label: "NetQty", right: true, total: true, get: (g) => q2(g.qty - g.retQty) },
      { label: "Amount", right: true, total: true, get: (g) => n0(sale(g)) }] },
  { id: "sales-summary", group: "Sales", title: "Sale Summary (By Category)", key: cat,
    sort: (x, y) => y.amount - x.amount,
    cols: [{ label: "Group", get: (g) => cat(g.a) }, C.qty, C.amount,
      { label: "% of total", right: true, get: (g, _i, t) => share(g.amount, t.amount) }] },
  { id: "sales-daily", group: "Sales", title: "Sale Amount By Date and Location", key: (l) => l.sale_date + "|" + l.store_id,
    sort: (x, y) => (x.a.sale_date + x.a.store_id).localeCompare(y.a.sale_date + y.a.store_id),
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Location", get: (g) => g.a.store_id },
      { label: "Invoices", right: true, total: true, get: (g) => g.n }, C.qty, C.amount] },
  { id: "top-code", group: "Sales", title: "Top Sales By Code", top: true, key: (l) => l.sku || l.item,
    sort: (x, y) => y.amount - x.amount,
    cols: [{ label: "No", get: (_g, i) => i + 1 }, C.code, C.desc, C.qty, C.price, C.amount] },
  { id: "top-category", group: "Sales", title: "Top Sales By Category", top: true, key: cat,
    sort: (x, y) => y.amount - x.amount,
    cols: [{ label: "No", get: (_g, i) => i + 1 }, { label: "Category", get: (g) => cat(g.a) }, C.qty, C.amount] },
  { id: "top-customer", group: "Sales", title: "Top Sales By Customer", top: true, key: (l) => l.customer || "",
    sort: (x, y) => y.amount - x.amount,
    cols: [{ label: "No", get: (_g, i) => i + 1 }, { label: "Customer", get: (g) => g.a.customer || "" }, C.amount] },
  { id: "gp-class", group: "Gross Profit", title: "Gross Profit(Class)", cost: true, returns: true, key: cat,
    cols: gpCols([{ label: "Class", get: (g) => cat(g.a) }]) },
  { id: "gp-code", group: "Gross Profit", title: "Gross Profit (By Code)", cost: true, returns: true, key: (l) => l.sku || l.item, heading: cat,
    cols: gpCols([C.code, C.desc]) },
  { id: "gp-top", group: "Gross Profit", title: "Top Gross Profit", cost: true, returns: true, top: true, key: (l) => l.sku || l.item,
    sort: (x, y) => sale(y) - costOf(y) - (sale(x) - costOf(x)),
    cols: gpCols([C.code, C.desc]) },
  { id: "gp-customer", group: "Gross Profit", title: "Gross Profit (By Customer)", cost: true, returns: true, key: (l) => l.customer || "",
    cols: gpCols([{ label: "Customer", get: (g) => g.a.customer || "" }]) },
  { id: "gp-monthly", group: "Gross Profit", title: "Gross Profit Monthly", cost: true, key: (l) => l.sku || l.item, heading: cat,
    pivot: { by: "month", val: profitOf }, cols: [C.code, { ...C.desc, label: "Name" }, ...pvCols(MONTHS, n0)] },
  { id: "sale-monthly-qty", group: "Sales", title: "Sale Monthly Qty", key: cat, pivot: { by: "month", val: qtyOf },
    cols: [{ label: "Class", get: (g) => cat(g.a) }, ...pvCols(MONTHS, q2)] },
  { id: "sale-monthly-qty-loc", group: "Sales", title: "Sale Monthly Qty (With Location)", key: (l) => cat(l) + "|" + l.store_id,
    pivot: { by: "month", val: qtyOf },
    sort: (x, y) => (cat(x.a) + x.a.store_id).localeCompare(cat(y.a) + y.a.store_id),
    cols: [{ label: "Class", get: (g) => cat(g.a) }, { label: "Location", get: (g) => g.a.store_id }, ...pvCols(MONTHS, q2)] },
  { id: "sale-daily-qty", group: "Sales", title: "Sale Daily Qty", key: cat, pivot: { by: "day", val: qtyOf },
    cols: [{ label: "Class", get: (g) => cat(g.a) }, ...pvCols(DAYS, q2)] },
  { id: "bottom-code", group: "Sales", title: "Bottom Sales", top: true, key: (l) => l.sku || l.item,
    sort: (x, y) => x.amount - y.amount,
    cols: [{ label: "No", get: (_g, i) => i + 1 }, C.code, C.desc, C.qty, C.price, C.amount] },
  { id: "least-item", group: "Sales", title: "Least Sale Item Report (By Each Item)", top: true, key: (l) => l.sku || l.item,
    sort: (x, y) => x.qty - y.qty,
    cols: [{ label: "No", get: (_g, i) => i + 1 }, C.code, C.desc, C.qty, C.amount] },
  { id: "amt-salesman", group: "Sales", title: "Salesmen With Amount Only", src: "heads", key: (l) => l.salesman || "",
    cols: [{ label: "Salesmen", get: (g) => g.a.salesman || "No salesman" }, TOTAL, FOC, DISC, TAX, PAID, CASH, OTHER, CREDIT] },
  { id: "amt-date", group: "Sales", title: "Amount Only In Sale", src: "heads", key: (l) => l.sale_date + "|" + l.store_id,
    sort: (x, y) => (x.a.sale_date + x.a.store_id).localeCompare(y.a.sale_date + y.a.store_id),
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Location", get: (g) => g.a.store_id }, TOTAL, FOC, DISC, TAX, PAID, CASH, OTHER, CREDIT] },
  { id: "amt-customer", group: "Sales", title: "Sale By Customer (Amount Only)", src: "heads",
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Docid", get: (g) => g.a.sale_ref }, { label: "Customer", get: (g) => g.a.customer || "" },
      TOTAL, FOC, DISC, TAX, CASH, OTHER, CREDIT] },
  { id: "pay-trans", group: "Sales", title: "Payment Transaction", src: "payments",
    cols: [{ label: "Invoice No", get: (g) => g.a.sale_ref }, { label: "User", get: (g) => g.a.cashier || "" }, { label: "Location", get: (g) => g.a.store_id },
      { label: "Transaction Time", get: (g) => g.a.payment_method || "" }, { label: "Transaction No", get: (g) => g.a.item },
      { label: "Method", get: (g) => g.a.channel || "" }, { ...C.amount, label: "Amount" }] },
  { id: "pur-code", group: "Purchase", title: "Purchase (By Code)", src: "purchase", cost: true, key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, C.qty, purPrice, C.amount] },
  { id: "pur-detail", group: "Purchase", title: "Purchase (By Detail)", src: "purchase", cost: true, heading: cat,
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Doc", get: (g) => g.a.sale_ref }, C.code, C.desc, C.qty, purPrice, C.amount] },
  { id: "pur-supplier", group: "Purchase", title: "Purchase (By Supplier)", src: "purchase", cost: true, key: (l) => (l.customer || "") + "|" + (l.sku || l.item),
    totalLabel: "Supplier Total", heading: (l) => l.customer || "No supplier", cols: [C.code, C.desc, C.qty, purPrice, C.amount] },
  { id: "pur-invoice", group: "Purchase", title: "Purchase (By Each Invoice)", src: "purchase", cost: true, totalLabel: "Invoice Total",
    heading: (l) => `${l.sale_ref}  |  ${dmy(l.sale_date)}  |  ${l.customer || "No supplier"}`, cols: [C.code, C.desc, C.qty, purPrice, C.amount] },
  { id: "pur-amount", group: "Purchase", title: "Purchase Amount Only", src: "purchase", cost: true, key: (l) => l.sale_date + "|" + (l.customer || ""),
    sort: (x, y) => (x.a.sale_date + (x.a.customer || "")).localeCompare(y.a.sale_date + (y.a.customer || "")),
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Supplier", get: (g) => g.a.customer || "" }, C.qty, C.amount] },
  { id: "pur-top-supplier", group: "Purchase", title: "Top Purchase By Supplier", src: "purchase", cost: true, top: true, key: (l) => l.customer || "",
    sort: (x, y) => y.amount - x.amount,
    cols: [{ label: "No", get: (_g, i) => i + 1 }, { label: "Supplier", get: (g) => g.a.customer || "No supplier" }, C.amount] },
  { id: "adj-code", group: "Adjustment", title: "Adjust (By Code)", src: "adjust", cost: true, key: (l) => sign(l) + "|" + (l.sku || l.item), heading: sign,
    cols: [C.code, C.desc, C.qty, purPrice, C.amount] },
  { id: "adj-invoice", group: "Adjustment", title: "Adjustment (By Each Invoice)", src: "adjust", cost: true, totalLabel: "Adjustment Total",
    heading: (l) => `${l.sale_ref}  |  ${dmy(l.sale_date)}  |  ${l.store_id}  |  ${l.channel || ""}`, cols: [C.code, C.desc, C.qty, purPrice, C.amount] },
  { id: "trf-code", group: "Transfer", title: "Transfer (By Code)", src: "transfer", key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, C.qty] },
  { id: "trf-detail", group: "Transfer", title: "Transfer (By Detail)", src: "transfer", heading: cat,
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Doc", get: (g) => g.a.sale_ref }, { label: "From", get: (g) => g.a.store_id },
      { label: "To", get: (g) => g.a.payment_method || "" }, C.code, C.desc, C.qty] },
  { id: "trf-invoice", group: "Transfer", title: "Transfer (By Each Invoice)", src: "transfer", totalLabel: "Transfer Total",
    heading: (l) => `${l.sale_ref}  |  ${dmy(l.sale_date)}  |  ${l.store_id} to ${l.payment_method || ""}`, cols: [C.code, C.desc, C.qty] },
  { id: "stk-code", group: "Stock Status", title: "Stock Status (By Code)", src: "stock", snapshot: true, key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, balance, costPrice, costAmt, salePrice, saleAmt] },
  { id: "stk-category", group: "Stock Status", title: "Stock Status (By Category)", src: "stock", snapshot: true, key: cat,
    sort: (x, y) => (y.x?.[1] || 0) - (x.x?.[1] || 0),
    cols: [{ label: "Category", get: (g) => cat(g.a) }, balance, costAmt, saleAmt] },
  { id: "stk-location", group: "Stock Status", title: "Stock Status By Each Location", src: "stock", snapshot: true, key: (l) => l.sku || l.item, heading: cat,
    pivot: { by: "store", val: qtyOf }, cols: [], dynCols: (labels) => [C.code, C.desc, ...pvCols(labels, q2)] },
  { id: "stk-age", group: "Stock Status", title: "Stock Age", src: "batches", snapshot: true, heading: cat,
    key: (l) => [l.store_id, l.sku || l.item, l.sale_date, l.unit_price].join("|"),
    cols: [C.code, C.desc, { label: "Location", get: (g) => g.a.store_id }, { label: "PurDate", get: (g) => dmy(g.a.sale_date) },
      { label: "Days", right: true, get: (g) => dayDiff(today(), g.a.sale_date) },
      balance, { label: "Pur Price", right: true, cost: true, get: (g) => n0(g.a.unit_price) },
      { label: "Amount", right: true, total: true, cost: true, get: (g) => n0(g.amount) }] },
  { id: "stk-expiry", group: "Stock Status", title: "Stock Status (By Exp Date)", src: "batches", snapshot: true, where: (l) => !!l.payment_method,
    key: (l) => [l.store_id, l.sku || l.item, l.payment_method, l.unit_price].join("|"),
    sort: (x, y) => (x.a.payment_method || "").localeCompare(y.a.payment_method || ""),
    cols: [C.code, C.desc, { label: "Location", get: (g) => g.a.store_id }, { label: "Dueday", right: true, get: (g) => dayDiff(g.a.payment_method || today(), today()) },
      { label: "ExpireDate", get: (g) => dmy(g.a.payment_method || "") }, balance,
      { label: "Pur Price", right: true, cost: true, get: (g) => n0(g.a.unit_price) },
      { label: "Amount", right: true, total: true, cost: true, get: (g) => n0(g.amount) }] },
  { id: "ar-summary", group: "Customer Outstanding", title: "Customer Outstanding (Summary)", src: "receivable", snapshot: true, key: (l) => l.customer || "",
    sort: (x, y) => (y.x?.[2] || 0) - (x.x?.[2] || 0),
    cols: [{ label: "Customer", get: (g) => g.a.customer || "" }, { label: "Invoices", right: true, total: true, get: (g) => g.n }, AR_TOTAL, AR_PAID, AR_BAL] },
  { id: "ar-detail", group: "Customer Outstanding", title: "Customer Outstanding (By Invoice)", src: "receivable", snapshot: true,
    heading: (l) => l.customer || "", totalLabel: "Customer Total",
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Invoice", get: (g) => g.a.sale_ref }, { label: "Location", get: (g) => g.a.store_id },
      { label: "Days", right: true, get: (g) => g.a.channel || "" }, AR_TOTAL, AR_PAID, AR_BAL] },
  { id: "ar-top", group: "Customer Outstanding", title: "Top Customer Outstanding", src: "receivable", snapshot: true, top: true, key: (l) => l.customer || "",
    sort: (x, y) => (y.x?.[2] || 0) - (x.x?.[2] || 0),
    cols: [{ label: "Customer", get: (g) => g.a.customer || "" }, { label: "Invoices", right: true, total: true, get: (g) => g.n }, AR_BAL,
      { label: "%", right: true, get: (g, _i, t) => share(g.x?.[2] || 0, t.x?.[2] || 0) }] },
  { id: "ar-aging", group: "Customer Outstanding", title: "Customer Outstanding Aging", src: "receivable", snapshot: true, key: (l) => l.customer || "",
    sort: (x, y) => (y.x?.[2] || 0) - (x.x?.[2] || 0),
    cols: [{ label: "Customer", get: (g) => g.a.customer || "" }, arCol("0-30 days", 3), arCol("31-60 days", 4), arCol("61-90 days", 5), arCol("Over 90", 6), AR_BAL] },
  { id: "oar-summary", group: "Online Outstanding", title: "Online Outstanding (By Customer)", src: "onlinear", snapshot: true, key: (l) => l.customer || "",
    sort: (x, y) => (y.x?.[2] || 0) - (x.x?.[2] || 0),
    cols: [{ label: "Customer", get: (g) => g.a.customer || "" }, { label: "Orders", right: true, total: true, get: (g) => g.n }, AR_TOTAL, AR_PAID, AR_BAL] },
  { id: "oar-detail", group: "Online Outstanding", title: "Online Outstanding (By Order)", src: "onlinear", snapshot: true,
    heading: (l) => l.customer || "", totalLabel: "Customer Total",
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Order", get: (g) => g.a.sale_ref }, { label: "Status", get: (g) => g.a.payment_method || "" },
      { label: "Days", right: true, get: (g) => g.a.channel || "" }, AR_TOTAL, AR_PAID, AR_BAL] },
  { id: "oar-status", group: "Online Outstanding", title: "Online Outstanding (By Status)", src: "onlinear", snapshot: true, key: (l) => l.payment_method || "",
    cols: [{ label: "Status", get: (g) => g.a.payment_method || "" }, { label: "Orders", right: true, total: true, get: (g) => g.n }, AR_TOTAL, AR_PAID, AR_BAL] },
  { id: "oar-salesman", group: "Online Outstanding", title: "Online Outstanding (By Salesman)", src: "onlinear", snapshot: true, key: (l) => l.salesman || "",
    sort: (x, y) => (y.x?.[2] || 0) - (x.x?.[2] || 0),
    cols: [{ label: "Salesman", get: (g) => g.a.salesman || "" }, { label: "Orders", right: true, total: true, get: (g) => g.n }, AR_TOTAL, AR_PAID, AR_BAL] },
  { id: "oar-aging", group: "Online Outstanding", title: "Online Outstanding Aging", src: "onlinear", snapshot: true, key: (l) => l.customer || "",
    sort: (x, y) => (y.x?.[2] || 0) - (x.x?.[2] || 0),
    cols: [{ label: "Customer", get: (g) => g.a.customer || "" }, arCol("0-30 days", 3), arCol("31-60 days", 4), arCol("61-90 days", 5), arCol("Over 90", 6), AR_BAL] },
  { id: "prc-detail", group: "Price Change", title: "Price Change (By Detail)", src: "pricechg", heading: cat, cols: PRC_COLS },
  { id: "prc-pending", group: "Price Change", title: "Price Change (Pending Only)", src: "pricechg", where: (l) => l.channel === "Pending", heading: cat, cols: PRC_COLS },
  { id: "hist-moves", group: "Stock History", title: "Stock Movement Detail", src: "movedetail",
    heading: (l) => (l.sku || "") + "  |  " + l.item + "  |  " + l.store_id, totalLabel: "Item Total", cols: MOVE_COLS },
  { id: "reorder-low", group: "Stock Status", title: "Reorder Level (Low Stock)", src: "reorder", snapshot: true, where: (l) => l.channel === "Low", heading: cat, cols: REORDER_COLS },
  { id: "reorder-all", group: "Stock Status", title: "Reorder Level (All Items)", src: "reorder", snapshot: true, heading: cat, cols: REORDER_COLS },
  { id: "req-code", group: "Transfer Request", title: "Transfer Request (By Code)", src: "request", key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, ...REQ_NUMS] },
  { id: "req-detail", group: "Transfer Request", title: "Transfer Request (By Detail)", src: "request", heading: cat,
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Request", get: (g) => g.a.sale_ref }, { label: "From Store", get: (g) => g.a.store_id },
      { label: "Warehouse", get: (g) => g.a.payment_method || "" }, C.code, C.desc, ...REQ_NUMS, { label: "Status", get: (g) => g.a.channel || "" }] },
  { id: "req-invoice", group: "Transfer Request", title: "Transfer Request (By Each Request)", src: "request", totalLabel: "Request Total",
    heading: (l) => l.sale_ref + "  |  " + dmy(l.sale_date) + "  |  " + l.store_id + " > " + (l.payment_method || "") + "  |  " + (l.channel || ""),
    cols: [C.code, C.desc, ...REQ_NUMS] },
  { id: "req-store", group: "Transfer Request", title: "Transfer Request (By Store)", src: "request", key: (l) => l.store_id,
    cols: [{ label: "Store", get: (g) => g.a.store_id }, { label: "Lines", right: true, total: true, get: (g) => g.n }, ...REQ_NUMS] },
  { id: "req-status", group: "Transfer Request", title: "Transfer Request (By Status)", src: "request", key: (l) => l.channel || "",
    cols: [{ label: "Status", get: (g) => g.a.channel || "" }, { label: "Lines", right: true, total: true, get: (g) => g.n }, ...REQ_NUMS] },
  { id: "req-open", group: "Transfer Request", title: "Transfer Request (Not Yet Received)", src: "request",
    where: (l) => ["awaiting_approval", "pending", "approved", "sent"].includes(l.channel || ""), heading: cat,
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, { label: "Request", get: (g) => g.a.sale_ref }, { label: "From Store", get: (g) => g.a.store_id },
      C.code, C.desc, rq("Requested", 0), { label: "Status", get: (g) => g.a.channel || "" }] },
  { id: "hist-code", group: "Stock History", title: "Stock History (By Code)", src: "history", key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, ...HIST_COLS] },
  { id: "hist-category", group: "Stock History", title: "Stock History (By Category)", src: "history", key: cat,
    cols: [{ label: "Category", get: (g) => cat(g.a) }, ...HIST_COLS] },
  { id: "rin-code", group: "Return In", title: "ReturnIn (By Code)", src: "returns", key: (l) => l.sku || l.item, heading: cat,
    cols: [C.code, C.desc, C.qty, C.price, C.amount] },
  { id: "rin-customer", group: "Return In", title: "ReturnIn (By Customer)", src: "returns", key: (l) => (l.customer || "") + "|" + (l.sku || l.item),
    totalLabel: "Customer Total", heading: (l) => l.customer || "Walk-in customer", cols: [C.code, C.desc, C.qty, C.price, C.amount] },
  { id: "rin-detail", group: "Return In", title: "ReturnIn (By Detail)", src: "returns", heading: cat,
    cols: [{ label: "Date", get: (g) => dmy(g.a.sale_date) }, C.code, C.desc, C.qty, C.price, C.amount,
      { label: "Type", get: (g) => g.a.channel || "" }] },
  { id: "rin-invoice", group: "Return In", title: "ReturnIn (By Each Invoice)", src: "returns", totalLabel: "Return Total",
    heading: (l) => `${l.sale_ref}  |  ${dmy(l.sale_date)}  |  ${l.customer || ""}`,
    cols: [C.code, C.desc, C.qty, C.price, C.amount] },
];

export type Cust = {
  customer_id: string; name: string; phone: string | null; address: string | null; tier: string | null; store_id: string;
  stickers_left: number; points_left: number; store_credit: number; orders: number; amount: number; last_sale: string | null;
};
// One printed row per customer. Line fields carry the text: customer = name, cashier = phone,
// salesman = address, payment_method = tier, channel = store; qty = orders, amount = spent;
// extra = stickers left, points left, store credit.
const custName: Col = { label: "Name", get: (g) => g.a.customer || "" };
const custPhone: Col = { label: "Phone", get: (g) => g.a.cashier || "" };
const custAddr: Col = { label: "Address", get: (g) => g.a.salesman || "" };
const custTier: Col = { label: "Tier", get: (g) => g.a.payment_method || "" };
const custStore: Col = { label: "Store", get: (g) => g.a.channel || "" };
DEFS.push(
  { id: "cust-list", group: "Customer", title: "Customer List", src: "customers", pii: true, snapshot: true,
    sort: (x, y) => (x.a.customer || "").localeCompare(y.a.customer || ""),
    cols: [custName, custPhone, custAddr, custTier, custStore,
      { label: "Stickers", right: true, get: (g) => q2(g.x?.[0] || 0) },
      { label: "Points", right: true, get: (g) => q2(g.x?.[1] || 0) },
      { label: "Store Credit", right: true, total: true, get: (g) => n0(g.x?.[2] || 0) }] },
  { id: "cust-sales", group: "Customer", title: "Customer Sales (By Customer)", src: "customers", pii: true,
    where: (l) => l.qty > 0, sort: (x, y) => y.amount - x.amount,
    cols: [custName, custPhone, custTier, custStore,
      { label: "Orders", right: true, total: true, get: (g) => g.qty },
      { label: "Amount", right: true, total: true, get: (g) => n0(g.amount) },
      { label: "Last Purchase", get: (g) => (g.a.sale_date ? dmy(g.a.sale_date) : "") }] },
  { id: "cust-inactive", group: "Customer", title: "Customers Who Did Not Buy", src: "customers", pii: true,
    where: (l) => l.qty === 0,
    sort: (x, y) => (x.a.customer || "").localeCompare(y.a.customer || ""),
    cols: [custName, custPhone, custAddr, custTier, custStore,
      { label: "Points", right: true, get: (g) => q2(g.x?.[1] || 0) }] },
);

// Online orders reuse the sale-line reports: same columns, a different source.
DEFS.push(...DEFS.filter((d) => d.group === "Sales" && !d.src && !d.returns && !d.cost)
  .map((d): Def => ({ ...d, id: "on-" + d.id, group: "Online Sales", title: "Online " + d.title, src: "online" })));

