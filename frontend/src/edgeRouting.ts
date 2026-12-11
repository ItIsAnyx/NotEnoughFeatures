import type { Block } from './graph';

type Point = { x: number; y: number };
type Rect = { left: number; right: number; top: number; bottom: number };
type Segment = { a: Point; b: Point };

export function nodeObstacles(nodes: Block[], withCaptions = true): Rect[] {
  return nodes.flatMap(({ position: { x, y } }) => [
    { left: x - 9, right: x + 115, top: y - 9, bottom: y + 111 },
    ...(withCaptions ? [{ left: x - 43, right: x + 149, top: y + 111, bottom: y + 157 }] : []),
  ]);
}

export function cableLabel(segments: Segment[], obstacles: Rect[], length: number) {
  const desired = Math.min(166, Math.max(50, Math.round(length * 5.8 + 14)));
  const anchors = segments.flatMap(({ a, b }) => {
    const span = distance(a, b);
    if (span < 12) return [];
    return [0.5, 0.3, 0.7].map(fraction => ({
      x: a.x + (b.x - a.x) * fraction,
      y: a.y + (b.y - a.y) * fraction,
      vertical: a.x === b.x,
      priority: span * (fraction === 0.5 ? 1 : 0.8),
    }));
  }).sort((a, b) => b.priority - a.priority);
  for (const width of new Set([desired, Math.min(126, desired), Math.min(88, desired), 50])) {
    for (const anchor of anchors) {
      for (const side of anchor.vertical ? [1, -1] : [-1, 1]) {
        const x = anchor.x + (anchor.vertical ? side * (width / 2 + 8) : 0);
        const y = anchor.y + (anchor.vertical ? 0 : side * 16);
        const box = { left: x - width / 2 - 2, right: x + width / 2 + 2, top: y - 12, bottom: y + 12 };
        if (obstacles.some(rect => box.left < rect.right && box.right > rect.left &&
          box.top < rect.bottom && box.bottom > rect.top)) continue;
        if (segments.some(({ a, b }) => !clear(a, b, [box]))) continue;
        return { x, y, width };
      }
    }
  }
}

function clear(a: Point, b: Point, obstacles: Rect[]) {
  return !obstacles.some(rect => a.x === b.x
    ? a.x > rect.left && a.x < rect.right && Math.max(a.y, b.y) > rect.top && Math.min(a.y, b.y) < rect.bottom
    : a.y > rect.top && a.y < rect.bottom && Math.max(a.x, b.x) > rect.left && Math.min(a.x, b.x) < rect.right);
}

function distance(a: Point, b: Point) {
  return Math.abs(a.x - b.x) + Math.abs(a.y - b.y);
}

function compact(points: Point[]) {
  const distinct = points.filter((point, index) => !index || distance(point, points[index - 1]) > 0);
  return distinct.filter((point, index) => {
    const before = distinct[index - 1], after = distinct[index + 1];
    return !before || !after || distance(before, after) !== distance(before, point) + distance(point, after) ||
      (before.x !== after.x && before.y !== after.y);
  });
}

function detour(from: Point, to: Point, obstacles: Rect[]) {
  const xs = [...new Set([from.x, to.x, ...obstacles.flatMap(rect => [rect.left - 4, rect.right + 4])])].sort((a, b) => a - b);
  const ys = [...new Set([from.y, to.y, ...obstacles.flatMap(rect => [rect.top - 4, rect.bottom + 4])])].sort((a, b) => a - b);
  if (xs.length * ys.length > 12000) return;
  const id = (x: number, y: number) => y * xs.length + x;
  const start = id(xs.indexOf(from.x), ys.indexOf(from.y)), end = id(xs.indexOf(to.x), ys.indexOf(to.y));
  const point = (index: number) => ({ x: xs[index % xs.length], y: ys[Math.floor(index / xs.length)] });
  const pending = [start];
  const visited = new Map<number, number>([[start, -1]]);
  for (let cursor = 0; cursor < pending.length; cursor++) {
    const index = pending[cursor];
    if (index === end) {
      const path: Point[] = [];
      for (let step = end; step !== -1; step = visited.get(step)!) path.push(point(step));
      return path.reverse();
    }
    const x = index % xs.length, y = Math.floor(index / xs.length);
    for (const [nx, ny] of [[x + 1, y], [x, y + 1], [x, y - 1], [x - 1, y]]) {
      if (nx < 0 || nx >= xs.length || ny < 0 || ny >= ys.length) continue;
      const next = id(nx, ny);
      if (visited.has(next) || !clear(point(index), point(next), obstacles)) continue;
      pending.push(next);
      visited.set(next, index);
    }
  }
}

export function routeCable(source: Point, target: Point, obstacles: Rect[]) {
  const stub = Math.max(10, Math.min(18, (target.x - source.x) / 3));
  const from = { x: source.x + stub, y: source.y };
  const to = { x: target.x - stub, y: target.y };
  const center = (from.x + to.x) / 2;
  const safe = (points: Point[]) => points.slice(1).every((point, index) => clear(points[index], point, obstacles));
  const length = (points: Point[]) => points.slice(1).reduce((sum, point, index) => sum + distance(point, points[index]), 0);
  const direct = [center, from.x, to.x].map(x => [from, { x, y: from.y }, { x, y: to.y }, to]).find(safe);
  const lanes = () => obstacles.flatMap(rect => [rect.top - 4, rect.bottom + 4])
    .map(y => [from, { x: from.x, y }, { x: to.x, y }, to])
    .sort((a, b) => length(a) - length(b)).find(safe);
  const route = direct ?? lanes() ?? detour(from, to, obstacles);
  if (!route) return;
  const points = compact([source, ...route, target]);
  const segments = points.slice(1).map((b, i) => ({ a: points[i], b }));
  let path = 'M ' + source.x + ' ' + source.y;
  for (let i = 1; i < points.length - 1; i++) {
    const before = points[i - 1], point = points[i], after = points[i + 1];
    const radius = Math.min(9, distance(before, point) / 2, distance(point, after) / 2);
    const toward = (other: Point) => [point.x + Math.sign(other.x - point.x) * radius,
      point.y + Math.sign(other.y - point.y) * radius].join(' ');
    path += ' L ' + toward(before) + ' Q ' + point.x + ' ' + point.y + ' ' + toward(after);
  }
  return { path: path + ' L ' + target.x + ' ' + target.y, segments };
}
