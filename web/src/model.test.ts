import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  filterGroups, filterStocks, fmtDelta, fmtPct, groupHasLabelChanges,
  indexChanges, indexPeriod, summarizeStock, ungroupedStock,
} from "./model";
import {
  groupCsv, groupGraph, groupLabelChanges, groupName, nodeForHolder, shortStockName, stockDetail, stockGraphElements, stockNote, titleCase,
} from "./group";
import { layered } from "./layout";
import type { DiffData, PeriodData } from "./types";
import { buildHash, parseHash } from "./urlState";

const H = (id: string, name: string, extra: Partial<PeriodData["holders"][0]> = {}) => ({
  id, name, classification: null, local_foreign: "L", nationality: null, domicile: null, role: null,
  stock_count: 1, groups: [], is_custodian: false, issuer_code: null, ...extra,
});
const HD = (stock: string, holder: string, pct: number, role: "controller" | "affiliate" | null = null) => ({
  stock, holder, pct, shares: 1, scripless: 1, scrip: 0, role,
});

const fixture: PeriodData = {
  period: "2026-11", date: "2026-11-30", stats: {},
  stocks: [
    { code: "AAAA", name: "ALPHA Tbk", holder_count: 3, total_pct: 68, labeled_pct: 65, controller_pct: 60, affiliate_pct: 5, group: "g-aaaa" },
    { code: "BBBB", name: "BETA Tbk", holder_count: 2, total_pct: 74, labeled_pct: 74, controller_pct: 70, affiliate_pct: 4, group: "g-aaaa" },
    { code: "CCCC", name: "GAMMA Tbk", holder_count: 1, total_pct: 51, labeled_pct: 51, controller_pct: 51, affiliate_pct: 0, group: "g-cccc" },
    { code: "DDDD", name: "DELTA Tbk", holder_count: 1, total_pct: 9, labeled_pct: 0, controller_pct: 0, affiliate_pct: 0, group: null },
  ],
  holders: [
    H("induk", "PT INDUK", { role: "controller", groups: ["g-aaaa"] }),
    H("alpha", "PT ALPHA TBK", { role: "controller", groups: ["g-aaaa"], issuer_code: "AAAA" }),
    H("budi", "BUDI", { role: "both", stock_count: 2, groups: ["g-aaaa"], aliases: ["BUDI", "BUDI."] }),
    H("publik", "PUBLIK", { stock_count: 2 }),
    H("zed", "ZED", { role: "controller", groups: ["g-cccc"] }),
  ],
  holdings: [
    HD("AAAA", "induk", 60, "controller"), HD("AAAA", "budi", 5, "controller"), HD("AAAA", "publik", 3),
    HD("BBBB", "alpha", 70, "controller"), HD("BBBB", "budi", 4, "affiliate"),
    HD("CCCC", "zed", 51, "controller"), HD("DDDD", "publik", 9),
  ],
  groups: [
    { id: "g-aaaa", title: "BUDI, PT ALPHA TBK, PT INDUK", stocks: [{ code: "BBBB", labeled_pct: 74 }, { code: "AAAA", labeled_pct: 65 }], controllers: ["alpha", "induk"], affiliates: [], both: ["budi"], holder_count: 3 },
    { id: "g-cccc", title: "ZED", stocks: [{ code: "CCCC", labeled_pct: 51 }], controllers: ["zed"], affiliates: [], both: [], holder_count: 1 },
  ],
};
const ix = indexPeriod(fixture);
const gA = ix.group.get("g-aaaa")!;

describe("filterGroups", () => {
  it("cari lewat nama pemegang, alias, kode & nama emiten (semua token harus cocok)", () => {
    const ids = (q: string) => filterGroups(ix, { q, role: "all", sort: "stocks" }).map((g) => g.id);
    expect(ids("budi")).toEqual(["g-aaaa"]);
    expect(ids("gamma")).toEqual(["g-cccc"]);
    expect(ids("pt induk")).toEqual(["g-aaaa"]);
    expect(ids("induk zed")).toEqual([]);
    expect(ids("publik")).toEqual([]); // pemegang tak berlabel tidak ikut dicari
  });
  it("filter peran dan urutan", () => {
    expect(filterGroups(ix, { q: "", role: "both", sort: "stocks" }).map((g) => g.id)).toEqual(["g-aaaa"]);
    expect(filterGroups(ix, { q: "", role: "all", sort: "name" }).map((g) => g.id)).toEqual(["g-aaaa", "g-cccc"]);
    expect(filterGroups(ix, { q: "", role: "all", sort: "pct" }).map((g) => g.id)).toEqual(["g-aaaa", "g-cccc"]);
  });
  it("kode saham persis naik ke atas", () => {
    expect(filterGroups(ix, { q: "cccc", role: "all", sort: "stocks" })[0].id).toBe("g-cccc");
  });
  it("saham tanpa grup terdeteksi", () => {
    expect(ungroupedStock(ix, "dddd")?.code).toBe("DDDD");
    expect(ungroupedStock(ix, "AAAA")).toBeNull();
  });
});

describe("halaman grup", () => {
  it("nama: pengendali saham terbanyak, utamakan yang bukan emiten di grup", () => {
    expect(groupName(ix, gA)).toEqual({ name: "Budi", others: 2 });
    expect(groupName(ix, ix.group.get("g-cccc")!)).toEqual({ name: "Zed", others: 0 });
  });
  it("title case nama", () => {
    expect(titleCase("PT BARITO PACIFIC TBK")).toBe("PT Barito Pacific Tbk");
    expect(titleCase("BOS LTD S/A ANBO HOLDINGS LIMITED")).toBe("Bos Ltd S/A Anbo Holdings Limited");
    expect(titleCase("PT Sudah Campuran")).toBe("PT Sudah Campuran");
    expect(shortStockName("BARITO PACIFIC Tbk")).toBe("Barito Pacific");
  });
  it("rincian: berlabel + tanpa label ≥5% tampil, sisanya di bawah", () => {
    const d = stockDetail(ix, "AAAA", null);
    expect(d.rows.map((r) => [r.h.holder, r.status])).toEqual([["induk", "controller"], ["budi", "controller"]]);
    expect(d.minor.map((r) => r.h.holder)).toEqual(["publik"]);
    expect(stockNote(d)).toEqual({ warn: false, text: "Pemegang berlabel menguasai 65,00%." });
    const dd = stockDetail(ix, "DDDD", null);
    expect(dd.rows.map((r) => r.status)).toEqual(["unlabeled"]);
    expect(stockNote(dd)).toEqual({ warn: true, text: "Satu pemegang di atas 5% belum berlabel, total 9,00%." });
  });
  it("CSV memakai ; dan desimal koma", () => {
    const csv = groupCsv(ix, gA, "2026-11");
    expect(csv.startsWith("\ufeffPeriode;Grup;Kode")).toBe(true);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines).toHaveLength(1 + 5);
    expect(lines.some((l) => l.includes(";70,00;"))).toBe(true);
  });
});

describe("graph grup", () => {
  it("pemegang yang juga emiten digabung ke node sahamnya", () => {
    const els = groupGraph(ix, gA);
    const nodes = els.filter((e) => !("source" in e.data)).map((e) => e.data.id);
    const edges = els.filter((e) => "source" in e.data) as { data: { source: string; target: string; plabel?: string } }[];
    expect(nodes.sort()).toEqual(["h:budi", "h:induk", "s:AAAA", "s:BBBB"]);
    expect(edges.map((e) => `${e.data.source}>${e.data.target}`).sort()).toEqual(["h:budi>s:AAAA", "h:budi>s:BBBB", "h:induk>s:AAAA", "s:AAAA>s:BBBB"]);
    expect(edges.find((e) => e.data.source === "s:AAAA")!.data.plabel).toBe("70,00%");
    expect(nodeForHolder(ix, gA, "alpha")).toBe("s:AAAA");
  });
  it("tata letak berlapis: induk di atas, saham yang dipegang di bawahnya", () => {
    const els = groupGraph(ix, gA);
    const nodes = els.filter((e) => !("source" in e.data)).map((e) => e.data as { id: string; kind: "stock" | "holder"; role?: string });
    const edges = els.filter((e) => "source" in e.data).map((e) => e.data as { source: string; target: string });
    const pos = layered(nodes, edges);
    const y = (id: string) => pos.get(id)!.y;
    expect(y("h:induk")).toBeLessThan(y("s:AAAA"));
    expect(y("s:AAAA")).toBeLessThan(y("s:BBBB"));
  });
  it("tata letak tahan siklus kepemilikan silang", () => {
    const pos = layered(
      [{ id: "a", kind: "stock" }, { id: "b", kind: "stock" }],
      [{ source: "a", target: "b" }, { source: "b", target: "a" }],
    );
    expect(pos.size).toBe(2);
  });
});

describe("perubahan", () => {
  const diff: DiffData = {
    from: "2026-10", to: "2026-11",
    summary: { stocks_changed: 2, stocks_added: 0, stocks_removed: 0, holders_new: 0, holders_exited: 1, holdings_added: 1, holdings_removed: 1, pct_changed: 1, role_changed: 1 },
    stocks_changed: ["AAAA", "CCCC"], stocks_added: [], stocks_removed: [], holders_new: [], holders_exited: [{ id: "x", name: "X" }],
    holdings_added: [{ stock: "AAAA", holder: "publik", holder_name: "PUBLIK", pct: 3, role: null }],
    holdings_removed: [{ stock: "CCCC", holder: "x", holder_name: "X", pct: 2, role: "affiliate" }],
    holdings_changed: [{ stock: "BBBB", holder: "budi", holder_name: "BUDI", pct_prev: 3.5, pct: 4, shares_prev: 1, shares: 1, role_prev: null, role: "affiliate" }],
  };
  const ci = indexChanges(diff);
  it("mengindeks perubahan per kepemilikan dan menandai grup", () => {
    expect(ci.byHolding.get("AAAA|publik")).toEqual({ kind: "added" });
    expect(ci.byHolding.get("BBBB|budi")).toMatchObject({ kind: "changed", roleChanged: true, pctDelta: 0.5 });
    expect(ci.removedByStock.get("CCCC")?.[0].holder_name).toBe("X");
    expect([...ci.labelChangedStocks].sort()).toEqual(["BBBB", "CCCC"]);
    expect(groupHasLabelChanges(gA, ci)).toBe(true);
    expect(groupHasLabelChanges(gA, null)).toBe(false);
  });
});

describe("tampilan per saham", () => {
  const codes = (q: string, sort: "code" | "ctrl" | "labeled" | "holders" = "code", role: "all" | "controller" | "affiliate" | "both" = "all") =>
    filterStocks(ix, { q, role, sort }, null).map((s) => s.code);
  it("semua saham ikut, termasuk yang tanpa grup; cari lewat nama pemegang tak berlabel juga", () => {
    expect(codes("")).toEqual(["AAAA", "BBBB", "CCCC", "DDDD"]);
    expect(codes("publik")).toEqual(["AAAA", "DDDD"]);
    expect(codes("delta")).toEqual(["DDDD"]);
  });
  it("urutan dan filter peran", () => {
    expect(codes("", "ctrl")).toEqual(["BBBB", "AAAA", "CCCC", "DDDD"]);
    expect(codes("", "holders")[0]).toBe("AAAA");
    expect(codes("", "code", "affiliate")).toEqual(["BBBB"]);
    expect(codes("", "code", "both")).toEqual(["AAAA", "BBBB"]);
    expect(codes("cccc", "ctrl")[0]).toBe("CCCC");
  });
  it("ringkasan: pemegang utama dan sisa pemegang >1%", () => {
    const a = summarizeStock(ix, "AAAA", null);
    expect([a.top?.holder.id, a.top?.kind, a.otherPct]).toEqual(["induk", "controller", 3]);
    const d = summarizeStock(ix, "DDDD", null);
    expect([d.top?.holder.id, d.top?.kind]).toEqual(["publik", "other"]);
  });
  it("graph satu saham menyertakan saham lain dari pemegang berlabel", () => {
    const els = stockGraphElements(ix, "AAAA");
    const nodes = els.filter((e) => !("source" in e.data)).map((e) => e.data.id).sort();
    expect(nodes).toEqual(["h:budi", "h:induk", "h:publik", "s:AAAA", "s:BBBB"]);
    expect(groupLabelChanges(ix, gA, null)).toBe(0);
    const budi = els.find((e) => e.data.id === "h:budi")!;
    expect((budi.data as { role: string }).role).toBe("both");
  });
});

describe("format & URL", () => {
  it("format angka gaya Indonesia", () => {
    expect(fmtPct(84.86)).toBe("84,86%");
    expect(fmtDelta(1.5)).toBe("+1,50");
    expect(fmtDelta(-0.25)).toBe("−0,25");
  });
  it("hash URL bolak-balik", () => {
    const s = { p: "2026-11", g: "g-a", q: "pt induk", role: "both" as const, sort: "name" as const, view: "stocks" as const, ssort: "ctrl" as const, single: true, open: ["s-aaaa", "s-bbbb"] };
    expect(parseHash(buildHash(s))).toEqual(s);
    expect(buildHash({ p: null, g: null, q: "", role: "all", sort: "stocks", view: "groups", ssort: "code", single: false, open: [] })).toBe("");
    // Tautan lama membuka halaman grup.
    expect(parseHash("#open=g-panr").g).toBe("g-panr");
    expect(parseHash("#role=hack&sort=x").role).toBe("all");
  });
});

const real = resolve(import.meta.dirname, "../../data/processed/2026-10.json");
describe.skipIf(!existsSync(real))("data asli Oktober 2026", () => {
  it("grup PANR cocok dengan referensi", () => {
    const rix = indexPeriod(JSON.parse(readFileSync(real, "utf-8")));
    const [g] = filterGroups(rix, { q: "PANR", role: "all", sort: "stocks" });
    expect(g.title).toBe("PT PANORAMA SENTRAWISATA TBK, PT PANORAMA TIRTA ANUGERAH");
    expect(g.stocks.map((s) => [s.code, s.labeled_pct])).toEqual([["PANR", 84.86], ["PDES", 81.79]]);
    expect(g.holder_count).toBe(9);
  });
});
