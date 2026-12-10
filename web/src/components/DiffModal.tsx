import { useMemo, useState } from "react";
import { fmtDelta, fmtPct, fmtPeriod, ROLE_LABEL, round2, type Indexed } from "../model";
import type { DiffData } from "../types";
import Modal from "./Modal";
import { RoleBadge } from "./GroupTable";

type Tab = "role" | "added" | "removed" | "pct" | "stocks";

interface Row {
  key: string;
  stock: string;
  holder: string;
  cells: React.ReactNode[];
  sort: number;
}

const PAGE = 200;

export default function DiffModal({ diff, ix, onClose, onJumpStock }: { diff: DiffData; ix: Indexed; onClose: () => void; onJumpStock: (code: string) => void }) {
  const [tab, setTab] = useState<Tab>("role");
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(PAGE);

  const tabs = useMemo(() => {
    const role = diff.holdings_changed.filter((c) => c.role !== c.role_prev);
    const pct = diff.holdings_changed.filter((c) => c.pct !== c.pct_prev);
    const mk = (t: Tab): Row[] => {
      switch (t) {
        case "role":
          return role.map((c) => ({
            key: c.stock + c.holder, stock: c.stock, holder: c.holder_name, sort: -c.pct,
            cells: [<span key="r"><RoleBadge role={c.role_prev} /> → <RoleBadge role={c.role} /></span>, fmtPct(c.pct)],
          }));
        case "added":
          return diff.holdings_added.map((h) => ({
            key: h.stock + h.holder, stock: h.stock, holder: h.holder_name, sort: -h.pct,
            cells: [<RoleBadge key="r" role={h.role} />, fmtPct(h.pct)],
          }));
        case "removed":
          return diff.holdings_removed.map((h) => ({
            key: h.stock + h.holder, stock: h.stock, holder: h.holder_name, sort: -h.pct,
            cells: [<RoleBadge key="r" role={h.role} />, <s key="p">{fmtPct(h.pct)}</s>],
          }));
        case "pct":
          return pct.map((c) => {
            const d = round2(c.pct - c.pct_prev);
            return {
              key: c.stock + c.holder, stock: c.stock, holder: c.holder_name, sort: -Math.abs(d),
              cells: [
                `${fmtPct(c.pct_prev)} → ${fmtPct(c.pct)}`,
                <span key="d" className={d > 0 ? "chg chg-up" : "chg chg-down"}>{fmtDelta(d)}</span>,
              ],
            };
          });
        case "stocks":
          return diff.stocks_removed.map((s) => ({
            key: s.code, stock: s.code, holder: s.name, sort: 0,
            cells: ["Tidak ada di laporan periode ini", ""],
          }));
      }
    };
    return {
      role: mk("role"), added: mk("added"), removed: mk("removed"), pct: mk("pct"), stocks: mk("stocks"),
    } as Record<Tab, Row[]>;
  }, [diff]);

  const headers: Record<Tab, [string, string]> = {
    role: ["Label sebelum → sesudah", "% kini"],
    added: ["Label", "%"],
    removed: ["Label", "% sebelumnya"],
    pct: ["Sebelum → sesudah", "Δ"],
    stocks: ["Keterangan", ""],
  };
  const tabLabel: Record<Tab, string> = {
    role: "Label berubah", added: "Kepemilikan baru", removed: "Kepemilikan hilang", pct: "Perubahan %", stocks: "Emiten keluar",
  };

  const rows = useMemo(() => {
    const t = q.trim().toLowerCase();
    const r = tabs[tab].filter((x) => !t || x.stock.toLowerCase().includes(t) || x.holder.toLowerCase().includes(t));
    return [...r].sort((a, b) => a.sort - b.sort || a.stock.localeCompare(b.stock));
  }, [tabs, tab, q]);

  const s = diff.summary;
  return (
    <Modal title={`Perubahan ${fmtPeriod(diff.from)} → ${fmtPeriod(diff.to)}`} onClose={onClose} wide>
      <p className="diff-summary">
        <b>{s.stocks_changed}</b> saham berubah · <b className="up">+{s.holders_new}</b> investor baru ·{" "}
        <b className="down">−{s.holders_exited}</b> investor keluar · <b>{s.role_changed}</b> label berubah ·{" "}
        <b>{s.stocks_removed}</b> emiten tidak lagi tercantum
      </p>
      <div className="tabs">
        {(Object.keys(tabLabel) as Tab[]).map((t) => (
          <button key={t} className={t === tab ? "seg on" : "seg"} onClick={() => { setTab(t); setLimit(PAGE); }}>
            {tabLabel[t]} <span className="muted">{tabs[t].length}</span>
          </button>
        ))}
        <input className="search sm" placeholder="Filter kode / nama…" value={q} onChange={(e) => { setQ(e.target.value); setLimit(PAGE); }} />
      </div>
      <table className="diff-table">
        <thead>
          <tr><th className="c-code">Kode</th><th>{tab === "stocks" ? "Emiten" : "Pemegang"}</th><th>{headers[tab][0]}</th><th className="c-pct">{headers[tab][1]}</th></tr>
        </thead>
        <tbody>
          {rows.slice(0, limit).map((r) => {
            const inGroup = !!ix.stock.get(r.stock)?.group;
            return (
              <tr key={r.key}>
                <td className="c-code">
                  {inGroup ? (
                    <button className="code link" onClick={() => onJumpStock(r.stock)} title="Buka grup afiliasi saham ini">{r.stock}</button>
                  ) : (
                    <span className="code muted-code">{r.stock}</span>
                  )}
                </td>
                <td>{r.holder}</td>
                <td>{r.cells[0]}</td>
                <td className="c-pct">{r.cells[1]}</td>
              </tr>
            );
          })}
          {!rows.length && <tr><td colSpan={4} className="muted center">Tidak ada data</td></tr>}
        </tbody>
      </table>
      {rows.length > limit && (
        <button className="btn more-btn" onClick={() => setLimit(limit + PAGE)}>Tampilkan {Math.min(PAGE, rows.length - limit)} lagi ({rows.length - limit} tersisa)</button>
      )}
      <p className="muted small">
        Label = kolom CONTROLLER_OR_AFFILIATE ({ROLE_LABEL.controller} / {ROLE_LABEL.affiliate}). Menurut penafian KSEI, label bersumber dari
        laporan LBRE bulan sebelumnya sehingga bisa tertinggal dari kondisi terkini.
      </p>
    </Modal>
  );
}
