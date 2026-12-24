// Board + arrows renderer shared by the review and the mistake examples.
import { CLASSES } from './review.js';

const badge = (cls, extra = '') => `<span class="badge ${extra}" style="--c:${CLASSES[cls].color}" title="${CLASSES[cls].label}">${CLASSES[cls].glyph}</span>`;

// ---------- board ----------
export const FILES = 'abcdefgh';
export function squareXY(sq, flipped) {
  const f = FILES.indexOf(sq[0]), r = +sq[1] - 1;
  return flipped ? [7 - f + 0.5, r + 0.5] : [f + 0.5, 7 - r + 0.5];
}
export function arrowSVG(arrows, flipped) {
  if (!arrows.length) return '';
  const defs = arrows.map((a, i) => `<marker id="ah${i}" markerWidth="3.4" markerHeight="3.4" refX="1.9" refY="1.7" orient="auto" markerUnits="strokeWidth"><path d="M0,0 L3.4,1.7 L0,3.4 z" fill="${a.color}"/></marker>`).join('');
  const lines = arrows.map((a, i) => {
    if (a.circle) {
      const [cx, cy] = squareXY(a.from, flipped);
      return `<circle class="ring-mark" cx="${cx}" cy="${cy}" r="0.44" stroke="${a.color}" stroke-width="0.07" fill="none" opacity="${a.op || 0.85}"/>`;
    }
    const [x1, y1] = squareXY(a.from, flipped), [x2, y2] = squareXY(a.to, flipped);
    const dx = x2 - x1, dy = y2 - y1, len = Math.hypot(dx, dy);
    const ex = x2 - (dx / len) * 0.42, ey = y2 - (dy / len) * 0.42;
    // knight moves get an L-shaped arrow
    const knight = (Math.abs(dx) === 1 && Math.abs(dy) === 2) || (Math.abs(dx) === 2 && Math.abs(dy) === 1);
    let d;
    if (knight) {
      const [cx, cy] = Math.abs(dx) > Math.abs(dy) ? [x2, y1] : [x1, y2];
      const ddx = x2 - cx, ddy = y2 - cy, l2 = Math.hypot(ddx, ddy);
      d = `M${x1},${y1} L${cx},${cy} L${x2 - (ddx / l2) * 0.42},${y2 - (ddy / l2) * 0.42}`;
    } else d = `M${x1},${y1} L${ex},${ey}`;
    return `<path class="arrow ${a.cls || ''}" d="${d}" stroke="${a.color}" stroke-width="${a.w || 0.16}" fill="none" stroke-linecap="round" stroke-linejoin="round" marker-end="url(#ah${i})" opacity="${a.op || 0.9}"/>`;
  }).join('');
  return `<svg class="arrows" viewBox="0 0 8 8"><defs>${defs}</defs>${lines}</svg>`;
}

export function boardHTML(chess, { flipped, last, badgeCls, arrows = [], selected, targets = [], mini, bestSquares = [] } = {}) {
  const board = chess.board();
  const inCheck = chess.inCheck() ? chess.turn() : null;
  let html = `<div class="board ${mini ? 'mini' : ''}"><div class="squares">`;
  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) {
    const r = flipped ? 7 - row : row, c = flipped ? 7 - col : col;
    const p = board[r][c];
    const sq = FILES[c] + (8 - r);
    const light = (r + c) % 2 === 0;
    const cls = ['sq', light ? 'l' : 'd'];
    if (last && (sq === last.from || sq === last.to)) cls.push('hl');
    if (bestSquares.includes(sq)) cls.push('best');
    if (selected === sq) cls.push('sel');
    if (p && p.type === 'k' && p.color === inCheck) cls.push('check');
    let inner = p ? `<span class="pc" data-pc="${sq}" style="background-image:url(pieces/${p.color}${p.type.toUpperCase()}.svg)"></span>` : '';
    if (!mini) {
      if (row === 7) inner += `<span class="coord f">${FILES[c]}</span>`;
      if (col === 0) inner += `<span class="coord r">${8 - r}</span>`;
    }
    const t = targets.find((m) => m.to === sq);
    if (t) inner += `<span class="dotmv ${t.captured ? 'cap' : ''}"></span>`;
    if (badgeCls && last && sq === last.to) inner += badge(badgeCls, 'onboard');
    html += `<div class="${cls.join(' ')}" data-sq="${sq}">${inner}</div>`;
  }
  html += `</div>${arrowSVG(arrows, flipped)}</div>`;
  return html;
}

