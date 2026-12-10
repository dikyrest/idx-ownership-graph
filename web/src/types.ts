// Tipe mengikuti skema output ETL (lihat README.md di root repo).

export type Role = "controller" | "affiliate";
export type HolderRole = Role | "both";

export interface Stock {
  code: string;
  name: string;
  holder_count: number;
  total_pct: number;
  labeled_pct: number;
  controller_pct: number;
  affiliate_pct: number;
  group: string | null;
}

export interface Holder {
  id: string;
  name: string;
  classification: string | null;
  local_foreign: string | null;
  nationality: string | null;
  domicile: string | null;
  role: HolderRole | null;
  stock_count: number;
  groups: string[];
  is_custodian: boolean;
  issuer_code: string | null;
  aliases?: string[];
}

export interface Holding {
  stock: string;
  holder: string;
  pct: number;
  shares: number;
  scripless: number;
  scrip: number;
  role: Role | null;
  accounts?: number;
}

export interface Group {
  id: string;
  title: string;
  stocks: { code: string; labeled_pct: number }[];
  controllers: string[];
  affiliates: string[];
  both: string[];
  holder_count: number;
}

export interface PeriodData {
  period: string;
  date: string;
  stats: Record<string, number>;
  stocks: Stock[];
  holders: Holder[];
  holdings: Holding[];
  groups: Group[];
}

export interface DiffSummary {
  stocks_changed: number;
  stocks_added: number;
  stocks_removed: number;
  holders_new: number;
  holders_exited: number;
  holdings_added: number;
  holdings_removed: number;
  pct_changed: number;
  role_changed: number;
}

export interface SlimHolding {
  stock: string;
  holder: string;
  holder_name: string;
  pct: number;
  role: Role | null;
}

export interface HoldingChange {
  stock: string;
  holder: string;
  holder_name: string;
  pct_prev: number;
  pct: number;
  shares_prev: number;
  shares: number;
  role_prev: Role | null;
  role: Role | null;
}

export interface DiffData {
  from: string;
  to: string;
  summary: DiffSummary;
  stocks_changed: string[];
  stocks_added: { code: string; name: string }[];
  stocks_removed: { code: string; name: string }[];
  holders_new: { id: string; name: string }[];
  holders_exited: { id: string; name: string }[];
  holdings_added: SlimHolding[];
  holdings_removed: SlimHolding[];
  holdings_changed: HoldingChange[];
}

export interface IndexData {
  source: string;
  latest: string;
  periods: { period: string; date: string; file: string; source: string; stats: Record<string, number>; notes: string[] }[];
  diffs: { from: string; to: string; file: string; summary: DiffSummary }[];
}
