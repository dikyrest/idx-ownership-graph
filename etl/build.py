"""Bangun dataset per periode (saham, pemegang, kepemilikan, grup afiliasi) dan diff antar periode."""

from __future__ import annotations

from collections import Counter, defaultdict
from dataclasses import dataclass, field

from .normalize import Config, entity_key, slugify
from .parse import Row

ROLE_RANK = {None: 0, "affiliate": 1, "controller": 2}


class _UnionFind:
    def __init__(self) -> None:
        self.parent: dict[str, str] = {}

    def find(self, x: str) -> str:
        self.parent.setdefault(x, x)
        while self.parent[x] != x:
            self.parent[x] = self.parent[self.parent[x]]
            x = self.parent[x]
        return x

    def union(self, a: str, b: str) -> None:
        ra, rb = self.find(a), self.find(b)
        if ra != rb:
            # Akar = string terkecil, supaya hasil deterministik.
            if rb < ra:
                ra, rb = rb, ra
            self.parent[rb] = ra


@dataclass
class _Holding:
    stock: str
    holder: str
    pct: float = 0.0
    shares: int = 0
    scripless: int = 0
    scrip: int = 0
    role: str | None = None
    accounts: int = 0


@dataclass
class _Holder:
    id: str
    names: Counter = field(default_factory=Counter)
    classifications: Counter = field(default_factory=Counter)
    local_foreign: Counter = field(default_factory=Counter)
    nationality: Counter = field(default_factory=Counter)
    domicile: Counter = field(default_factory=Counter)


def _top(c: Counter):
    if not c:
        return None
    # Paling sering; seri -> urutan alfabet, supaya deterministik.
    return sorted(c.items(), key=lambda kv: (-kv[1], kv[0]))[0][0]


def build_period(rows: list[Row], cfg: Config, notes: list[str] | None = None) -> dict:
    note = notes.append if notes is not None else (lambda _m: None)
    dates = sorted({r.date for r in rows})
    if len(dates) != 1:
        note(f"Lebih dari satu DATE dalam file: {[d.isoformat() for d in dates]}; dipakai yang terakhir")
    date = dates[-1]

    stocks: dict[str, dict] = {}
    holders: dict[str, _Holder] = {}
    holdings: dict[tuple[str, str], _Holding] = {}

    for r in rows:
        st = stocks.setdefault(r.share_code, {"code": r.share_code, "name": r.issuer_name})
        if not st["name"] and r.issuer_name:
            st["name"] = r.issuer_name

        canon = cfg.canonical(r.investor_name)
        hid = slugify(entity_key(canon))
        h = holders.setdefault(hid, _Holder(id=hid))
        h.names[r.investor_name] += 1
        for attr, val in (
            ("classifications", r.classification),
            ("local_foreign", r.local_foreign),
            ("nationality", r.nationality),
            ("domicile", r.domicile),
        ):
            if val:
                getattr(h, attr)[val] += 1

        key = (r.share_code, hid)
        hd = holdings.get(key)
        if hd is None:
            hd = holdings[key] = _Holding(stock=r.share_code, holder=hid)
        else:
            note(
                f"{r.share_code}: '{r.investor_name}' digabung dengan rekening lain milik entitas yang sama "
                f"(id {hid}); persentase dijumlahkan"
            )
        hd.pct = round(hd.pct + r.pct, 2)
        hd.shares += r.total
        hd.scripless += r.scripless
        hd.scrip += r.scrip
        hd.accounts += 1
        if ROLE_RANK[r.role] > ROLE_RANK[hd.role]:
            hd.role = r.role

    # Pemegang yang juga emiten (dicocokkan lewat entity_key nama emiten).
    issuer_by_key: dict[str, str] = {}
    for code, st in sorted(stocks.items()):
        issuer_by_key.setdefault(entity_key(st["name"]), code)

    holder_names = {hid: _top(h.names) for hid, h in holders.items()}
    custodian = {hid: any(cfg.is_custodian(n) for n in h.names) for hid, h in holders.items()}

    # ---- grup afiliasi: saham disambungkan lewat pemegang berlabel non-kustodian.
    uf = _UnionFind()
    labeled_by_stock: dict[str, list[_Holding]] = defaultdict(list)
    for hd in holdings.values():
        if hd.role:
            labeled_by_stock[hd.stock].append(hd)
            uf.find("S:" + hd.stock)
            if not custodian[hd.holder]:
                uf.union("S:" + hd.stock, "H:" + hd.holder)

    comp_stocks: dict[str, list[str]] = defaultdict(list)
    for code in labeled_by_stock:
        comp_stocks[uf.find("S:" + code)].append(code)

    groups: list[dict] = []
    stock_group: dict[str, str] = {}
    holder_groups: dict[str, list[str]] = defaultdict(list)
    for codes in comp_stocks.values():
        codes.sort()
        gid = "g-" + codes[0].lower()
        roles: dict[str, set] = defaultdict(set)
        stock_entries = []
        for code in codes:
            stock_group[code] = gid
            lab = labeled_by_stock[code]
            for hd in lab:
                roles[hd.holder].add(hd.role)
            stock_entries.append({"code": code, "labeled_pct": round(sum(hd.pct for hd in lab), 2)})
        stock_entries.sort(key=lambda s: (-s["labeled_pct"], s["code"]))
        controllers = sorted(h for h, rs in roles.items() if rs == {"controller"})
        affiliates = sorted(h for h, rs in roles.items() if rs == {"affiliate"})
        both = sorted(h for h, rs in roles.items() if len(rs) > 1)
        title_ids = controllers + both or affiliates
        title = ", ".join(sorted(holder_names[h] for h in title_ids))
        for h in roles:
            holder_groups[h].append(gid)
        groups.append(
            {
                "id": gid,
                "title": title,
                "stocks": stock_entries,
                "controllers": controllers,
                "affiliates": affiliates,
                "both": both,
                "holder_count": len(roles),
            }
        )
    groups.sort(key=lambda g: (-len(g["stocks"]), -g["holder_count"], g["id"]))

    # ---- output
    out_holdings = []
    per_stock: dict[str, list[_Holding]] = defaultdict(list)
    for hd in holdings.values():
        per_stock[hd.stock].append(hd)
    for code in sorted(per_stock):
        for hd in sorted(per_stock[code], key=lambda x: (-x.pct, x.holder)):
            rec = {
                "stock": hd.stock,
                "holder": hd.holder,
                "pct": hd.pct,
                "shares": hd.shares,
                "scripless": hd.scripless,
                "scrip": hd.scrip,
                "role": hd.role,
            }
            if hd.accounts > 1:
                rec["accounts"] = hd.accounts
            out_holdings.append(rec)

    out_stocks = []
    for code in sorted(stocks):
        hs = per_stock[code]
        ctrl = sum(hd.pct for hd in hs if hd.role == "controller")
        aff = sum(hd.pct for hd in hs if hd.role == "affiliate")
        total = round(sum(hd.pct for hd in hs), 2)
        if total > 100.01:
            note(f"{code}: total persentase pemegang >1% = {total} (>100)")
        out_stocks.append(
            {
                "code": code,
                "name": stocks[code]["name"],
                "holder_count": len(hs),
                "total_pct": total,
                "labeled_pct": round(ctrl + aff, 2),
                "controller_pct": round(ctrl, 2),
                "affiliate_pct": round(aff, 2),
                "group": stock_group.get(code),
            }
        )

    holder_roles: dict[str, set] = defaultdict(set)
    holder_stock_count: Counter = Counter()
    for hd in holdings.values():
        holder_stock_count[hd.holder] += 1
        if hd.role:
            holder_roles[hd.holder].add(hd.role)

    out_holders = []
    for hid in sorted(holders):
        h = holders[hid]
        rs = holder_roles.get(hid, set())
        role = "both" if len(rs) > 1 else (next(iter(rs)) if rs else None)
        rec = {
            "id": hid,
            "name": holder_names[hid],
            "classification": _top(h.classifications),
            "local_foreign": _top(h.local_foreign),
            "nationality": _top(h.nationality),
            "domicile": _top(h.domicile),
            "role": role,
            "stock_count": holder_stock_count[hid],
            "groups": sorted(holder_groups.get(hid, [])),
            "is_custodian": custodian[hid],
            "issuer_code": issuer_by_key.get(entity_key(cfg.canonical(holder_names[hid]))),
        }
        variants = sorted(h.names)
        if len(variants) > 1:
            rec["aliases"] = variants
        out_holders.append(rec)

    stats = {
        "rows": len(rows),
        "stocks": len(out_stocks),
        "holders": len(out_holders),
        "holdings": len(out_holdings),
        "labeled_holdings": sum(1 for h in out_holdings if h["role"]),
        "controller_holdings": sum(1 for h in out_holdings if h["role"] == "controller"),
        "affiliate_holdings": sum(1 for h in out_holdings if h["role"] == "affiliate"),
        "stocks_with_labels": len(labeled_by_stock),
        "groups": len(groups),
        "custodian_holders": sum(1 for v in custodian.values() if v),
    }
    return {
        "period": date.strftime("%Y-%m"),
        "date": date.isoformat(),
        "stats": stats,
        "stocks": out_stocks,
        "holders": out_holders,
        "holdings": out_holdings,
        "groups": groups,
    }


def diff_periods(prev: dict, cur: dict) -> dict:
    """Perubahan dari periode `prev` ke `cur`."""
    cur_names = {h["id"]: h["name"] for h in cur["holders"]}
    b_name = lambda hid: cur_names.get(hid, hid)  # noqa: E731
    pk = {(h["stock"], h["holder"]): h for h in prev["holdings"]}
    ck = {(h["stock"], h["holder"]): h for h in cur["holdings"]}

    added = [ck[k] for k in sorted(ck.keys() - pk.keys())]
    removed = [pk[k] for k in sorted(pk.keys() - ck.keys())]
    changed = []
    for k in sorted(pk.keys() & ck.keys()):
        a, b = pk[k], ck[k]
        if a["pct"] != b["pct"] or a["role"] != b["role"] or a["shares"] != b["shares"]:
            changed.append(
                {
                    "stock": k[0],
                    "holder": k[1],
                    "holder_name": b_name(k[1]),
                    "pct_prev": a["pct"],
                    "pct": b["pct"],
                    "shares_prev": a["shares"],
                    "shares": b["shares"],
                    "role_prev": a["role"],
                    "role": b["role"],
                }
            )

    # Nama disertakan supaya frontend bisa menampilkan pemegang/emiten yang sudah tidak ada
    # di periode berjalan tanpa memuat file periode sebelumnya.
    stock_name = {s["code"]: s["name"] for s in prev["stocks"]} | {s["code"]: s["name"] for s in cur["stocks"]}
    holder_name = {h["id"]: h["name"] for h in prev["holders"]} | {h["id"]: h["name"] for h in cur["holders"]}
    p_stocks = set(s["code"] for s in prev["stocks"])
    c_stocks = set(s["code"] for s in cur["stocks"])
    p_holders = set(h["id"] for h in prev["holders"])
    c_holders = set(h["id"] for h in cur["holders"])
    stocks_changed = sorted(
        {h["stock"] for h in added} | {h["stock"] for h in removed} | {h["stock"] for h in changed}
    )

    def slim(h):
        return {
            "stock": h["stock"],
            "holder": h["holder"],
            "holder_name": holder_name.get(h["holder"], h["holder"]),
            "pct": h["pct"],
            "role": h["role"],
        }

    def stock_ref(codes):
        return [{"code": c, "name": stock_name.get(c, "")} for c in sorted(codes)]

    def holder_ref(ids):
        return [{"id": i, "name": holder_name.get(i, i)} for i in sorted(ids)]

    return {
        "from": prev["period"],
        "to": cur["period"],
        "summary": {
            "stocks_changed": len(stocks_changed),
            "stocks_added": len(c_stocks - p_stocks),
            "stocks_removed": len(p_stocks - c_stocks),
            "holders_new": len(c_holders - p_holders),
            "holders_exited": len(p_holders - c_holders),
            "holdings_added": len(added),
            "holdings_removed": len(removed),
            "pct_changed": sum(1 for c in changed if c["pct"] != c["pct_prev"]),
            "role_changed": sum(1 for c in changed if c["role"] != c["role_prev"]),
        },
        "stocks_changed": stocks_changed,
        "stocks_added": stock_ref(c_stocks - p_stocks),
        "stocks_removed": stock_ref(p_stocks - c_stocks),
        "holders_new": holder_ref(c_holders - p_holders),
        "holders_exited": holder_ref(p_holders - c_holders),
        "holdings_added": [slim(h) for h in added],
        "holdings_removed": [slim(h) for h in removed],
        "holdings_changed": changed,
    }
