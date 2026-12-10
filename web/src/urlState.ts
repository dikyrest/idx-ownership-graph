import type { RoleFilter, SortKey, StockSortKey } from "./model";

export type View = "groups" | "stocks";

// State halaman disimpan di hash URL supaya tautan bisa dibagikan, mis.
// #p=2026-11&q=panorama&open=g-panr
export interface UrlState {
  p: string | null;
  q: string;
  role: RoleFilter;
  sort: SortKey;
  view: View;
  ssort: StockSortKey;
  others: boolean;
  open: string[];
}

const ROLES: RoleFilter[] = ["all", "controller", "affiliate", "both"];
const SORTS: SortKey[] = ["stocks", "holders", "pct", "name"];
const SSORTS: StockSortKey[] = ["code", "ctrl", "labeled", "holders", "changed"];

export function parseHash(hash: string): UrlState {
  const u = new URLSearchParams(hash.replace(/^#/, ""));
  const role = u.get("role") as RoleFilter;
  const sort = u.get("sort") as SortKey;
  return {
    p: u.get("p"),
    q: u.get("q") ?? "",
    role: ROLES.includes(role) ? role : "all",
    sort: SORTS.includes(sort) ? sort : "stocks",
    view: u.get("v") === "saham" ? "stocks" : "groups",
    ssort: SSORTS.includes(u.get("ssort") as StockSortKey) ? (u.get("ssort") as StockSortKey) : "code",
    others: u.get("others") === "1",
    open: (u.get("open") ?? "").split(",").filter(Boolean),
  };
}

export function buildHash(s: UrlState): string {
  const u = new URLSearchParams();
  if (s.p) u.set("p", s.p);
  if (s.q) u.set("q", s.q);
  if (s.role !== "all") u.set("role", s.role);
  if (s.sort !== "stocks") u.set("sort", s.sort);
  if (s.view === "stocks") u.set("v", "saham");
  if (s.ssort !== "code") u.set("ssort", s.ssort);
  if (s.others) u.set("others", "1");
  if (s.open.length) u.set("open", s.open.join(","));
  const str = u.toString();
  return str ? `#${str}` : "";
}

export const readHash = () => parseHash(window.location.hash);

export function writeHash(s: UrlState) {
  const h = buildHash(s);
  if (h !== window.location.hash) history.replaceState(null, "", h || window.location.pathname + window.location.search);
}
