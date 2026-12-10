"""CLI: python -m etl [--raw data/raw] [--out data/processed] [--config config]

Membaca semua data/raw/*.xlsx (laporan KSEI kepemilikan >1%), menulis:
  data/processed/<YYYY-MM>.json           dataset per periode
  data/processed/diff_<A>_<B>.json        perubahan antar periode berurutan
  data/processed/index.json               daftar periode, diff, statistik, dan catatan perbaikan data
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

from .build import build_period, diff_periods
from .normalize import load_config
from .parse import ParseError, parse_workbook

ROOT = Path(__file__).resolve().parent.parent


def _write_json(path: Path, obj) -> None:
    path.write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")) + "\n", encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(prog="python -m etl", description=__doc__.split("\n\n")[0])
    ap.add_argument("--raw", type=Path, default=ROOT / "data" / "raw")
    ap.add_argument("--out", type=Path, default=ROOT / "data" / "processed")
    ap.add_argument("--config", type=Path, default=ROOT / "config")
    args = ap.parse_args(argv)

    files = sorted(args.raw.glob("*.xlsx"))
    if not files:
        print(f"Tidak ada file .xlsx di {args.raw}", file=sys.stderr)
        return 1
    cfg = load_config(args.config)
    args.out.mkdir(parents=True, exist_ok=True)

    periods: dict[str, dict] = {}
    index_periods = []
    for f in files:
        notes: list[str] = []
        try:
            rows = parse_workbook(f, notes)
        except ParseError as e:
            print(f"GAGAL {f.name}: {e}", file=sys.stderr)
            return 1
        data = build_period(rows, cfg, notes)
        p = data["period"]
        if p in periods:
            print(f"GAGAL: periode {p} muncul di lebih dari satu file ({f.name})", file=sys.stderr)
            return 1
        if f.stem != p:
            notes.append(f"Nama file {f.name} tidak sama dengan periode di dalamnya ({p})")
        periods[p] = data
        _write_json(args.out / f"{p}.json", data)
        index_periods.append(
            {"period": p, "date": data["date"], "file": f"{p}.json", "source": f.name, "stats": data["stats"], "notes": notes}
        )
        s = data["stats"]
        print(
            f"{p}: {s['rows']} baris, {s['stocks']} emiten, {s['holders']} pemegang, "
            f"{s['groups']} grup afiliasi, {len(notes)} catatan"
        )
        for n in notes:
            print(f"   - {n}")

    keys = sorted(periods)
    index_diffs = []
    for a, b in zip(keys, keys[1:]):
        d = diff_periods(periods[a], periods[b])
        name = f"diff_{a}_{b}.json"
        _write_json(args.out / name, d)
        index_diffs.append({"from": a, "to": b, "file": name, "summary": d["summary"]})
        print(f"diff {a} -> {b}: {d['summary']}")

    index = {
        "source": "KSEI - Kepemilikan saham di atas 1% (via IDX)",
        "latest": keys[-1],
        "periods": sorted(index_periods, key=lambda x: x["period"]),
        "diffs": index_diffs,
    }
    _write_json(args.out / "index.json", index)
    # Hapus file keluaran lama yang tidak lagi dihasilkan (mis. periode yang file mentahnya dihapus).
    keep = {"index.json"} | {p["file"] for p in index_periods} | {d["file"] for d in index_diffs}
    for old in args.out.glob("*.json"):
        if old.name not in keep:
            old.unlink()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
