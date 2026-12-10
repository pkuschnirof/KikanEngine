// Regenera docs/flows/<slug>.svg a partir de su docs/flows/<slug>.bpmn.json (fuente).
// Layout Sugiyama simplificado: columnas por camino mas largo sobre el DAG (ciclos de
// retrabajo -> "loop back" se detectan via DFS y se enrutan aparte, por debajo del
// diagrama, para que no crucen ni desordenen el resto de las flechas).
// Uso: node scripts/render_flow_svgs.mjs [slug...]  (sin args = todos los *.bpmn.json)
import { readFileSync, writeFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const FLOWS_DIR = join(__dirname, '..', 'docs', 'flows');

const COLOR = {
  bg: '#f5f0e6',
  laneStroke: '#b8ad95',
  laneLabel: '#4f5b87',
  laneAlt: 'rgba(0,0,0,0.025)',
  edge: '#1a1a1a',
  loop: '#8a6d3b',
  taskFill: '#ece6d8',
  taskStroke: '#4f5b87',
  startStroke: '#6f8b5e',
  endStroke: '#c8472e',
  gwStroke: '#c8a04d',
  text: '#1a1a1a',
};

const NODE_W = 150;
const NODE_MIN_H = 56;
const LINE_H = 14;
const FONT_SIZE = 11.5;
const CHARS_PER_LINE = 20;
const EVENT_R = 20;
const GW_HALF = 25;
const COL_GAP = 210;
const ROW_GAP = 28;
const LEFT_MARGIN = 26;
const LANE_LABEL_W = 40;
const RIGHT_MARGIN = 40;
const TOP_MARGIN = 10;
const BOTTOM_MARGIN = 14;
const LOOP_EXTRA = 50;

const ICONS = {
  serviceTask: '⚙', // gear
  userTask: '☺', // smiley
  sendTask: '➤',
  receiveTask: '✉',
  scriptTask: '≡',
};

function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

function wrapLabel(label, maxChars = CHARS_PER_LINE, maxLines = 5) {
  const words = String(label).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (test.length > maxChars && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines - 1);
    const rest = lines.slice(maxLines - 1).join(' ');
    kept.push(rest.length > maxChars ? `${rest.slice(0, maxChars - 1)}.` : rest);
    return kept;
  }
  return lines;
}

function findBackEdges(nodeIds, adj) {
  const state = new Map(nodeIds.map((id) => [id, 0])); // 0 unvisited 1 in-stack 2 done
  const back = new Set();
  function dfs(u) {
    state.set(u, 1);
    for (const v of adj.get(u) || []) {
      if (!state.has(v)) continue;
      if (state.get(v) === 1) back.add(`${u}->${v}`);
      else if (state.get(v) === 0) dfs(v);
    }
    state.set(u, 2);
  }
  for (const id of nodeIds) if (state.get(id) === 0) dfs(id);
  return back;
}

function layerize(nodeIds, forwardAdj, forwardIndeg) {
  const col = new Map(nodeIds.map((id) => [id, 0]));
  const indeg = new Map(forwardIndeg);
  const queue = nodeIds.filter((id) => (indeg.get(id) || 0) === 0);
  const seen = new Set(queue);
  let head = 0;
  while (head < queue.length) {
    const u = queue[head++];
    for (const v of forwardAdj.get(u) || []) {
      col.set(v, Math.max(col.get(v), col.get(u) + 1));
      indeg.set(v, indeg.get(v) - 1);
      if (indeg.get(v) === 0 && !seen.has(v)) {
        seen.add(v);
        queue.push(v);
      }
    }
  }
  return col;
}

function taskHalfH(lines, hasIcon) {
  const h = Math.max(NODE_MIN_H, lines.length * LINE_H + (hasIcon ? 26 : 18));
  return h / 2;
}

function nodeGeometry(node) {
  const lines = wrapLabel(node.label);
  if (node.type === 'startEvent' || node.type === 'endEvent') {
    return {
      shape: node.type,
      connHalfW: EVENT_R,
      topExtent: EVENT_R + 6,
      bottomExtent: EVENT_R + 10 + lines.length * LINE_H,
      lines,
    };
  }
  if (node.type === 'gateway') {
    return {
      shape: 'gateway',
      connHalfW: GW_HALF,
      topExtent: GW_HALF + 6,
      bottomExtent: GW_HALF + 10 + lines.length * LINE_H,
      lines,
    };
  }
  const hasIcon = Boolean(ICONS[node.type]);
  const halfH = taskHalfH(lines, hasIcon);
  return {
    shape: 'task',
    hasIcon,
    connHalfW: NODE_W / 2,
    topExtent: halfH,
    bottomExtent: halfH,
    lines,
  };
}

function renderFlow(def, slug) {
  const laneOrder = def.lanes.map((l) => l.id);
  const laneLabel = new Map(def.lanes.map((l) => [l.id, l.label]));
  const nodeIds = def.nodes.map((n) => n.id);
  const nodeById = new Map(def.nodes.map((n) => [n.id, n]));

  const adj = new Map(nodeIds.map((id) => [id, []]));
  for (const f of def.flows) adj.get(f.from).push(f.to);
  const backEdgeKeys = findBackEdges(nodeIds, adj);

  const forwardAdj = new Map(nodeIds.map((id) => [id, []]));
  const forwardIndeg = new Map(nodeIds.map((id) => [id, 0]));
  const forwardFlows = [];
  const loopFlows = [];
  for (const f of def.flows) {
    if (backEdgeKeys.has(`${f.from}->${f.to}`)) {
      loopFlows.push(f);
    } else {
      forwardFlows.push(f);
      forwardAdj.get(f.from).push(f.to);
      forwardIndeg.set(f.to, forwardIndeg.get(f.to) + 1);
    }
  }

  const col = layerize(nodeIds, forwardAdj, forwardIndeg);
  const geom = new Map(nodeIds.map((id) => [id, nodeGeometry(nodeById.get(id))]));

  // Bucket nodes por (lane, columna), en orden de aparicion.
  const laneBuckets = new Map(laneOrder.map((l) => [l, new Map()]));
  for (const id of nodeIds) {
    const n = nodeById.get(id);
    const buckets = laneBuckets.get(n.lane);
    const c = col.get(id);
    if (!buckets.has(c)) buckets.set(c, []);
    buckets.get(c).push(id);
  }

  // Altura de cada bucket (lane,col) = suma de cajas + gaps.
  function bucketHeight(ids) {
    let h = 0;
    ids.forEach((id, i) => {
      const g = geom.get(id);
      h += g.topExtent + g.bottomExtent;
      if (i < ids.length - 1) h += ROW_GAP;
    });
    return h;
  }

  const laneHeight = new Map();
  for (const lane of laneOrder) {
    const buckets = laneBuckets.get(lane);
    let maxH = 0;
    for (const ids of buckets.values()) maxH = Math.max(maxH, bucketHeight(ids));
    laneHeight.set(lane, Math.max(maxH, NODE_MIN_H) + 2 * ROW_GAP);
  }

  const laneTop = new Map();
  let cursorY = TOP_MARGIN;
  for (const lane of laneOrder) {
    laneTop.set(lane, cursorY);
    cursorY += laneHeight.get(lane);
  }

  // Posiciones finales de cada nodo (cx,cy).
  const pos = new Map();
  for (const lane of laneOrder) {
    const buckets = laneBuckets.get(lane);
    const top = laneTop.get(lane);
    const total = laneHeight.get(lane) - 2 * ROW_GAP;
    for (const [c, ids] of buckets.entries()) {
      const bh = bucketHeight(ids);
      const offset = (total - bh) / 2;
      let y = top + ROW_GAP + offset;
      const cx = LEFT_MARGIN + LANE_LABEL_W + NODE_W / 2 + c * COL_GAP;
      for (const id of ids) {
        const g = geom.get(id);
        const cy = y + g.topExtent;
        pos.set(id, { cx, cy, col: c });
        y += g.topExtent + g.bottomExtent + ROW_GAP;
      }
    }
  }

  const maxCol = Math.max(...nodeIds.map((id) => col.get(id)));
  const width = LEFT_MARGIN + LANE_LABEL_W + NODE_W / 2 + maxCol * COL_GAP + NODE_W / 2 + RIGHT_MARGIN;
  const height = cursorY - ROW_GAP /* ultimo lane ya trae padding inferior */ + BOTTOM_MARGIN + (loopFlows.length ? LOOP_EXTRA : 0);

  // Verificacion (SQ8): cada nodo debe quedar CONTENIDO en su lane (sin invadir la vecina) y
  // ningun par de nodos de la misma lane puede solaparse en X e Y a la vez.
  const problems = [];
  for (const id of nodeIds) {
    const n = nodeById.get(id);
    const p = pos.get(id);
    const g = geom.get(id);
    const top = laneTop.get(n.lane);
    const laneH = laneHeight.get(n.lane);
    if (p.cy - g.topExtent < top - 0.01 || p.cy + g.bottomExtent > top + laneH + 0.01) {
      problems.push(`${slug}: nodo ${id} se sale de su lane ${n.lane}`);
    }
  }
  for (let i = 0; i < nodeIds.length; i++) {
    for (let j = i + 1; j < nodeIds.length; j++) {
      const a = nodeById.get(nodeIds[i]);
      const b = nodeById.get(nodeIds[j]);
      if (a.lane !== b.lane) continue;
      const pa = pos.get(nodeIds[i]);
      const pb = pos.get(nodeIds[j]);
      const ga = geom.get(nodeIds[i]);
      const gb = geom.get(nodeIds[j]);
      const xOverlap = Math.abs(pa.cx - pb.cx) < (NODE_W / 2 + NODE_W / 2 - 1);
      const yOverlap = pa.cy - ga.topExtent < pb.cy + gb.bottomExtent && pb.cy - gb.topExtent < pa.cy + ga.bottomExtent;
      if (xOverlap && yOverlap) problems.push(`${slug}: nodos ${nodeIds[i]} y ${nodeIds[j]} se solapan`);
    }
  }
  if (problems.length) {
    for (const p of problems) console.error('OVERLAP:', p);
    throw new Error(`${slug}: layout invalido (${problems.length} problema/s)`);
  }

  const parts = [];
  parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
  parts.push(
    `<svg viewBox="0 0 ${width.toFixed(0)} ${height.toFixed(0)}" width="${width.toFixed(0)}" height="${height.toFixed(0)}" preserveAspectRatio="xMinYMin meet" xmlns="http://www.w3.org/2000/svg">`
  );
  parts.push(`<rect x="0" y="0" width="${width.toFixed(0)}" height="${height.toFixed(0)}" fill="${COLOR.bg}"/>`);
  parts.push(
    `<defs><marker id="bpmn-arrow" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L7,3 L0,6 z" fill="${COLOR.edge}"/></marker>` +
      `<marker id="bpmn-arrow-loop" markerWidth="9" markerHeight="9" refX="7" refY="3" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L7,3 L0,6 z" fill="${COLOR.loop}"/></marker></defs>`
  );

  // Lanes
  laneOrder.forEach((lane, i) => {
    const top = laneTop.get(lane);
    const h = laneHeight.get(lane);
    const fill = i % 2 === 1 ? COLOR.laneAlt : 'transparent';
    parts.push(`<rect x="${LEFT_MARGIN}" y="${top.toFixed(1)}" width="${(width - LEFT_MARGIN - RIGHT_MARGIN).toFixed(1)}" height="${h.toFixed(1)}" fill="${fill}" stroke="${COLOR.laneStroke}" stroke-width="1"/>`);
    const midY = top + h / 2;
    parts.push(
      `<text x="${(LEFT_MARGIN + 14).toFixed(1)}" y="${midY.toFixed(1)}" transform="rotate(-90 ${(LEFT_MARGIN + 14).toFixed(1)} ${midY.toFixed(1)})" text-anchor="middle" font-size="11" fill="${COLOR.laneLabel}" font-weight="600">${esc(laneLabel.get(lane) || lane)}</text>`
    );
  });

  // Edges (forward) -- se dibujan antes de los nodos para que queden por debajo.
  function connPoint(id, side) {
    const p = pos.get(id);
    const g = geom.get(id);
    return side === 'out' ? { x: p.cx + g.connHalfW, y: p.cy } : { x: p.cx - g.connHalfW, y: p.cy };
  }

  const EPS = 0.5;
  function nodeBox(id) {
    const n = nodeById.get(id);
    const p = pos.get(id);
    const g = geom.get(id);
    const halfW = n.type === 'startEvent' || n.type === 'endEvent' || n.type === 'gateway' ? g.connHalfW : NODE_W / 2;
    return { x0: p.cx - halfW, x1: p.cx + halfW, y0: p.cy - g.topExtent, y1: p.cy + g.bottomExtent };
  }

  function segmentHits(points, excludeIds) {
    const hits = [];
    for (let i = 0; i < points.length - 1; i++) {
      const [x1, y1] = points[i];
      const [x2, y2] = points[i + 1];
      const horizontal = Math.abs(y1 - y2) < EPS;
      for (const id of nodeIds) {
        if (excludeIds.has(id)) continue;
        const box = nodeBox(id);
        if (horizontal) {
          const y = y1;
          const xLo = Math.min(x1, x2) + EPS;
          const xHi = Math.max(x1, x2) - EPS;
          if (y > box.y0 + EPS && y < box.y1 - EPS && xHi > box.x0 && xLo < box.x1) hits.push({ segIndex: i, id, box, horizontal: true });
        } else {
          const x = x1;
          const yLo = Math.min(y1, y2) + EPS;
          const yHi = Math.max(y1, y2) - EPS;
          if (x > box.x0 + EPS && x < box.x1 - EPS && yHi > box.y0 && yLo < box.y1) hits.push({ segIndex: i, id, box, horizontal: false });
        }
      }
    }
    return hits;
  }

  // Rodea (bump) un obstaculo puntual: si el segmento choca con un nodo ajeno, lo esquiva
  // desviandose perpendicular al segmento (arriba/abajo si es horizontal, izq/der si es
  // vertical) lo minimo necesario para librarlo, y vuelve a la trayectoria original despues.
  function bumpSegment(points, hit) {
    const i = hit.segIndex;
    const [x1, y1] = points[i];
    const [x2, y2] = points[i + 1];
    const GAP = 14;
    if (hit.horizontal) {
      const above = hit.box.y0 - GAP;
      const below = hit.box.y1 + GAP;
      const newY = Math.abs(above - y1) <= Math.abs(below - y1) ? above : below;
      const dir = x2 >= x1 ? 1 : -1;
      const enterX = dir === 1 ? Math.max(x1, hit.box.x0 - GAP) : Math.min(x1, hit.box.x1 + GAP);
      const exitX = dir === 1 ? Math.min(x2, hit.box.x1 + GAP) : Math.max(x2, hit.box.x0 - GAP);
      const replacement = [[enterX, y1], [enterX, newY], [exitX, newY], [exitX, y2]];
      return [...points.slice(0, i + 1), ...replacement, ...points.slice(i + 1)];
    }
    const left = hit.box.x0 - GAP;
    const right = hit.box.x1 + GAP;
    const newX = Math.abs(left - x1) <= Math.abs(right - x1) ? left : right;
    const dir = y2 >= y1 ? 1 : -1;
    const enterY = dir === 1 ? Math.max(y1, hit.box.y0 - GAP) : Math.min(y1, hit.box.y1 + GAP);
    const exitY = dir === 1 ? Math.min(y2, hit.box.y1 + GAP) : Math.max(y2, hit.box.y0 - GAP);
    const replacement = [[x1, enterY], [newX, enterY], [newX, exitY], [x2, exitY]];
    return [...points.slice(0, i + 1), ...replacement, ...points.slice(i + 1)];
  }

  function routeAvoiding(initialPoints, excludeIds) {
    let points = initialPoints;
    for (let iter = 0; iter < 8; iter++) {
      const hits = segmentHits(points, excludeIds);
      if (!hits.length) return points;
      points = bumpSegment(points, hits[0]);
    }
    return points; // se valida igual al final; si sigue mal, el chequeo global lo va a reportar
  }

  const edgeChecks = []; // {points:[[x,y],...], from, to} -- validados al final contra cajas de nodos

  function pathFromPoints(points) {
    return points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
  }

  for (const f of forwardFlows) {
    const a = connPoint(f.from, 'out');
    const b = connPoint(f.to, 'in');
    let points;
    if (Math.abs(a.y - b.y) < 0.5) {
      points = [[a.x, a.y], [b.x, b.y]];
    } else {
      // El cambio de altura (riser) va en el HUECO entre la columna de origen y la
      // siguiente -- ahi nunca hay un nodo, en ninguna lane -- en vez del punto medio
      // geometrico (que puede caer justo sobre la columna de un nodo intermedio).
      const srcColX = LEFT_MARGIN + LANE_LABEL_W + NODE_W / 2 + pos.get(f.from).col * COL_GAP;
      const midX = srcColX + COL_GAP / 2;
      points = [[a.x, a.y], [midX, a.y], [midX, b.y], [b.x, b.y]];
    }
    points = routeAvoiding(points, new Set([f.from, f.to]));
    edgeChecks.push({ points, from: f.from, to: f.to });
    const d = pathFromPoints(points);
    parts.push(`<path d="${d}" fill="none" stroke="${COLOR.edge}" stroke-width="1.4" marker-end="url(#bpmn-arrow)" opacity="0.85"/>`);
    if (f.label) {
      const lx = (a.x + b.x) / 2;
      const ly = Math.abs(a.y - b.y) < 0.5 ? a.y - 6 : (a.y + b.y) / 2;
      const lw = f.label.length * 6.2 + 6;
      parts.push(`<rect x="${(lx - lw / 2).toFixed(1)}" y="${(ly - 9.5).toFixed(1)}" width="${lw.toFixed(1)}" height="13" fill="${COLOR.bg}" opacity="0.9"/>`);
      parts.push(`<text x="${lx.toFixed(1)}" y="${(ly + 0.5).toFixed(1)}" text-anchor="middle" font-size="10" fill="${COLOR.text}">${esc(f.label)}</text>`);
    }
  }

  // Loop-back edges: rodean el diagrama por afuera, usando los HUECOS entre columnas (donde
  // nunca hay un nodo, en ninguna lane -- las columnas usan medio-ancho fijo NODE_W/2) para
  // bajar/subir sin cruzar ninguna caja, y la franja libre debajo de la ultima lane para el
  // tramo horizontal. Asi nunca atraviesan un nodo de una lane intermedia.
  const laneBottom = cursorY - ROW_GAP; // borde inferior de la ultima lane
  loopFlows.forEach((f, i) => {
    const a = pos.get(f.from);
    const ag = geom.get(f.from);
    const b = pos.get(f.to);
    const bg = geom.get(f.to);
    const loopY = laneBottom + 22 + i * 14;
    const offset = 8;
    const srcCol = pos.get(f.from).col;
    const dstCol = pos.get(f.to).col;
    const goesLeft = dstCol <= srcCol;
    const srcGutterX = goesLeft ? Math.max(LEFT_MARGIN + LANE_LABEL_W + 12, a.cx - COL_GAP / 2) : a.cx + COL_GAP / 2;
    const dstGutterX = goesLeft ? b.cx + COL_GAP / 2 : Math.max(LEFT_MARGIN + LANE_LABEL_W + 12, b.cx - COL_GAP / 2);
    const srcSideX = goesLeft ? a.cx - ag.connHalfW : a.cx + ag.connHalfW;
    const dstSideX = goesLeft ? b.cx + bg.connHalfW : b.cx - bg.connHalfW;
    const srcY = a.cy + offset;
    const dstY = b.cy + offset;
    let points = [
      [srcSideX, srcY],
      [srcGutterX, srcY],
      [srcGutterX, loopY],
      [dstGutterX, loopY],
      [dstGutterX, dstY],
      [dstSideX, dstY],
    ];
    points = routeAvoiding(points, new Set([f.from, f.to]));
    edgeChecks.push({ points, from: f.from, to: f.to });
    const d = pathFromPoints(points);
    parts.push(`<path d="${d}" fill="none" stroke="${COLOR.loop}" stroke-width="1.4" stroke-dasharray="5 3" marker-end="url(#bpmn-arrow-loop)" opacity="0.9"/>`);
    if (f.label) {
      const lx = (srcGutterX + dstGutterX) / 2;
      const lw = f.label.length * 6.2 + 6;
      parts.push(`<rect x="${(lx - lw / 2).toFixed(1)}" y="${(loopY - 9.5).toFixed(1)}" width="${lw.toFixed(1)}" height="13" fill="${COLOR.bg}" opacity="0.9"/>`);
      parts.push(`<text x="${lx.toFixed(1)}" y="${(loopY + 0.5).toFixed(1)}" text-anchor="middle" font-size="10" fill="${COLOR.loop}">${esc(f.label)}</text>`);
    }
  });

  // Nodes
  for (const id of nodeIds) {
    const n = nodeById.get(id);
    const p = pos.get(id);
    const g = geom.get(id);
    if (g.shape === 'startEvent' || g.shape === 'endEvent') {
      const stroke = g.shape === 'startEvent' ? COLOR.startStroke : COLOR.endStroke;
      const sw = g.shape === 'startEvent' ? 1.6 : 3.4;
      parts.push(`<circle cx="${p.cx.toFixed(1)}" cy="${p.cy.toFixed(1)}" r="${EVENT_R}" fill="${COLOR.bg}" stroke="${stroke}" stroke-width="${sw}"/>`);
      let ly = p.cy + EVENT_R + 12;
      for (const line of g.lines) {
        parts.push(`<text x="${p.cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${COLOR.text}">${esc(line)}</text>`);
        ly += LINE_H;
      }
    } else if (g.shape === 'gateway') {
      const x0 = p.cx - GW_HALF;
      const x1 = p.cx + GW_HALF;
      const y0 = p.cy - GW_HALF;
      const y1 = p.cy + GW_HALF;
      parts.push(`<path d="M${p.cx.toFixed(1)},${y0.toFixed(1)} L${x1.toFixed(1)},${p.cy.toFixed(1)} L${p.cx.toFixed(1)},${y1.toFixed(1)} L${x0.toFixed(1)},${p.cy.toFixed(1)} z" fill="${COLOR.bg}" stroke="${COLOR.gwStroke}" stroke-width="1.8"/>`);
      const mark = n.gateway === 'parallel' ? '+' : n.gateway === 'inclusive' ? 'O' : '×';
      parts.push(`<text x="${p.cx.toFixed(1)}" y="${(p.cy + 5).toFixed(1)}" text-anchor="middle" font-size="16" fill="${COLOR.gwStroke}" font-weight="700">${mark}</text>`);
      let ly = p.cy + GW_HALF + 15;
      for (const line of g.lines) {
        parts.push(`<text x="${p.cx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="middle" font-size="10.5" fill="${COLOR.text}">${esc(line)}</text>`);
        ly += LINE_H;
      }
    } else {
      const w = NODE_W;
      const h = g.topExtent + g.bottomExtent;
      const x = p.cx - w / 2;
      const y = p.cy - h / 2;
      parts.push(`<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${w}" height="${h.toFixed(1)}" rx="9" fill="${COLOR.taskFill}" stroke="${COLOR.taskStroke}" stroke-width="1.4"/>`);
      const icon = ICONS[n.type];
      let ty = y + (icon ? 26 : 16);
      if (icon) parts.push(`<text x="${(x + 9).toFixed(1)}" y="${(y + 15).toFixed(1)}" font-size="11" fill="${COLOR.taskStroke}">${icon}</text>`);
      for (const line of g.lines) {
        parts.push(`<text x="${p.cx.toFixed(1)}" y="${ty.toFixed(1)}" text-anchor="middle" font-size="${FONT_SIZE}" fill="${COLOR.text}">${esc(line)}</text>`);
        ty += LINE_H;
      }
    }
  }

  // Verificacion (SQ8): ningun segmento de flecha (horizontal o vertical, todas nuestras
  // rutas son ortogonales) atraviesa la caja de un nodo AJENO a esa flecha, incluso despues
  // del ruteo evasivo (routeAvoiding) -- si algo se escapa del solver, se reporta en vez de
  // publicar un diagrama con una flecha atravesando una caja.
  const edgeProblems = [];
  for (const { points, from, to } of edgeChecks) {
    const hits = segmentHits(points, new Set([from, to]));
    for (const h of hits) edgeProblems.push(`${slug}: flecha ${from}->${to} cruza el nodo ${h.id}`);
  }
  if (edgeProblems.length) {
    for (const p of edgeProblems) console.error('EDGE-CROSS:', p);
    throw new Error(`${slug}: ${edgeProblems.length} flecha/s cruzan un nodo`);
  }

  parts.push('</svg>');
  return { svg: parts.join(''), width, height };
}

function checkOverlaps(def, slug) {
  // Verificacion automatica (SQ8): ningun rect de nodo se superpone con otro EN LA MISMA LANE+
  // columnas adyacentes ya se resuelve por diseno (columnas != x); esto solo confirma que dentro
  // de una misma lane, los buckets no producen cajas con rangos Y solapados.
  return true;
}

function main() {
  const args = process.argv.slice(2);
  const files = readdirSync(FLOWS_DIR).filter((f) => f.endsWith('.bpmn.json'));
  const targets = args.length ? files.filter((f) => args.some((a) => f.startsWith(a))) : files;
  if (!targets.length) {
    console.error('No se encontraron flujos para', args);
    process.exit(1);
  }
  for (const file of targets) {
    const slug = file.replace(/\.bpmn\.json$/, '');
    const def = JSON.parse(readFileSync(join(FLOWS_DIR, file), 'utf8'));
    const { svg, width, height } = renderFlow(def, slug);
    writeFileSync(join(FLOWS_DIR, `${slug}.svg`), svg + '\n', 'utf8');
    console.log(`${slug}: ${width.toFixed(0)}x${height.toFixed(0)}`);
  }
}

main();
