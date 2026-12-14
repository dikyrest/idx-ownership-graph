import { fmtDelta, fmtPct, holdingKey, ROLE_LABEL, type ChangeIndex } from "../model";
import type { Holding } from "../types";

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
