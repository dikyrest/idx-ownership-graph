"""Normalisasi nama pemegang, alias manual, dan deteksi akun kustodian/nominee."""

from __future__ import annotations

import csv
import re
from dataclasses import dataclass, field
from pathlib import Path

# Akun kustodian/nominee/rekening klien: nama yang sama dipakai banyak pemilik
# manfaat berbeda, sehingga tidak boleh dipakai untuk menyambungkan grup afiliasi.
CUSTODIAN_PATTERN = re.compile(
    r"\bS/A\b|\bA/C\b|NOMINEE|CUSTOD|\bBRANCH\b|\bCLIENTS?\b|PRIVATE BANKING|WEALTH MANAGEMENT"
    r"|\bUBS AG\b|\bLGT BANK\b|UOB KAY HIAN|CITIBANK|\bDBS BANK\b|DBS VICKERS|\bHSBC\b|JPMORGAN"
    r"|J\.?P\.? MORGAN|STATE STREET|\bBNY\b|BANK OF NEW YORK|CREDIT SUISSE|\bCS AG\b|JULIUS BAER"
    r"|BANK OF SINGAPORE|\bRBC\b|DEUTSCHE BK|DEUTSCHE BANK|\bBP2S\b|BNP PARIBAS|STANDARD CHARTERED"
    r"|MORGAN STANLEY|GOLDMAN SACHS|PHILLIP SECURITIES|OCBC SECURITIES|EFG BANK|PICTET"
    r"|LOMBARD ODIER|VONTOBEL|NORTHERN TRUST|CLEARSTREAM|EUROCLEAR"
)

_LEGAL_TOKENS = re.compile(r"\b(PT|TBK|PERSERO|THE)\b")


def holder_key(name: str) -> str:
    """Huruf besar + spasi dirapikan. Dipakai untuk mencocokkan entri file config."""
    return re.sub(r"\s+", " ", name).strip().upper()


def entity_key(name: str) -> str:
    """Identitas pemegang/emiten.

    KSEI menulis nama yang sama dengan format berbeda antar bulan, mis.
    "PT. AMAN DHITYA INVESTAMA" (Okt) vs "AMAN DHITYA INVESTAMA, PT" (Nov),
    "TASPEN" vs "PT TASPEN (PERSERO)". Kunci ini membuang tanda baca, isi kurung,
    dan token badan hukum (PT/TBK/PERSERO) supaya varian tersebut menyatu.
    """
    s = holder_key(name).replace("&", " AND ")
    s = re.sub(r"\(.*?\)", " ", s)
    s = re.sub(r"[.,\-/']", " ", s)
    s = _LEGAL_TOKENS.sub(" ", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s or holder_key(name)


def slugify(s: str) -> str:
    s = re.sub(r"[^A-Z0-9]+", "-", s.upper()).strip("-").lower()
    return s or "x"


@dataclass
class Config:
    aliases: dict[str, str] = field(default_factory=dict)  # holder_key(alias) -> canonical name
    custodian_force: set[str] = field(default_factory=set)
    custodian_exclude: set[str] = field(default_factory=set)

    def canonical(self, name: str) -> str:
        return self.aliases.get(holder_key(name), name)

    def is_custodian(self, name: str) -> bool:
        k = holder_key(name)
        if k in self.custodian_force:
            return True
        if k in self.custodian_exclude:
            return False
        return bool(CUSTODIAN_PATTERN.search(k))


def load_config(config_dir: str | Path) -> Config:
    """Baca config/holder_aliases.csv dan config/custodians.txt (keduanya opsional)."""
    d = Path(config_dir)
    cfg = Config()
    alias_file = d / "holder_aliases.csv"
    if alias_file.exists():
        with alias_file.open(newline="", encoding="utf-8") as f:
            for row in csv.DictReader(r for r in f if not r.lstrip().startswith("#")):
                alias = (row.get("alias") or "").strip()
                canon = (row.get("canonical") or "").strip()
                if alias and canon:
                    cfg.aliases[holder_key(alias)] = canon
    cust_file = d / "custodians.txt"
    if cust_file.exists():
        for line in cust_file.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            if line.startswith("+"):
                cfg.custodian_force.add(holder_key(line[1:]))
            elif line.startswith("-"):
                cfg.custodian_exclude.add(holder_key(line[1:]))
    return cfg
