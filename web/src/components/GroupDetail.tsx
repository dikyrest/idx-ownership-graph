import { lazy, Suspense, useMemo, useState } from "react";
import {
  BIG_UNLABELED, groupCsv, groupGraph, groupLabelChanges, groupName, nodeForHolder, numWord, ORIGIN, stockDetail, stockNote,
  titleCase, type DetailRow, type StockDetail,
} from "../group";
import { fmtDelta, fmtPct, fmtPeriod, stockNodeId, type ChangeIndex, type Indexed } from "../model";
import type { Group } from "../types";

const GroupGraph = lazy(() => import("./GroupGraph"));

interface Props {
  ix: Indexed;
  group: Group;
  changes: ChangeIndex | null;
  period: string;
  dark: boolean;
  onBack: () => void;
  onGuide: () => void;
  onToast: (msg: string) => void;
  onJumpNode: (groupId: string, nodeId: string) => void;
  onJumpStock: (code: string) => void;
}

const STATUS_TEXT = { controller: "Pengendali", affiliate: "Terafiliasi", unlabeled: "Belum berlabel" };

/** Bar bertumpuk: pengendali, terafiliasi, belum berlabel, sisanya tidak tercantum di laporan. */
export function StackBar({ d }: { d: StockDetail }) {
  const title =
    `Pengendali ${fmtPct(d.ctrlPct)} · Terafiliasi ${fmtPct(d.affPct)} · Belum berlabel ${fmtPct(d.unlabeledPct)} · ` +
    `Tidak tercantum ${fmtPct(Math.max(0, 100 - d.stock.total_pct))}`;
  return (
    <div className="stack" title={title} aria-label={title} role="img">
      <i className="st-ctrl" style={{ width: `${d.ctrlPct}%` }} />
      <i className="st-aff" style={{ width: `${d.affPct}%` }} />
      <i className="st-other" style={{ width: `${d.unlabeledPct}%` }} />
    </div>
  );
}

function Row({ r, d, hl, onHover, groupStocks, onJumpStock, nodeId }: {
  r: DetailRow; d: StockDetail; hl: boolean; onHover: (id: string | null) => void; groupStocks: Set<string>;
  onJumpStock: (c: string) => void; nodeId: string;
}) {
  const { h, holder, status, change } = r;
  const issuer = holder.issuer_code;
  return (
    <tr className={hl ? "hl" : undefined} onMouseEnter={() => onHover(nodeId)} onMouseLeave={() => onHover(null)}>
      <td>
        <div className="who">
          {titleCase(holder.name)}
          {issuer && groupStocks.has(issuer) && issuer !== d.stock.code && <span className="muted"> ({issuer})</span>}
        </div>
        {holder.is_custodian && <div className="sub">Rekening kustodian</div>}
        {issuer && !groupStocks.has(issuer) && (
          <button className="sub link-btn" onClick={() => onJumpStock(issuer)} title="Pemegang ini juga emiten; buka grupnya">
            Emiten {issuer} ↗
          </button>
        )}
        {h.accounts && <div className="sub">Gabungan {h.accounts} rekening</div>}
      </td>
      <td className="c-origin">{ORIGIN[holder.local_foreign ?? ""] ?? "—"}</td>
      <td>
        <div className={`status st-${status}`}>{STATUS_TEXT[status]}</div>
        {r.newLabel && <div className="sub">{change?.kind === "changed" ? `Sebelumnya ${STATUS_TEXT[change.rolePrev ?? "unlabeled"].toLowerCase()}` : "Label baru"}</div>}
      </td>
      <td className="c-pct">
        <b>{fmtPct(h.pct)}</b>
        {change?.kind === "changed" && change.pctDelta !== 0 && (
          <div className={`sub ${change.pctDelta > 0 ? "up" : "down"}`} title={`Sebelumnya ${fmtPct(change.pctPrev)}`}>{fmtDelta(change.pctDelta)}</div>
        )}
        {change?.kind === "added" && !r.newLabel && <div className="sub up">baru</div>}
      </td>
    </tr>
  );
}

function StockPanel({ ix, group, d, changes, highlight, onHover, onJumpStock }: {
  ix: Indexed; group: Group; d: StockDetail; changes: ChangeIndex | null; highlight: string | null;
  onHover: (id: string | null) => void; onJumpStock: (c: string) => void;
}) {
  const note = stockNote(d);
  const groupStocks = new Set(group.stocks.map((s) => s.code));
  const removed = changes?.removedByStock.get(d.stock.code) ?? [];
  const extra = d.minor.length + removed.length;
  const sid = stockNodeId(d.stock.code);
  return (
    <article className={`spanel${highlight === sid ? " hl" : ""}`}>
      <h3 onMouseEnter={() => onHover(sid)} onMouseLeave={() => onHover(null)}><b>{d.stock.code}</b> {titleCase(d.stock.name).replace(/,?\s+Tbk\.?$/i, "")}</h3>
      <StackBar d={d} />
      <p className={note.warn ? "note warn" : "note"}>{note.text}</p>
      {d.rows.length > 0 ? (
        <table className="ptable">
          <thead>
            <tr><th>Pemegang</th><th className="c-origin">Asal</th><th>Status</th><th className="c-pct">Porsi</th></tr>
          </thead>
          <tbody>
            {d.rows.map((r) => {
              const nid = nodeForHolder(ix, group, r.h.holder);
              return <Row key={r.h.holder} r={r} d={d} hl={highlight === nid} onHover={onHover} groupStocks={groupStocks} onJumpStock={onJumpStock} nodeId={nid} />;
            })}
          </tbody>
        </table>
      ) : (
        <p className="muted small">Tidak ada pemegang berlabel atau pemegang di atas {BIG_UNLABELED}%.</p>
      )}
      {extra > 0 && (
        <details className="more">
          <summary>
            {d.minor.length > 0 && `${d.minor.length} pemegang lain di bawah ${BIG_UNLABELED}%`}
            {d.minor.length > 0 && removed.length > 0 && " · "}
            {removed.length > 0 && `${removed.length} keluar sejak ${fmtPeriod(changes!.diff.from)}`}
          </summary>
          <table className="ptable">
            <tbody>
              {d.minor.map((r) => (
                <Row key={r.h.holder} r={r} d={d} hl={false} onHover={() => {}} groupStocks={groupStocks} onJumpStock={onJumpStock} nodeId="" />
              ))}
              {removed.map((r) => (
                <tr key={`rm-${r.holder}`} className="removed" title="Ada di periode sebelumnya, tidak ada lagi di periode ini">
                  <td><s>{titleCase(r.holder_name)}</s></td>
                  <td className="c-origin" />
                  <td><div className="sub down">Keluar</div></td>
                  <td className="c-pct"><s>{fmtPct(r.pct)}</s></td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </article>
  );
}

export default function GroupDetail({ ix, group, changes, period, dark, onBack, onGuide, onToast, onJumpNode, onJumpStock }: Props) {
  const [highlight, setHighlight] = useState<string | null>(null);
  const [tab, setTab] = useState<"table" | "graph">("table");
  const name = useMemo(() => groupName(ix, group), [ix, group]);
  const details = useMemo(() => group.stocks.map((s) => stockDetail(ix, s.code, changes)), [ix, group, changes]);
  const graph = useMemo(() => groupGraph(ix, group), [ix, group]);
  const nNew = useMemo(() => groupLabelChanges(ix, group, changes), [ix, group, changes]);
  const n = group.stocks.length;
  const since = changes ? fmtPeriod(changes.diff.from).split(" ")[0] : "";

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      onToast("Tautan disalin");
    } catch {
      onToast("Gagal menyalin tautan");
    }
  };
  const download = () => {
    const blob = new Blob([groupCsv(ix, group, period)], { type: "text/csv;charset=utf-8" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = `grup-${group.id.replace(/^g-/, "")}-${period}.csv`;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  return (
    <main className="detail" data-tab={tab}>
      <nav className="crumbs small">
        <button className="link-btn" onClick={onBack}>Semua grup</button> <span className="muted">/ {name.name}</span>
      </nav>
      <div className="detail-head">
        <div>
          <h1>{name.name}</h1>
          <p className="lead">
            {n} saham terhubung melalui {group.holder_count} pemegang berlabel.
            {changes && nNew > 0 && ` ${numWord(nNew)} label baru sejak ${since}.`}
          </p>
          <p className="muted small">
            Grup ini terbentuk otomatis karena sahamnya berbagi pemegang berlabel. Ini bukan penetapan afiliasi secara hukum.{" "}
            <button className="link-btn" onClick={onGuide}>Lihat cara membaca</button>
          </p>
        </div>
        <div className="detail-actions">
          <button className="btn" onClick={copyLink}>Salin tautan</button>
          <button className="btn primary" onClick={download}>Unduh CSV</button>
        </div>
      </div>

      <div className="segs mobile-tabs" role="tablist">
        <button className={tab === "table" ? "seg on" : "seg"} onClick={() => setTab("table")} role="tab" aria-selected={tab === "table"}>Tabel</button>
        <button className={tab === "graph" ? "seg on" : "seg"} onClick={() => setTab("graph")} role="tab" aria-selected={tab === "graph"}>Peta</button>
      </div>

      <section className="card graph-card">
        <h2>Siapa memegang siapa</h2>
        <Suspense fallback={<div className="graph graph-loading muted">Memuat graph…</div>}>
          <GroupGraph
            key={tab /* di ponsel graph baru terlihat saat tab Peta dibuka: pasang ulang supaya ukurannya benar */}
            graph={graph}
            dark={dark}
            highlight={highlight}
            onHover={setHighlight}
            onJump={(nodeId) => onJumpNode(group.id, nodeId)}
          />
        </Suspense>
      </section>

      <section className="table-sec">
        <div className="sec-head">
          <h2>Rincian per emiten</h2>
          <span className="keys small muted" aria-hidden>
            <span><i className="key st-ctrl" />Pengendali</span>
            <span><i className="key st-aff" />Terafiliasi</span>
            <span><i className="key st-other" />Belum berlabel</span>
            <span><i className="key st-rest" />Tidak tercantum di laporan</span>
          </span>
        </div>
        <div className="panels">
          {details.map((d) => (
            <StockPanel key={d.stock.code} ix={ix} group={group} d={d} changes={changes} highlight={highlight} onHover={setHighlight} onJumpStock={onJumpStock} />
          ))}
        </div>
      </section>
    </main>
  );
}
