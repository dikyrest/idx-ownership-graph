// Tata letak graph berlapis (atas ke bawah) tanpa pustaka tambahan:
// pengendali dan pemegang yang juga emiten di atas, saham yang dikendalikan di bawahnya,
// pemegang terafiliasi di kiri saham tujuannya, pemegang tanpa label di kanan.

export interface LNode { id: string; kind: "stock" | "holder"; role?: string; w?: number; h?: number }
export interface LEdge { source: string; target: string; pct?: number }
export interface Placed { x: number; y: number; side?: "left" | "right" }

/** Titik masuk garis ke node tujuan (px relatif ke pusat node), supaya garis dan labelnya tidak bertumpuk. */
export type Endpoints = Map<number, { x: number; y: number }>;

const GAP_X = 44;
const GAP_Y = 92;
const SIDE_GAP = 70;
const STACK_GAP = 14;
const MAX_PER_ROW = 7;
const MAX_STACK = 4;

const W = (n: LNode) => n.w ?? 160;
const H = (n: LNode) => n.h ?? 40;

export function layered(nodes: LNode[], edges: LEdge[]): Map<string, Placed> {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const isSide = (n: LNode) => n.kind === "holder" && (n.role === "affiliate" || n.role === "other");
  const side = nodes.filter(isSide);
  const core = nodes.filter((n) => !isSide(n));
  const coreIds = new Set(core.map((n) => n.id));
  const coreEdges = edges.filter((e) => coreIds.has(e.source) && coreIds.has(e.target) && e.source !== e.target);

  // Lapisan = jalur terpanjang dari akar; siklus (kepemilikan silang) dibatasi jumlah putaran.
  const level = new Map(core.map((n) => [n.id, 0]));
  for (let pass = 0; pass < core.length; pass++) {
    let changed = false;
    for (const e of coreEdges) {
      const want = level.get(e.source)! + 1;
      if (want > level.get(e.target)! && want < core.length) {
        level.set(e.target, want);
        changed = true;
      }
    }
    if (!changed) break;
  }
  const levels = [...new Set(level.values())].sort((a, b) => a - b);
  const parents = new Map<string, string[]>();
  for (const e of coreEdges) {
    if (!parents.has(e.target)) parents.set(e.target, []);
    parents.get(e.target)!.push(e.source);
  }
  const childCount = new Map<string, number>();
  for (const e of coreEdges) childCount.set(e.source, (childCount.get(e.source) ?? 0) + 1);

  // Pemegang samping menempel ke saham tujuan dengan porsi terbesar.
  const sideOf = new Map<string, LNode[]>(); // core id -> side nodes
  for (const s of side) {
    const out = edges.filter((e) => e.source === s.id && coreIds.has(e.target)).sort((a, b) => (b.pct ?? 0) - (a.pct ?? 0));
    const t = out[0]?.target ?? core[0]?.id;
    if (!t) continue;
    if (!sideOf.has(t)) sideOf.set(t, []);
    sideOf.get(t)!.push(s);
  }

  const pos = new Map<string, Placed>();
  let y = 0;
  for (const lv of levels) {
    let row = core.filter((n) => level.get(n.id) === lv);
    // Urutkan menurut rata-rata posisi induk supaya garis tidak banyak bersilangan.
    const bary = (n: LNode) => {
      const ps = (parents.get(n.id) ?? []).map((p) => pos.get(p)?.x).filter((x): x is number => x != null);
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Infinity;
    };
    row = row
      .map((n, i) => ({ n, i, b: bary(n), c: childCount.get(n.id) ?? 0 }))
      .sort((a, b) => (a.b === b.b ? b.c - a.c || a.i - b.i : a.b - b.b))
      .map((x) => x.n);
    // Lapis yang terlalu lebar dipecah jadi beberapa baris; baris genap digeser setengah langkah
    // supaya garis dari baris di atasnya lewat di sela-sela node, bukan menembusnya.
    const step = Math.max(...row.map(W)) + GAP_X;
    const firstW = Math.min(row.length, MAX_PER_ROW) * step - GAP_X;
    for (let i = 0; i < row.length; i += MAX_PER_ROW) {
      const chunk = row.slice(i, i + MAX_PER_ROW);
      const sub = i / MAX_PER_ROW;
      const left = chunk.flatMap((n) => (sideOf.get(n.id) ?? []).filter((s) => s.role === "affiliate"));
      const right = chunk.flatMap((n) => (sideOf.get(n.id) ?? []).filter((s) => s.role !== "affiliate"));
      const stackH = (arr: LNode[]) => {
        const cols = Math.ceil(arr.length / MAX_STACK) || 1;
        const per = Math.ceil(arr.length / cols);
        return arr.length ? per * (Math.max(...arr.map(H)) + STACK_GAP) - STACK_GAP : 0;
      };
      const rowH = Math.max(...chunk.map(H), stackH(left), stackH(right));
      const cy = y + rowH / 2;
      let total = chunk.reduce((a, n) => a + W(n), 0) + GAP_X * (chunk.length - 1);
      if (row.length <= MAX_PER_ROW) {
        let x = -total / 2;
        for (const n of chunk) {
          pos.set(n.id, { x: x + W(n) / 2, y: cy });
          x += W(n) + GAP_X;
        }
      } else {
        const x0 = -firstW / 2 + step / 2 + (sub % 2) * (step / 2);
        chunk.forEach((n, k) => pos.set(n.id, { x: x0 + k * step, y: cy }));
        total = firstW + step;
      }
      const stack = (arr: LNode[], dir: -1 | 1) => {
        if (!arr.length) return;
        const cols = Math.ceil(arr.length / MAX_STACK);
        const per = Math.ceil(arr.length / cols);
        const colW = Math.max(...arr.map(W)) + 24;
        const edgeX = dir < 0 ? -total / 2 - SIDE_GAP : total / 2 + SIDE_GAP;
        arr.forEach((n, k) => {
          const col = Math.floor(k / per);
          const r = k % per;
          const inCol = Math.min(per, arr.length - col * per);
          const h = H(n) + STACK_GAP;
          pos.set(n.id, {
            x: edgeX + dir * (colW / 2 + col * colW),
            y: cy - ((inCol - 1) * h) / 2 + r * h,
            side: dir < 0 ? "left" : "right",
          });
        });
      };
      stack(left, -1);
      stack(right, 1);
      y += rowH + GAP_Y;
    }
  }
  // Node tanpa posisi (mis. pemegang samping tanpa tujuan) diletakkan di bawah.
  let x = 0;
  for (const n of nodes) {
    if (pos.has(n.id) || !byId.has(n.id)) continue;
    pos.set(n.id, { x, y });
    x += W(n) + GAP_X;
  }
  return pos;
}

/** Lebar dan tinggi area yang dipakai tata letak. */
export function extent(nodes: LNode[], pos: Map<string, Placed>): { w: number; h: number } {
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const n of nodes) {
    const p = pos.get(n.id);
    if (!p) continue;
    x0 = Math.min(x0, p.x - W(n) / 2);
    x1 = Math.max(x1, p.x + W(n) / 2);
    y0 = Math.min(y0, p.y - H(n) / 2);
    y1 = Math.max(y1, p.y + H(n) / 2);
  }
  return x0 === Infinity ? { w: 0, h: 0 } : { w: x1 - x0, h: y1 - y0 };
}

/**
 * Sebar titik masuk garis yang menuju node yang sama: dari atas (diurut menurut x sumber)
 * atau dari samping (diurut menurut y sumber). Kunci = indeks edge di `edges`.
 */
export function spreadEndpoints(nodes: LNode[], edges: LEdge[], pos: Map<string, Placed>): Endpoints {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const groups = new Map<string, number[]>();
  edges.forEach((e, i) => {
    const side = pos.get(e.source)?.side;
    const k = `${e.target}|${side ?? "top"}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(i);
  });
  const out: Endpoints = new Map();
  for (const [k, idx] of groups) {
    const [target, where] = k.split("|");
    const t = byId.get(target);
    const tp = pos.get(target);
    if (!t || !tp) continue;
    if (where === "top") {
      idx.sort((a, b) => (pos.get(edges[a].source)?.x ?? 0) - (pos.get(edges[b].source)?.x ?? 0));
      const span = W(t) * 0.7;
      idx.forEach((i, j) => {
        const x = idx.length === 1 ? 0 : -span / 2 + (span * j) / (idx.length - 1);
        out.set(i, { x, y: -H(t) / 2 });
      });
    } else {
      idx.sort((a, b) => (pos.get(edges[a].source)?.y ?? 0) - (pos.get(edges[b].source)?.y ?? 0));
      const span = Math.max(0, H(t) - 12);
      const sx = where === "left" ? -W(t) / 2 : W(t) / 2;
      idx.forEach((i, j) => {
        const y = idx.length === 1 ? 0 : -span / 2 + (span * j) / (idx.length - 1);
        out.set(i, { x: sx, y });
      });
    }
  }
  return out;
}

/**
 * Garis turun lurus dari sumber yang menembus node lain (lintas lapis). Garis ini digambar
 * di atas node supaya tidak terbaca seolah keluar dari node yang dilewatinya.
 */
export function crossingEdges(nodes: LNode[], edges: LEdge[], pos: Map<string, Placed>): Set<number> {
  const out = new Set<number>();
  edges.forEach((e, i) => {
    const s = pos.get(e.source);
    const t = pos.get(e.target);
    if (!s || !t || s.side || t.y <= s.y) return;
    for (const n of nodes) {
      if (n.id === e.source || n.id === e.target) continue;
      const p = pos.get(n.id);
      if (!p) continue;
      if (Math.abs(p.x - s.x) < W(n) / 2 && p.y > s.y && p.y < t.y - H(n) / 2) {
        out.add(i);
        return;
      }
    }
  });
  return out;
}
