import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import DiffModal from "./components/DiffModal";
import GroupCard from "./components/GroupCard";
import Logo from "./components/Logo";
import Modal from "./components/Modal";
import {
  filterGroups, fmtDate, fmtPeriod, indexChanges, indexPeriod, ungroupedStock,
  type ChangeIndex, type Indexed, type RoleFilter, type RowOpts, type SortKey,
} from "./model";
import type { DiffData, IndexData, PeriodData } from "./types";
import { readHash, writeHash, type UrlState } from "./urlState";

const PAGE = 40;

async function getJSON<T>(path: string): Promise<T> {
  const r = await fetch(path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.json();
}

function useTheme(): [boolean, () => void] {
  const [dark, setDark] = useState(() => {
    const saved = localStorage.getItem("theme");
    return saved ? saved === "dark" : window.matchMedia?.("(prefers-color-scheme: dark)").matches ?? false;
  });
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
    localStorage.setItem("theme", dark ? "dark" : "light");
  }, [dark]);
  return [dark, () => setDark((d) => !d)];
}

export default function App() {
  const initial = useRef<UrlState>(readHash()).current;
  const [index, setIndex] = useState<IndexData | null>(null);
  const [period, setPeriod] = useState<string | null>(initial.p);
  const [ix, setIx] = useState<Indexed | null>(null);
  const [changes, setChanges] = useState<ChangeIndex | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const [q, setQ] = useState(initial.q);
  const [role, setRole] = useState<RoleFilter>(initial.role);
  const [sort, setSort] = useState<SortKey>(initial.sort);
  const [showOthers, setShowOthers] = useState(initial.others);
  const [open, setOpen] = useState<Set<string>>(new Set(initial.open));
  const [limit, setLimit] = useState(PAGE);
  const [dark, toggleDark] = useTheme();
  const [diffOpen, setDiffOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const scrollTarget = useRef<string | null>(initial.open[0] ?? null);

  // ---- data
  useEffect(() => {
    getJSON<IndexData>("data/index.json")
      .then((d) => {
        setIndex(d);
        setPeriod((p) => (p && d.periods.some((x) => x.period === p) ? p : d.latest));
      })
      .catch((e) => setError(String(e)));
  }, []);

  useEffect(() => {
    if (!index || !period) return;
    let cancel = false;
    setLoading(true);
    const meta = index.periods.find((p) => p.period === period)!;
    const diffMeta = index.diffs.find((d) => d.to === period);
    Promise.all([getJSON<PeriodData>(`data/${meta.file}`), diffMeta ? getJSON<DiffData>(`data/${diffMeta.file}`) : null])
      .then(([pd, diff]) => {
        if (cancel) return;
        setIx(indexPeriod(pd));
        setChanges(diff ? indexChanges(diff) : null);
        setBannerHidden(!!diff && localStorage.getItem(`diff-seen:${diff.from}_${diff.to}`) === "1");
        setLoading(false);
      })
      .catch((e) => !cancel && setError(String(e)));
    return () => {
      cancel = true;
    };
  }, [index, period]);

  // ---- URL
  // Tautan yang ditempel/diubah manual di tab yang sama (writeHash memakai replaceState,
  // jadi event ini hanya datang dari luar aplikasi).
  useEffect(() => {
    const onHash = () => {
      const s = readHash();
      if (s.p) setPeriod(s.p);
      setQ(s.q);
      setRole(s.role);
      setSort(s.sort);
      setShowOthers(s.others);
      setOpen(new Set(s.open));
      scrollTarget.current = s.open[0] ?? null;
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    writeHash({ p: period, q, role, sort, others: showOthers, open: [...open] });
  }, [period, q, role, sort, showOthers, open]);

  // ---- filter
  const dq = useDeferredValue(q);
  const groups = useMemo(() => (ix ? filterGroups(ix, { q: dq, role, sort }) : []), [ix, dq, role, sort]);
  const lonely = useMemo(() => (ix && dq && !groups.length ? ungroupedStock(ix, dq) : null), [ix, dq, groups.length]);
  useEffect(() => setLimit(PAGE), [dq, role, sort, period]);
  const opts: RowOpts = useMemo(() => ({ role, showOthers }), [role, showOthers]);

  // Render bertahap: tambah PAGE kartu saat sentinel terlihat.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && setLimit((l) => l + PAGE), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [groups.length, limit]);

  // Gulir ke grup target setelah render.
  useEffect(() => {
    const id = scrollTarget.current;
    if (!id || !ix) return;
    const i = groups.findIndex((g) => g.id === id);
    if (i < 0) return;
    if (i >= limit) {
      setLimit(i + PAGE);
      return;
    }
    scrollTarget.current = null;
    requestAnimationFrame(() => {
      const el = document.getElementById(id);
      if (!el) return;
      // Animasi hanya untuk jarak dekat; lompatan jauh langsung supaya tidak terasa lambat.
      const far = Math.abs(el.getBoundingClientRect().top) > 2500;
      el.scrollIntoView({ behavior: far ? "auto" : "smooth", block: "start" });
    });
  }, [groups, limit, ix, open]);

  const flash = useCallback((m: string) => {
    setToast(m);
    window.setTimeout(() => setToast(null), 2600);
  }, []);

  const toggle = useCallback((id: string) => {
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  }, []);

  const jumpToGroup = useCallback(
    (gid: string) => {
      if (!ix) return;
      if (!groups.some((g) => g.id === gid)) {
        setQ("");
        setRole("all");
      }
      setOpen((s) => new Set(s).add(gid));
      scrollTarget.current = gid;
      setDiffOpen(false);
    },
    [ix, groups],
  );

  const jumpToStock = useCallback(
    (code: string) => {
      const st = ix?.stock.get(code);
      if (!st) return flash(`${code} tidak ada di laporan periode ini`);
      if (!st.group) return flash(`${code} tidak memiliki pemegang berlabel pengendali/afiliasi`);
      jumpToGroup(st.group);
    },
    [ix, jumpToGroup, flash],
  );

  const jumpFromNode = useCallback(
    (fromGroup: string, nodeId: string) => {
      if (!ix) return;
      if (nodeId.startsWith("s:")) {
        const code = nodeId.slice(2);
        // Emiten ini juga menjadi pemegang di grup lain? Pindah ke sana.
        const asHolder = ix.data.holders.find((h) => h.issuer_code === code && h.groups.some((g) => g !== fromGroup));
        const target = asHolder?.groups.find((g) => g !== fromGroup);
        return target ? jumpToGroup(target) : flash(`${code}: tidak terhubung ke grup lain`);
      }
      const h = ix.holder.get(nodeId.slice(2));
      if (!h) return;
      const issuerGroup = h.issuer_code ? ix.stock.get(h.issuer_code)?.group : null;
      const target = issuerGroup && issuerGroup !== fromGroup ? issuerGroup : h.groups.find((g) => g !== fromGroup);
      if (target) jumpToGroup(target);
      else flash(`${h.name}: tidak terhubung ke grup lain`);
    },
    [ix, jumpToGroup, flash],
  );

  const reset = () => {
    setQ("");
    setRole("all");
    setSort("stocks");
    setShowOthers(false);
  };

  const dismissBanner = () => {
    if (changes) localStorage.setItem(`diff-seen:${changes.diff.from}_${changes.diff.to}`, "1");
    setBannerHidden(true);
  };

  const filtered = q !== "" || role !== "all" || sort !== "stocks" || showOthers;
  const meta = index?.periods.find((p) => p.period === period);
  const s = changes?.diff.summary;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand">
          <Logo />
          <div className="brand-text">
            <span className="brand-mark">Peta Afiliasi</span>
            <span className="brand-sub">Kepemilikan Saham ≥1%</span>
          </div>
        </div>
        <div className="top-right">
          {index && (
            <label className="period">
              <span className="caps">Periode</span>
              <select value={period ?? ""} onChange={(e) => { setPeriod(e.target.value); setOpen(new Set()); }}>
                {[...index.periods].reverse().map((p) => (
                  <option key={p.period} value={p.period}>{fmtPeriod(p.period)}</option>
                ))}
              </select>
            </label>
          )}
          {meta && <span className="muted small period-meta">Per {fmtDate(meta.date)} · Sumber: KSEI</span>}
          <span className="top-sep" />
          {changes && (
            <button className="btn nav" onClick={() => setDiffOpen(true)} title="Lihat perubahan dibanding periode sebelumnya">
              <span aria-hidden>⇄</span> Perubahan
              {s && <span className="pill">{s.stocks_changed}</span>}
            </button>
          )}
          <button className="btn nav" onClick={() => setGuideOpen(true)}>
            <span aria-hidden>?</span> Panduan
          </button>
          <button className="icon-btn" onClick={toggleDark} title={dark ? "Tema terang" : "Tema gelap"} aria-label="Ganti tema">{dark ? "☀" : "☾"}</button>
        </div>
      </header>

      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon">⌕</span>
          <input
            className="search"
            placeholder="Cari grup, pemegang, atau kode saham…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Cari"
          />
          {q && <button className="clear" onClick={() => setQ("")} aria-label="Hapus pencarian">✕</button>}
        </div>
        <div className="filters">
          <label className="field">
            <span className="caps">Jenis pemegang</span>
            <select value={role} onChange={(e) => setRole(e.target.value as RoleFilter)}>
              <option value="all">Semua</option>
              <option value="controller">Pengendali</option>
              <option value="affiliate">Terafiliasi</option>
              <option value="both">Keduanya</option>
            </select>
          </label>
          <label className="field">
            <span className="caps">Urutkan</span>
            <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
              <option value="stocks">Jumlah saham terbanyak</option>
              <option value="holders">Jumlah pemegang terbanyak</option>
              <option value="pct">% gabungan tertinggi</option>
              <option value="name">Nama grup (A–Z)</option>
            </select>
          </label>
          <label className="switch" title="Tampilkan juga pemegang >1% yang tidak berlabel pengendali/afiliasi">
            <input type="checkbox" checked={showOthers} onChange={(e) => setShowOthers(e.target.checked)} />
            <span className="switch-track" aria-hidden />
            Tampilkan non-afiliasi
          </label>
        </div>
      </div>

      <div className="results-bar">
        <span>
          <b>{groups.length}</b> <span className="muted">grup ditemukan</span>
        </span>
        {filtered && (
          <button className="link-btn" onClick={reset}>Hapus semua filter</button>
        )}
        <span className="spacer" />
        {open.size > 0 && (
          <button className="link-btn" onClick={() => setOpen(new Set())}>Tutup {open.size} grup yang terbuka</button>
        )}
      </div>

      <main className="groups">
        {error && <div className="empty error">Gagal memuat data: {error}</div>}
        {!error && loading && <div className="empty">Memuat data…</div>}
        {!error && !loading && ix && (
          <>
            {groups.slice(0, limit).map((g) => (
              <GroupCard
                key={g.id}
                ix={ix}
                group={g}
                open={open.has(g.id)}
                onToggle={toggle}
                opts={opts}
                changes={changes}
                dark={dark}
                onJumpNode={jumpFromNode}
                onJumpStock={jumpToStock}
              />
            ))}
            {groups.length > limit && <div ref={sentinel} className="sentinel">Memuat lebih banyak…</div>}
            {!groups.length && (
              <div className="empty">
                {lonely ? (
                  <>
                    <b>{lonely.code}</b> · {lonely.name} tidak memiliki pemegang berlabel pengendali/afiliasi di periode ini
                    ({lonely.holder_count} pemegang &gt;1%), sehingga tidak masuk grup afiliasi mana pun.
                  </>
                ) : (
                  "Tidak ada grup yang cocok."
                )}
              </div>
            )}
          </>
        )}
      </main>

      <footer className="footer muted small">
        Sumber data: KSEI — Kepemilikan saham di atas 1% (dipublikasikan di website IDX). Status pengendali/afiliasi dilaporkan oleh
        Perusahaan Tercatat (Form E009/LBRE bulan sebelumnya) dan bisa tertinggal dari kondisi terkini. Bukan rekomendasi investasi.
      </footer>

      {changes && s && !bannerHidden && !diffOpen && (
        <div className="banner" role="status">
          <div className="banner-icon">⇄</div>
          <div>
            <b>Perubahan Data Terbaru</b>
            <span className="muted small"> · {fmtPeriod(changes.diff.from)} → {fmtPeriod(changes.diff.to)}</span>
            <div className="small">
              {s.stocks_changed} saham berubah · <span className="up">+{s.holders_new} investor baru</span> ·{" "}
              <span className="down">−{s.holders_exited} investor keluar</span> · {s.role_changed} label berubah
            </div>
          </div>
          <button className="btn ghost" onClick={dismissBanner}>Nanti saja</button>
          <button className="btn primary" onClick={() => { setDiffOpen(true); dismissBanner(); }}>Lihat detail →</button>
        </div>
      )}

      {diffOpen && changes && ix && <DiffModal diff={changes.diff} ix={ix} onClose={() => setDiffOpen(false)} onJumpStock={jumpToStock} />}

      {guideOpen && (
        <Modal title="Panduan" onClose={() => setGuideOpen(false)}>
          <p>
            Halaman ini mengelompokkan emiten ke dalam <b>grup afiliasi</b>: dua saham masuk grup yang sama bila berbagi minimal satu pemegang
            berlabel <span className="badge role-controller">Pengendali</span> atau <span className="badge role-affiliate">Terafiliasi</span> menurut kolom
            CONTROLLER_OR_AFFILIATE laporan KSEI.
          </p>
          <ul>
            <li><b>% di badge saham</b> = jumlah persentase pemegang berlabel di saham tersebut.</li>
            <li><span className="badge role-both">Keduanya</span> = pengendali di satu saham dan afiliasi di saham lain dalam grup.</li>
            <li><span className="badge tag">Kustodian</span> = akun kustodian/nominee; ditampilkan, tetapi tidak dipakai menyambungkan grup.</li>
            <li><b>Graph:</b> garis merah solid = pengendali, garis emas putus-putus = terafiliasi, garis titik abu = pemegang tersebut juga emiten di grup.
              Arahkan kursor ke baris tabel untuk menyorot node. Klik 2× node untuk berpindah ke grup lain yang terhubung.</li>
            <li><b>Δ label / baru / keluar</b> = perubahan dibanding periode sebelumnya.</li>
            <li>Kolom label baru tersedia sejak laporan Oktober 2026.</li>
          </ul>
          {meta && meta.notes.length > 0 && (
            <details>
              <summary>Catatan perbaikan data periode ini ({meta.notes.length})</summary>
              <ul className="small">{meta.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            </details>
          )}
        </Modal>
      )}

      {toast && <div className="toast">{toast}</div>}
    </div>
  );
}
