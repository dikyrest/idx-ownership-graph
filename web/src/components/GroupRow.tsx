import { memo, useMemo } from "react";
import { groupName } from "../group";
import { groupHasLabelChanges, type ChangeIndex, type Indexed } from "../model";
import type { Group } from "../types";

interface Props {
  ix: Indexed;
  group: Group;
  changes: ChangeIndex | null;
  href: string;
  onOpen: (id: string) => void;
}

const MAX_CODES = 5;

/** Satu baris di daftar grup: nama singkat, kode saham, jumlah saham. Klik untuk membuka halaman grup. */
function GroupRow({ ix, group, changes, href, onOpen }: Props) {
  const name = useMemo(() => groupName(ix, group), [ix, group]);
  const codes = group.stocks.map((s) => s.code);
  const shown = codes.slice(0, MAX_CODES).join(", ");
  const rest = codes.length - MAX_CODES;
  const changed = groupHasLabelChanges(group, changes);
  return (
    <a
      className="grow"
      id={group.id}
      href={href}
      onClick={(e) => {
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
        e.preventDefault();
        onOpen(group.id);
      }}
      title={group.title}
    >
      <span className="grow-main">
        <span className="grow-name">
          {name.name}
          {name.others > 0 && <span className="muted"> +{name.others} pemegang</span>}
          {changed && <span className="chg chg-role" title="Ada perubahan pemegang berlabel dibanding periode sebelumnya">label berubah</span>}
        </span>
        <span className="grow-codes muted">{shown}{rest > 0 && `, dan ${rest} lainnya`}</span>
      </span>
      <span className="grow-count">{codes.length} saham</span>
      <span className="grow-go" aria-hidden>›</span>
    </a>
  );
}

export default memo(GroupRow);
