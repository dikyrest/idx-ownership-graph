"""Baca file Excel KSEI "kepemilikan saham di atas 1%" menjadi daftar record bersih.

Masalah yang ditangani:
- Posisi baris header berbeda antar bulan (dicari baris yang diawali "DATE").
- Kolom kosong ekstra di kanan tabel.
- Kode saham "TRUE" terbaca Excel sebagai boolean True.
- Sel TOTAL_HOLDING_SHARES berisi rumus teks (=SUM(...)) -> dihitung ulang.
- Label CONTROLLER_OR_AFFILIATE null -> diperlakukan sebagai kosong.
"""

from __future__ import annotations

import datetime as dt
import re
from dataclasses import dataclass
from pathlib import Path

import openpyxl

REQUIRED_COLUMNS = [
    "DATE",
    "SHARE_CODE",
    "ISSUER_NAME",
    "INVESTOR_NAME",
    "INVESTOR_CLASSIFICATION",
    "CONTROLLER_OR_AFFILIATE",
    "LOCAL_FOREIGN",
    "NATIONALITY",
    "DOMICILE",
    "HOLDINGS_SCRIPLESS",
    "HOLDINGS_SCRIP",
    "TOTAL_HOLDING_SHARES",
    "PERCENTAGE",
]

ROLE_MAP = {
    "CONTROLLER": "controller",
    "AFFILIATE OF THE CONTROLLER": "affiliate",
}


@dataclass
class Row:
    date: dt.date
    share_code: str
    issuer_name: str
    investor_name: str
    classification: str | None
    role: str | None  # "controller" | "affiliate" | None
    local_foreign: str | None
    nationality: str | None
    domicile: str | None
    scripless: int
    scrip: int
    total: int
    pct: float


class ParseError(ValueError):
    pass


def _clean_str(v) -> str | None:
    if v is None:
        return None
    s = re.sub(r"\s+", " ", str(v)).strip()
    return s or None


def _share_code(v, notes: list[str] | None = None) -> str:
    # Excel mengubah teks "TRUE"/"FALSE" menjadi boolean.
    if isinstance(v, bool):
        code = "TRUE" if v else "FALSE"
        if notes is not None:
            notes.append(f"SHARE_CODE boolean {v!r} dikembalikan menjadi {code!r}")
        return code
    s = _clean_str(v)
    if not s:
        raise ParseError("SHARE_CODE kosong")
    return s.upper()


def _int(v) -> int:
    if v is None or v == "":
        return 0
    if isinstance(v, (int, float)):
        return int(v)
    s = str(v).strip().replace(",", "")
    return int(float(s))


def _role(v) -> str | None:
    s = _clean_str(v)
    if not s:
        return None
    s = s.upper()
    if s not in ROLE_MAP:
        raise ParseError(f"Nilai CONTROLLER_OR_AFFILIATE tidak dikenal: {s!r}")
    return ROLE_MAP[s]


def _date(v) -> dt.date:
    if isinstance(v, dt.datetime):
        return v.date()
    if isinstance(v, dt.date):
        return v
    return dt.datetime.strptime(str(v).strip()[:10], "%Y-%m-%d").date()


def parse_workbook(path: str | Path, notes: list[str] | None = None) -> list[Row]:
    """Kembalikan baris data. Setiap perbaikan data dicatat ke `notes` bila diberikan."""
    note = notes.append if notes is not None else (lambda _m: None)
    wb = openpyxl.load_workbook(path, read_only=True, data_only=False)
    try:
        ws = wb.worksheets[0]
        it = ws.iter_rows(values_only=True)
        header = None
        for r in it:
            if r and r[0] == "DATE":
                header = [(_clean_str(c) or "").upper() for c in r]
                break
        if header is None:
            raise ParseError(f"Baris header (DATE, SHARE_CODE, ...) tidak ditemukan di {path}")
        missing = [c for c in REQUIRED_COLUMNS if c not in header]
        if missing:
            raise ParseError(f"Kolom hilang di {path}: {missing}")
        idx = {c: header.index(c) for c in REQUIRED_COLUMNS}

        rows: list[Row] = []
        for r in it:
            if r is None or all(c is None or c == "" for c in r):
                continue
            g = lambda c: r[idx[c]] if idx[c] < len(r) else None  # noqa: E731
            code = _share_code(g("SHARE_CODE"), notes)
            investor = _clean_str(g("INVESTOR_NAME")) or ""
            scripless = _int(g("HOLDINGS_SCRIPLESS"))
            scrip = _int(g("HOLDINGS_SCRIP"))
            raw_total = g("TOTAL_HOLDING_SHARES")
            if isinstance(raw_total, (int, float)):
                total = int(raw_total)
            else:
                # Rumus teks atau kosong: hitung ulang.
                total = scripless + scrip
                note(f"{code} / {investor}: TOTAL_HOLDING_SHARES bukan angka ({raw_total!r}), dihitung ulang = {total}")
            raw_role = g("CONTROLLER_OR_AFFILIATE")
            if raw_role is None:
                note(f"{code} / {investor}: CONTROLLER_OR_AFFILIATE null, dianggap kosong")
            rows.append(
                Row(
                    date=_date(g("DATE")),
                    share_code=code,
                    issuer_name=_clean_str(g("ISSUER_NAME")) or "",
                    investor_name=investor,
                    classification=_clean_str(g("INVESTOR_CLASSIFICATION")),
                    role=_role(raw_role),
                    local_foreign=_clean_str(g("LOCAL_FOREIGN")),
                    nationality=_clean_str(g("NATIONALITY")),
                    domicile=_clean_str(g("DOMICILE")),
                    scripless=scripless,
                    scrip=scrip,
                    total=total,
                    pct=round(float(g("PERCENTAGE") or 0), 2),
                )
            )
    finally:
        wb.close()
    if not rows:
        raise ParseError(f"Tidak ada baris data di {path}")
    return rows
