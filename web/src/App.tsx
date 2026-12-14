import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react";
import DiffModal from "./components/DiffModal";
import GroupDetail from "./components/GroupDetail";
import GroupRow from "./components/GroupRow";
import Logo from "./components/Logo";
import StockCard, { stockCardId } from "./components/StockCard";
import Modal from "./components/Modal";
import {
  filterGroups, filterStocks, fmtDate, fmtPeriod, indexChanges, indexPeriod, ungroupedStock,
  type ChangeIndex, type Indexed, type RoleFilter, type SortKey, type StockSortKey,
} from "./model";
import type { DiffData, IndexData, PeriodData } from "./types";
import { buildHash, readHash, writeHash, type UrlState, type View } from "./urlState";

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
  const [single, setSingle] = useState(initial.single);
  const [g, setG] = useState<string | null>(initial.g);
  const [open, setOpen] = useState<Set<string>>(new Set(initial.open));
  const [limit, setLimit] = useState(PAGE);
  const [dark, toggleDark] = useTheme();
  const [diffOpen, setDiffOpen] = useState(false);
  const [guideOpen, setGuideOpen] = useState(false);
  const [bannerHidden, setBannerHidden] = useState(false);
  const [toast, setToast] = useState<string | null>(null);
  const scrollTarget = useRef<string | null>(initial.open[0] ?? null);
  const listScroll = useRef(0);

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
  // Tombol Kembali/Maju browser (pushState) juga datang lewat popstate.
  useEffect(() => {
    const onHash = () => {
      const s = readHash();
      if (s.p) setPeriod(s.p);
      setQ(s.q);
      setRole(s.role);
      setSort(s.sort);
      setView(s.view);
      setSsort(s.ssort);
      setSingle(s.single);
      setOpen(new Set(s.open));
      setG((prev) => {
        if (!s.g && prev) requestAnimationFrame(() => window.scrollTo(0, listScroll.current));
        return s.g;
      });
      scrollTarget.current = s.open[0] ?? null;
    };
    window.addEventListener("hashchange", onHash);
    window.addEventListener("popstate", onHash);
    return () => {
      window.removeEventListener("hashchange", onHash);
      window.removeEventListener("popstate", onHash);
    };
  }, []);

  const urlState: UrlState = useMemo(
    () => ({ p: period, g, q, role, sort, view, ssort, single, open: [...open] }),
    [period, g, q, role, sort, view, ssort, single, open],
  );
  const lastG = useRef(g);
  useEffect(() => {
    // Membuka/menutup halaman grup = entri riwayat baru; perubahan filter cukup diganti.
    writeHash(urlState, lastG.current !== g);
    lastG.current = g;
  }, [urlState, g]);

  // ---- filter
  const dq = useDeferredValue(q);
  const allGroups = useMemo(() => (ix ? filterGroups(ix, { q: dq, role, sort }) : []), [ix, dq, role, sort]);
  // Grup satu saham disembunyikan kecuali diminta atau sedang mencari.
  const singles = useMemo(() => allGroups.filter((x) => x.stocks.length < 2).length, [allGroups]);
  const groups = useMemo(
    () => (single || dq ? allGroups : allGroups.filter((x) => x.stocks.length > 1)),
    [allGroups, single, dq],
  );
  const stocks = useMemo(
    () => (ix && view === "stocks" ? filterStocks(ix, { q: dq, role, sort: ssort }, changes) : []),
    [ix, view, dq, role, ssort, changes],
  );
  const lonely = useMemo(() => (ix && dq && !groups.length ? ungroupedStock(ix, dq) : null), [ix, dq, groups.length]);
  useEffect(() => setLimit(PAGE), [dq, role, sort, ssort, view, period, single]);
  // Id kartu yang sedang tampil, sesuai tampilan aktif.
  const itemIds = useMemo(
    () => (view === "groups" ? groups.map((g) => g.id) : stocks.map((st) => stockCardId(st.code))),
    [view, groups, stocks],
  );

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
      if (!ix?.group.has(gid)) return;
      if (!g) listScroll.current = window.scrollY;
      setG(gid);
      setDiffOpen(false);
      requestAnimationFrame(() => window.scrollTo(0, 0));
    },
    [ix, g],
  );

  const backToList = useCallback(() => {
    setG(null);
    requestAnimationFrame(() => window.scrollTo(0, listScroll.current));
  }, []);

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
      if (view === "stocks" && !g) return jumpToStockCard(code);
      const st = ix?.stock.get(code);
      if (!st) return flash(`${code} tidak ada di laporan periode ini`);
      if (!st.group) return flash(`${code} tidak memiliki pemegang berlabel pengendali/afiliasi`);
      jumpToGroup(st.group);
    },
    [ix, view, g, jumpToGroup, jumpToStockCard, flash],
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
    setSingle(false);
  };

  const dismissBanner = () => {
    if (changes) localStorage.setItem(`diff-seen:${changes.diff.from}_${changes.diff.to}`, "1");
    setBannerHidden(true);
  };

  const filtered = q !== "" || role !== "all" || (view === "groups" ? sort !== "stocks" || single : ssort !== "code");
  const openHere = itemIds.filter((id) => open.has(id)).length;
  const closeHere = () => setOpen((s) => new Set([...s].filter((id) => !itemIds.includes(id))));
  const meta = index?.periods.find((p) => p.period === period);
  const detailGroup = g ? ix?.group.get(g) ?? null : null;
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
              <span aria-hidden>⇄</span> <span className="lbl">Perubahan</span>
              {s && <span className="pill">{s.stocks_changed}</span>}
            </button>
          )}
          <button className="btn nav" onClick={() => setGuideOpen(true)} aria-label="Panduan">
            <span aria-hidden>?</span> <span className="lbl">Panduan</span>
          </button>
          <button className="icon-btn" onClick={toggleDark} title={dark ? "Tema terang" : "Tema gelap"} aria-label="Ganti tema">{dark ? "☀" : "☾"}</button>
        </div>
      </header>

      {detailGroup && ix && period ? (
        <GroupDetail
          key={detailGroup.id}
          ix={ix}
          group={detailGroup}
          changes={changes}
          period={period}
          dark={dark}
          onBack={backToList}
          onGuide={() => setGuideOpen(true)}
          onToast={flash}
          onJumpNode={jumpFromNode}
          onJumpStock={jumpToStock}
        />
      ) : g && ix && !loading ? (
        <main className="detail">
          <div className="empty">
            Grup ini tidak ada di periode {period && fmtPeriod(period)}.{" "}
            <button className="link-btn" onClick={backToList}>Kembali ke semua grup</button>
          </div>
        </main>
      ) : (
      <>
      <div className="toolbar">
        <div className="search-wrap">
          <span className="search-icon" aria-hidden>⌕</span>
          <input
            className="search"
            placeholder="Cari emiten, pemegang saham, atau grup. Contoh: BBCA atau Prajogo Pangestu"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Cari"
          />
          {q && <button className="clear" onClick={() => setQ("")} aria-label="Hapus pencarian">✕</button>}
        </div>
        <div className="filters">
          <div className="segs" role="group" aria-label="Tampilan">
            <button className={view === "groups" ? "seg on" : "seg"} onClick={() => setView("groups")} aria-pressed={view === "groups"}>
              Per grup
            </button>
            <button className={view === "stocks" ? "seg on" : "seg"} onClick={() => setView("stocks")} aria-pressed={view === "stocks"}>
              Per saham
            </button>
          </div>
          <label className="inline-field">
            <span className="muted">Pemegang</span>
            <select value={role} onChange={(e) => setRole(e.target.value as RoleFilter)}>
              <option value="all">Semua</option>
              <option value="controller">Pengendali</option>
              <option value="affiliate">Terafiliasi</option>
              <option value="both">Keduanya</option>
            </select>
          </label>
          <label className="inline-field">
            <span className="muted">Urutkan</span>
            {view === "groups" ? (
              <select value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
                <option value="stocks">Saham terbanyak</option>
                <option value="holders">Pemegang terbanyak</option>
                <option value="pct">% gabungan tertinggi</option>
                <option value="name">Nama (A–Z)</option>
              </select>
            ) : (
              <select value={ssort} onChange={(e) => setSsort(e.target.value as StockSortKey)}>
                <option value="code">Kode (A–Z)</option>
                <option value="ctrl">% pengendali tertinggi</option>
                <option value="labeled">% berlabel tertinggi</option>
                <option value="holders">Pemegang terbanyak</option>
                {changes && <option value="changed">Berubah bulan ini dulu</option>}
              </select>
            )}
          </label>
          {view === "groups" && !dq && singles > 0 && (
            <label className="check">
              <input type="checkbox" checked={single} onChange={(e) => setSingle(e.target.checked)} />
              Sertakan {singles} grup satu saham
            </label>
          )}
        </div>
      </div>

      {changes && s && !bannerHidden && (
        <div className="notice" role="status">
          <span><b>Data {fmtPeriod(changes.diff.to)}</b> · {s.stocks_changed} saham berubah dan {s.role_changed} label berubah sejak {fmtPeriod(changes.diff.from)}.</span>
          <button className="link-btn" onClick={() => setDiffOpen(true)}>Lihat perubahan</button>
          <button className="notice-x" onClick={dismissBanner} aria-label="Tutup pemberitahuan">✕</button>
        </div>
      )}

      <div className="results-bar">
        <span>
          <b>{itemIds.length}</b> <span className="muted">{view === "groups" ? "grup" : "saham"}</span>
        </span>
        {filtered && (
          <button className="link-btn" onClick={reset}>Hapus semua filter</button>
        )}
        <span className="spacer" />
        {view === "stocks" && openHere > 0 && (
          <button className="link-btn" onClick={closeHere}>
            Tutup {openHere} saham yang terbuka
          </button>
        )}
      </div>

      <main className="groups">
        {error && <div className="empty error">Gagal memuat data: {error}</div>}
        {!error && loading && <div className="empty">Memuat data…</div>}
        {!error && !loading && ix && view === "stocks" && (
          <>
            <div className="slegend muted small" aria-hidden>
              <span><i className="comp-key comp-ctrl" />Pengendali</span>
              <span><i className="comp-key comp-aff" />Terafiliasi</span>
              <span><i className="comp-key comp-other" />Belum berlabel</span>
              <span><i className="comp-key comp-rest" />Tidak tercantum di laporan</span>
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
            {groups.length > 0 && (
              <div className="glist">
                {groups.slice(0, limit).map((x) => (
                  <GroupRow
                    key={x.id}
                    ix={ix}
                    group={x}
                    changes={changes}
                    href={buildHash({ ...urlState, g: x.id }) || "#"}
                    onOpen={jumpToGroup}
                  />
                ))}
              </div>
            )}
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
            {groups.length > 0 && (
              <p className="muted small list-note">
                Nama grup diambil dari salah satu pengendali utamanya. Pengelompokan ini otomatis, bukan penetapan afiliasi secara hukum.
              </p>
            )}
          </>
        )}
      </main>
      </>
      )}
      <footer className="footer muted small">
        Sumber data: KSEI — Kepemilikan saham di atas 1% (dipublikasikan di website IDX). Status pengendali/afiliasi dilaporkan oleh
        Perusahaan Tercatat (Form E009/LBRE bulan sebelumnya) dan bisa tertinggal dari kondisi terkini. Bukan rekomendasi investasi.
      </footer>

      {diffOpen && changes && ix && <DiffModal diff={changes.diff} ix={ix} onClose={() => setDiffOpen(false)} onJumpStock={jumpToStock} />}

      {guideOpen && (
        <Modal title="Panduan" onClose={() => setGuideOpen(false)}>
          <p>
            Halaman ini mengelompokkan emiten ke dalam <b>grup afiliasi</b>: dua saham masuk grup yang sama bila berbagi minimal satu pemegang
            berlabel <span className="badge role-controller">Pengendali</span> atau <span className="badge role-affiliate">Terafiliasi</span> menurut kolom
            CONTROLLER_OR_AFFILIATE laporan KSEI.
          </p>
          <div className="howto">
            <div><span className="badge role-controller">Pengendali</span> Dilaporkan emiten sebagai pengendali. Di graph digambar dengan garis penuh merah.</div>
            <div><span className="badge role-affiliate">Terafiliasi</span> Dilaporkan emiten sebagai pihak terafiliasi. Digambar dengan garis putus-putus emas.</div>
            <div><span className="badge role-other">Belum berlabel</span> Tidak ada status di laporan. Pemegang 5% ke atas tetap tampil (garis titik-titik), karena label bisa tertinggal dari kondisi terkini.</div>
          </div>
          <ul>
            <li><b>Graph:</b> kotak gelap = saham, titik = pemegang (merah pengendali, emas terafiliasi, abu belum berlabel ≥5%).
              Garis lebih tebal = porsi lebih besar; arahkan kursor ke garis untuk melihat persentasenya. Pemegang yang juga emiten
              di grup yang sama digabung ke kotak sahamnya. Klik 2× node untuk berpindah ke grup lain yang terhubung.</li>
            <li><b>Bar rincian</b> = merah pengendali, emas terafiliasi, abu belum berlabel, sisanya tidak tercantum di laporan (publik/&lt;1%).</li>
            <li><b>Rekening kustodian</b> ditampilkan, tetapi tidak dipakai menyambungkan grup.</li>
            <li><b>Per saham</b> = satu baris per kode saham beserta pemegang utama dan grupnya.</li>
            <li><b>Label baru / baru / keluar / ±</b> = perubahan dibanding periode sebelumnya.</li>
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
