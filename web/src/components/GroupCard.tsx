import { lazy, memo, Suspense, useMemo, useState } from "react";
import { fmtPct, graphElements, groupHasLabelChanges, type ChangeIndex, type Indexed, type RowOpts } from "../model";
import type { Group } from "../types";
import GroupTable, { type TableView } from "./GroupTable";

interface Props {
  ix: Indexed;
  group: Group;
  open: boolean;
  onToggle: (id: string) => void;
  opts: RowOpts;
  changes: ChangeIndex | null;
  dark: boolean;
  onJumpNode: (groupId: string, nodeId: string) => void;
  onJumpStock: (code: string) => void;
}

// Cytoscape (~450 kB) baru dimuat saat grup pertama dibuka.
const GroupGraph = lazy(() => import("./GroupGraph"));

const MAX_BADGES = 4;

function GroupCard({ ix, group, open, onToggle, opts, changes, dark, onJumpNode, onJumpStock }: Props) {
  const [view, setView] = useState<TableView>("stocks");
  const [highlight, setHighlight] = useState<string | null>(null);
  const nCtrl = group.controllers.length;
  const nAff = group.affiliates.length;
  const nBoth = group.both.length;
  const changed = groupHasLabelChanges(group, changes);
  const graph = useMemo(() => (open ? graphElements(ix, group, opts) : []), [open, ix, group, opts]);

  return (
    <section className={`gcard${open ? " open" : ""}`} id={group.id}>
      <button className="ghead" onClick={() => onToggle(group.id)} aria-expanded={open}>
        <span className="caret">{open ? "▼" : "▶"}</span>
        <span className="gtitle" title={group.title}>{group.title || "(tanpa nama)"}</span>
        <span className="gbadges">
          {group.stocks.slice(0, MAX_BADGES).map((s) => (
            <span key={s.code} className="sbadge">
              {s.code} <b>{fmtPct(s.labeled_pct)}</b>
            </span>
          ))}
          {group.stocks.length > MAX_BADGES && <span className="sbadge more">+{group.stocks.length - MAX_BADGES}</span>}
        </span>
        <span className="gmeta">
          {changed && <span className="chg chg-role" title="Ada perubahan pemegang berlabel dibanding periode sebelumnya">Δ label</span>}
          {[nCtrl && `${nCtrl} pengendali`, nAff && `${nAff} terafiliasi`, nBoth && `${nBoth} keduanya`]
            .filter(Boolean)
            .join(" · ")}
        </span>
        <span className="gcount">{group.stocks.length} saham</span>
      </button>
      {open && (
        <div className="gbody">
          <GroupTable
            ix={ix}
            group={group}
            opts={opts}
            view={view}
            onView={setView}
            changes={changes}
            highlight={highlight}
            onHover={setHighlight}
            onJumpStock={onJumpStock}
          />
          <Suspense fallback={<div className="graph graph-loading muted">Memuat graph…</div>}>
            <GroupGraph
              graph={graph}
              showOthers={opts.showOthers}
              dark={dark}
              highlight={highlight}
              onHover={setHighlight}
              onJump={(nodeId) => onJumpNode(group.id, nodeId)}
            />
          </Suspense>
        </div>
      )}
    </section>
  );
}

export default memo(GroupCard);
