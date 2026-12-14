import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from "cytoscape";
import { useEffect, useMemo, useRef, useState } from "react";
import type { GraphEdge, GraphNode } from "../model";

interface Props {
  /** Elemen graph dari groupGraph() atau stockGraphElements(). */
  graph: (GraphNode | GraphEdge)[];
  /** Teks legenda untuk pemegang tanpa label. */
  otherLabel?: string;
  /** Teks petunjuk klik 2× di legenda. */
  jumpHint?: string;
  dark: boolean;
  highlight: string | null;
  onHover: (nodeId: string | null) => void;
  onJump: (nodeId: string) => void;
}

// Selaras dengan variabel CSS di styles.css (palet merah–abu–emas).
const PALETTE = {
  light: {
    stock: "#3b414b", stockText: "#ffffff", controller: "#b8141f", affiliate: "#c9971c",
    other: "#b7bcc4", label: "#262a30", labelBg: "#f7f8fa", ctrlEdge: "#d2545b", affEdge: "#d6b257",
    otherEdge: "#cfd3d9", issuerEdge: "#8a9099",
  },
  dark: {
    stock: "#c9ced6", stockText: "#15171a", controller: "#f0646a", affiliate: "#d9a838",
    other: "#5c626b", label: "#dde0e5", labelBg: "#17191c", ctrlEdge: "#c8555b", affEdge: "#a8873a",
    otherEdge: "#474c54", issuerEdge: "#8a9099",
  },
};

function stylesheet(dark: boolean): StylesheetJson {
  const c = dark ? PALETTE.dark : PALETTE.light;
  return [
    {
      selector: "node",
      style: {
        label: "data(label)", "font-size": 9, color: c.label, "text-wrap": "wrap", "text-max-width": "96px",
        "text-valign": "bottom", "text-margin-y": 4, "font-family": "Inter, system-ui, sans-serif",
        "text-background-color": c.labelBg, "text-background-opacity": 0.75, "text-background-padding": "1px",
        // Label pemegang disembunyikan hanya bila benar-benar terlalu kecil; kode saham selalu tampil.
        "min-zoomed-font-size": 4,
      },
    },
    {
      selector: 'node[kind="stock"]',
      style: {
        shape: "round-rectangle", "background-color": c.stock, color: c.stockText, "text-valign": "center",
        "text-margin-y": 0, "font-size": 10, "font-weight": "bold", "text-background-opacity": 0,
        "min-zoomed-font-size": 0,
        width: (n: cytoscape.NodeSingular) => Math.max(44, String(n.data("label")).length * 8 + 18),
        height: 24, "z-index": 10,
      },
    },
    { selector: 'node[kind="holder"]', style: { width: 22, height: 22, "background-color": c.affiliate } },
    { selector: 'node[role="controller"]', style: { "background-color": c.controller, width: 26, height: 26 } },
    {
      selector: 'node[role="both"]',
      style: { "background-color": c.controller, "border-width": 4, "border-color": c.affiliate, width: 26, height: 26 },
    },
    { selector: 'node[role="other"]', style: { "background-color": c.other, width: 16, height: 16, color: c.other } },
    { selector: "node[?custodian]", style: { "border-width": 2, "border-style": "dashed", "border-color": c.issuerEdge } },
    {
      selector: "edge",
      style: { width: "data(width)", "curve-style": "bezier", "line-color": c.affEdge, "line-style": "dashed", opacity: 0.9 },
    },
    {
      // Persentase kepemilikan di tengah garis; disembunyikan bila graph di-zoom terlalu kecil.
      selector: "edge[plabel]",
      style: {
        label: "data(plabel)", "font-size": 9, "font-weight": "bold", color: c.label,
        "font-family": "Inter, system-ui, sans-serif", "text-rotation": "none",
        "text-background-color": c.labelBg, "text-background-opacity": 0.9, "text-background-padding": "1px",
        "min-zoomed-font-size": 6,
      },
    },
    { selector: 'edge[role="controller"]', style: { "line-color": c.ctrlEdge, "line-style": "solid" } },
    { selector: 'edge[role="other"]', style: { "line-color": c.otherEdge, "line-style": "dotted" } },
    {
      selector: 'edge[kind="issuer"]',
      style: { "line-color": c.issuerEdge, "line-style": "dotted", width: 1.5, "target-arrow-shape": "none", opacity: 0.8 },
    },
    { selector: ".faded", style: { opacity: 0.15 } },
    { selector: "node.hl", style: { "overlay-color": c.controller, "overlay-opacity": 0.12, "overlay-padding": 6 } },
  ];
}

/** Posisi awal deterministik: saham di tengah, pemegang melingkar di luar. */
function seedPositions(els: ElementDefinition[]) {
  const nodes = els.filter((e) => !("source" in e.data));
  const stocks = nodes.filter((n) => n.data.kind === "stock");
  const holders = nodes.filter((n) => n.data.kind !== "stock");
  const place = (arr: ElementDefinition[], r: number) =>
    arr.forEach((n, i) => {
      const a = (2 * Math.PI * i) / Math.max(1, arr.length) - Math.PI / 2;
      n.position = { x: r * Math.cos(a), y: r * Math.sin(a) };
    });
  place(stocks, stocks.length > 1 ? 60 + stocks.length * 12 : 0);
  place(holders, 160 + holders.length * 4);
}

export default function GroupGraph({ graph, otherLabel = "Belum berlabel, 5% ke atas", jumpHint = "Klik 2× untuk berpindah", dark, highlight, onHover, onJump }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const cb = useRef({ onHover, onJump });
  cb.current = { onHover, onJump };

  const hasOther = useMemo(() => graph.some((e) => !("source" in e.data) && e.data.role === "other"), [graph]);
  const elements = useMemo(() => {
    // Salin supaya posisi awal tidak menempel ke objek milik pemanggil.
    // Gaya ringkas: saham cukup kodenya, pemegang cukup namanya (tanpa baris klasifikasi).
    const els = graph.map((e) => {
      const d: Record<string, unknown> = { ...e.data };
      if (!("source" in e.data)) d.label = e.data.kind === "stock" ? e.data.id.slice(2) : String(e.data.label).split("\n")[0];
      return { data: d };
    }) as unknown as ElementDefinition[];
    seedPositions(els);
    return els;
  }, [graph]);

  useEffect(() => {
    const cy = cytoscape({
      container: boxRef.current,
      elements,
      style: stylesheet(dark),
      layout: {
        name: "cose", animate: false, randomize: false, padding: 28, nodeDimensionsIncludeLabels: true,
        // Grup besar dibuat lebih rapat supaya tidak perlu di-zoom out terlalu jauh.
        idealEdgeLength: () => (elements.length > 60 ? 60 : 95),
        nodeRepulsion: () => (elements.length > 60 ? 6000 : 9000),
        gravity: 0.6, numIter: 1500,
      } as cytoscape.LayoutOptions,
      minZoom: 0.15, maxZoom: 3, wheelSensitivity: 0.25, boxSelectionEnabled: false,
    });
    cyRef.current = cy;
    const showTip = (e: cytoscape.EventObject) => {
      const p = e.renderedPosition ?? e.target.renderedPosition();
      setTip({ x: p.x, y: p.y, text: e.target.data("title") });
    };
    cy.on("mouseover", "node", (e) => {
      showTip(e);
      cb.current.onHover(e.target.id());
    });
    cy.on("mouseover", "edge", showTip);
    cy.on("mouseout", "node", () => {
      setTip(null);
      cb.current.onHover(null);
    });
    cy.on("mouseout", "edge", () => setTip(null));
    cy.on("pan zoom", () => setTip(null));
    cy.on("dbltap", "node", (e) => cb.current.onJump(e.target.id()));
    return () => {
      cy.destroy();
      cyRef.current = null;
    };
    // Gaya diperbarui terpisah (efek di bawah) supaya ganti tema tidak mengulang layout.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [elements]);

  useEffect(() => {
    cyRef.current?.style(stylesheet(dark));
  }, [dark]);

  useEffect(() => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.batch(() => {
      cy.elements().removeClass("faded hl");
      if (!highlight) return;
      const n = cy.getElementById(highlight);
      if (n.empty()) return;
      const nb = n.closedNeighborhood();
      cy.elements().not(nb).addClass("faded");
      n.addClass("hl");
    });
  }, [highlight, elements]);

  useEffect(() => {
    const onFs = () => {
      const cy = cyRef.current;
      if (!cy) return;
      cy.resize();
      cy.fit(undefined, 28);
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const zoom = (f: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };
  const fit = () => cyRef.current?.fit(undefined, 28);
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else wrapRef.current?.requestFullscreen?.();
  };

  return (
    <div className="graph" ref={wrapRef}>
      <div className="graph-canvas" ref={boxRef} data-testid="graph-canvas" />
      <div className="graph-controls">
        <button onClick={() => zoom(1.25)} title="Perbesar" aria-label="Perbesar">+</button>
        <button onClick={() => zoom(0.8)} title="Perkecil" aria-label="Perkecil">−</button>
        <button onClick={fit} title="Pas ke layar" aria-label="Pas ke layar">⟲</button>
        <button onClick={fullscreen} title="Layar penuh" aria-label="Layar penuh">⛶</button>
      </div>
      {tip && (
        <div className="graph-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>
          {tip.text}
        </div>
      )}
      <div className="graph-legend">
        <span><i className="lg-stock" />Saham</span>
        <span><i className="lg-dot lg-ctrl" />Pengendali</span>
        <span><i className="lg-dot lg-aff" />Terafiliasi</span>
        <span><i className="lg-dot lg-both" />Keduanya</span>
        {hasOther && <span><i className="lg-dot lg-other" />{otherLabel}</span>}
        <span className="muted">{jumpHint}</span>
      </div>
    </div>
  );
}
