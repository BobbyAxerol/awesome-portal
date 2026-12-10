/**
 * Sankey geometry for CapitalFlow. Pure: nodes and edges in, rectangles and
 * bands out. A band's height is its edge's amount times one scale shared by
 * every block, so two blocks are comparable by eye and still never summed.
 */
import { readChartDecimal, toGeometry } from "./decimal";
import type { ExactUnit } from "../../formatExact";

/**
 * When a flow took effect, as the caller formatted it (the chart owns no clock and no time zone). `text` is whole (the table and the title),
 * `short` is the caption under a node in the diagram, `null` when the diagram draws none (an absence is a table fact, not a caption).
 */
export interface FlowTime {
  /** The whole time, or the words for its absence ("Not published"): the table's Time cell and the node's title. */
  readonly text: string;
  /** The date caption drawn under the node; `null` draws none. */
  readonly short: string | null;
}

export interface FlowNode {
  /** Stable key; edges refer to it. */
  readonly id: string;
  /** Name; clipped in the diagram, whole in the table and the title. */
  readonly label: string;
  /** Left-to-right position. Equal columns stack top to bottom in array order. */
  readonly column: number;
  /** The amount on this node's own basis, or `null` when the source published none. */
  readonly value: string | null;
  /** Copy for a node with no value ("Not available", "Not published (FE-xxx)"). */
  readonly absent?: string;
  /** Colour role of the node and its outgoing bands. Simulated blocks always use `sim`. */
  readonly tone?: "series" | "series-2" | "series-3" | "series-4" | "sim";
  /** Prefix `+` on a positive value (net PnL). */
  readonly signed?: boolean;
  /** A node that holds nothing yet (headroom, unallocated): hatched outline. */
  readonly hatched?: boolean;
  /** Extra line in the table and the readout. Must not carry an amount if the chart may be unavailable. */
  readonly note?: string;
  /** When this node's amount took effect. Absent key = the node has no time to state (NAV, headroom). */
  readonly time?: FlowTime;
}

export interface FlowEdge {
  /** Stable key. */
  readonly id: string;
  /** Source node id. */
  readonly from: string;
  /** Target node id. */
  readonly to: string;
  /** `flow` is cash/amount moving; `limit` is a dashed connector that is not traversed. */
  readonly kind?: "flow" | "limit";
  /** Exact amount, or `null` when unpublished (no band is drawn, the table says so). */
  readonly value: string | null;
  /** Words on a limit connector. Default "Limit, not cash". */
  readonly label?: string;
  /** When this flow (or limit) took effect; printed in the table's Time column. Never drawn on the band. */
  readonly time?: FlowTime;
}

export interface FlowBlock {
  /** Stable key. */
  readonly id: string;
  /** Block heading. */
  readonly label: string;
  /** Simulated blocks are drawn hatched and never added to real ones. */
  readonly basis: "real" | "simulated";
  /** Nodes; equal `column` values stack in array order. */
  readonly nodes: readonly FlowNode[];
  /** Flow bands and limit connectors. */
  readonly edges: readonly FlowEdge[];
}

export const NODE_W = 12;
export const SLOT_MIN = 38;
/** A node that carries a time caption needs a third text line. */
export const SLOT_TIMED = 52;
/** Two-line absent copy ("Not published: capital statements") needs vertical room matching timed nodes. */
export const SLOT_WRAPPED = 58;
export const NODE_PAD = 14;
export const HEAD_H = 54;
export const BLOCK_GAP = 32;
export const MIN_BAR = 5;
export const WIDTH = 1000;
const LABEL_LEFT = 12;
const LABEL_RIGHT = 260;
const COL_SPAN = 264;
const PLOT_H = 300;

export interface PlacedNode {
  readonly node: FlowNode;
  readonly col: number;
  readonly x: number;
  /** Top of the rectangle. */
  readonly y: number;
  readonly h: number;
  /** Vertical centre of the label slot. */
  readonly cy: number;
  /** Available horizontal width (in viewBox px) for this node's right-hand labels. */
  readonly slotWidth: number;
  readonly numeric: number | null;
  readonly valid: boolean;
}

export interface PlacedEdge {
  readonly edge: FlowEdge;
  readonly kind: "flow" | "limit";
  /** Path `d` of the band (flow) or centre line (limit); empty when the amount is absent. */
  readonly d: string;
  readonly h: number;
  readonly drawn: boolean;
  /** Label anchor X/Y in block coordinates for `limit` edges. */
  readonly labelX?: number;
  readonly labelY?: number;
}

export interface PlacedBlock {
  readonly block: FlowBlock;
  readonly top: number;
  readonly height: number;
  readonly width: number;
  readonly nodes: readonly PlacedNode[];
  readonly edges: readonly PlacedEdge[];
}

export interface FlowLayout {
  readonly blocks: readonly PlacedBlock[];
  readonly width: number;
  readonly height: number;
  /** Pixels per unit of amount, shared by every block. */
  readonly k: number;
}

function amountOf(value: string | null, unit: ExactUnit): number | null {
  if (value === null) return null;
  const read = readChartDecimal(value, unit);
  if (read === null) return null;
  const n = Math.abs(toGeometry(read));
  return Number.isFinite(n) ? n : null;
}

function band(x0: number, y0: number, x1: number, y1: number, h: number): string {
  const xm = (x0 + x1) / 2;
  const f = (n: number) => Math.round(n * 10) / 10;
  return (
    `M${f(x0)},${f(y0)} C${f(xm)},${f(y0)} ${f(xm)},${f(y1)} ${f(x1)},${f(y1)} L${f(x1)},${f(y1 + h)} ` +
    `C${f(xm)},${f(y1 + h)} ${f(xm)},${f(y0 + h)} ${f(x0)},${f(y0 + h)} Z`
  );
}

export function layoutFlow(blocks: readonly FlowBlock[], unit: ExactUnit, structureOnly = false): FlowLayout {
  // One shared scale: the tallest column sum in any block fits PLOT_H.
  let widest = 0;
  for (const b of blocks) {
    const sums = new Map<number, number>();
    for (const n of b.nodes) sums.set(n.column, (sums.get(n.column) ?? 0) + (amountOf(n.value, unit) ?? 0));
    for (const s of sums.values()) widest = Math.max(widest, s);
  }
  const k = widest > 0 ? PLOT_H / widest : 0;

  const placed: PlacedBlock[] = [];
  let cursor = 0;
  let maxWidth = WIDTH;
  for (const block of blocks) {
    const columns = [...new Set(block.nodes.map((n) => n.column))].sort((a, b) => a - b);
    const span = columns.length > 1 ? Math.max(COL_SPAN, (WIDTH - NODE_W - LABEL_LEFT - LABEL_RIGHT) / (columns.length - 1)) : 0;
    const blockWidth = Math.max(WIDTH, Math.round(LABEL_LEFT + NODE_W + Math.max(0, columns.length - 1) * span + LABEL_RIGHT));
    maxWidth = Math.max(maxWidth, blockWidth);
    const top = cursor + HEAD_H;
    let tallest = 0;
    const nodes: PlacedNode[] = [];
    for (const col of columns) {
      const colIdx = columns.indexOf(col);
      const isLast = colIdx === columns.length - 1;
      const slotWidth = isLast ? LABEL_RIGHT - 12 : Math.max(148, Math.floor(span - NODE_W - 18));
      let y = top;
      for (const node of block.nodes.filter((n) => n.column === col)) {
        const numeric = structureOnly ? null : amountOf(node.value, unit);
        const hasValue = numeric !== null;
        const h = structureOnly ? 22 : hasValue ? (numeric === 0 ? 4 : Math.max(MIN_BAR, numeric * k)) : 18;
        const absentLen = hasValue ? 0 : (node.absent ?? "Not available").length;
        const wrappedAbsent = !hasValue && !structureOnly && absentLen > Math.floor(slotWidth / 7.8);
        const minSlot = node.time?.short && !structureOnly ? SLOT_TIMED : wrappedAbsent ? SLOT_WRAPPED : SLOT_MIN;
        const slot = Math.max(h, minSlot);
        nodes.push({
          node,
          col,
          x: LABEL_LEFT + colIdx * span,
          y: y + (slot - h) / 2,
          h,
          cy: y + slot / 2,
          slotWidth,
          numeric,
          valid: hasValue,
        });
        y += slot + NODE_PAD;
      }
      tallest = Math.max(tallest, y - top - NODE_PAD);
    }
    const byId = new Map(nodes.map((n) => [n.node.id, n]));
    const outOffset = new Map<string, number>();
    const inOffset = new Map<string, number>();
    const edges: PlacedEdge[] = [];
    const r = (v: number) => Math.round(v * 10) / 10;
    for (const edge of block.edges) {
      const kind = edge.kind ?? "flow";
      const a = byId.get(edge.from);
      const b = byId.get(edge.to);
      if (structureOnly || a === undefined || b === undefined) {
        edges.push({ edge, kind, d: "", h: 0, drawn: false });
        continue;
      }
      if (kind === "limit") {
        const ax = a.x + NODE_W;
        const bx = b.x;
        // Route an overhead dashed bridge above the top node row (`laneY = top - 16`, inside `HEAD_H = 54`) when both endpoints sit
        // near the top of their columns so neither the connector nor the pill overlaps node titles or long absent subtitles.
        const nearTop = a.y - top < 24 && b.y - top < 24;
        if (nearTop && bx > ax + 40) {
          const yA = a.y + Math.min(6, a.h / 2);
          const yB = b.y + Math.min(6, b.h / 2);
          const laneY = top - 17;
          const elbow = Math.min(22, Math.max(10, (bx - ax) * 0.1));
          const labelX = r((ax + bx) / 2);
          const labelY = r(laneY);
          edges.push({
            edge,
            kind,
            d: `M${r(ax)},${r(yA)} L${r(ax + elbow)},${r(laneY)} L${r(bx - elbow)},${r(laneY)} L${r(bx)},${r(yB)}`,
            h: 0,
            drawn: true,
            labelX,
            labelY,
          });
        } else {
          const y0 = a.y + a.h / 2;
          const y1 = b.y + b.h / 2;
          const along = 0.62;
          edges.push({
            edge,
            kind,
            d: `M${r(ax)},${r(y0)} L${r(bx)},${r(y1)}`,
            h: 0,
            drawn: true,
            labelX: r(ax + (bx - ax) * along),
            labelY: r(y0 + (y1 - y0) * along - 16),
          });
        }
        continue;
      }
      // Geometry only: the magnitude is a pixel scale input, the label stays the exact string.
      const magnitude = amountOf(edge.value, unit);
      if (magnitude === null) {
        edges.push({ edge, kind, d: "", h: 0, drawn: false });
        continue;
      }
      const h = Math.max(1, magnitude * k);
      const y0 = a.y + (outOffset.get(a.node.id) ?? 0);
      const y1 = b.y + (inOffset.get(b.node.id) ?? 0);
      outOffset.set(a.node.id, (outOffset.get(a.node.id) ?? 0) + h);
      inOffset.set(b.node.id, (inOffset.get(b.node.id) ?? 0) + h);
      edges.push({ edge, kind, d: band(a.x + NODE_W, y0, b.x, y1, h), h, drawn: true });
    }
    const height = HEAD_H + tallest;
    placed.push({ block, top: cursor, height, width: blockWidth, nodes, edges });
    cursor += height + BLOCK_GAP;
  }
  return { blocks: placed, width: maxWidth, height: Math.max(cursor - BLOCK_GAP, HEAD_H), k };
}

/**
 * Everything reachable from `id` along flow edges in one direction. A limit
 * edge is never traversed: a budget is a ceiling, not cash that moved.
 */
export function trace(block: FlowBlock, id: string, direction: "up" | "down"): { nodes: Set<string>; edges: Set<string> } {
  const nodes = new Set<string>([id]);
  const edges = new Set<string>();
  const queue = [id];
  while (queue.length > 0) {
    const at = queue.pop() as string;
    for (const e of block.edges) {
      if ((e.kind ?? "flow") !== "flow") continue;
      const next = direction === "down" ? (e.from === at ? e.to : null) : e.to === at ? e.from : null;
      if (next === null) continue;
      edges.add(e.id);
      if (!nodes.has(next)) {
        nodes.add(next);
        queue.push(next);
      }
    }
  }
  return { nodes, edges };
}
