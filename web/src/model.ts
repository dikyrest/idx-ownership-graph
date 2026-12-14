// Logika data murni (tanpa React) supaya mudah dites.
import type { DiffData, Group, Holder, HolderRole, Holding, HoldingChange, PeriodData, Role, SlimHolding, Stock } from "./types";

export interface Indexed {
  data: PeriodData;
  stock: Map<string, Stock>;
  holder: Map<string, Holder>;
  group: Map<string, Group>;
  holdingsByStock: Map<string, Holding[]>; // urut % menurun
  haystack: Map<string, string>; // group id -> teks pencarian (huruf kecil)
  stockHaystack: Map<string, string>; // kode saham -> teks pencarian (huruf kecil)
  stocksByHolder: Map<string, Holding[]>; // urut % menurun
}

export function indexPeriod(data: PeriodData): Indexed {
  const stock = new Map(data.stocks.map((s) => [s.code, s]));
  const holder = new Map(data.holders.map((h) => [h.id, h]));
  const group = new Map(data.groups.map((g) => [g.id, g]));
  const holdingsByStock = new Map<string, Holding[]>();
  for (const h of data.holdings) {
    let arr = holdingsByStock.get(h.stock);
    if (!arr) holdingsByStock.set(h.stock, (arr = []));
    arr.push(h);
  }
  for (const arr of holdingsByStock.values()) arr.sort((a, b) => b.pct - a.pct);

  const haystack = new Map<string, string>();
  for (const g of data.groups) {
    const parts = [g.title];
    for (const s of g.stocks) parts.push(s.code, stock.get(s.code)?.name ?? "");
    for (const id of [...g.controllers, ...g.affiliates, ...g.both]) {
      const h = holder.get(id);
      if (h) parts.push(h.name, ...(h.aliases ?? []));
    }
    haystack.set(g.id, parts.join(" \u0001 ").toLowerCase());
  }
  const stockHaystack = new Map<string, string>();
  const stocksByHolder = new Map<string, Holding[]>();
  for (const st of data.stocks) {
    const parts = [st.code, st.name];
    for (const h of holdingsByStock.get(st.code) ?? []) {
      const hd = holder.get(h.holder);
      if (hd) parts.push(hd.name, ...(hd.aliases ?? []));
    }
    stockHaystack.set(st.code, parts.join(" \u0001 ").toLowerCase());
  }
  for (const h of data.holdings) {
    let arr = stocksByHolder.get(h.holder);
    if (!arr) stocksByHolder.set(h.holder, (arr = []));
    arr.push(h);
  }
  for (const arr of stocksByHolder.values()) arr.sort((a, b) => b.pct - a.pct);
  return { data, stock, holder, group, holdingsByStock, haystack, stockHaystack, stocksByHolder };
}

/** Peran pemegang di dalam satu grup ("both" = pengendali di satu saham, afiliasi di saham lain). */
export function groupRole(g: Group, holderId: string): HolderRole | null {
  if (g.both.includes(holderId)) return "both";
  if (g.controllers.includes(holderId)) return "controller";
  if (g.affiliates.includes(holderId)) return "affiliate";
  return null;
}

export type RoleFilter = "all" | "controller" | "affiliate" | "both";
export type SortKey = "stocks" | "holders" | "pct" | "name";

export interface GroupQuery {
  q: string;
  role: RoleFilter;
  sort: SortKey;
}

export const maxPct = (g: Group) => Math.max(0, ...g.stocks.map((s) => s.labeled_pct));

export function filterGroups(ix: Indexed, { q, role, sort }: GroupQuery): Group[] {
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  let out = ix.data.groups.filter((g) => {
    if (role === "controller" && g.controllers.length + g.both.length === 0) return false;
    if (role === "affiliate" && g.affiliates.length + g.both.length === 0) return false;
    if (role === "both" && g.both.length === 0) return false;
    if (!tokens.length) return true;
    const hay = ix.haystack.get(g.id)!;
    return tokens.every((t) => hay.includes(t));
  });
  const byTitle = (a: Group, b: Group) => a.title.localeCompare(b.title, "id");
  const cmp: Record<SortKey, (a: Group, b: Group) => number> = {
    stocks: (a, b) => b.stocks.length - a.stocks.length || b.holder_count - a.holder_count || byTitle(a, b),
    holders: (a, b) => b.holder_count - a.holder_count || b.stocks.length - a.stocks.length || byTitle(a, b),
    pct: (a, b) => maxPct(b) - maxPct(a) || byTitle(a, b),
    name: byTitle,
  };
  out = [...out].sort(cmp[sort]);
  // Saham yang kodenya persis dicari diletakkan paling atas.
  const exact = tokens.length === 1 ? tokens[0].toUpperCase() : null;
  if (exact) {
    const i = out.findIndex((g) => g.stocks.some((s) => s.code === exact));
    if (i > 0) out = [out[i], ...out.slice(0, i), ...out.slice(i + 1)];
  }
  return out;
}

// ---------------------------------------------------------------- tampilan per saham

export type StockSortKey = "code" | "ctrl" | "labeled" | "holders" | "changed";

export interface StockQuery {
  q: string;
  role: RoleFilter;
  sort: StockSortKey;
}

/** Ringkasan satu baris saham untuk tampilan "Saham". */
export interface StockSummary {
  stock: Stock;
  /** Pemegang utama: pengendali terbesar, atau terafiliasi terbesar, atau pemegang terbesar. */
  top: { holding: Holding; holder: Holder; kind: "controller" | "affiliate" | "other" } | null;
  otherPct: number; // pemegang >1% tanpa label
  added: number; // pemegang baru dibanding periode sebelumnya
  removed: number; // pemegang yang keluar
  labelChanged: boolean;
}

export function summarizeStock(ix: Indexed, code: string, ci: ChangeIndex | null): StockSummary {
  const stock = ix.stock.get(code)!;
  const rows = ix.holdingsByStock.get(code) ?? [];
  const pick =
    (rows.find((h) => h.role === "controller") && { h: rows.find((h) => h.role === "controller")!, kind: "controller" as const }) ||
    (rows.find((h) => h.role === "affiliate") && { h: rows.find((h) => h.role === "affiliate")!, kind: "affiliate" as const }) ||
    (rows[0] && { h: rows[0], kind: "other" as const }) ||
    null;
  let added = 0;
  if (ci) for (const h of rows) if (ci.byHolding.get(holdingKey(code, h.holder))?.kind === "added") added++;
  return {
    stock,
    top: pick ? { holding: pick.h, holder: ix.holder.get(pick.h.holder)!, kind: pick.kind } : null,
    otherPct: round2(Math.max(0, stock.total_pct - stock.labeled_pct)),
    added,
    removed: ci?.removedByStock.get(code)?.length ?? 0,
    labelChanged: !!ci?.labelChangedStocks.has(code),
  };
}

function stockMatchesRole(ix: Indexed, code: string, role: RoleFilter): boolean {
  if (role === "all") return true;
  const rows = ix.holdingsByStock.get(code) ?? [];
  if (role === "both") return rows.some((h) => h.role && ix.holder.get(h.holder)?.role === "both");
  return rows.some((h) => h.role === role);
}

export function filterStocks(ix: Indexed, { q, role, sort }: StockQuery, ci: ChangeIndex | null): Stock[] {
  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  let out = ix.data.stocks.filter(
    (st) => stockMatchesRole(ix, st.code, role) && tokens.every((t) => ix.stockHaystack.get(st.code)!.includes(t)),
  );
  const byCode = (a: Stock, b: Stock) => a.code.localeCompare(b.code);
  const anyChange = new Set(ci?.diff.stocks_changed ?? []);
  const changed = (st: Stock) => (ci ? Number(ci.labelChangedStocks.has(st.code)) * 2 + Number(anyChange.has(st.code)) : 0);
  const cmp: Record<StockSortKey, (a: Stock, b: Stock) => number> = {
    code: byCode,
    ctrl: (a, b) => b.controller_pct - a.controller_pct || byCode(a, b),
    labeled: (a, b) => b.labeled_pct - a.labeled_pct || byCode(a, b),
    holders: (a, b) => b.holder_count - a.holder_count || byCode(a, b),
    changed: (a, b) => changed(b) - changed(a) || byCode(a, b),
  };
  out = [...out].sort(cmp[sort]);
  const exact = tokens.length === 1 ? tokens[0].toUpperCase() : null;
  if (exact) {
    const i = out.findIndex((st) => st.code === exact);
    if (i > 0) out = [out[i], ...out.slice(0, i), ...out.slice(i + 1)];
  }
  return out;
}

/** Saham yang cocok persis dengan kueri tetapi tidak punya grup (tak ada pemegang berlabel). */
export function ungroupedStock(ix: Indexed, q: string): Stock | null {
  const s = ix.stock.get(q.trim().toUpperCase());
  return s && !s.group ? s : null;
}

// ---------------------------------------------------------------- graph

export interface GraphNode {
  data: {
    id: string;
    label: string;
    kind: "stock" | "holder";
    role?: HolderRole | "other";
    custodian?: boolean;
    title: string; // teks tooltip
    focus?: boolean; // saham utama di graph satu saham
    w?: number; // ukuran kotak node (px)
    h?: number;
  };
}
export interface GraphEdge {
  data: {
    id: string;
    source: string;
    target: string;
    kind: "holding" | "issuer";
    role?: Role | "other";
    pct?: number;
    plabel?: string; // label persentase di garis
    width: number;
    title: string;
  };
}

export const stockNodeId = (code: string) => `s:${code}`;
export const holderNodeId = (id: string) => `h:${id}`;

// ---------------------------------------------------------------- perubahan antar periode

export type Change =
  | { kind: "added" }
  | { kind: "changed"; pctPrev: number; rolePrev: Role | null; roleChanged: boolean; pctDelta: number };

export interface ChangeIndex {
  diff: DiffData;
  byHolding: Map<string, Change>; // "STOCK|holder"
  removedByStock: Map<string, SlimHolding[]>;
  labelChangedStocks: Set<string>; // saham dengan perubahan pemegang berlabel
}

export const holdingKey = (stock: string, holder: string) => `${stock}|${holder}`;

export function indexChanges(diff: DiffData): ChangeIndex {
  const byHolding = new Map<string, Change>();
  const removedByStock = new Map<string, SlimHolding[]>();
  const labelChangedStocks = new Set<string>();
  for (const h of diff.holdings_added) {
    byHolding.set(holdingKey(h.stock, h.holder), { kind: "added" });
    if (h.role) labelChangedStocks.add(h.stock);
  }
  for (const h of diff.holdings_removed) {
    let arr = removedByStock.get(h.stock);
    if (!arr) removedByStock.set(h.stock, (arr = []));
    arr.push(h);
    if (h.role) labelChangedStocks.add(h.stock);
  }
  for (const c of diff.holdings_changed) {
    const roleChanged = c.role !== c.role_prev;
    byHolding.set(holdingKey(c.stock, c.holder), {
      kind: "changed",
      pctPrev: c.pct_prev,
      rolePrev: c.role_prev,
      roleChanged,
      pctDelta: round2(c.pct - c.pct_prev),
    });
    if (roleChanged) labelChangedStocks.add(c.stock);
  }
  return { diff, byHolding, removedByStock, labelChangedStocks };
}

export const groupHasLabelChanges = (g: Group, ci: ChangeIndex | null) =>
  !!ci && g.stocks.some((s) => ci.labelChangedStocks.has(s.code));

export function roleChanges(diff: DiffData): HoldingChange[] {
  return diff.holdings_changed.filter((c) => c.role !== c.role_prev);
}

// ---------------------------------------------------------------- format

const pctFmt = new Intl.NumberFormat("id-ID", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const intFmt = new Intl.NumberFormat("id-ID");
export const round2 = (n: number) => Math.round(n * 100) / 100;
export const fmtPct = (n: number) => `${pctFmt.format(n)}%`;
export const fmtDelta = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : "±"}${pctFmt.format(Math.abs(n))}`;
export const fmtInt = (n: number) => intFmt.format(n);

export const ROLE_LABEL: Record<string, string> = {
  controller: "Pengendali",
  affiliate: "Terafiliasi",
  both: "Keduanya",
  other: "Belum berlabel",
  null: "—",
};

export function fmtPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
}

export function fmtDate(iso: string): string {
  return new Date(iso + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}
