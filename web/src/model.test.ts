import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import {
  filterGroups, filterStocks, fmtDelta, fmtPct, graphElements, groupHasLabelChanges, groupRole, holderSections,
  indexChanges, indexPeriod, stockGraphElements, stockSections, summarizeStock, ungroupedStock,
} from "./model";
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

describe("baris tabel", () => {
  it("stockSections: urutan grup, baris berlabel saja kecuali showOthers", () => {
    const secs = stockSections(ix, gA, { role: "all", showOthers: false });
    expect(secs.map((s) => s.stock.code)).toEqual(["BBBB", "AAAA"]);
    expect(secs[1].rows.map((r) => r.holder)).toEqual(["induk", "budi"]);
    expect(secs[1].labeledCount).toBe(2);
    const withOthers = stockSections(ix, gA, { role: "all", showOthers: true });
    expect(withOthers[1].rows.map((r) => r.holder)).toEqual(["induk", "budi", "publik"]);
  });
  it("stockSections: filter peran", () => {
    const aff = stockSections(ix, gA, { role: "affiliate", showOthers: true });
    expect(aff.flatMap((s) => s.rows.map((r) => `${r.stock}:${r.holder}`))).toEqual(["BBBB:budi"]);
    const both = stockSections(ix, gA, { role: "both", showOthers: false });
    expect(both.flatMap((s) => s.rows.map((r) => r.holder))).toEqual(["budi", "budi"]);
  });
  it("holderSections: pengendali dulu, lalu keduanya", () => {
    const secs = holderSections(ix, gA, { role: "all", showOthers: false });
    expect(secs.map((s) => [s.holder.id, s.role])).toEqual([["alpha", "controller"], ["induk", "controller"], ["budi", "both"]]);
    expect(secs[2].rows.map((r) => r.stock)).toEqual(["AAAA", "BBBB"]);
    expect(groupRole(gA, "publik")).toBeNull();
  });
});

describe("graphElements", () => {
  it("node saham/pemegang, edge kepemilikan, dan edge emiten", () => {
    const els = graphElements(ix, gA, { role: "all", showOthers: false });
    const nodes = els.filter((e) => !("source" in e.data)).map((e) => e.data.id);
    const edges = els.filter((e) => "source" in e.data);
    expect(nodes.sort()).toEqual(["h:alpha", "h:budi", "h:induk", "s:AAAA", "s:BBBB"]);
    expect(edges.filter((e) => e.data.kind === "holding")).toHaveLength(4);
    const issuer = edges.find((e) => e.data.kind === "issuer")!;
    expect([issuer.data.id, (issuer.data as { source: string }).source]).toEqual(["i:AAAA|alpha", "s:AAAA"]);
    const budi = els.find((e) => e.data.id === "h:budi")!;
    expect((budi.data as { role: string }).role).toBe("both");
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
    const s = { p: "2026-11", q: "pt induk", role: "both" as const, sort: "name" as const, view: "stocks" as const, ssort: "ctrl" as const, others: true, open: ["g-a", "g-b"] };
    expect(parseHash(buildHash(s))).toEqual(s);
    expect(buildHash({ p: null, q: "", role: "all", sort: "stocks", view: "groups", ssort: "code", others: false, open: [] })).toBe("");
    expect(parseHash("#role=hack&sort=x").role).toBe("all");
  });
});

const real = resolve(import.meta.dirname, "../../data/processed/2026-10.json");
describe.skipIf(!existsSync(real))("data asli Oktober 2026", () => {
  it("grup PANR cocok dengan referensi", () => {
    const rix = indexPeriod(JSON.parse(readFileSync(real, "utf-8")));
    const [g] = filterGroups(rix, { q: "PANR", role: "all", sort: "stocks" });
    expect(g.title).toBe("PT PANORAMA SENTRAWISATA TBK, PT PANORAMA TIRTA ANUGERAH");
    const secs = stockSections(rix, g, { role: "all", showOthers: false });
    expect(secs.map((s) => [s.stock.code, s.labeledPct, s.rows.length])).toEqual([["PANR", 84.86, 8], ["PDES", 81.79, 5]]);
    expect(holderSections(rix, g, { role: "all", showOthers: false })).toHaveLength(9);
  });
});
