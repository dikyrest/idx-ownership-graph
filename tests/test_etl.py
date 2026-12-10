import datetime as dt
import json
from pathlib import Path

import openpyxl
import pytest

from etl.__main__ import main
from etl.build import build_period, diff_periods
from etl.normalize import Config, entity_key, load_config
from etl.parse import ParseError, parse_workbook

ROOT = Path(__file__).resolve().parent.parent
HEADER = [
    "DATE", "SHARE_CODE", "ISSUER_NAME", "INVESTOR_NAME", "INVESTOR_CLASSIFICATION",
    "CONTROLLER_OR_AFFILIATE", "LOCAL_FOREIGN", "NATIONALITY", "DOMICILE",
    "HOLDINGS_SCRIPLESS", "HOLDINGS_SCRIP", "TOTAL_HOLDING_SHARES", "PERCENTAGE",
]


def make_xlsx(path, rows, date=dt.datetime(2026, 10, 30), preamble=4, extra_col=False):
    wb = openpyxl.Workbook()
    ws = wb.active
    for i in range(preamble):
        ws.append(["*Penafian ..." if i == 0 else None])
    ws.append(HEADER + ([None] if extra_col else []))
    for r in rows:
        code, issuer, investor, role, pct, *rest = r
        scripless = rest[0] if rest else 1000
        total = rest[1] if len(rest) > 1 else scripless
        ws.append([date, code, issuer, investor, "Corporate", role, "L", None, "INDONESIA",
                   scripless, 0, total, pct] + ([None] if extra_col else []))
    wb.save(path)
    return path


C, A = "CONTROLLER", "AFFILIATE OF THE CONTROLLER"


def test_parse_header_detection_and_fixes(tmp_path):
    p = make_xlsx(tmp_path / "x.xlsx", [
        ("AAAA", "ALPHA Tbk", "PT  FOO  INDAH", C, 50.123),
        (True, "TRINITI DINAMIK Tbk", "BAR", None, 10.0),            # kode TRUE jadi boolean
        ("BBBB", "BETA Tbk", "BAZ", "", 5.0, 100, "=SUM(J8:K8)"),     # rumus teks
    ], preamble=5, extra_col=True)
    notes = []
    rows = parse_workbook(p, notes)
    assert [r.share_code for r in rows] == ["AAAA", "TRUE", "BBBB"]
    assert rows[0].investor_name == "PT FOO INDAH"
    assert rows[0].role == "controller" and rows[0].pct == 50.12
    assert rows[1].role is None  # null -> None
    assert rows[2].total == 100
    assert any("boolean" in n for n in notes)
    assert any("dihitung ulang" in n for n in notes)
    assert any("null" in n for n in notes)


def test_parse_rejects_unknown_role_and_missing_header(tmp_path):
    with pytest.raises(ParseError):
        parse_workbook(make_xlsx(tmp_path / "a.xlsx", [("AAAA", "A", "X", "BOSS", 2.0)]))
    wb = openpyxl.Workbook()
    wb.active.append(["bukan header"])
    wb.save(tmp_path / "b.xlsx")
    with pytest.raises(ParseError):
        parse_workbook(tmp_path / "b.xlsx")


def test_entity_key_merges_ksei_name_variants():
    assert entity_key("PT. AMAN DHITYA INVESTAMA") == entity_key("AMAN DHITYA INVESTAMA, PT")
    assert entity_key("TASPEN") == entity_key("PT TASPEN (PERSERO)")
    assert entity_key("MULTIPOLAR,PT,TBK") == entity_key("PT MULTIPOLAR TBK")
    assert entity_key("BUDIJANTO  TIRTAWISATA") == "BUDIJANTO TIRTAWISATA"
    assert entity_key("PT") == "PT"  # tidak boleh jadi string kosong


def test_custodian_detection_and_overrides():
    cfg = Config()
    assert cfg.is_custodian("UBS AG SINGAPORE BRANCH")
    assert cfg.is_custodian("CS AG SINGAPORE S/A PT LUCASTA MURNI CEMERLANG-2023904008")
    assert not cfg.is_custodian("PT BANK MAYBANK INDONESIA TBK")
    assert not cfg.is_custodian("OCBC OVERSEAS INVESTMENTS PTE. LTD")
    cfg.custodian_exclude.add("UBS AG SINGAPORE BRANCH")
    cfg.custodian_force.add("PT FOO")
    assert not cfg.is_custodian("ubs ag  singapore branch")
    assert cfg.is_custodian("PT FOO")


def test_load_config(tmp_path):
    (tmp_path / "holder_aliases.csv").write_text("# komentar\nalias,canonical\nPT FOOO,PT FOO\n")
    (tmp_path / "custodians.txt").write_text("# x\n+PT ZED\n-UBS AG SINGAPORE BRANCH\n")
    cfg = load_config(tmp_path)
    assert cfg.canonical("pt fooo") == "PT FOO"
    assert cfg.is_custodian("PT ZED") and not cfg.is_custodian("UBS AG SINGAPORE BRANCH")


def _period(tmp_path, rows, name="p.xlsx", **kw):
    notes = []
    return build_period(parse_workbook(make_xlsx(tmp_path / name, rows, **kw)), Config(), notes), notes


def test_groups_link_via_shared_labeled_holders(tmp_path):
    d, _ = _period(tmp_path, [
        ("AAAA", "ALPHA Tbk", "PT INDUK", C, 60.0),
        ("AAAA", "ALPHA Tbk", "BUDI", A, 5.0),
        ("AAAA", "ALPHA Tbk", "PUBLIK", "", 3.0),
        ("BBBB", "BETA Tbk", "PT ALPHA TBK", C, 70.0),
        ("BBBB", "BETA Tbk", "BUDI", A, 4.0),        # BUDI menyambungkan AAAA-BBBB
        ("CCCC", "GAMMA Tbk", "PUBLIK", "", 9.0),    # pemegang tak berlabel tidak menyambungkan
        ("DDDD", "DELTA Tbk", "TANPA LABEL", "", 2.0),
    ])
    gs = {g["id"]: g for g in d["groups"]}
    assert set(gs) == {"g-aaaa"}
    g = gs["g-aaaa"]
    # Diurutkan dari % berlabel terbesar.
    assert [(s["code"], s["labeled_pct"]) for s in g["stocks"]] == [("BBBB", 74.0), ("AAAA", 65.0)]
    assert g["controllers"] == ["alpha", "induk"] and g["affiliates"] == ["budi"]
    assert g["title"] == "PT ALPHA TBK, PT INDUK"
    st = {s["code"]: s for s in d["stocks"]}
    assert st["AAAA"]["group"] == "g-aaaa" and st["DDDD"]["group"] is None
    assert st["AAAA"]["total_pct"] == 68.0 and st["AAAA"]["controller_pct"] == 60.0
    h = {x["id"]: x for x in d["holders"]}
    assert h["alpha"]["issuer_code"] == "AAAA"   # pemegang yang juga emiten
    assert h["publik"]["groups"] == []


def test_custodian_does_not_merge_groups_and_both_role(tmp_path):
    d, _ = _period(tmp_path, [
        ("AAAA", "ALPHA Tbk", "UBS AG SINGAPORE BRANCH", A, 5.0),
        ("AAAA", "ALPHA Tbk", "SITI", C, 40.0),
        ("BBBB", "BETA Tbk", "UBS AG SINGAPORE BRANCH", A, 6.0),
        ("BBBB", "BETA Tbk", "SITI", A, 3.0),
        ("CCCC", "GAMMA Tbk", "UBS AG SINGAPORE BRANCH", A, 7.0),
    ])
    gs = {g["id"]: g for g in d["groups"]}
    assert set(gs) == {"g-aaaa", "g-cccc"}       # CCCC tidak ikut tersambung lewat kustodian
    assert gs["g-aaaa"]["both"] == ["siti"]
    h = {x["id"]: x for x in d["holders"]}
    ubs = h["ubs-ag-singapore-branch"]
    assert ubs["is_custodian"] and ubs["groups"] == ["g-aaaa", "g-cccc"]


def test_same_entity_multiple_accounts_are_summed(tmp_path):
    d, notes = _period(tmp_path, [
        ("ALKA", "ALAKASA Tbk", "GESIT PERKASA, PT", C, 14.44, 100),
        ("ALKA", "ALAKASA Tbk", "PT GESIT PERKASA", "", 69.36, 400),
    ])
    (hd,) = d["holdings"]
    assert hd["pct"] == 83.8 and hd["shares"] == 500 and hd["role"] == "controller" and hd["accounts"] == 2
    assert d["holders"][0]["aliases"] == ["GESIT PERKASA, PT", "PT GESIT PERKASA"]
    assert any("digabung" in n for n in notes)


def test_diff(tmp_path):
    a, _ = _period(tmp_path, [
        ("AAAA", "ALPHA Tbk", "PT X", C, 50.0),
        ("AAAA", "ALPHA Tbk", "Y", A, 5.0),
        ("BBBB", "BETA Tbk", "Z", "", 2.0),
    ], name="a.xlsx")
    b, _ = _period(tmp_path, [
        ("AAAA", "ALPHA Tbk", "X, PT", C, 55.0),      # nama beda format, entitas sama
        ("AAAA", "ALPHA Tbk", "Y", "", 5.0),
        ("AAAA", "ALPHA Tbk", "BARU", "", 1.5),
    ], name="b.xlsx", date=dt.datetime(2026, 11, 30))
    d = diff_periods(a, b)
    assert (d["from"], d["to"]) == ("2026-10", "2026-11")
    s = d["summary"]
    assert s["stocks_removed"] == 1 and s["holders_new"] == 1 and s["holders_exited"] == 1
    assert s["holdings_added"] == 1 and s["holdings_removed"] == 1
    assert s["pct_changed"] == 1 and s["role_changed"] == 1
    assert d["stocks_changed"] == ["AAAA", "BBBB"]
    assert d["stocks_removed"] == [{"code": "BBBB", "name": "BETA Tbk"}]
    assert d["holders_exited"] == [{"id": "z", "name": "Z"}]
    assert d["holdings_removed"][0]["holder_name"] == "Z"
    assert d["holdings_changed"][0]["holder_name"] == "X, PT"


def test_cli_end_to_end(tmp_path):
    raw = tmp_path / "raw"
    raw.mkdir()
    make_xlsx(raw / "2026-10.xlsx", [("AAAA", "ALPHA Tbk", "X", C, 50.0)])
    make_xlsx(raw / "2026-11.xlsx", [("AAAA", "ALPHA Tbk", "X", C, 51.0)], date=dt.datetime(2026, 11, 30))
    out = tmp_path / "out"
    out.mkdir()
    (out / "stale.json").write_text("{}")
    assert main(["--raw", str(raw), "--out", str(out), "--config", str(tmp_path / "nocfg")]) == 0
    assert sorted(p.name for p in out.iterdir()) == [
        "2026-10.json", "2026-11.json", "diff_2026-10_2026-11.json", "index.json"]
    idx = json.loads((out / "index.json").read_text())
    assert idx["latest"] == "2026-11" and idx["diffs"][0]["summary"]["pct_changed"] == 1


RAW_OCT = ROOT / "data" / "raw" / "2026-10.xlsx"


@pytest.mark.skipif(not RAW_OCT.exists(), reason="data mentah tidak tersedia")
def test_real_data_panr_group_matches_reference():
    d = build_period(parse_workbook(RAW_OCT), load_config(ROOT / "config"))
    g = next(g for g in d["groups"] if any(s["code"] == "PANR" for s in g["stocks"]))
    assert g["title"] == "PT PANORAMA SENTRAWISATA TBK, PT PANORAMA TIRTA ANUGERAH"
    assert {s["code"]: s["labeled_pct"] for s in g["stocks"]} == {"PANR": 84.86, "PDES": 81.79}
    assert len(g["controllers"]) + len(g["both"]) == 2 and len(g["affiliates"]) == 7
