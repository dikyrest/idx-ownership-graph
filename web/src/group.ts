// Logika halaman detail grup (tanpa React): nama grup, rincian per emiten, graph hierarkis, CSV.
import {
  fmtPct, groupRole, holderNodeId, holdingKey, round2, stockNodeId,
  type Change, type ChangeIndex, type GraphEdge, type GraphNode, type Indexed,
} from "./model";
import type { Group, Holder, HolderRole, Holding, Stock } from "./types";

/** Pemegang tanpa label dengan porsi sebesar ini ke atas tetap ditampilkan (graph & rincian). */
export const BIG_UNLABELED = 5;

// ---------------------------------------------------------------- nama

const UPPER = new Set([
  "PT", "CV", "UD", "TBK.", "LLC", "LP", "BV", "NV", "AG", "SA", "S/A", "PLC", "BHD", "SDN", "II", "III", "IV", "BUMN",
  "DKI", "BPJS", "BPD", "UOB", "DBS", "HSBC", "OCBC", "BNY", "BNI", "BRI", "BCA", "BTN", "KSEI", "JP", "AS", "USA", "UK",
  "SPV", "FBO", "A/C", "AC", "RE", "QQ", "S.A.", "N.V.", "B.V.",
]);
const FIXED: Record<string, string> = { TBK: "Tbk", "TBK.": "Tbk", LTD: "Ltd", "LTD.": "Ltd", INC: "Inc", "INC.": "Inc", CO: "Co", "CO.": "Co", PTE: "Pte" };

/** "PT BARITO PACIFIC TBK" -> "PT Barito Pacific Tbk". Nama yang sudah campuran huruf dibiarkan. */
export function titleCase(name: string): string {
  if (/[a-z]/.test(name.replace(/\bTbk\b\.?/g, ""))) return name;
  return name
    .split(/(\s+)/)
    .map((w) => {
      if (!w.trim()) return w;
      const bare = w.replace(/[(),]/g, "");
      if (FIXED[bare]) return w.replace(bare, FIXED[bare]);
      // Singkatan tanpa huruf hidup (SCG, MNC, BNP) tetap kapital.
      if (UPPER.has(bare) || /\d/.test(bare) || /^[B-DF-HJ-NP-TV-Z]{2,4}$/.test(bare)) return w;
      return w.toLowerCase().replace(/(^|[(\-/.'&])([a-zà-ÿ])/g, (_, p, c) => p + c.toUpperCase());
    })
    .join("");
}

/** Nama emiten ringkas untuk graph: tanpa "PT" dan "Tbk". */
export function shortStockName(name: string): string {
  return titleCase(name)
    .replace(/^PT\.?\s+/i, "")
    .replace(/,?\s+Tbk\.?$/i, "")
    .replace(/\s+\(Persero\)$/i, " (Persero)")
    .trim();
}

/**
 * Nama grup = satu pengendali utama: yang mengendalikan saham terbanyak di grup, utamakan yang
 * bukan emiten di grup itu sendiri (mis. "Prajogo Pangestu", bukan "PT Barito Pacific Tbk").
 */
export function groupName(ix: Indexed, g: Group): { name: string; others: number } {
  const codes = new Set(g.stocks.map((s) => s.code));
  const pool = [...g.controllers, ...g.both];
  const ids = (pool.length ? pool : g.affiliates).filter((id) => !ix.holder.get(id)?.is_custodian);
  const cands = (ids.length ? ids : pool.length ? pool : g.affiliates).map((id) => {
    const rows = (ix.stocksByHolder.get(id) ?? []).filter((h) => codes.has(h.stock));
    const holder = ix.holder.get(id)!;
    return {
      holder,
      ctrl: rows.filter((h) => h.role === "controller").length,
      labeled: rows.filter((h) => h.role).length,
      inGroup: !!holder.issuer_code && codes.has(holder.issuer_code),
      pct: rows.reduce((a, h) => a + h.pct, 0),
    };
  });
  cands.sort(
    (a, b) =>
      b.ctrl - a.ctrl || b.labeled - a.labeled || Number(a.inGroup) - Number(b.inGroup) || b.pct - a.pct ||
      a.holder.name.localeCompare(b.holder.name, "id"),
  );
  const top = cands[0];
  return { name: top ? titleCase(top.holder.name) : g.title, others: Math.max(0, g.holder_count - 1) };
}

const NUM_WORD = ["Nol", "Satu", "Dua", "Tiga", "Empat", "Lima", "Enam", "Tujuh", "Delapan", "Sembilan", "Sepuluh"];
export const numWord = (n: number) => NUM_WORD[n] ?? String(n);

export const ORIGIN: Record<string, string> = { L: "Lokal", F: "Asing" };
const CLASS_ID: Record<string, string> = { Individual: "Individu", Corporate: "Korporasi" };
export const classLabel = (c: string | null) => (c ? CLASS_ID[c] ?? c : null);

// ---------------------------------------------------------------- rincian per emiten

export type Status = "controller" | "affiliate" | "unlabeled";

export interface DetailRow {
  h: Holding;
  holder: Holder;
  status: Status;
  change: Change | undefined;
  /** Label baru: belum ada di periode lalu, atau labelnya berubah. */
  newLabel: boolean;
}

export interface StockDetail {
  stock: Stock;
  /** Pemegang berlabel (berapa pun porsinya) dan pemegang tanpa label ≥ BIG_UNLABELED. */
  rows: DetailRow[];
  /** Pemegang tanpa label di bawah BIG_UNLABELED. */
  minor: DetailRow[];
  ctrlPct: number;
  affPct: number;
  unlabeledPct: number;
  bigUnlabeled: { count: number; pct: number };
}

export function stockDetail(ix: Indexed, code: string, ci: ChangeIndex | null): StockDetail {
  const stock = ix.stock.get(code)!;
  const rows: DetailRow[] = [];
  const minor: DetailRow[] = [];
  for (const h of ix.holdingsByStock.get(code) ?? []) {
    const change = ci?.byHolding.get(holdingKey(code, h.holder));
    const newLabel = !!h.role && !!ci && (change?.kind === "added" || (change?.kind === "changed" && change.roleChanged));
    const row: DetailRow = { h, holder: ix.holder.get(h.holder)!, status: h.role ?? "unlabeled", change, newLabel };
    (h.role || h.pct >= BIG_UNLABELED ? rows : minor).push(row);
  }
  const big = rows.filter((r) => r.status === "unlabeled");
  return {
    stock,
    rows,
    minor,
    ctrlPct: stock.controller_pct,
    affPct: stock.affiliate_pct,
    unlabeledPct: round2(Math.max(0, stock.total_pct - stock.labeled_pct)),
    bigUnlabeled: { count: big.length, pct: round2(big.reduce((a, r) => a + r.h.pct, 0)) },
  };
}

export function stockNote(d: StockDetail): { warn: boolean; text: string } {
  const { count, pct } = d.bigUnlabeled;
  if (count > 0) {
    const who = count === 1 ? "Satu pemegang" : `${numWord(count)} pemegang`;
    return { warn: true, text: `${who} di atas ${BIG_UNLABELED}% belum berlabel, total ${fmtPct(pct)}.` };
  }
  return { warn: false, text: `Pemegang berlabel menguasai ${fmtPct(d.stock.labeled_pct)}.` };
}

/** Jumlah label baru/berubah di saham-saham grup dibanding periode sebelumnya. */
export function groupLabelChanges(ix: Indexed, g: Group, ci: ChangeIndex | null): number {
  if (!ci) return 0;
  let n = 0;
  for (const { code } of g.stocks) {
    for (const h of ix.holdingsByStock.get(code) ?? []) {
      const c = ci.byHolding.get(holdingKey(code, h.holder));
      if (h.role && (c?.kind === "added" || (c?.kind === "changed" && c.roleChanged))) n++;
    }
  }
  return n;
}

// ---------------------------------------------------------------- graph

const LINE_CHARS = 22;

function box(lines: string[]): { w: number; h: number } {
  const n = lines.reduce((a, l) => a + Math.max(1, Math.ceil(l.length / LINE_CHARS)), 0);
  return { w: 172, h: 16 + Math.min(4, n) * 14 };
}

const clip = (s: string, n = 60) => (s.length > n ? s.slice(0, n - 1) + "…" : s);

export function stockNode(ix: Indexed, code: string, focus = false): GraphNode {
  const st = ix.stock.get(code);
  const name = clip(shortStockName(st?.name ?? ""), 44);
  return {
    data: { id: stockNodeId(code), label: `${code}\n${name}`, kind: "stock", title: `${code} · ${st?.name ?? ""}`, focus, ...box([code, name]) },
  };
}

export function holderNode(holder: Holder, role: HolderRole | "other", withClass: boolean): GraphNode {
  const name = clip(titleCase(holder.name));
  const cls = withClass ? classLabel(holder.classification) : null;
  const lines = cls ? [name, cls] : [name];
  return {
    data: {
      id: holderNodeId(holder.id), label: lines.join("\n"), kind: "holder", role, custodian: holder.is_custodian,
      title: holder.is_custodian ? `${holder.name} (rekening kustodian)` : holder.name, ...box(lines),
    },
  };
}

export function holdingEdge(source: string, h: Holding, holderName: string): GraphEdge {
  return {
    data: {
      id: `e:${h.stock}|${h.holder}`, source, target: stockNodeId(h.stock), kind: "holding", role: h.role ?? "other",
      pct: h.pct, plabel: fmtPct(h.pct), width: 1 + Math.sqrt(h.pct) * 0.55, title: `${holderName} → ${h.stock}: ${fmtPct(h.pct)}`,
    },
  };
}

/** Node graph untuk pemegang di grup ini: pemegang yang juga emiten di grup digabung ke node sahamnya. */
export function nodeForHolder(ix: Indexed, g: Group, holderId: string): string {
  const code = ix.holder.get(holderId)?.issuer_code;
  return code && g.stocks.some((s) => s.code === code) ? stockNodeId(code) : holderNodeId(holderId);
}

/**
 * Graph grup "siapa memegang siapa": saham, pemegang berlabel, dan pemegang tanpa label
 * ≥ BIG_UNLABELED. Pemegang yang juga emiten di grup digabung ke node sahamnya, sehingga
 * rantai kepemilikan (Prajogo → BRPT → BREN) terbaca dari atas ke bawah.
 */
export function groupGraph(ix: Indexed, g: Group): (GraphNode | GraphEdge)[] {
  const nodes: GraphNode[] = g.stocks.map((s) => stockNode(ix, s.code));
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();
  for (const { code } of g.stocks) {
    for (const h of ix.holdingsByStock.get(code) ?? []) {
      if (!h.role && h.pct < BIG_UNLABELED) continue;
      const holder = ix.holder.get(h.holder)!;
      const src = nodeForHolder(ix, g, h.holder);
      if (src === stockNodeId(code)) continue; // emiten memegang sahamnya sendiri
      if (src.startsWith("h:") && !seen.has(src)) {
        seen.add(src);
        const role = groupRole(g, h.holder) ?? "other";
        nodes.push(holderNode(holder, role, role === "controller" || role === "both"));
      }
      edges.push(holdingEdge(src, h, titleCase(holder.name)));
    }
  }
  return [...nodes, ...edges];
}

// ---------------------------------------------------------------- CSV

const csvCell = (v: string | number | null) => {
  const s = v == null ? "" : String(v);
  return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const STATUS_LABEL: Record<Status, string> = { controller: "Pengendali", affiliate: "Terafiliasi", unlabeled: "Belum berlabel" };

/** CSV semua pemegang >1% di saham-saham grup. Pemisah ";" dan desimal koma (Excel Indonesia). */
export function groupCsv(ix: Indexed, g: Group, period: string): string {
  const head = ["Periode", "Grup", "Kode", "Emiten", "Pemegang", "Asal", "Klasifikasi", "Status", "Porsi (%)", "Lembar", "Kustodian"];
  const name = groupName(ix, g).name;
  const lines = [head.join(";")];
  for (const { code } of g.stocks) {
    const st = ix.stock.get(code)!;
    for (const h of ix.holdingsByStock.get(code) ?? []) {
      const holder = ix.holder.get(h.holder)!;
      lines.push(
        [
          period, name, code, st.name, holder.name, ORIGIN[holder.local_foreign ?? ""] ?? "", holder.classification ?? "",
          STATUS_LABEL[h.role ?? "unlabeled"], h.pct.toFixed(2).replace(".", ","), h.shares, holder.is_custodian ? "Ya" : "",
        ].map(csvCell).join(";"),
      );
    }
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------- graph satu saham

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
    if (seen.has(stockNodeId(c))) return;
    seen.add(stockNodeId(c));
    nodes.push(stockNode(ix, c, c === code));
  };
  addStock(code);
  for (const h of ix.holdingsByStock.get(code) ?? []) {
    const holder = ix.holder.get(h.holder)!;
    const others = h.role ? (ix.stocksByHolder.get(h.holder) ?? []).filter((x) => x.stock !== code && x.role) : [];
    const role: HolderRole | "other" = !h.role ? "other" : others.some((x) => x.role !== h.role) ? "both" : h.role;
    nodes.push(holderNode(holder, role, role === "controller" || role === "both"));
    seen.add(holderNodeId(h.holder));
    const name = titleCase(holder.name);
    edges.push(holdingEdge(holderNodeId(h.holder), h, name));
    if (holder.is_custodian) continue;
    for (const x of others.slice(0, STOCK_GRAPH_LINKS)) {
      addStock(x.stock);
      edges.push(holdingEdge(holderNodeId(h.holder), x, name));
    }
  }
  return [...nodes, ...edges];
}
