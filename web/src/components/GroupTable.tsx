import { Fragment } from "react";
import {
  fmtDelta, fmtPct, holderNodeId, holderSections, holdingKey, ROLE_LABEL, stockNodeId, stockSections,
  type ChangeIndex, type Indexed, type RowOpts,
} from "../model";
import type { Group, Holder, Holding } from "../types";

export type TableView = "stocks" | "holders";

interface Props {
  ix: Indexed;
  group: Group;
  opts: RowOpts;
  view: TableView;
  onView: (v: TableView) => void;
  changes: ChangeIndex | null;
  highlight: string | null;
  onHover: (nodeId: string | null) => void;
  onJumpStock: (code: string) => void;
}

export function RoleBadge({ role }: { role: string | null }) {
  return <span className={`badge role-${role ?? "other"}`}>{ROLE_LABEL[role ?? "other"]}</span>;
}

export function ChangeNote({ h, changes }: { h: Holding; changes: ChangeIndex | null }) {
  const c = changes?.byHolding.get(holdingKey(h.stock, h.holder));
  if (!c) return null;
  if (c.kind === "added") return <span className="chg chg-new" title="Belum ada di periode sebelumnya">baru</span>;
  return (
    <>
      {c.roleChanged && (
        <span className="chg chg-role" title="Label berubah dibanding periode sebelumnya">
          {ROLE_LABEL[c.rolePrev ?? "null"]} → {ROLE_LABEL[h.role ?? "null"]}
        </span>
      )}
      {c.pctDelta !== 0 && (
        <span className={`chg ${c.pctDelta > 0 ? "chg-up" : "chg-down"}`} title={`Sebelumnya ${fmtPct(c.pctPrev)}`}>
          {fmtDelta(c.pctDelta)}
        </span>
      )}
    </>
  );
}

function HolderTags({ holder, onJumpStock, groupStocks }: { holder: Holder; onJumpStock: (c: string) => void; groupStocks: Set<string> }) {
  return (
    <>
      {holder.is_custodian && <span className="badge tag" title="Akun kustodian/nominee: tidak dipakai untuk menyambungkan grup">Kustodian</span>}
      {holder.issuer_code && !groupStocks.has(holder.issuer_code) && (
        <button className="badge tag link" onClick={(e) => { e.stopPropagation(); onJumpStock(holder.issuer_code!); }} title="Pemegang ini juga emiten; buka grupnya">
          Emiten {holder.issuer_code} ↗
        </button>
      )}
      {holder.issuer_code && groupStocks.has(holder.issuer_code) && (
        <span className="badge tag" title="Pemegang ini juga emiten di grup ini">= {holder.issuer_code}</span>
      )}
    </>
  );
}

const Bar = ({ pct, role }: { pct: number; role: string | null }) => (
  <span className={`bar bar-${role ?? "other"}`} style={{ width: `${Math.min(100, pct)}%` }} />
);

export default function GroupTable({ ix, group, opts, view, onView, changes, highlight, onHover, onJumpStock }: Props) {
  const stockSecs = stockSections(ix, group, opts);
  const holderSecs = holderSections(ix, group, opts);
  const groupStocks = new Set(group.stocks.map((s) => s.code));
  const hov = (id: string | null) => () => onHover(id);
  const labeledHolderCount = group.holder_count;

  return (
    <div className="gtable">
      <div className="gtable-views">
        <span className="caps">Tampilan</span>
        <button className={view === "stocks" ? "seg on" : "seg"} onClick={() => onView("stocks")}>
          Saham {group.stocks.length}
        </button>
        <button className={view === "holders" ? "seg on" : "seg"} onClick={() => onView("holders")}>
          Pemegang {labeledHolderCount}
        </button>
      </div>
      <table>
        <thead>
          <tr>
            <th className="c-code">Kode</th>
            <th>{view === "stocks" ? "Emiten / Pemegang berlabel" : "Pemegang / Saham"}</th>
            <th className="c-pct">%</th>
          </tr>
        </thead>
        <tbody>
          {view === "stocks" &&
            stockSecs.map(({ stock, labeledPct, labeledCount, rows }) => {
              const removed = (changes?.removedByStock.get(stock.code) ?? []).filter((r) => r.role || opts.showOthers);
              return (
                <Fragment key={stock.code}>
                  <tr
                    className={`row-stock${highlight === stockNodeId(stock.code) ? " hl" : ""}`}
                    onMouseEnter={hov(stockNodeId(stock.code))}
                    onMouseLeave={hov(null)}
                  >
                    <td className="c-code"><span className="code">{stock.code}</span></td>
                    <td>
                      <strong>{stock.name}</strong> <span className="muted">{labeledCount} berlabel</span>
                      {stock.total_pct > labeledPct && (
                        <span className="muted small"> · total pemegang &gt;1%: {fmtPct(stock.total_pct)}</span>
                      )}
                    </td>
                    <td className="c-pct"><strong>{fmtPct(labeledPct)}</strong></td>
                  </tr>
                  {rows.map((h) => {
                    const holder = ix.holder.get(h.holder)!;
                    const nid = holderNodeId(h.holder);
                    return (
                      <tr
                        key={h.holder}
                        className={`row-holder${h.role ? "" : " other"}${highlight === nid ? " hl" : ""}`}
                        onMouseEnter={hov(nid)}
                        onMouseLeave={hov(null)}
                      >
                        <td className="c-bar" colSpan={2}>
                          <Bar pct={h.pct} role={h.role} />
                          <span className="cell">
                            {holder.name} <RoleBadge role={h.role} />
                            <HolderTags holder={holder} onJumpStock={onJumpStock} groupStocks={groupStocks} />
                            {h.accounts && <span className="muted small" title="Gabungan beberapa rekening"> ({h.accounts} rekening)</span>}
                            <ChangeNote h={h} changes={changes} />
                          </span>
                        </td>
                        <td className="c-pct">{fmtPct(h.pct)}</td>
                      </tr>
                    );
                  })}
                  {removed.map((r) => (
                    <tr key={`rm-${r.holder}`} className="row-holder removed" title="Ada di periode sebelumnya, tidak ada lagi di periode ini">
                      <td colSpan={2} className="c-bar">
                        <span className="cell">
                          <s>{r.holder_name}</s> <RoleBadge role={r.role} /> <span className="chg chg-down">keluar</span>
                        </span>
                      </td>
                      <td className="c-pct"><s>{fmtPct(r.pct)}</s></td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
          {view === "holders" &&
            holderSecs.map(({ holder, role, rows }) => {
              const nid = holderNodeId(holder.id);
              return (
                <Fragment key={holder.id}>
                  <tr className={`row-stock${highlight === nid ? " hl" : ""}`} onMouseEnter={hov(nid)} onMouseLeave={hov(null)}>
                    <td className="c-code" />
                    <td>
                      <strong>{holder.name}</strong> <RoleBadge role={role} />
                      <HolderTags holder={holder} onJumpStock={onJumpStock} groupStocks={groupStocks} />
                      <span className="muted small">
                        {" "}· {rows.length} saham di grup ini
                        {holder.stock_count > rows.length && ` · ${holder.stock_count} saham total`}
                        {holder.classification && ` · ${holder.classification}`}
                      </span>
                    </td>
                    <td />
                  </tr>
                  {rows.map((h) => (
                    <tr
                      key={h.stock}
                      className={`row-holder${h.role ? "" : " other"}${highlight === stockNodeId(h.stock) ? " hl" : ""}`}
                      onMouseEnter={hov(stockNodeId(h.stock))}
                      onMouseLeave={hov(null)}
                    >
                      <td className="c-bar" colSpan={2}>
                        <Bar pct={h.pct} role={h.role} />
                        <span className="cell">
                          <span className="code">{h.stock}</span> {ix.stock.get(h.stock)?.name} <RoleBadge role={h.role} />
                          <ChangeNote h={h} changes={changes} />
                        </span>
                      </td>
                      <td className="c-pct">{fmtPct(h.pct)}</td>
                    </tr>
                  ))}
                </Fragment>
              );
            })}
        </tbody>
      </table>
    </div>
  );
}
