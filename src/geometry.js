export function allPoints(entities = []) {
  return entities.flatMap((entity) => entity.points || []);
}

export function flattenStringEntities(strings = []) {
  return strings.flatMap((item) => item?.entities || item || []);
}

export function boundsOf(entities = []) {
  const points = allPoints(entities);
  if (!points.length) return null;
  const xs = points.map((point) => point.x);
  const ys = points.map((point) => point.y);
  return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
}

export function boundsOfContours(contours = []) {
  const points = contours.flatMap((contour) => (contour.polygons || []).flatMap((polygon) => polygon.flatMap((ring) => ring.map(([x, y]) => ({ x, y })))));
  return boundsOf(points.length ? [{ points }] : []);
}

export function mergeBounds(boundsList = []) {
  const valid = boundsList.filter(Boolean);
  if (!valid.length) return null;
  return {
    minX: Math.min(...valid.map((bounds) => bounds.minX)),
    minY: Math.min(...valid.map((bounds) => bounds.minY)),
    maxX: Math.max(...valid.map((bounds) => bounds.maxX)),
    maxY: Math.max(...valid.map((bounds) => bounds.maxY))
  };
}

export function paddedBounds(bounds, ratio = 0.08) {
  if (!bounds) return null;
  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);
  const pad = Math.max(width, height) * ratio;
  return { minX: bounds.minX - pad, minY: bounds.minY - pad, maxX: bounds.maxX + pad, maxY: bounds.maxY + pad };
}

export function fitBoundsToAspect(bounds, aspect = 1) {
  if (!bounds || !Number.isFinite(aspect) || aspect <= 0) return bounds;
  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);
  const currentAspect = width / height;
  if (Math.abs(currentAspect - aspect) < 1e-9) return bounds;
  if (currentAspect < aspect) {
    const extra = (height * aspect - width) / 2;
    return { minX: bounds.minX - extra, minY: bounds.minY, maxX: bounds.maxX + extra, maxY: bounds.maxY };
  }
  const extra = (width / aspect - height) / 2;
  return { minX: bounds.minX, minY: bounds.minY - extra, maxX: bounds.maxX, maxY: bounds.maxY + extra };
}

export function getStringEndpoints(entities = []) {
  const endpoints = [];
  entities.forEach((entity) => {
    const points = entity.points || [];
    if (entity.type === 'circle') return;
    if (points.length === 1) endpoints.push(points[0]);
    if (points.length >= 2) {
      endpoints.push(points[0]);
      endpoints.push(points[points.length - 1]);
    }
  });
  const bounds = boundsOf(entities);
  const scale = Math.max((bounds?.maxX || 0) - (bounds?.minX || 0), 1);
  const tolerance = scale * 1e-7;
  return endpoints.filter((point, index) => endpoints.findIndex((candidate) => Math.hypot(candidate.x - point.x, candidate.y - point.y) <= tolerance) === index);
}

function pointKey(point) {
  return `${point.x.toFixed(6)}:${point.y.toFixed(6)}`;
}

function entityGeometryKey(entity) {
  const points = (entity.points || []).map(pointKey);
  if (entity.closed && points.length > 1 && points[0] === points[points.length - 1]) points.pop();
  if (entity.closed && points.length > 1) {
    const variants = [];
    for (const sequence of [points, [...points].reverse()]) {
      for (let offset = 0; offset < sequence.length; offset += 1) variants.push(sequence.slice(offset).concat(sequence.slice(0, offset)).join('|'));
    }
    return `${entity.type}|closed|${entity.radius || ''}|${variants.sort()[0]}`;
  }
  return `${entity.type}|${entity.closed ? 'closed' : 'open'}|${entity.radius || ''}|${points.join('|')}`;
}

export function dedupeEntities(entities = []) {
  const seen = new Set();
  return entities.filter((entity) => {
    const key = entityGeometryKey(entity);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function capsulePolygon(a, b, radius, steps = 16) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const length = Math.hypot(dx, dy);
  if (!length) return circlePolygon(a, radius, steps * 2);
  const nx = -dy / length;
  const ny = dx / length;
  const angle = Math.atan2(dy, dx);
  const ring = [];
  for (let index = 0; index <= steps; index += 1) {
    const theta = angle + Math.PI / 2 + Math.PI * index / steps;
    ring.push([a.x + radius * Math.cos(theta), a.y + radius * Math.sin(theta)]);
  }
  for (let index = 0; index <= steps; index += 1) {
    const theta = angle - Math.PI / 2 + Math.PI * index / steps;
    ring.push([b.x + radius * Math.cos(theta), b.y + radius * Math.sin(theta)]);
  }
  return [ring];
}

function circlePolygon(center, radius, steps = 32) {
  const ring = [];
  for (let index = 0; index < steps; index += 1) {
    const theta = Math.PI * 2 * index / steps;
    ring.push([center.x + radius * Math.cos(theta), center.y + radius * Math.sin(theta)]);
  }
  ring.push(ring[0]);
  return [ring];
}

function roundedBoundsPolygon(entities, radius) {
  const bounds = boundsOf(entities);
  if (!bounds) return [];
  const minX = bounds.minX - radius; const minY = bounds.minY - radius; const maxX = bounds.maxX + radius; const maxY = bounds.maxY + radius; const cornerSteps = 8;
  const corners = [[maxX - radius, maxY - radius, 0], [minX + radius, maxY - radius, Math.PI / 2], [minX + radius, minY + radius, Math.PI], [maxX - radius, minY + radius, Math.PI * 1.5]];
  const ring = [];
  corners.forEach(([cx, cy, start]) => { for (let index = 0; index <= cornerSteps; index += 1) { const angle = start + Math.PI / 2 * index / cornerSteps; ring.push([cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]); } });
  ring.push(ring[0]);
  return [[ring]];
}

function unionInBatches(pieces, batchSize = 24) {
  let pending = pieces;
  while (pending.length > 1) {
    const next = [];
    for (let index = 0; index < pending.length; index += batchSize) next.push(...globalThis.polygonClipping.union(...pending.slice(index, index + batchSize)));
    // A redução dentro de cada lote não garante que os lotes vizinhos foram
    // unidos. Faça a união global antes de desenhar o contorno final.
    if (next.length >= pending.length) return unionContourPolygons(next);
    pending = next;
  }
  return pending;
}

export function unionContourPolygons(polygons = []) {
  const valid = polygons.map(normalizePolygon).filter(Boolean);
  if (valid.length <= 1 || !globalThis.polygonClipping?.union) return valid;
  try {
    return (globalThis.polygonClipping.union(...valid) || []).map(normalizePolygon).filter(Boolean);
  } catch {
    return valid;
  }
}

function normalizeRing(ring = []) {
  const points = [];
  ring.forEach((point) => {
    const x = Number(point?.[0]); const y = Number(point?.[1]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    const previous = points.at(-1);
    if (!previous || previous[0] !== x || previous[1] !== y) points.push([x, y]);
  });
  if (points.length < 3) return null;
  const first = points[0]; const last = points.at(-1);
  if (first[0] !== last[0] || first[1] !== last[1]) points.push([...first]);
  const twiceArea = points.slice(1).reduce((total, point, index) => total + points[index][0] * point[1] - point[0] * points[index][1], 0);
  return Math.abs(twiceArea) > 1e-8 ? points : null;
}

function normalizePolygon(polygon) {
  if (!Array.isArray(polygon)) return null;
  const rings = polygon.map(normalizeRing).filter(Boolean);
  return rings.length ? rings : null;
}

function contourMask(contours = []) {
  return unionContourPolygons(contours.flatMap((contour) => contour?.polygons || []));
}

function bufferPieces(entities, radius) {
  const pieces = [];
  const seen = new Set();
  entities.forEach((entity) => {
    const points = entity.points || [];
    if (!points.length) return;
    if (entity.type === 'circle') {
      const circleRadius = Math.max(Number(entity.radius) || 0, 0) + radius;
      if (circleRadius > 0) pieces.push(circlePolygon(points[0], circleRadius));
      return;
    }
    if (points.length === 1) {
      const key = `${pointKey(points[0])}:${radius}`;
      if (!seen.has(key)) pieces.push(circlePolygon(points[0], radius));
      seen.add(key);
      return;
    }
    const segmentCount = entity.closed ? points.length : points.length - 1;
    for (let index = 0; index < segmentCount; index += 1) {
      const start = points[index];
      const end = points[(index + 1) % points.length];
      if (start.x === end.x && start.y === end.y) continue;
      pieces.push(capsulePolygon(start, end, radius));
    }
    points.forEach((point) => {
      const key = `${pointKey(point)}:${radius}`;
      if (!seen.has(key)) pieces.push(circlePolygon(point, radius));
      seen.add(key);
    });
  });
  return pieces;
}

export function buildRadiusContours(entities = [], radii = []) {
  // Geometrias idênticas (mesma string adicionada duas vezes) geram arestas coincidentes; a união
  // do polygon-clipping lança erro nesses casos e o cerco cairia no retângulo de segurança.
  const uniqueEntities = dedupeEntities(entities);
  const values = [...new Set(radii.map(Number).filter((value) => Number.isFinite(value) && value > 0))].sort((a, b) => b - a);
  if (!values.length || !entities.length || !globalThis.polygonClipping?.union) return [];
  // Coordenadas UTM (~8.9e6) somadas a vértices quase coincidentes estouram a
  // precisão do polygon-clipping ("Unable to find segment") e o cerco caía no
  // retângulo de segurança. Calcula em coordenadas locais, arredondadas, com
  // vértices simplificados (diferença desprezível frente ao raio).
  const bounds = boundsOf(uniqueEntities);
  const ox = bounds ? Math.round(bounds.minX) : 0; const oy = bounds ? Math.round(bounds.minY) : 0;
  const round = (value) => Math.round(value * 100) / 100;
  const attempt = (radius, tolerance) => {
    const localEntities = uniqueEntities.map((entity) => {
      const points = [];
      (entity.points || []).forEach((point, index, all) => {
        const local = { x: round(point.x - ox), y: round(point.y - oy) };
        const last = points[points.length - 1];
        const isEnd = index === all.length - 1;
        if (last && !isEnd && Math.hypot(local.x - last.x, local.y - last.y) < tolerance) return;
        if (last && isEnd && points.length > 1 && Math.hypot(local.x - last.x, local.y - last.y) < tolerance) points.pop();
        points.push(local);
      });
      return { ...entity, points };
    });
    const pieces = bufferPieces(localEntities, radius).map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [round(x), round(y)])));
    if (!pieces.length) return [];
    let polygons = [];
    try { polygons = pieces.length > 120 ? unionContourPolygons(unionInBatches(pieces)) : unionContourPolygons(pieces); } catch { polygons = []; }
    return polygons.map((polygon) => polygon.map((ring) => ring.map(([x, y]) => [x + ox, y + oy])));
  };
  return values.map((radius) => {
    let polygons = [];
    for (const divisor of [100, 40, 15, 6]) {
      polygons = attempt(radius, Math.max(radius / divisor, 0.5));
      if (polygons.length === 1) break;
    }
    // Um cerco operacional precisa ser um único limite. Nunca exponha as
    // cápsulas de cada segmento quando uma união DXF não for possível: além de
    // confundir a leitura, elas quebram as operações de interseção das áreas.
    if (polygons.length !== 1) return { radius, polygons: roundedBoundsPolygon(entities, radius), fallback: true };
    return { radius, polygons };
  }).filter((item) => item.polygons.length);
}

export function pointInRing(point, ring) {
  let inside = false;
  for (let index = 0, previous = ring.length - 1; index < ring.length; previous = index, index += 1) {
    const a = ring[index]; const b = ring[previous];
    const cross = (b[0] - a[0]) * (point.y - a[1]) - (b[1] - a[1]) * (point.x - a[0]);
    const within = point.x >= Math.min(a[0], b[0]) - 1e-9 && point.x <= Math.max(a[0], b[0]) + 1e-9 && point.y >= Math.min(a[1], b[1]) - 1e-9 && point.y <= Math.max(a[1], b[1]) + 1e-9;
    if (Math.abs(cross) <= 1e-9 && within) return true;
    const crosses = ((a[1] > point.y) !== (b[1] > point.y)) && (point.x < (b[0] - a[0]) * (point.y - a[1]) / ((b[1] - a[1]) || Number.EPSILON) + a[0]);
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointInPolygon(point, polygon) {
  const outer = polygon?.[0] || [];
  if (!pointInRing(point, outer)) return false;
  return (polygon || []).slice(1).every((hole) => !pointInRing(point, hole));
}

function pointToRingDistance(point, ring) {
  let minimum = Infinity;
  for (let index = 1; index < ring.length; index += 1) minimum = Math.min(minimum, segmentDistance(point, ring[index - 1], ring[index]));
  return minimum;
}

function segmentDistance(point, start, end) {
  const dx = end[0] - start[0]; const dy = end[1] - start[1]; const lengthSquared = dx * dx + dy * dy;
  if (!lengthSquared) return Math.hypot(point.x - start[0], point.y - start[1]);
  const ratio = Math.max(0, Math.min(1, ((point.x - start[0]) * dx + (point.y - start[1]) * dy) / lengthSquared));
  return Math.hypot(point.x - (start[0] + ratio * dx), point.y - (start[1] + ratio * dy));
}

export function pointIntersectsContours(point, contours = [], boundaryTolerance = 0) {
  return contours.some((contour) => (contour.polygons || []).some((polygon) => pointInPolygon(point, polygon) && (!boundaryTolerance || pointToRingDistance(point, polygon[0] || []) >= boundaryTolerance)));
}

export function intersectEntityWithContours(entity, contours = []) {
  if (!entity?.closed || entity.type === 'circle' || (entity.points || []).length < 3 || !globalThis.polygonClipping?.intersection) return [];
  const ring = entity.points.map((point) => [point.x, point.y]);
  if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push(ring[0]);
  const subject = [[ring]];
  const mask = contourMask(contours);
  if (!mask.length) return [];
  try { return globalThis.polygonClipping.intersection(subject, mask) || []; } catch { return []; }
}

export function differenceEntityWithContours(entity, contours = []) {
  if (!entity?.closed || entity.type === 'circle' || (entity.points || []).length < 3 || !globalThis.polygonClipping?.difference) return [];
  const ring = entity.points.map((point) => [point.x, point.y]);
  if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push(ring[0]);
  const mask = contourMask(contours);
  if (!mask.length) return [[ring]];
  try { return globalThis.polygonClipping.difference([[ring]], mask) || []; } catch { return [[ring]]; }
}

function orientation(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
function onSegment(a, b, point) { return Math.min(a.x, b.x) - 1e-9 <= point.x && point.x <= Math.max(a.x, b.x) + 1e-9 && Math.min(a.y, b.y) - 1e-9 <= point.y && point.y <= Math.max(a.y, b.y) + 1e-9; }
function segmentsCross(a, b, c, d) {
  const ab1 = orientation(a, b, c); const ab2 = orientation(a, b, d); const cd1 = orientation(c, d, a); const cd2 = orientation(c, d, b);
  if (Math.abs(ab1) < 1e-9 && onSegment(a, b, c)) return true;
  if (Math.abs(ab2) < 1e-9 && onSegment(a, b, d)) return true;
  if (Math.abs(cd1) < 1e-9 && onSegment(c, d, a)) return true;
  if (Math.abs(cd2) < 1e-9 && onSegment(c, d, b)) return true;
  return (ab1 > 0) !== (ab2 > 0) && (cd1 > 0) !== (cd2 > 0);
}

function entityHitsPolygon(entity, polygon) {
  const rings = polygon || [];
  const outer = rings[0] || [];
  const points = entity.points || [];
  if (!outer.length || !points.length) return false;
  if (points.some((point) => pointInRing(point, outer))) return true;
  const contourPoints = outer.map(([x, y]) => ({ x, y }));
  for (let index = entity.closed ? 0 : 1; index < points.length; index += 1) {
    const start = points[(index + points.length - 1) % points.length]; const end = points[index];
    for (let edge = 1; edge < contourPoints.length; edge += 1) if (segmentsCross(start, end, contourPoints[edge - 1], contourPoints[edge])) return true;
  }
  if (entity.closed) {
    const ring = points.map(({ x, y }) => [x, y]);
    if (contourPoints.some((point) => pointInRing(point, ring))) return true;
  }
  return false;
}

export function areaIntersectsContours(entities = [], contours = []) {
  return contours.some((contour) => contour.polygons.some((polygon) => entities.some((entity) => entityHitsPolygon(entity, polygon))));
}

export function formatNumber(value, fractionDigits = 2) {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: fractionDigits, minimumFractionDigits: 0 }).format(value);
}

// Sobreposição entre duas strings: cruzamento ou sobreposição colinear de segmentos, ou um vértice de uma
// string dentro de um polígono fechado da outra. Tolerância em metros.
const OVERLAP_TOLERANCE = 1e-6;
function segmentsOfString(item) {
  return (item?.entities || []).filter((entity) => entity.type !== 'circle' && entity.points?.length >= 2).flatMap((entity) => {
    const points = entity.points; const count = entity.closed ? points.length : points.length - 1;
    return Array.from({ length: count }, (_, index) => [points[index], points[(index + 1) % points.length]]).filter(([a, b]) => a.x !== b.x || a.y !== b.y);
  });
}
function signedDistance(a, b, p) { const length = Math.hypot(b.x - a.x, b.y - a.y) || 1; return ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) / length; }
function withinSegmentBox(a, b, p) { return Math.min(a.x, b.x) - OVERLAP_TOLERANCE <= p.x && p.x <= Math.max(a.x, b.x) + OVERLAP_TOLERANCE && Math.min(a.y, b.y) - OVERLAP_TOLERANCE <= p.y && p.y <= Math.max(a.y, b.y) + OVERLAP_TOLERANCE; }
function segmentsTouch([p1, p2], [q1, q2]) {
  const d1 = signedDistance(q1, q2, p1); const d2 = signedDistance(q1, q2, p2); const d3 = signedDistance(p1, p2, q1); const d4 = signedDistance(p1, p2, q2);
  const t = OVERLAP_TOLERANCE;
  if (((d1 > t && d2 < -t) || (d1 < -t && d2 > t)) && ((d3 > t && d4 < -t) || (d3 < -t && d4 > t))) return true;
  return (Math.abs(d1) <= t && withinSegmentBox(q1, q2, p1)) || (Math.abs(d2) <= t && withinSegmentBox(q1, q2, p2)) || (Math.abs(d3) <= t && withinSegmentBox(p1, p2, q1)) || (Math.abs(d4) <= t && withinSegmentBox(p1, p2, q2));
}
export function stringsOverlap(left, right) {
  const leftSegments = segmentsOfString(left); const rightSegments = segmentsOfString(right);
  if (leftSegments.some((segment) => rightSegments.some((other) => segmentsTouch(segment, other)))) return true;
  const rings = (item) => (item?.entities || []).filter((entity) => entity.type !== 'circle' && entity.points?.length >= 3).map((entity) => entity.points.map((point) => [point.x, point.y]));
  const vertices = (item) => (item?.entities || []).flatMap((entity) => (entity.type === 'circle' ? [] : entity.points || []));
  return vertices(left).some((point) => rings(right).some((ring) => pointInRing({ x: point.x, y: point.y }, ring)))
    || vertices(right).some((point) => rings(left).some((ring) => pointInRing({ x: point.x, y: point.y }, ring)));
}
