import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from "cytoscape";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { crossingEdges, extent, layered, spreadEndpoints, type LEdge, type LNode } from "../layout";
import type { GraphEdge, GraphNode } from "../model";

interface Props {
  /** Elemen graph dari groupGraph() atau stockGraphElements(). */
  graph: (GraphNode | GraphEdge)[];
  /** Teks legenda untuk garis titik-titik. */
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
    bg: "#ffffff", text: "#1f2329", muted: "#646b75", stockLine: "#3b414b",
    controller: "#b8141f", ctrlText: "#ffffff", affiliate: "#f4e1a6", affText: "#5e4406", affLine: "#b8860b",
    otherLine: "#8a9099", hl: "#b8141f",
  },
  dark: {
    bg: "#1b1d21", text: "#e4e6ea", muted: "#959ba4", stockLine: "#c9ced6",
    controller: "#e5484d", ctrlText: "#1b0507", affiliate: "#5a4718", affText: "#f3dfa2", affLine: "#d9a838",
    otherLine: "#8a9099", hl: "#f0646a",
  },
};

function stylesheet(dark: boolean): StylesheetJson {
  const c = dark ? PALETTE.dark : PALETTE.light;
  return [
    {
      selector: "node",
      style: {
        shape: "round-rectangle", width: "data(w)", height: "data(h)", label: "data(label)",
        "text-wrap": "wrap", "text-max-width": "152px", "text-valign": "center", "text-halign": "center",
        "font-family": "Inter, system-ui, sans-serif", "font-size": 11, "line-height": 1.25, color: c.text,
        "background-color": c.bg, "border-width": 1.5, "border-color": c.stockLine, "min-zoomed-font-size": 5,
        "z-index-compare": "manual", "z-index": 10,
      },
    },
    { selector: 'node[kind="stock"]', style: { "font-weight": 600, "z-index": 10 } },
    { selector: "node[?focus]", style: { "border-width": 3, "border-color": c.controller } },
    {
      selector: 'node[role="controller"], node[role="both"]',
      style: { "background-color": c.controller, "border-color": c.controller, color: c.ctrlText, "font-weight": 600 },
    },
    { selector: 'node[role="both"]', style: { "border-color": c.affLine, "border-width": 3 } },
    {
      selector: 'node[role="affiliate"]',
      style: { "background-color": c.affiliate, "border-color": c.affiliate, color: c.affText, "font-weight": 600 },
    },
    { selector: 'node[role="other"]', style: { "border-style": "dashed", "border-color": c.otherLine, "border-width": 1.2 } },
    { selector: "node[?custodian]", style: { "font-style": "italic" } },
    {
      selector: "edge",
      style: {
        // Belokan dekat node tujuan: garis lintas-lapis turun lurus dari sumber dulu.
        width: 1.6, "curve-style": "taxi", "taxi-direction": "downward", "taxi-turn": -44, "taxi-turn-min-distance": 6,
        "target-endpoint": "data(tend)",
        "line-color": c.controller, "target-arrow-color": c.controller, "target-arrow-shape": "triangle", "arrow-scale": 0.8,
        "target-label": "data(plabel)", "target-text-offset": 26, "font-size": 10.5, "font-weight": 600, color: c.text,
        "text-background-color": c.bg, "text-background-opacity": 1, "text-background-padding": "2px",
        "min-zoomed-font-size": 6, "z-index-compare": "manual", "z-index": 1,
      },
    },
    { selector: "edge.over", style: { "z-index": 20 } },
    {
      // Garis dari samping: label di dekat pemegang supaya tidak bertumpuk di node tujuan.
      selector: "edge.side",
      style: {
        "taxi-direction": "horizontal", "taxi-turn": -34, "taxi-turn-min-distance": 8,
        "target-label": "", "source-label": "data(plabel)", "source-text-offset": 30,
      },
    },
    { selector: 'edge[role="affiliate"]', style: { "line-color": c.affLine, "target-arrow-color": c.affLine, "line-style": "dashed" } },
    {
      selector: 'edge[role="other"]',
      style: { "line-color": c.otherLine, "target-arrow-color": c.otherLine, "line-style": "dotted", width: 1.4 },
    },
    { selector: ".faded", style: { opacity: 0.15 } },
    { selector: "node.hl", style: { "overlay-color": c.hl, "overlay-opacity": 0.14, "overlay-padding": 6 } },
  ];
}

const PAD = 24;

export default function GroupGraph({ graph, otherLabel = "Belum berlabel, 5% ke atas", jumpHint = "Klik 2× untuk berpindah", dark, highlight, onHover, onJump }: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const cyRef = useRef<Core | null>(null);
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const cb = useRef({ onHover, onJump });
  cb.current = { onHover, onJump };

  const [cw, setCw] = useState(0);
  useLayoutEffect(() => setCw(wrapRef.current?.clientWidth ?? 0), []);

  const { elements, ext, hasOther, hasAff } = useMemo(() => {
    const nodes = graph.filter((e) => !("source" in e.data)) as GraphNode[];
    const edges = graph.filter((e) => "source" in e.data) as GraphEdge[];
    const ln: LNode[] = nodes.map((n) => ({ id: n.data.id, kind: n.data.kind, role: n.data.role, w: n.data.w, h: n.data.h }));
    const le: LEdge[] = edges.map((e) => ({ source: e.data.source, target: e.data.target, pct: e.data.pct }));
    const pos = layered(ln, le);
    const sideIds = new Set([...pos].filter(([, p]) => p.side).map(([id]) => id));
    const ends = spreadEndpoints(ln, le, pos);
    const over = crossingEdges(ln, le, pos);
    // Salin supaya posisi tidak menempel ke objek milik pemanggil.
    const els: ElementDefinition[] = [
      ...nodes.map((n) => ({ data: { ...n.data }, position: { ...(pos.get(n.data.id) ?? { x: 0, y: 0 }) } })),
      ...edges.map((e, i) => {
        const end = ends.get(i);
        return {
          data: { ...e.data, tend: end ? `${Math.round(end.x)}px ${Math.round(end.y)}px` : "outside-to-node" },
          classes: [sideIds.has(e.data.source) && "side", over.has(i) && "over"].filter(Boolean).join(" "),
        };
      }),
    ] as ElementDefinition[];
    return {
      elements: els,
      ext: extent(ln, pos),
      hasOther: edges.some((e) => e.data.role === "other"),
      hasAff: edges.some((e) => e.data.role === "affiliate"),
    };
  }, [graph]);

  // Tinggi kanvas mengikuti graph pada skala yang muat di lebar kontainer (maks. 1,1×), dibatasi.
  const scale = cw && ext.w ? Math.min(1.1, (cw - PAD * 2) / ext.w) : 1;
  const height = Math.round(Math.min(720, Math.max(260, ext.h * scale + PAD * 2 + 40)));

  useEffect(() => {
    const cy = cytoscape({
      container: boxRef.current,
      elements,
      style: stylesheet(dark),
      layout: { name: "preset", padding: PAD, fit: true },
      minZoom: 0.15, maxZoom: 2.5, wheelSensitivity: 0.25, boxSelectionEnabled: false, autoungrabify: false,
    });
    if (cy.zoom() > 1.1) {
      cy.zoom(1.1);
      cy.center();
    }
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

  const fit = () => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.fit(undefined, PAD);
    if (cy.zoom() > 1.1) {
      cy.zoom(1.1);
      cy.center();
    }
  };

  useEffect(() => {
    cyRef.current?.resize();
    fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [height]);

  useEffect(() => {
    const onFs = () => {
      cyRef.current?.resize();
      fit();
    };
    document.addEventListener("fullscreenchange", onFs);
    return () => document.removeEventListener("fullscreenchange", onFs);
  }, []);

  const zoom = (f: number) => {
    const cy = cyRef.current;
    if (!cy) return;
    cy.zoom({ level: cy.zoom() * f, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } });
  };
  const fullscreen = () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else wrapRef.current?.requestFullscreen?.();
  };

  return (
    <div className="graph" ref={wrapRef} style={{ height }}>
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
        <span><i className="ln ln-ctrl" />Pengendali</span>
        {hasAff && <span><i className="ln ln-aff" />Terafiliasi</span>}
        {hasOther && <span><i className="ln ln-other" />{otherLabel}</span>}
        <span className="muted">{jumpHint}</span>
      </div>
    </div>
  );
}
