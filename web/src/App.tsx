import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import DiffModal from "./components/DiffModal";
import GroupCard from "./components/GroupCard";
import Logo from "./components/Logo";
import StockCard, { stockCardId } from "./components/StockCard";
import Modal from "./components/Modal";
import {
  filterGroups, filterStocks, fmtDate, fmtPeriod, indexChanges, indexPeriod, ungroupedStock,
  type ChangeIndex, type Indexed, type RoleFilter, type RowOpts, type SortKey, type StockSortKey,
} from "./model";
import type { DiffData, IndexData, PeriodData } from "./types";
import { readHash, writeHash, type UrlState, type View } from "./urlState";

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
  const [view, setView] = useState<View>(initial.view);
  const [ssort, setSsort] = useState<StockSortKey>(initial.ssort);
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
      setView(s.view);
      setSsort(s.ssort);
      setShowOthers(s.others);
      setOpen(new Set(s.open));
      scrollTarget.current = s.open[0] ?? null;
    };
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);

  useEffect(() => {
    writeHash({ p: period, q, role, sort, view, ssort, others: showOthers, open: [...open] });
  }, [period, q, role, sort, view, ssort, showOthers, open]);

  // ---- filter
  const dq = useDeferredValue(q);
  const groups = useMemo(() => (ix ? filterGroups(ix, { q: dq, role, sort }) : []), [ix, dq, role, sort]);
  const stocks = useMemo(
    () => (ix && view === "stocks" ? filterStocks(ix, { q: dq, role, sort: ssort }, changes) : []),
    [ix, view, dq, role, ssort, changes],
  );
  const lonely = useMemo(() => (ix && dq && !groups.length ? ungroupedStock(ix, dq) : null), [ix, dq, groups.length]);
  useEffect(() => setLimit(PAGE), [dq, role, sort, ssort, view, period]);
  // Id kartu yang sedang tampil, sesuai tampilan aktif.
  const itemIds = useMemo(
    () => (view === "groups" ? groups.map((g) => g.id) : stocks.map((st) => stockCardId(st.code))),
    [view, groups, stocks],
  );
  const opts: RowOpts = useMemo(() => ({ role, showOthers }), [role, showOthers]);

  // Render bertahap: tambah PAGE kartu saat sentinel terlihat.
  const sentinel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((es) => es[0].isIntersecting && setLimit((l) => l + PAGE), { rootMargin: "600px" });
    io.observe(el);
    return () => io.disconnect();
  }, [itemIds.length, limit]);

  // Gulir ke grup target setelah render.
  useEffect(() => {
    const id = scrollTarget.current;
    if (!id || !ix) return;
    const i = itemIds.indexOf(id);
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
  }, [itemIds, limit, ix, open]);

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
      if (view !== "groups" || !groups.some((g) => g.id === gid)) {
        setQ("");
        setRole("all");
      }
      setView("groups");
      setOpen((s) => new Set(s).add(gid));
      scrollTarget.current = gid;
      setDiffOpen(false);
    },
    [ix, groups, view],
  );

  const jumpToStockCard = useCallback(
    (code: string) => {
      if (!ix?.stock.has(code)) return flash(`${code} tidak ada di laporan periode ini`);
      const id = stockCardId(code);
      if (view !== "stocks" || !stocks.some((st) => st.code === code)) {
        setQ("");
        setRole("all");
      }
      setView("stocks");
      setOpen((s) => new Set(s).add(id));
      scrollTarget.current = id;
      setDiffOpen(false);
    },
    [ix, stocks, view, flash],
  );

  const jumpToStock = useCallback(
    (code: string) => {
      if (view === "stocks") return jumpToStockCard(code);
      const st = ix?.stock.get(code);
      if (!st) return flash(`${code} tidak ada di laporan periode ini`);
      if (!st.group) return flash(`${code} tidak memiliki pemegang berlabel pengendali/afiliasi`);
      jumpToGroup(st.group);
    },
    [ix, view, jumpToGroup, jumpToStockCard, flash],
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
    setSsort("code");
    setShowOthers(false);
  };

  const dismissBanner = () => {
    if (changes) localStorage.setItem(`diff-seen:${changes.diff.from}_${changes.diff.to}`, "1");
    setBannerHidden(true);
  };

  const filtered = q !== "" || role !== "all" || (view === "groups" ? sort !== "stocks" || showOthers : ssort !== "code");
  const openHere = itemIds.filter((id) => open.has(id)).length;
  const closeHere = () => setOpen((s) => new Set([...s].filter((id) => !itemIds.includes(id))));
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
          <div className="field">
            <span className="caps">Tampilan</span>
            <div className="segs" role="group" aria-label="Tampilan">
              <button className={view === "groups" ? "seg on" : "seg"} onClick={() => setView("groups")} aria-pressed={view === "groups"}>
                Grup
              </button>
              <button className={view === "stocks" ? "seg on" : "seg"} onClick={() => setView("stocks")} aria-pressed={view === "stocks"}>
                Saham
              </button>
            </div>
          </div>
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
            {view === "groups" ? (
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="stocks">Jumlah saham terbanyak</option>
                <option value="holders">Jumlah pemegang terbanyak</option>
                <option value="pct">% gabungan tertinggi</option>
                <option value="name">Nama grup (A–Z)</option>
              </select>
            ) : (
              <select value={ssort} onChange={(e) => setSsort(e.target.value as StockSortKey)}>
                <option value="code">Kode saham (A–Z)</option>
                <option value="ctrl">% pengendali tertinggi</option>
                <option value="labeled">% berlabel tertinggi</option>
                <option value="holders">Jumlah pemegang terbanyak</option>
                {changes && <option value="changed">Berubah bulan ini dulu</option>}
              </select>
            )}
          </label>
          {view === "groups" && <label className="switch" title="Tampilkan juga pemegang >1% yang tidak berlabel pengendali/afiliasi">
            <input type="checkbox" checked={showOthers} onChange={(e) => setShowOthers(e.target.checked)} />
            <span className="switch-track" aria-hidden />
            Tampilkan non-afiliasi
          </label>}
        </div>
      </div>

      <div className="results-bar">
        <span>
          <b>{itemIds.length}</b> <span className="muted">{view === "groups" ? "grup" : "saham"} ditemukan</span>
        </span>
        {filtered && (
          <button className="link-btn" onClick={reset}>Hapus semua filter</button>
        )}
        <span className="spacer" />
        {openHere > 0 && (
          <button className="link-btn" onClick={closeHere}>
            Tutup {openHere} {view === "groups" ? "grup" : "saham"} yang terbuka
          </button>
        )}
      </div>

      <main className="groups">
        {error && <div className="empty error">Gagal memuat data: {error}</div>}
        {!error && loading && <div className="empty">Memuat data…</div>}
        {!error && !loading && ix && view === "stocks" && (
          <>
            <div className="slegend muted small" aria-hidden>
              <span>Bar komposisi:</span>
              <span><i className="comp-key comp-ctrl" />Pengendali</span>
              <span><i className="comp-key comp-aff" />Terafiliasi</span>
              <span><i className="comp-key comp-other" />Pemegang &gt;1% lain</span>
              <span><i className="comp-key comp-rest" />Publik / &lt;1%</span>
            </div>
            {stocks.slice(0, limit).map((st) => (
              <StockCard
                key={st.code}
                ix={ix}
                code={st.code}
                open={open.has(stockCardId(st.code))}
                onToggle={toggle}
                changes={changes}
                dark={dark}
                onOpenGroup={jumpToGroup}
                onJumpStock={jumpToStockCard}
              />
            ))}
            {stocks.length > limit && <div ref={sentinel} className="sentinel">Memuat lebih banyak…</div>}
            {!stocks.length && <div className="empty">Tidak ada saham yang cocok.</div>}
          </>
        )}
        {!error && !loading && ix && view === "groups" && (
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
            <li><b>Tampilan Saham</b> = satu baris per kode saham: pemegang utama, bar komposisi (merah pengendali, emas terafiliasi, abu
              pemegang &gt;1% lain, sisanya publik/&lt;1%), jumlah pemegang, dan grupnya. Buka baris untuk melihat semua pemegang &gt;1% dan graph
              saham itu beserta saham lain milik pemegang berlabelnya.</li>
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
