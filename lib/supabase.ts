import { createClient } from "@supabase/supabase-js";
import { cookieStorage } from "./cookie-storage";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!;

export const supabase = createClient(supabaseUrl, supabaseAnonKey, {
  auth: {
    storage: cookieStorage,
    storageKey: "ebh",
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
  },
});

export type Product = {
  allow_discount?: boolean | null;
  allow_promotion?: boolean | null;
  min_price?: number | null;
  wholesale_price?: number | null;
  id: string;
  name: string;
  sku: string | null;
  price: number;
  store_id: string;
  category_id: string | null;
  variation_theme: string | null;
  is_active: boolean;
  is_consignment: boolean;
  requires_expiry: boolean;
  created_at: string;
  updated_at: string;
};

export type Customer = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  date_of_birth: string | null;
  delivery_address: string | null;
  facebook: string | null;
  tiktok: string | null;
  loyalty_tier_id: string | null;
  store_id: string;
  created_at: string;
};

export type Sale = {
  id: string;
  sale_ref: string | null;
  store_id: string;
  cashier: string | null;
  total: number;
  payment_method: "cash" | "card" | "bank_transfer" | "cod";
  subtotal: number;
  discount_type: "percent" | "flat";
  discount_value: number;
  discount_amount: number;
  vat_percent: number;
  vat_amount: number;
  amount_received: number;
  change_amount: number;
  advance_payment: number;
  balance_due: number;
  note: string | null;
  customer_id: string | null;
  customer_name: string | null;
  cashier_email: string | null;
  created_at: string;
};

export type SaleItem = {
  id: string;
  sale_id: string;
  product_id: string;
  product_name: string;
  qty: number;
  unit_price: number;
  line_total: number;
};

export type StockBatch = {
  id: string;
  product_id: string;
  store_id: string;
  supplier: string | null;
  qty: number;
  unit_cost: number;
  total_cost: number;
  new_avg_cost: number;
  expiry_date: string | null;
  remaining_qty: number;
  created_at: string;
};

export type PaymentMethodRow = {
  id: string;
  store_id: string;
  name: string;
  code: string;
  is_cash: boolean;
  is_cod: boolean;
  is_active: boolean;
  sort_order: number;
};

export type StoreSettings = {
  store_id: string;
  business_name: string | null;
  phone: string | null;
  address: string | null;
  receipt_footer: string | null;
  logo_text: string | null;
  require_discount_approval: boolean | null;
};

export type StoreRow = {
  id: string;
  name: string;
  is_warehouse: boolean;
  is_active: boolean;
  region: string | null;
  supply_warehouse_id: string | null;
  allow_credit_sale: boolean | null;
  allow_cod: boolean | null;
  allow_negative_stock?: boolean | null;
  created_at: string;
};

export const CENTRAL_WAREHOUSE_ID = "CENTRAL-WH";

export type LoyaltyTier = {
  id: string;
  store_id: string;
  name: string;
  discount_percent: number;
  sort_order: number;
  created_at: string;
};

export type StoreInventory = {
  id: string;
  store_id: string;
  product_id: string;
  variant_id: string | null;
  stock_qty: number;
  avg_cost: number;
  previous_avg_cost: number;
  last_purchase_cost: number;
  updated_at: string;
};

// ============================================================
// SellableItem — the flattened unit that is actually stocked and sold.
// For a product with NO variants  -> one item, variant_id = null
// For a product WITH variants     -> one item per child variant (the parent
//                                    itself is never sellable, like Amazon)
// Every page (POS, Stock-In, Damage, Warehouse...) works off this uniform
// list so it never has to branch on "does this product have variants?".
// ============================================================
export type SellableItem = {
  key: string; // unique per (product, variant) — safe for React keys and Maps
  product_id: string;
  variant_id: string | null;
  product_name: string;
  variant_name: string | null;
  display_name: string; // "Baby Diaper (L)" or just "Baby Powder"
  sku: string | null;
  price: number;
  category_id: string | null;
  is_active: boolean;
  requires_expiry: boolean;
  stock_qty: number;
  avg_cost: number;
  previous_avg_cost: number;
  last_purchase_cost: number;
  // What is on the shelf is not all the shop's. Consigned goods belong to the
  // supplier until they sell, so stock_qty is what is here and owned_qty is
  // what the business actually owns and can count as its own.
  consigned_qty: number;
  owned_qty: number;
  is_consignment: boolean;
  // Every code this thing answers to: our article number, the supplier's
  // barcode, a carton barcode. Typing any of them should find it.
  codes?: string | null;
};

// Every code a product answers to, by product. A supplier's code is kept as
// a barcode of kind 'supplier', so the screens that work off the plain
// product list - price schedules, promotions - can still be searched by the
// number printed on the carton.
export async function fetchSupplierCodeMap(): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("product_barcodes")
      .select("product_id,barcode")
      .eq("is_active", true)
      .range(from, from + 999);
    const page = (data as { product_id: string; barcode: string }[]) || [];
    for (const b of page) {
      out[b.product_id] = out[b.product_id]
        ? `${out[b.product_id]} ${b.barcode}`
        : b.barcode;
    }
    if (error || page.length < 1000) break;
  }
  return out;
}

export function inventoryKey(productId: string, variantId: string | null) {
  return `${productId}:${variantId || "base"}`;
}

// Supabase returns at most a thousand rows per request. A catalogue or an
// inventory larger than that came back quietly short, which at the till looks
// exactly like a product that is out of stock — so anything that can outgrow
// a thousand rows is read a page at a time.
async function allRows<T>(
  build: (from: number, to: number) => PromiseLike<{ data: T[] | null; error: { message: string } | null }>
): Promise<T[]> {
  const page = 1000;
  const out: T[] = [];
  for (let from = 0; ; from += page) {
    const { data, error } = await build(from, from + page - 1);
    // A failure on page two used to return page one as if it were the whole
    // catalogue — a short list that looks complete is worse than no list.
    if (error) throw new Error(error.message);
    const rows = data || [];
    out.push(...rows);
    if (rows.length < page) return out;
  }
}

// The whole catalogue, however big it gets.
//
// A REST reply stops at 1,000 rows whatever range or limit is asked for, so a
// plain select of 2,800 products quietly returns the first thousand and the
// rest look as if they do not exist - which is why a search for a product
// whose name starts late in the alphabet found nothing.
export async function fetchAllProducts<T = Record<string, unknown>>(
  columns = "*",
  activeOnly = false
): Promise<T[]> {
  const out: T[] = [];
  for (let from = 0; ; from += 1000) {
    let q = supabase.from("products").select(columns).order("name").order("id");
    if (activeOnly) q = q.eq("is_active", true);
    const { data, error } = await q.range(from, from + 999);
    const page = ((data as unknown) as T[]) || [];
    out.push(...page);
    if (error || page.length < 1000) break;
  }
  return out;
}

export async function fetchSellableItems(storeId: string, includeInactive = false): Promise<SellableItem[]> {
  // One answer, one pass. Paging an RPC made the database redo the whole
  // join for every page.
  const { data, error } = await supabase.rpc("sellable_items_json", {
    p_store: storeId, p_include_inactive: includeInactive,
  });
  if (error) return [];
  return (data as SellableItem[]) || [];
}

// A wholesale account sells at the wholesale price where a product has one.
// The database applies the same rule at checkout; this only makes the screen
// show what the till will charge. Items with variants keep their own price.
export async function applyWholesalePrices(
  items: SellableItem[]
): Promise<{ items: SellableItem[]; ids: Set<string> }> {
  const rows = await fetchAllProducts<{ id: string; wholesale_price: number | null }>("id,wholesale_price");
  const m = new Map<string, number>();
  for (const r of rows) if (Number(r.wholesale_price) > 0) m.set(r.id, Number(r.wholesale_price));
  const ids = new Set<string>();
  const out = items.map((i) => {
    if (i.variant_id || !m.has(i.product_id)) return i;
    ids.add(i.product_id);
    return { ...i, price: m.get(i.product_id)! };
  });
  return { items: out, ids };
}

export async function fetchSellableItem(
  productId: string,
  variantId: string | null,
  storeId: string
): Promise<SellableItem | null> {
  const items = await fetchSellableItems(storeId, true);
  return items.find((i) => i.product_id === productId && i.variant_id === variantId) || null;
}

// Creates or updates a store's stock/cost row for a product+variant.
// Any field left out keeps its current value.
export async function upsertStoreInventory(
  storeId: string,
  productId: string,
  variantId: string | null,
  fields: Partial<Pick<StoreInventory, "stock_qty" | "avg_cost" | "previous_avg_cost" | "last_purchase_cost">>
) {
  let query = supabase
    .from("store_inventory")
    .select("*")
    .eq("store_id", storeId)
    .eq("product_id", productId);
  query = variantId ? query.eq("variant_id", variantId) : query.is("variant_id", null);
  const { data: existing } = await query.maybeSingle();

  const merged = {
    store_id: storeId,
    product_id: productId,
    variant_id: variantId,
    stock_qty: fields.stock_qty ?? existing?.stock_qty ?? 0,
    avg_cost: fields.avg_cost ?? existing?.avg_cost ?? 0,
    previous_avg_cost: fields.previous_avg_cost ?? existing?.previous_avg_cost ?? 0,
    last_purchase_cost: fields.last_purchase_cost ?? existing?.last_purchase_cost ?? 0,
    updated_at: new Date().toISOString(),
  };

  const { error } = existing
    ? await supabase.from("store_inventory").update(merged).eq("id", existing.id)
    : await supabase.from("store_inventory").insert(merged);
  if (error) throw error;
}

export type ProductCategory = {
  id: string;
  name: string;
  sort_order: number;
  created_at: string;
};

export type ProductVariant = {
  id: string;
  product_id: string;
  variant_name: string;
  sku: string | null;
  price_override: number | null;
  is_active: boolean;
  created_at: string;
};

export type SalesRep = {
  id: string;
  store_id: string;
  name: string;
  is_active: boolean;
  created_at: string;
};

export type StockTransfer = {
  id: string;
  product_id: string;
  to_store_id: string;
  qty: number;
  transferred_by: string | null;
  note: string | null;
  created_at: string;
};

export type Supplier = {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
  address: string | null;
  note: string | null;
  is_active: boolean;
  created_at: string;
};

export type PoStatus = "draft" | "ordered" | "partial" | "received" | "cancelled";
export type PaymentTerm = "advance" | "cod" | "credit" | "paid";

export type PurchaseOrder = {
  id: string;
  po_number: string;
  supplier_id: string | null;
  status: PoStatus;
  payment_term: PaymentTerm;
  order_date: string;
  expected_date: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
};

export type PurchaseOrderItem = {
  id: string;
  po_id: string;
  product_id: string;
  variant_id: string | null;
  qty: number;
  unit_cost: number;
  received_qty: number;
  update_cost: boolean;
  created_at: string;
};

export type PoPayment = {
  id: string;
  po_id: string;
  amount: number;
  paid_at: string;
  method: string | null;
  note: string | null;
  paid_by: string | null;
  created_at: string;
};

// Receiving goods against a PO line: adds a batch, then updates the store's
// stock and cost. Cost rule:
//   - consignment product      -> moving average (never overwritten)
//   - update_cost ticked       -> avg_cost REPLACED by this receipt's unit cost
//   - otherwise                -> moving average
export async function receivePoItem(params: {
  storeId: string;
  productId: string;
  variantId: string | null;
  qty: number;
  unitCost: number;
  updateCost: boolean;
  isConsignment: boolean;
  poId?: string | null;
  supplier?: string | null;
  expiryDate?: string | null;
  requiresExpiry?: boolean;
  receivedBy?: string | null;
}) {
  const {
    storeId, productId, variantId, qty, unitCost,
    updateCost, isConsignment, poId, supplier, expiryDate,
    requiresExpiry, receivedBy,
  } = params;

  if (requiresExpiry && !expiryDate) {
    throw new Error("EXPIRY_REQUIRED");
  }

  // Consignment goods sit here but belong to the supplier until they sell,
  // so their arrival goes in the consignment ledger and owes nothing. It is
  // written before the stock moves: a ledger that refuses the goods must not
  // leave them on the shelf with no record of whose they are.
  if (isConsignment && poId) {
    const { error } = await supabase.rpc("consignment_receive", {
      p_po: poId,
      p_product: productId,
      p_variant: variantId,
      p_store: storeId,
      p_qty: qty,
      p_unit_cost: unitCost,
    });
    if (error) throw error;
  }

  const current = await fetchSellableItem(productId, variantId, storeId);
  const existingQty = current?.stock_qty ?? 0;
  const existingCost = current?.avg_cost ?? 0;

  const newQty = existingQty + qty;
  const movingAvg = newQty > 0 ? (existingQty * existingCost + qty * unitCost) / newQty : 0;
  const useLatestCost = updateCost && !isConsignment;
  const newAvgCost = useLatestCost ? unitCost : movingAvg;

  const { error: batchError } = await supabase.from("stock_purchases").insert({
    product_id: productId,
    variant_id: variantId,
    store_id: storeId,
    supplier: supplier || null,
    qty,
    unit_cost: unitCost,
    total_cost: qty * unitCost,
    new_avg_cost: newAvgCost,
    remaining_qty: qty,
    expiry_date: expiryDate || null,
    po_id: poId || null,
    received_by: receivedBy || null,
    received_at: new Date().toISOString(),
  });
  // Surface batch failures instead of silently updating stock without a ledger entry
  if (batchError) throw batchError;

  await upsertStoreInventory(storeId, productId, variantId, {
    stock_qty: newQty,
    avg_cost: newAvgCost,
    previous_avg_cost: existingCost,
    last_purchase_cost: unitCost,
  });

  return { newQty, newAvgCost };
}

export type ActivityLog = {
  id: string;
  entity_type: string;
  entity_id: string | null;
  action: string;
  detail: string | null;
  actor: string | null;
  actor_id: string | null;
  created_at: string;
};

// Append-only audit trail. Never throws — a logging failure must not roll back
// or block the business action the user actually asked for.
export async function logActivity(params: {
  entityType: string;
  entityId?: string | null;
  action: string;
  detail?: string | null;
  actor?: string | null;
}) {
  try {
    await supabase.rpc("log_activity", {
      p_entity_type: params.entityType,
      p_entity_id: params.entityId || null,
      p_action: params.action,
      p_detail: params.detail || null,
    });
  } catch {
    // swallow — logging is best-effort
  }
}

// Order-level discounts live on `sales`, not on each line, so summing
// sale_items.line_total overstates revenue whenever a discount was given.
// Spreading the discount across lines in proportion to their value gives the
// amount actually collected for that product.
export function netLineTotal(
  lineTotal: number,
  saleSubtotal: number | null | undefined,
  saleDiscount: number | null | undefined
): number {
  const subtotal = Number(saleSubtotal || 0);
  const discount = Number(saleDiscount || 0);
  if (subtotal <= 0 || discount <= 0) return Number(lineTotal);
  const share = Number(lineTotal) / subtotal;
  return Number(lineTotal) - discount * share;
}

export type RefundMethod = "cash" | "exchange";
export type ReturnStatus = "pending" | "approved" | "rejected";
export type ItemCondition = "good" | "damaged";

export type SaleReturn = {
  id: string;
  return_number: string;
  original_sale_id: string | null;
  store_id: string;
  processed_store_id: string | null;
  customer_id: string | null;
  customer_name: string | null;
  refund_method: RefundMethod;
  refund_payment_method: string | null;
  exchange_sale_id: string | null;
  refund_amount: number;
  status: ReturnStatus;
  reason: string | null;
  voucher_url: string | null;
  requested_by: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejected_reason: string | null;
  created_at: string;
};

export type SaleReturnItem = {
  id: string;
  return_id: string;
  product_id: string;
  variant_id: string | null;
  product_name: string | null;
  qty: number;
  unit_price: number;
  unit_cogs: number;
  condition: ItemCondition;
  line_type: "return" | "exchange";
  created_at: string;
};

// Voucher photos come straight off a phone camera at several MB each. Shrinking
// them in the browser keeps uploads fast on a slow shop connection and stops
// storage costs running away.
export async function compressImage(file: File, maxDimension = 1280, quality = 0.7): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas not supported");
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return await new Promise<Blob>((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Compression failed"))), "image/jpeg", quality)
  );
}

export async function uploadReturnVoucher(file: File, storeId: string, returnId: string) {
  const compressed = await compressImage(file);
  const now = new Date();
  // Grouped by store/year/month so old vouchers are easy to find or purge later
  const path = `${storeId}/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${returnId}.jpg`;
  const { error } = await supabase.storage
    .from("return-vouchers")
    .upload(path, compressed, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  return path;
}

// The bucket is private, so a viewable link has to be minted on demand
export async function getVoucherUrl(path: string) {
  const { data } = await supabase.storage.from("return-vouchers").createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

export async function uploadTransferPhoto(file: File, storeId: string, transferId: string) {
  const compressed = await compressImage(file);
  const now = new Date();
  const path = `${storeId}/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, "0")}/${transferId}.jpg`;
  const { error } = await supabase.storage
    .from("transfer-photos")
    .upload(path, compressed, { contentType: "image/jpeg", upsert: true });
  if (error) throw error;
  return path;
}

export async function getTransferPhotoUrl(path: string) {
  const { data } = await supabase.storage.from("transfer-photos").createSignedUrl(path, 3600);
  return data?.signedUrl || null;
}

export type AdPlatform = "meta" | "tiktok" | "other";

export type AdCampaign = {
  id: string;
  ad_account_id: string | null;
  platform: AdPlatform;
  external_id: string | null;
  name: string;
  objective: string | null;
  start_date: string;
  end_date: string | null;
  budget: number;
  coupon_code: string | null;
  store_id: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
};

export type AdDailyStat = {
  id: string;
  campaign_id: string;
  stat_date: string;
  spend: number;
  impressions: number;
  clicks: number;
  reach: number;
};


// The shop's day, not the browser's and not UTC. A date built from
// toISOString() is a day behind for the whole Myanmar morning, which is
// exactly when a promotion starting today would be asked about.
export function yangonToday(): string {
  return new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Yangon" });
}


// Supabase rejects with a plain object, not an Error, so String(err) gives
// "[object Object]" — which is what the supplier form showed when the
// database turned a save away. Say what the database said.
export function describeError(err: unknown): string {
  if (!err) return "Something went wrong";
  if (err instanceof Error) return err.message;
  if (typeof err === "string") return err;
  const e = err as { message?: string; details?: string; hint?: string; code?: string };
  const parts = [e.message, e.details, e.hint].filter(Boolean);
  if (parts.length) return parts.join(" — ");
  return e.code ? `Error ${e.code}` : JSON.stringify(err).slice(0, 200);
}
