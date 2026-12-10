# idx-ownership-graph

Visualisasi graph afiliasi kepemilikan saham emiten IDX, dari laporan KSEI
**"Kepemilikan Saham di Atas 1%"** yang dipublikasikan di website IDX.

Saat ini repo berisi **ETL**: mengubah file Excel KSEI menjadi JSON siap pakai untuk
frontend (tabel saham/pemegang + network graph per grup afiliasi).

> Kolom `CONTROLLER_OR_AFFILIATE` baru tersedia mulai laporan **Oktober 2026**.
> Laporan September 2026 dan sebelumnya tidak memilikinya, sehingga tidak dipakai.

## Menjalankan

```bash
pip install -r requirements.txt
python -m etl          # baca data/raw/*.xlsx -> tulis data/processed/*.json
python -m pytest -q    # test
```

### Menambah bulan baru

1. Unduh file Excel laporan kepemilikan >1% bulan tersebut dari website IDX.
2. Simpan sebagai `data/raw/YYYY-MM.xlsx` (mis. `2026-12.xlsx`).
3. Jalankan `python -m etl`. Periode dibaca dari kolom `DATE` di dalam file; diff otomatis
   dibuat untuk setiap pasangan bulan berurutan.
4. Periksa catatan perbaikan data yang dicetak (juga tersimpan di `index.json`).

## Struktur

```
data/raw/            file Excel asli KSEI, satu per bulan (YYYY-MM.xlsx)
data/processed/      hasil ETL (dibangkitkan, jangan diedit manual)
config/              override manual: alias nama pemegang & daftar kustodian
etl/parse.py         baca & bersihkan Excel
etl/normalize.py     identitas pemegang, deteksi kustodian, pembacaan config
etl/build.py         bangun dataset per periode + diff
etl/__main__.py      CLI
tests/               pytest
```

## Pembersihan data yang dilakukan

| Masalah di file KSEI | Penanganan |
|---|---|
| Baris header beda posisi antar bulan (baris 5 vs 6), kolom kosong ekstra | Cari baris yang diawali `DATE`, ambil kolom berdasarkan nama |
| Kode saham `TRUE` (Triniti Dinamik) terbaca Excel sebagai boolean | Dikembalikan menjadi `"TRUE"` |
| `TOTAL_HOLDING_SHARES` berisi rumus teks `=SUM(...)` | Dihitung ulang = scripless + scrip |
| `CONTROLLER_OR_AFFILIATE` null | Dianggap kosong (tidak berlabel) |
| Nama pemegang sama ditulis beda antar bulan (`PT. X` / `X, PT` / `PT X (PERSERO)`) | Disatukan lewat `entity_key` (buang tanda baca, isi kurung, PT/TBK/PERSERO) |
| Satu entitas punya beberapa rekening di saham yang sama | Persentase & lembar dijumlahkan, peran terkuat dipakai, `accounts` dicatat |
| Akun kustodian/nominee ikut berlabel (mis. `UBS AG SINGAPORE BRANCH`) | Ditandai `is_custodian`; tetap tampil, tapi tidak menyambungkan grup |

Semua perbaikan dicatat di `index.json` → `periods[].notes`.

## Grup afiliasi

Grup = komponen terhubung dari graph *saham ↔ pemegang berlabel* (Pengendali / Afiliasi
Pengendali). Dua saham masuk grup yang sama bila berbagi minimal satu pemegang berlabel
yang bukan akun kustodian. Saham tanpa pemegang berlabel tidak masuk grup mana pun.

- `title` = nama para pengendali grup (urut abjad); bila tak ada pengendali, nama afiliasi.
- `stocks[].labeled_pct` = jumlah % pemegang berlabel di saham tersebut.
- Pemegang yang di dalam grup berperan sebagai pengendali di satu saham dan afiliasi di saham
  lain masuk `both` ("Keduanya").

## Skema output

### `data/processed/index.json`

```jsonc
{
  "source": "...", "latest": "2026-11",
  "periods": [{ "period": "2026-10", "date": "2026-10-30", "file": "2026-10.json",
                "source": "2026-10.xlsx", "stats": { ... }, "notes": ["..."] }],
  "diffs":   [{ "from": "2026-10", "to": "2026-11", "file": "diff_2026-10_2026-11.json",
                "summary": { ... } }]
}
```

### `data/processed/YYYY-MM.json`

```jsonc
{
  "period": "2026-10", "date": "2026-10-30", "stats": { ... },
  "stocks": [{ "code": "PANR", "name": "PANORAMA SENTRAWISATA Tbk",
               "holder_count": 11, "total_pct": 95.73, "labeled_pct": 84.86,
               "controller_pct": 44.9, "affiliate_pct": 39.96, "group": "g-panr" }],
  "holders": [{ "id": "panorama-sentrawisata", "name": "PT PANORAMA SENTRAWISATA TBK",
                "classification": "Corporate", "local_foreign": "L", "nationality": null,
                "domicile": "INDONESIA",
                "role": "controller",          // controller | affiliate | both | null (lintas semua saham)
                "stock_count": 1, "groups": ["g-panr"], "is_custodian": false,
                "issuer_code": "PANR",          // bila pemegang ini juga emiten
                "aliases": ["..."] }],           // hanya bila ada varian nama
  "holdings": [{ "stock": "PANR", "holder": "panorama-tirta-anugerah", "pct": 44.9,
                 "shares": 622927623, "scripless": 622927623, "scrip": 0,
                 "role": "controller",          // controller | affiliate | null
                 "accounts": 2 }],               // hanya bila >1 rekening digabung
  "groups": [{ "id": "g-panr",
               "title": "PT PANORAMA SENTRAWISATA TBK, PT PANORAMA TIRTA ANUGERAH",
               "stocks": [{ "code": "PANR", "labeled_pct": 84.86 }, { "code": "PDES", "labeled_pct": 81.79 }],
               "controllers": ["..."], "affiliates": ["..."], "both": [], "holder_count": 9 }]
}
```

`id` pemegang adalah slug dari `entity_key`, stabil antar bulan selama namanya tidak berubah
substantif. `id` grup = `g-` + kode saham terkecil (abjad) di grup.

### `data/processed/diff_A_B.json`

`summary` (jumlah saham berubah, saham/pemegang baru & keluar, kepemilikan ditambah/dihapus,
perubahan %, perubahan label) beserta daftar rinciannya: `stocks_changed`, `stocks_added`,
`stocks_removed`, `holders_new`, `holders_exited`, `holdings_added`, `holdings_removed`,
`holdings_changed` (dengan nilai `*_prev`).

## Config manual

- `config/holder_aliases.csv`: gabungkan nama yang entitasnya sama tetapi tidak tertangkap
  normalisasi otomatis (mis. salah ketik).
- `config/custodians.txt`: `+NAMA` paksa sebagai kustodian, `-NAMA` paksa bukan kustodian.

## Penafian data

Data bersumber dari KSEI. Status Pengendali/Afiliasi dilaporkan oleh masing-masing Perusahaan
Tercatat lewat Form E009 (LBRE) bulan sebelumnya, sehingga bisa tertinggal dari kondisi terkini.
Lihat penafian lengkap di bagian atas setiap file Excel asli.
