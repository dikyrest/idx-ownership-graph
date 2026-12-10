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

/** Saham lain per pemegang yang ditampilkan di graph satu saham. */
export const STOCK_GRAPH_LINKS = 8;

/**
 * Graph untuk satu saham: saham itu, semua pemegang >1%-nya, dan untuk pemegang berlabel
 * non-kustodian, saham lain tempat ia juga berlabel (maks. STOCK_GRAPH_LINKS per pemegang).
 */
export function stockGraphElements(ix: Indexed, code: string): (GraphNode | GraphEdge)[] {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const addStock = (c: string) => {
    const id = stockNodeId(c);
    if (seen.has(id)) return;
    seen.add(id);
    nodes.push({ data: { id, label: c, kind: "stock", title: `${c} · ${ix.stock.get(c)?.name ?? ""}` } });
  };
  const edge = (h: Holding) => {
    const holder = ix.holder.get(h.holder)!;
    edges.push({
      data: {
        id: `e:${h.stock}|${h.holder}`, source: holderNodeId(h.holder), target: stockNodeId(h.stock), kind: "holding",
        role: h.role ?? "other", pct: h.pct, width: 1 + Math.sqrt(h.pct) * 0.55,
        title: `${holder.name} → ${h.stock}: ${fmtPct(h.pct)}`,
      },
    });
  };
  addStock(code);
  for (const h of ix.holdingsByStock.get(code) ?? []) {
    const holder = ix.holder.get(h.holder)!;
    const others = h.role ? (ix.stocksByHolder.get(h.holder) ?? []).filter((x) => x.stock !== code && x.role) : [];
    const role: HolderRole | "other" = !h.role ? "other" : others.some((x) => x.role !== h.role) ? "both" : h.role;
    nodes.push({
      data: { id: holderNodeId(h.holder), label: holder.name, kind: "holder", role, custodian: holder.is_custodian, title: holder.name },
    });
    seen.add(holderNodeId(h.holder));
    edge(h);
    if (holder.is_custodian) continue;
    for (const x of others.slice(0, STOCK_GRAPH_LINKS)) {
      addStock(x.stock);
      edge(x);
    }
  }
  return [...nodes, ...edges];
}

/** Saham yang cocok persis dengan kueri tetapi tidak punya grup (tak ada pemegang berlabel). */
export function ungroupedStock(ix: Indexed, q: string): Stock | null {
  const s = ix.stock.get(q.trim().toUpperCase());
  return s && !s.group ? s : null;
}

function holdingVisible(h: Holding, g: Group, role: RoleFilter, showOthers: boolean): boolean {
  if (!h.role) return showOthers && role === "all";
  if (role === "all") return true;
  if (role === "both") return groupRole(g, h.holder) === "both";
  return h.role === role;
}

export interface RowOpts {
  role: RoleFilter;
  showOthers: boolean;
}

export interface StockSection {
  stock: Stock;
  labeledPct: number;
  labeledCount: number;
  rows: Holding[];
}

export function stockSections(ix: Indexed, g: Group, { role, showOthers }: RowOpts): StockSection[] {
  return g.stocks.map(({ code, labeled_pct }) => {
    const all = ix.holdingsByStock.get(code) ?? [];
    const rows = all.filter((h) => holdingVisible(h, g, role, showOthers));
    // Berlabel dulu, lalu non-afiliasi; masing-masing urut % menurun.
    rows.sort((a, b) => Number(!a.role) - Number(!b.role) || b.pct - a.pct);
    return {
      stock: ix.stock.get(code)!,
      labeledPct: labeled_pct,
      labeledCount: all.filter((h) => h.role).length,
      rows,
    };
  });
}

export interface HolderSection {
  holder: Holder;
  role: HolderRole | null; // peran di grup ini; null = non-afiliasi
  rows: Holding[];
  maxPct: number;
}

const ROLE_ORDER: Record<string, number> = { controller: 0, both: 1, affiliate: 2, null: 3 };

export function holderSections(ix: Indexed, g: Group, opts: RowOpts): HolderSection[] {
  const byHolder = new Map<string, Holding[]>();
  for (const { code } of g.stocks) {
    for (const h of ix.holdingsByStock.get(code) ?? []) {
      const r = groupRole(g, h.holder);
      const include = r ? roleMatches(r, opts.role) : opts.showOthers && opts.role === "all";
      if (!include) continue;
      let arr = byHolder.get(h.holder);
      if (!arr) byHolder.set(h.holder, (arr = []));
      arr.push(h);
    }
  }
  const out: HolderSection[] = [];
  for (const [id, rows] of byHolder) {
    rows.sort((a, b) => b.pct - a.pct);
    out.push({ holder: ix.holder.get(id)!, role: groupRole(g, id), rows, maxPct: rows[0].pct });
  }
  out.sort(
    (a, b) =>
      ROLE_ORDER[String(a.role)] - ROLE_ORDER[String(b.role)] ||
      b.maxPct - a.maxPct ||
      a.holder.name.localeCompare(b.holder.name, "id"),
  );
  return out;
}

function roleMatches(r: HolderRole, f: RoleFilter): boolean {
  if (f === "all") return true;
  if (f === "both") return r === "both";
  return r === f || r === "both";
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
    width: number;
    title: string;
  };
}

export const stockNodeId = (code: string) => `s:${code}`;
export const holderNodeId = (id: string) => `h:${id}`;

export function graphElements(ix: Indexed, g: Group, opts: RowOpts): (GraphNode | GraphEdge)[] {
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  const codes = new Set(g.stocks.map((s) => s.code));
  for (const { code } of g.stocks) {
    const st = ix.stock.get(code)!;
    nodes.push({ data: { id: stockNodeId(code), label: code, kind: "stock", title: `${code} · ${st.name}` } });
  }
  for (const { code } of g.stocks) {
    for (const h of ix.holdingsByStock.get(code) ?? []) {
      if (!holdingVisible(h, g, opts.role, opts.showOthers)) continue;
      const hid = holderNodeId(h.holder);
      if (!seen.has(hid)) {
        seen.add(hid);
        const holder = ix.holder.get(h.holder)!;
        nodes.push({
          data: {
            id: hid,
            label: holder.name,
            kind: "holder",
            role: groupRole(g, h.holder) ?? "other",
            custodian: holder.is_custodian,
            title: holder.name,
          },
        });
      }
      edges.push({
        data: {
          id: `e:${code}|${h.holder}`,
          source: hid,
          target: stockNodeId(code),
          kind: "holding",
          role: h.role ?? "other",
          pct: h.pct,
          width: 1 + Math.sqrt(h.pct) * 0.55,
          title: `${ix.holder.get(h.holder)!.name} → ${code}: ${fmtPct(h.pct)}`,
        },
      });
    }
  }
  // Pemegang yang juga emiten di grup yang sama: garis putus "= emiten".
  for (const n of nodes) {
    if (n.data.kind !== "holder") continue;
    const holder = ix.holder.get(n.data.id.slice(2))!;
    if (holder.issuer_code && codes.has(holder.issuer_code)) {
      edges.push({
        data: {
          id: `i:${holder.issuer_code}|${holder.id}`,
          source: stockNodeId(holder.issuer_code),
          target: n.data.id,
          kind: "issuer",
          width: 1,
          title: `${holder.name} adalah emiten ${holder.issuer_code}`,
        },
      });
    }
  }
  return [...nodes, ...edges];
}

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
  other: "Non-afiliasi",
  null: "—",
};

export function fmtPeriod(period: string): string {
  const [y, m] = period.split("-").map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString("id-ID", { month: "long", year: "numeric" });
}

export function fmtDate(iso: string): string {
  return new Date(iso + "T00:00:00").toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" });
}
