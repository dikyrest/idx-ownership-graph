import { lazy, memo, Suspense, useMemo, useState } from "react";
import {
  fmtInt, fmtPct, holderNodeId, stockGraphElements, stockNodeId, summarizeStock, type ChangeIndex, type Indexed,
} from "../model";
import { ChangeNote, RoleBadge } from "./GroupTable";

interface Props {
  ix: Indexed;
  code: string;
  open: boolean;
  onToggle: (id: string) => void;
  changes: ChangeIndex | null;
  dark: boolean;
  onOpenGroup: (groupId: string) => void;
  onJumpStock: (code: string) => void;
}

const GroupGraph = lazy(() => import("./GroupGraph"));

export const stockCardId = (code: string) => `s-${code.toLowerCase()}`;

const TOP_LABEL = { controller: "Pengendali", affiliate: "Terafiliasi utama", other: "Pemegang terbesar" };

/** Bar komposisi: pengendali, terafiliasi, pemegang >1% lain, sisanya publik/<1%. */
function Composition({ ctrl, aff, other }: { ctrl: number; aff: number; other: number }) {
  const rest = Math.max(0, 100 - ctrl - aff - other);
  const title =
    `Pengendali ${fmtPct(ctrl)} · Terafiliasi ${fmtPct(aff)} · Pemegang >1% lain ${fmtPct(other)} · Publik/<1% ${fmtPct(rest)}`;
  return (
    <span className="comp" title={title} aria-label={title}>
      <i className="comp-ctrl" style={{ width: `${ctrl}%` }} />
      <i className="comp-aff" style={{ width: `${aff}%` }} />
      <i className="comp-other" style={{ width: `${other}%` }} />
    </span>
  );
}

function StockCard({ ix, code, open, onToggle, changes, dark, onOpenGroup, onJumpStock }: Props) {
  const sum = useMemo(() => summarizeStock(ix, code, changes), [ix, code, changes]);
  const { stock, top } = sum;
  const group = stock.group ? ix.group.get(stock.group) : null;
  const [highlight, setHighlight] = useState<string | null>(null);
  const graph = useMemo(() => (open ? stockGraphElements(ix, code) : []), [open, ix, code]);
  const rows = ix.holdingsByStock.get(code) ?? [];
  const removed = changes?.removedByStock.get(code) ?? [];
  const id = stockCardId(code);

  return (
    <section className={`gcard scard${open ? " open" : ""}`} id={id}>
      <button className="ghead shead" onClick={() => onToggle(id)} aria-expanded={open}>
        <span className="caret">{open ? "▼" : "▶"}</span>
        <span className="code">{code}</span>
        <span className="sname" title={stock.name}>{stock.name}</span>
        <span className="stop" title={top ? `${TOP_LABEL[top.kind]}: ${top.holder.name}` : undefined}>
          {top ? (
            <>
              <span className="caps">{TOP_LABEL[top.kind]}</span>
              <span className="stop-name">{top.holder.name}</span> <b>{fmtPct(top.holding.pct)}</b>
            </>
          ) : (
            <span className="muted">Tidak ada pemegang &gt;1%</span>
          )}
        </span>
        <Composition ctrl={stock.controller_pct} aff={stock.affiliate_pct} other={sum.otherPct} />
        <span className="schg">
          {sum.labelChanged && <span className="chg chg-role" title="Ada perubahan pemegang berlabel dibanding periode sebelumnya">Δ label</span>}
          {sum.added > 0 && <span className="chg chg-new" title="Pemegang >1% baru dibanding periode sebelumnya">+{sum.added} baru</span>}
          {sum.removed > 0 && <span className="chg chg-down" title="Pemegang >1% yang keluar dibanding periode sebelumnya">−{sum.removed} keluar</span>}
        </span>
        <span className="sholders">{stock.holder_count} pemegang</span>
        {group ? (
          <span
            className="sgroup"
            role="link"
            tabIndex={0}
            title={`Buka grup: ${group.title}`}
            onClick={(e) => { e.stopPropagation(); onOpenGroup(group.id); }}
            onKeyDown={(e) => { if (e.key === "Enter") { e.stopPropagation(); e.preventDefault(); onOpenGroup(group.id); } }}
          >
            <span className="sgroup-name">{group.title}</span> · {group.stocks.length} saham ↗
          </span>
        ) : (
          <span className="sgroup none" title="Tidak ada pemegang berlabel pengendali/afiliasi">Tanpa grup</span>
        )}
      </button>
      {open && (
        <div className="gbody">
          <div className="gtable">
            <div className="gtable-views">
              <span className="muted small">
                Total pemegang &gt;1%: <b>{fmtPct(stock.total_pct)}</b> · berlabel: <b>{fmtPct(stock.labeled_pct)}</b>
              </span>
              <span className="spacer" />
              {group && <button className="btn" onClick={() => onOpenGroup(group.id)}>Buka grupnya ↗</button>}
            </div>
            <table>
              <thead>
                <tr>
                  <th>Pemegang</th>
                  <th className="c-num">Lembar</th>
                  <th className="c-pct">%</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((h) => {
                  const holder = ix.holder.get(h.holder)!;
                  const nid = holderNodeId(h.holder);
                  return (
                    <tr
                      key={h.holder}
                      className={`row-holder${h.role ? "" : " other"}${highlight === nid ? " hl" : ""}`}
                      onMouseEnter={() => setHighlight(nid)}
                      onMouseLeave={() => setHighlight(null)}
                    >
                      <td className="c-bar">
                        <span className={`bar bar-${h.role ?? "other"}`} style={{ width: `${Math.min(100, h.pct)}%` }} />
                        <span className="cell">
                          {holder.name} <RoleBadge role={h.role} />
                          {holder.is_custodian && <span className="badge tag" title="Akun kustodian/nominee">Kustodian</span>}
                          {holder.issuer_code && holder.issuer_code !== code && (
                            <button className="badge tag link" onClick={() => onJumpStock(holder.issuer_code!)} title="Pemegang ini juga emiten; buka barisnya">
                              Emiten {holder.issuer_code} ↗
                            </button>
                          )}
                          {h.accounts && <span className="muted small" title="Gabungan beberapa rekening"> ({h.accounts} rekening)</span>}
                          <ChangeNote h={h} changes={changes} />
                        </span>
                      </td>
                      <td className="c-num">{fmtInt(h.shares)}</td>
                      <td className="c-pct">{fmtPct(h.pct)}</td>
                    </tr>
                  );
                })}
                {removed.map((r) => (
                  <tr key={`rm-${r.holder}`} className="row-holder removed" title="Ada di periode sebelumnya, tidak ada lagi di periode ini">
                    <td className="c-bar">
                      <span className="cell">
                        <s>{r.holder_name}</s> <RoleBadge role={r.role} /> <span className="chg chg-down">keluar</span>
                      </span>
                    </td>
                    <td />
                    <td className="c-pct"><s>{fmtPct(r.pct)}</s></td>
                  </tr>
                ))}
                {!rows.length && !removed.length && (
                  <tr><td colSpan={3} className="muted center">Tidak ada pemegang &gt;1%</td></tr>
                )}
              </tbody>
            </table>
          </div>
          <Suspense fallback={<div className="graph graph-loading muted">Memuat graph…</div>}>
            <GroupGraph
              graph={graph}
              showOthers={rows.some((h) => !h.role)}
              jumpHint="Klik 2× saham untuk membuka barisnya"
              dark={dark}
              highlight={highlight}
              onHover={setHighlight}
              onJump={(nodeId) => {
                if (nodeId.startsWith("s:") && nodeId !== stockNodeId(code)) onJumpStock(nodeId.slice(2));
              }}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}

export default memo(StockCard);
