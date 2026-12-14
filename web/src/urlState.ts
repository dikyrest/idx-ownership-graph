import type { RoleFilter, SortKey, StockSortKey } from "./model";

export type View = "groups" | "stocks";

// State halaman disimpan di hash URL supaya tautan bisa dibagikan, mis.
// #p=2026-11&g=g-bren (halaman grup) atau #p=2026-11&q=panorama (daftar)
export interface UrlState {
  p: string | null;
  /** Grup yang sedang dibuka di halaman detail. */
  g: string | null;
  q: string;
  role: RoleFilter;
  sort: SortKey;
  view: View;
  ssort: StockSortKey;
  /** Sertakan grup yang hanya berisi satu saham. */
  single: boolean;
  /** Kartu saham yang terbuka (tampilan Saham). */
  open: string[];
}

const ROLES: RoleFilter[] = ["all", "controller", "affiliate", "both"];
const SORTS: SortKey[] = ["stocks", "holders", "pct", "name"];
const SSORTS: StockSortKey[] = ["code", "ctrl", "labeled", "holders", "changed"];

export function parseHash(hash: string): UrlState {
  const u = new URLSearchParams(hash.replace(/^#/, ""));
  const role = u.get("role") as RoleFilter;
  const sort = u.get("sort") as SortKey;
  const open = (u.get("open") ?? "").split(",").filter(Boolean);
  // Tautan lama (#open=g-panr) membuka halaman grup.
  const g = u.get("g") || open.find((id) => id.startsWith("g-")) || null;
  return {
    p: u.get("p"),
    g,
    q: u.get("q") ?? "",
    role: ROLES.includes(role) ? role : "all",
    sort: SORTS.includes(sort) ? sort : "stocks",
    view: u.get("v") === "saham" ? "stocks" : "groups",
    ssort: SSORTS.includes(u.get("ssort") as StockSortKey) ? (u.get("ssort") as StockSortKey) : "code",
    single: u.get("single") === "1",
    open: open.filter((id) => !id.startsWith("g-")),
  };
}

export function buildHash(s: UrlState): string {
  const u = new URLSearchParams();
  if (s.p) u.set("p", s.p);
  if (s.g) u.set("g", s.g);
  if (s.q) u.set("q", s.q);
  if (s.role !== "all") u.set("role", s.role);
  if (s.sort !== "stocks") u.set("sort", s.sort);
  if (s.view === "stocks") u.set("v", "saham");
  if (s.ssort !== "code") u.set("ssort", s.ssort);
  if (s.single) u.set("single", "1");
  if (s.open.length) u.set("open", s.open.join(","));
  const str = u.toString();
  return str ? `#${str}` : "";
}

export const readHash = () => parseHash(window.location.hash);

/** push = entri riwayat baru (tombol Kembali browser kembali ke halaman sebelumnya). */
export function writeHash(s: UrlState, push = false) {
  const h = buildHash(s);
  if (h === window.location.hash) return;
  const url = h || window.location.pathname + window.location.search;
  if (push) history.pushState(null, "", url);
  else history.replaceState(null, "", url);
}
