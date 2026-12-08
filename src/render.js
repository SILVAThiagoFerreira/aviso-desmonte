import { areaIntersectsContours, boundsOf, boundsOfContours, differenceEntityWithContours, fitBoundsToAspect, flattenStringEntities, formatNumber, getStringEndpoints, intersectEntityWithContours, mergeBounds, paddedBounds, pointIntersectsContours, stringsOverlap } from './geometry.js';
import { blockingPointLegendLabel } from './points.js';

const DEFAULT_STRING_FILL_OPACITY = 0.6;
const NOTICE_LOGO_WIDTH = 315;
const NOTICE_REGION_LABEL_WIDTH = 350;
const NOTICE_REGION_RIGHT_PADDING = 10;
const NOTICE_REGION_MAX_FONT_SIZE = 16;
const NOTICE_REGION_MIN_FONT_SIZE = 8;

function normalizeOpacity(value, fallback = DEFAULT_STRING_FILL_OPACITY) {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? Math.max(0, Math.min(numeric, 1)) : fallback;
}

function drawCoverImage(ctx, image, box) {
  if (!image) return;
  const imageRatio = image.width / image.height;
  const boxRatio = box.width / box.height;
  let sourceX = 0; let sourceY = 0; let sourceWidth = image.width; let sourceHeight = image.height;
  if (imageRatio > boxRatio) { sourceWidth = image.height * boxRatio; sourceX = (image.width - sourceWidth) / 2; }
  else { sourceHeight = image.width / boxRatio; sourceY = (image.height - sourceHeight) / 2; }
  ctx.drawImage(image, sourceX, sourceY, sourceWidth, sourceHeight, box.x, box.y, box.width, box.height);
}

function makeTransform(bounds, box) {
  if (!bounds) return null;
  const width = Math.max(bounds.maxX - bounds.minX, 1);
  const height = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.min(box.width / width, box.height / height);
  const drawnWidth = width * scale;
  const drawnHeight = height * scale;
  const offsetX = box.x + (box.width - drawnWidth) / 2;
  const offsetY = box.y + (box.height - drawnHeight) / 2;
  return {
    scale,
    offsetX,
    offsetY,
    x: (point) => offsetX + (point.x - bounds.minX) * scale,
    y: (point) => offsetY + (bounds.maxY - point.y) * scale,
    world: (screenPoint) => ({
      x: bounds.minX + (screenPoint.x - offsetX) / scale,
      y: bounds.maxY - (screenPoint.y - offsetY) / scale,
    }),
  };
}

function drawGeoImage(ctx, baseImage, transform) {
  if (!baseImage?.image || !baseImage.bounds || !transform) return;
  const topLeft = { x: baseImage.bounds.minX, y: baseImage.bounds.maxY };
  const bottomRight = { x: baseImage.bounds.maxX, y: baseImage.bounds.minY };
  const x = transform.x(topLeft); const y = transform.y(topLeft);
  const width = transform.x(bottomRight) - x; const height = transform.y(bottomRight) - y;
  ctx.drawImage(baseImage.image, x, y, width, height);
}

function entityPath(ctx, entity, transform) {
  if (!entity.points?.length) return false;
  ctx.beginPath();
  entity.points.forEach((point, index) => { const x = transform.x(point); const y = transform.y(point); if (index) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  if (entity.closed) ctx.closePath();
  return true;
}

function drawHatchedEntity(ctx, entity, transform, hatchColor, fill, outlineColor = hatchColor) {
  if (!entityPath(ctx, entity, transform)) return;
  if (!entity.closed) { ctx.strokeStyle = outlineColor; ctx.lineWidth = 3; ctx.stroke(); return; }
  ctx.save(); ctx.fillStyle = fill; ctx.fill(); ctx.clip();
  const xs = entity.points.map((point) => transform.x(point)); const ys = entity.points.map((point) => transform.y(point));
  const minX = Math.min(...xs) - 80; const maxX = Math.max(...xs) + 80; const minY = Math.min(...ys) - 80; const maxY = Math.max(...ys) + 80;
  ctx.strokeStyle = hatchColor; ctx.lineWidth = 2;
  for (let x = minX - (maxY - minY); x < maxX + (maxY - minY); x += 18) { ctx.beginPath(); ctx.moveTo(x, maxY); ctx.lineTo(x + (maxY - minY), minY); ctx.stroke(); }
  ctx.restore(); entityPath(ctx, entity, transform); ctx.strokeStyle = outlineColor; ctx.lineWidth = 3; ctx.stroke();
}

function drawHatchedPolygon(ctx, polygon, transform, hatchColor, fill, outlineColor = hatchColor) {
  if (!polygon?.length) return;
  ctx.save(); ctx.beginPath();
  polygon.forEach((ring) => {
    if (!ring?.length) return;
    ring.forEach(([x, y], index) => { const point = transform.x({ x, y }); const screenY = transform.y({ x, y }); if (index) ctx.lineTo(point, screenY); else ctx.moveTo(point, screenY); });
    ctx.closePath();
  });
  ctx.fillStyle = fill; ctx.fill('evenodd'); ctx.clip('evenodd');
  const points = polygon.flatMap((ring) => ring.map(([x, y]) => ({ x, y })));
  const xs = points.map((point) => transform.x(point)); const ys = points.map((point) => transform.y(point));
  const minX = Math.min(...xs) - 80; const maxX = Math.max(...xs) + 80; const minY = Math.min(...ys) - 80; const maxY = Math.max(...ys) + 80;
  ctx.strokeStyle = hatchColor; ctx.lineWidth = 2;
  for (let x = minX - (maxY - minY); x < maxX + (maxY - minY); x += 18) { ctx.beginPath(); ctx.moveTo(x, maxY); ctx.lineTo(x + (maxY - minY), minY); ctx.stroke(); }
  ctx.restore();
  ctx.save(); ctx.beginPath();
  polygon.forEach((ring) => { ring.forEach(([x, y], index) => { const point = transform.x({ x, y }); const screenY = transform.y({ x, y }); if (index) ctx.lineTo(point, screenY); else ctx.moveTo(point, screenY); }); ctx.closePath(); });
  if (outlineColor) { ctx.strokeStyle = outlineColor; ctx.lineWidth = 3; ctx.stroke(); }
  ctx.restore();
}

export function drawEntity(ctx, entity, transform, color, fillOpacity = 0) {
  const opacity = normalizeOpacity(fillOpacity, 0);
  if (entity.type === 'circle') { const center = entity.points[0]; ctx.beginPath(); ctx.arc(transform.x(center), transform.y(center), entity.radius * transform.scale, 0, Math.PI * 2); if (opacity) { ctx.save(); ctx.globalAlpha = opacity; ctx.fillStyle = color; ctx.fill(); ctx.restore(); } ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.stroke(); return; }
  if (!entityPath(ctx, entity, transform)) return;
  if (entity.closed && entity.points.length >= 3 && opacity) { ctx.save(); ctx.globalAlpha = opacity; ctx.fillStyle = color; ctx.fill(); ctx.restore(); }
  ctx.strokeStyle = color; ctx.lineWidth = 3; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
}

// Círculos de raio: um halo escuro e discreto sob o traço melhora o contraste
// sobre o satélite; a união de traço e halo usa junções arredondadas.
function drawContours(ctx, contours, transform, colors, radii, stroke) {
  contours.forEach((contour) => {
    const isPeople = contour.kind ? contour.kind === 'people' : Number(contour.radius) === Number(radii.people);
    // Raio específico usa a cor geral do seu tipo e traço tracejado; o geral segue sólido.
    const color = isPeople ? colors.cyan : colors.greenLight;
    const dash = contour.specific ? (stroke.specificDash || []) : [];
    const rings = (contour.outline || contour.polygons).map((polygon) => polygon[0]).filter((ring) => ring?.length);
    const addRing = (ring) => ring.forEach(([x, y], index) => { const point = transform.x({ x, y }); const screenY = transform.y({ x, y }); if (index) ctx.lineTo(point, screenY); else ctx.moveTo(point, screenY); });
    const tracePath = (ring) => { ctx.beginPath(); addRing(ring); ctx.closePath(); };
    ctx.save(); ctx.setLineDash(dash); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    // Raio específico: o traço que cai dentro de um raio maior do mesmo tipo fica oculto (sem anéis internos).
    if (contour.mask?.length) {
      ctx.beginPath(); ctx.rect(-1e7, -1e7, 2e7, 2e7);
      contour.mask.forEach((polygon) => polygon.forEach((ring) => { if (ring?.length) { addRing(ring); ctx.closePath(); } }));
      ctx.clip('evenodd');
    }
    ctx.strokeStyle = stroke.haloColor; ctx.lineWidth = stroke.haloWidth;
    rings.forEach((ring) => { tracePath(ring); ctx.stroke(); });
    ctx.strokeStyle = color; ctx.lineWidth = stroke.width;
    rings.forEach((ring) => { tracePath(ring); ctx.stroke(); });
    ctx.restore();
  });
}

// Rosa dos ventos (norte para cima): estrela de 8 pontas, pontas cardeais longas, colaterais curtas, e as letras
// N, NE, L (leste), SE, S, SO, O, NO. Tudo em branco com contorno escuro para ler sobre o satélite.
function drawNorth(ctx, box, settings = {}) {
  const x = box.x + Number(settings.offsetX ?? 78); const y = box.y + Number(settings.offsetY ?? 100);
  const rose = settings.compassRose || {};
  const outer = Number(rose.outerRadius); const inner = Number(rose.innerRadius); const labelRadius = Number(rose.labelRadius); const minorLabelRadius = Number(rose.minorLabelRadius);
  const fontSize = Number(rose.fontSize); const minorFontSize = Number(rose.minorFontSize);
  const color = rose.color; const haloColor = rose.haloColor;
  [outer, inner, labelRadius, minorLabelRadius, fontSize, minorFontSize].forEach((value) => { if (!Number.isFinite(value) || value <= 0) throw new Error('report.northArrow.compassRose precisa de raios e tamanhos de fonte positivos.'); });
  ctx.save(); ctx.translate(x, y);
  // 16 vértices: cardeais (k múltiplo de 4) na ponta longa, colaterais (k par) na ponta curta, ímpares no vértice interno.
  ctx.beginPath();
  for (let k = 0; k < 16; k += 1) {
    const angle = (k * Math.PI) / 8;
    const radius = k % 4 === 0 ? outer : (k % 2 === 0 ? outer * .55 : inner);
    const px = Math.sin(angle) * radius; const py = -Math.cos(angle) * radius;
    if (k) ctx.lineTo(px, py); else ctx.moveTo(px, py);
  }
  ctx.closePath(); ctx.fillStyle = color; ctx.fill(); ctx.strokeStyle = haloColor; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.stroke();
  const labels = [['N', 0, true], ['NE', 45, false], ['L', 90, true], ['SE', 135, false], ['S', 180, true], ['SO', 225, false], ['O', 270, true], ['NO', 315, false]];
  ctx.lineJoin = 'round'; ctx.lineWidth = 3; ctx.strokeStyle = haloColor; ctx.fillStyle = color;
  labels.forEach(([text, degrees, major]) => {
    const angle = (degrees * Math.PI) / 180;
    const ux = Math.sin(angle); const uy = -Math.cos(angle);
    const radius = major ? labelRadius : minorLabelRadius;
    // Cada letra encosta na ponta da sua direção: o lado voltado para o centro fica na distância do raio, sem folga variável.
    ctx.textAlign = Math.abs(ux) < .3 ? 'center' : ux > 0 ? 'left' : 'right';
    ctx.textBaseline = Math.abs(uy) < .3 ? 'middle' : uy < 0 ? 'bottom' : 'top';
    ctx.font = `${major ? 700 : 600} ${major ? fontSize : minorFontSize}px Arial`;
    const lx = ux * radius; const ly = uy * radius;
    ctx.strokeText(text, lx, ly); ctx.fillText(text, lx, ly);
  });
  ctx.restore();
}

// Escala gráfica: tamanho máximo, altura da barra e fonte vêm de report.scaleBar no config.json.
function drawScale(ctx, box, transform, bounds, settings = {}) {
  if (!transform || !bounds) return;
  const maxWidth = Number(settings.maxWidth) || 330; const barHeight = Number(settings.barHeight) || 14; const fontSize = Number(settings.fontSize) || 14;
  const target = Math.max(bounds.maxX - bounds.minX, 1) / 4; const magnitude = 10 ** Math.floor(Math.log10(target)); const candidate = [1, 2, 5, 10].find((step) => step * magnitude >= target) * magnitude; const width = Math.min(candidate * transform.scale, maxWidth); const displayedDistance = width / transform.scale;
  const x = box.x + box.width - width - 36; const y = box.y + box.height - 42;
  const labelRoom = fontSize + 12;
  ctx.fillStyle = '#ffffff'; ctx.fillRect(x - 12, y - labelRoom, width + 24, barHeight + labelRoom + 8); ctx.fillStyle = '#111111'; ctx.fillRect(x, y, width / 2, barHeight); ctx.fillStyle = '#ffffff'; ctx.fillRect(x + width / 2, y, width / 2, barHeight); ctx.strokeStyle = '#111111'; ctx.lineWidth = 2; ctx.strokeRect(x, y, width, barHeight); ctx.fillStyle = '#111111'; ctx.font = `${fontSize}px Arial`; ctx.textAlign = 'center'; ctx.fillText(`${formatNumber(displayedDistance, 0)} m`, x + width / 2, y - 6);
}

// Preserve a arte do equipamento e substitua apenas a região vermelha do símbolo.
const firingIconCache = new WeakMap();
function coloredFiringIcon(image, color) {
  if (!image || !/^#[0-9a-f]{6}$/i.test(color || '')) return image;
  let variants = firingIconCache.get(image);
  if (!variants) { variants = new Map(); firingIconCache.set(image, variants); }
  if (variants.has(color)) return variants.get(color);
  const canvas = document.createElement('canvas'); canvas.width = image.width; canvas.height = image.height;
  const context = canvas.getContext('2d'); context.drawImage(image, 0, 0);
  const pixels = context.getImageData(0, 0, canvas.width, canvas.height);
  const rgb = [1, 3, 5].map(offset => parseInt(color.slice(offset, offset + 2), 16));
  for (let i = 0; i < pixels.data.length; i += 4) {
    const r = pixels.data[i], g = pixels.data[i + 1], b = pixels.data[i + 2];
    if (r > 120 && r > g * 1.6 && r > b * 1.6) {
      const strength = Math.max(0, Math.min(1, (r - Math.max(g, b)) / 200));
      pixels.data[i] = r * (1 - strength) + rgb[0] * strength;
      pixels.data[i + 1] = g * (1 - strength) + rgb[1] * strength;
      pixels.data[i + 2] = b * (1 - strength) + rgb[2] * strength;
    }
  }
  context.putImageData(pixels, 0, 0); variants.set(color, canvas); return canvas;
}

function drawLegendIcon(ctx, image, x, y, size, fallback) {
  if (image) {
    const ratio = Math.min(size / image.width, size / image.height);
    const width = image.width * ratio; const height = image.height * ratio;
    ctx.drawImage(image, x + (size - width) / 2, y + (size - height) / 2, width, height);
    return;
  }
  fallback(ctx, x + size / 2, y + size / 2, size);
}

// Cavalete de bloqueio desenhado em vetor, sem imagem: tábuas com listras
// diagonais, suportes e pernas na cor do ponto. A geometria vem de
// report.blockingIcon, já validada, e vale para um quadro viewBox × viewBox.
function drawCavaleteIcon(ctx, cx, cy, size, color, icon) {
  if (!color) throw new Error('Ponto de bloqueio sem cor não pode ser desenhado.');
  const scale = size / icon.viewBox;
  const left = cx - size / 2; const top = cy - size / 2;
  // Com grow > 0 a forma é desenhada expandida, usada como contorno (halo).
  const paint = (fill, grow, withStripes) => {
    ctx.fillStyle = fill; ctx.strokeStyle = fill; ctx.lineCap = 'butt';
    icon.posts.forEach((post) => ctx.fillRect(left + (post.x - grow) * scale, top + (post.y - grow) * scale, (post.width + 2 * grow) * scale, (post.height + 2 * grow) * scale));
    icon.legs.forEach((leg) => {
      // lineCap 'butt' não estende as pontas; o halo alonga a perna pelo mesmo grow.
      const length = Math.hypot(leg.x2 - leg.x1, leg.y2 - leg.y1) || 1;
      const ux = (leg.x2 - leg.x1) / length; const uy = (leg.y2 - leg.y1) / length;
      ctx.lineWidth = (leg.width + 2 * grow) * scale; ctx.beginPath();
      ctx.moveTo(left + (leg.x1 - ux * grow) * scale, top + (leg.y1 - uy * grow) * scale);
      ctx.lineTo(left + (leg.x2 + ux * grow) * scale, top + (leg.y2 + uy * grow) * scale);
      ctx.stroke();
    });
    icon.boards.forEach((board) => {
      const x = left + (board.x - grow) * scale; const y = top + (board.y - grow) * scale;
      const width = (board.width + 2 * grow) * scale; const height = (board.height + 2 * grow) * scale;
      ctx.fillRect(x, y, width, height);
      if (!withStripes) return;
      // Listras inclinadas: o deslocamento horizontal entre topo e base é slope × altura.
      const period = icon.stripes.period * scale; const stripeWidth = icon.stripes.width * scale; const shift = icon.stripes.slope * height;
      ctx.save(); ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip(); ctx.fillStyle = icon.stripes.color;
      const reach = Math.abs(shift) + period;
      for (let stripeX = x - reach; stripeX < x + width + reach; stripeX += period) {
        ctx.beginPath(); ctx.moveTo(stripeX, y); ctx.lineTo(stripeX + stripeWidth, y); ctx.lineTo(stripeX + stripeWidth + shift, y + height); ctx.lineTo(stripeX + shift, y + height); ctx.closePath(); ctx.fill();
      }
      ctx.restore();
    });
  };
  // Camadas de dentro para fora: corpo, contorno e halo. O halo deixa o ícone
  // legível sobre texturas de satélite, independentemente da cor escolhida.
  const outline = icon.outline?.width > 0 ? icon.outline : null;
  const halo = icon.halo?.width > 0 ? icon.halo : null;
  ctx.save();
  // A sombra vem da silhueta externa (halo), com desfoque e deslocamento de
  // report.blockingIcon.shadow. Ela é limpa antes do contorno e do corpo.
  const shadow = icon.shadow;
  if (halo) {
    ctx.shadowColor = shadow.color; ctx.shadowBlur = shadow.blur; ctx.shadowOffsetX = shadow.offsetX; ctx.shadowOffsetY = shadow.offsetY;
    paint(halo.color, (outline ? outline.width : 0) + halo.width, false);
    ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0;
  }
  if (outline) paint(outline.color, outline.width, false);
  paint(color, 0, true);
  ctx.restore();
}

function drawBlockingMarker(ctx, point, transform, icon, iconSizes) {
  const size = Number(iconSizes?.blocking);
  if (!(size > 0)) throw new Error('Tamanho do cavalete de bloqueio inválido.');
  drawPointIcon(ctx, 'blocking', point, transform.x(point), transform.y(point), size, { blockingIcon: icon });
}

// Lê uma grade de cores [r, g, b] ao redor de (x, y), em pixels do canvas, para
// medir o fundo que um ponto de bloqueio vai cobrir.
export function sampleCanvasRegion(canvas, x, y, radius, step) {
  const left = Math.max(0, Math.floor(x - radius)); const top = Math.max(0, Math.floor(y - radius));
  const right = Math.min(canvas.width - 1, Math.ceil(x + radius)); const bottom = Math.min(canvas.height - 1, Math.ceil(y + radius));
  const width = right - left + 1; const height = bottom - top + 1;
  if (width <= 0 || height <= 0) return [];
  const { data } = canvas.getContext('2d').getImageData(left, top, width, height);
  const samples = [];
  for (let row = 0; row < height; row += step) {
    for (let column = 0; column < width; column += step) {
      const index = (row * width + column) * 4;
      samples.push([data[index], data[index + 1], data[index + 2]]);
    }
  }
  return samples;
}

// Posição, em pixels do canvas, de um ponto do projeto no resultado de drawReport.
export function geoToCanvasPosition(result, point) {
  const { bounds, map } = result;
  const worldWidth = Math.max(bounds.maxX - bounds.minX, 1); const worldHeight = Math.max(bounds.maxY - bounds.minY, 1);
  const scale = Math.min(map.width / worldWidth, map.height / worldHeight);
  const offsetX = map.x + (map.width - worldWidth * scale) / 2; const offsetY = map.y + (map.height - worldHeight * scale) / 2;
  return { x: offsetX + (point.x - bounds.minX) * scale, y: offsetY + (bounds.maxY - point.y) * scale };
}

// Desenha o croqui sem pontos de bloqueio: é o fundo contra o qual cada cor será julgada.
export function drawBlockingBackground(model, config) {
  const canvas = document.createElement('canvas');
  // drawReport atualiza o status de áreas e estruturas; trabalhamos com cópias, como em renderReportPng.
  const result = drawReport(canvas, { ...model, areas: (model.areas || []).map((area) => ({ ...area })), structures: (model.structures || []).map((structure) => ({ ...structure })), blockingPoints: [] }, config);
  return { canvas, result };
}

// Amostras [r, g, b] da área que o ícone do ponto vai cobrir, sobre o fundo sem pontos.
export function sampleBlockingFootprint(background, point, radius, step) {
  const position = geoToCanvasPosition(background.result, point);
  return sampleCanvasRegion(background.canvas, position.x, position.y, radius, step);
}

function drawHatchSwatch(ctx, x, y, width, height, color, fill) {
  ctx.save(); ctx.fillStyle = fill; ctx.fillRect(x, y, width, height); ctx.beginPath(); ctx.rect(x, y, width, height); ctx.clip();
  ctx.strokeStyle = color; ctx.lineWidth = 2;
  for (let offset = -height; offset < width + height; offset += 9) { ctx.beginPath(); ctx.moveTo(x + offset, y + height); ctx.lineTo(x + offset + height, y); ctx.stroke(); }
  ctx.restore(); ctx.strokeStyle = color; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, width, height);
}

function fitCanvasText(ctx, value, maxWidth) {
  const text = String(value || '');
  if (ctx.measureText(text).width <= maxWidth) return text;
  let result = text;
  while (result.length > 1 && ctx.measureText(`${result}…`).width > maxWidth) result = result.slice(0, -1);
  return `${result.trimEnd()}…`;
}

export function fitCanvasFontSize(ctx, value, maxWidth, maxSize = NOTICE_REGION_MAX_FONT_SIZE, minSize = NOTICE_REGION_MIN_FONT_SIZE, fontWeight = null) {
  const text = String(value ?? '');
  if (!text || maxWidth <= 0) return minSize;
  const measureAt = (size) => {
    ctx.font = `${fontWeight ? `${fontWeight} ` : ''}${size}px Arial`;
    return ctx.measureText(text).width;
  };
  if (measureAt(maxSize) <= maxWidth) return maxSize;
  if (measureAt(minSize) > maxWidth) return minSize;

  let fittingSize = minSize;
  let overflowingSize = maxSize;
  for (let attempt = 0; attempt < 16; attempt += 1) {
    const candidateSize = (fittingSize + overflowingSize) / 2;
    if (measureAt(candidateSize) <= maxWidth) fittingSize = candidateSize;
    else overflowingSize = candidateSize;
  }
  return fittingSize;
}

function stringColor(item, colors) { return colors[item?.blastType] || colors.production || colors.orange; }
// Strings são áreas de desmonte: qualquer polilinha com 3 ou mais vértices recebe preenchimento,
// fechada ou não (o preenchimento fecha o caminho implicitamente); o traço continua como desenhado.
export function drawStringEntity(ctx, entity, transform, color, fillOpacity = DEFAULT_STRING_FILL_OPACITY) { const opacity = normalizeOpacity(fillOpacity); if (entity.type === 'circle') { drawEntity(ctx, entity, transform, color, opacity); return; } if (entity.points?.length >= 3 && opacity && entityPath(ctx, entity, transform)) { ctx.save(); ctx.globalAlpha = opacity; ctx.fillStyle = color; ctx.fill(); ctx.restore(); } drawEntity(ctx, entity, transform, color, 0); }
function drawStringOutline(ctx, entity, transform, color) { drawEntity(ctx, entity, transform, color, 0); }
const STRING_PRIORITY = { precut: 1, production: 2, regularization: 3 };
function sortedStrings(strings = []) { return [...strings].sort((left, right) => (STRING_PRIORITY[left.blastType] || 2) - (STRING_PRIORITY[right.blastType] || 2) || String(left.label || left.name).localeCompare(String(right.label || right.name), 'pt-BR')); }

// Origem do item: arquivo importado (pelo nome) ou desenho feito no croqui (uma só origem).
function stringSourceKey(item) { return item?.sourceType === 'site' ? 'desenho no croqui' : (item?.name || item?.id); }
function isProductionString(item, colors) { return !colors[item?.blastType] || item.blastType === 'production'; }
// Só há duas cores na mesma área quando itens de arquivos diferentes se sobrepõem. Nesse caso, apenas
// a parte sobreposta à produção fica vermelha; o restante da classificação mantém a própria cor.
function overlappingWithProduction(items, colors) {
  const production = items.filter((item) => isProductionString(item, colors));
  return new Set(items.filter((item) => !isProductionString(item, colors) && production.some((other) => stringSourceKey(other) !== stringSourceKey(item) && stringsOverlap(other, item))));
}
// Partes de cada polígono fechado da classificação que ficam fora da produção de outro arquivo.
// Entidades abertas, círculos ou sem clipping disponível retornam null e seguem o desenho padrão.
function outsideProductionPieces(item, items, colors) {
  const clipping = globalThis.polygonClipping;
  if (!clipping?.difference) return null;
  const ringOf = (entity) => { const ring = entity.points.map((point) => [point.x, point.y]); if (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1]) ring.push(ring[0]); return ring; };
  const isClosedArea = (entity) => entity.closed && entity.type !== 'circle' && (entity.points || []).length >= 3;
  const mask = items.filter((other) => isProductionString(other, colors) && stringSourceKey(other) !== stringSourceKey(item)).flatMap((other) => (other.entities || []).filter(isClosedArea).map((entity) => [ringOf(entity)]));
  if (!mask.length) return null;
  const pieces = new Map();
  // Polilinhas abertas com 3 ou mais vértices também são preenchidas (drawStringEntity); precisam do mesmo recorte,
  // senão o preenchimento inteiro cobre a produção de outro arquivo.
  (item.entities || []).forEach((entity) => { if (entity.type !== 'circle' && (entity.points || []).length >= 3) pieces.set(entity, clipping.difference([[ringOf(entity)]], mask) || []); });
  return pieces;
}
// Produção sobreposta por pré-corte ou regularização de outro arquivo é desenhada por último (preenchimento e contorno),
// para o contorno da classificação não ocultar o fogo de produção. Um pré-corte nunca fica sobre um furo de produção.
function productionOverTopItems(items, colors) {
  const overlapping = overlappingWithProduction(items, colors);
  return items.filter((item) => isProductionString(item, colors) && [...overlapping].some((other) => stringSourceKey(other) !== stringSourceKey(item) && stringsOverlap(item, other)));
}
function fillPolygonPieces(ctx, polygons, transform, color, fillOpacity) {
  if (!polygons.length) return;
  ctx.save(); ctx.globalAlpha = fillOpacity; ctx.fillStyle = color; ctx.beginPath();
  // O clipping devolve pontos como pares [x, y]; o transform espera { x, y } em coordenadas do projeto.
  polygons.forEach((polygon) => polygon.forEach((ring) => ring.forEach((pair, index) => { const point = { x: pair[0], y: pair[1] }; const x = transform.x(point); const y = transform.y(point); if (index === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); })));
  ctx.closePath(); ctx.fill(); ctx.restore();
}

function drawStringThumbnail(ctx, item, x, y, width, height, color, fillOpacity = DEFAULT_STRING_FILL_OPACITY) {
  const entities = item?.entities || [];
  const points = entities.flatMap((entity) => entity.points || []);
  if (!points.length) return;
  const minX = Math.min(...points.map((point) => point.x)); const maxX = Math.max(...points.map((point) => point.x));
  const minY = Math.min(...points.map((point) => point.y)); const maxY = Math.max(...points.map((point) => point.y));
  const sourceWidth = Math.max(maxX - minX, 1); const sourceHeight = Math.max(maxY - minY, 1);
  const scale = Math.min((width - 8) / sourceWidth, (height - 8) / sourceHeight);
  const offsetX = x + (width - sourceWidth * scale) / 2; const offsetY = y + (height - sourceHeight * scale) / 2;
  ctx.save(); ctx.strokeStyle = color; ctx.fillStyle = color; ctx.lineWidth = 2; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  entities.forEach((entity) => {
    const entityPoints = entity.points || []; if (!entityPoints.length) return;
    if (entity.type === 'circle') { const center = entityPoints[0]; const radius = Math.max(Number(entity.radius || 0) * scale, 2); ctx.beginPath(); ctx.arc(offsetX + (center.x - minX) * scale, offsetY + (maxY - center.y) * scale, radius, 0, Math.PI * 2); if (fillOpacity) { ctx.save(); ctx.globalAlpha = fillOpacity; ctx.fillStyle = color; ctx.fill(); ctx.restore(); } ctx.stroke(); return; }
    ctx.beginPath(); entityPoints.forEach((point, index) => { const px = offsetX + (point.x - minX) * scale; const py = offsetY + (maxY - point.y) * scale; if (index) ctx.lineTo(px, py); else ctx.moveTo(px, py); }); if (entity.closed) ctx.closePath(); if (entityPoints.length >= 3 && fillOpacity) { ctx.save(); ctx.globalAlpha = fillOpacity; ctx.fillStyle = color; ctx.fill(); ctx.restore(); } ctx.stroke();
  });
  ctx.restore();
}

function drawStringDraft(ctx, draft, transform, colors) {
  const points = draft?.points || [];
  if (!transform || !points.length) return;
  const projected = points.map((point) => ({ x: transform.x(point), y: transform.y(point) }));
  if (draft.previewPoint && points.length) projected.push({ x: transform.x(draft.previewPoint), y: transform.y(draft.previewPoint) });
  ctx.save();
  ctx.strokeStyle = colors.orange;
  ctx.fillStyle = '#ffffff';
  ctx.lineWidth = 4;
  ctx.setLineDash([12, 8]);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.beginPath();
  projected.forEach((point, index) => { if (index) ctx.lineTo(point.x, point.y); else ctx.moveTo(point.x, point.y); });
  ctx.stroke();
  ctx.setLineDash([]);
  projected.slice(0, points.length).forEach((point, index) => { ctx.beginPath(); ctx.arc(point.x, point.y, 7, 0, Math.PI * 2); ctx.fill(); ctx.strokeStyle = colors.orange; ctx.lineWidth = 3; ctx.stroke(); ctx.fillStyle = colors.orange; ctx.font = '700 11px Arial'; ctx.textAlign = 'center'; ctx.fillText(String(index + 1), point.x, point.y - 12); });
  ctx.restore();
}

function wrapCanvasText(ctx, value, maxWidth, maxLines = 2) {
  const words = String(value || '').trim().split(/\s+/).filter(Boolean);
  if (!words.length) return [''];
  const lines = [];
  let current = '';
  words.forEach((word) => {
    const candidate = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(candidate).width > maxWidth && lines.length < maxLines - 1) { lines.push(current); current = word; } else current = candidate;
  });
  if (current) lines.push(current);
  if (lines.length > maxLines) { const kept = lines.slice(0, maxLines); kept[maxLines - 1] = fitCanvasText(ctx, `${kept[maxLines - 1]} ${lines.slice(maxLines).join(' ')}`, maxWidth); return kept; }
  return lines.map((line) => fitCanvasText(ctx, line, maxWidth));
}

function pointInRect(point, rect) { return point.x >= rect.x && point.x <= rect.x + rect.width && point.y >= rect.y && point.y <= rect.y + rect.height; }
function rectOverlap(a, b) { return Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)); }

function orientation(a, b, c) { return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); }
function segmentsCross(a, b, c, d) {
  const ab1 = orientation(a, b, c); const ab2 = orientation(a, b, d); const cd1 = orientation(c, d, a); const cd2 = orientation(c, d, b);
  return ((ab1 > 0) !== (ab2 > 0)) && ((cd1 > 0) !== (cd2 > 0));
}
function pointInScreenPolygon(point, points) {
  let inside = false;
  for (let index = 0, previous = points.length - 1; index < points.length; previous = index, index += 1) {
    const a = points[index]; const b = points[previous];
    if (((a.y > point.y) !== (b.y > point.y)) && point.x < (b.x - a.x) * (point.y - a.y) / ((b.y - a.y) || Number.EPSILON) + a.x) inside = !inside;
  }
  return inside;
}
function entityOverlapsRect(entity, rect, transform) {
  const points = entity.points || [];
  if (!points.length) return false;
  const radius = entity.type === 'circle' ? Math.max(Number(entity.radius) || 0, 0) * transform.scale : 0;
  let minX = Infinity; let maxX = -Infinity; let minY = Infinity; let maxY = -Infinity;
  if (entity.screenBounds) {
    ({ minX, maxX, minY, maxY } = entity.screenBounds);
  } else {
    points.forEach((point) => {
      const x = transform.x(point); const y = transform.y(point);
      minX = Math.min(minX, x); maxX = Math.max(maxX, x);
      minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    });
  }
  minX -= radius; maxX += radius; minY -= radius; maxY += radius;
  if (maxX < rect.x || minX > rect.x + rect.width || maxY < rect.y || minY > rect.y + rect.height) return false;
  if (entity.type === 'circle') {
    const center = points[0];
    const nearestX = Math.max(rect.x, Math.min(center.x, rect.x + rect.width)); const nearestY = Math.max(rect.y, Math.min(center.y, rect.y + rect.height));
    return Math.hypot(center.x - nearestX, center.y - nearestY) <= radius;
  }
  if (points.some((point) => pointInRect(point, rect))) return true;
  const corners = [{ x: rect.x, y: rect.y }, { x: rect.x + rect.width, y: rect.y }, { x: rect.x + rect.width, y: rect.y + rect.height }, { x: rect.x, y: rect.y + rect.height }];
  if (entity.closed && corners.some((corner) => pointInScreenPolygon(corner, points))) return true;
  const edges = [[corners[0], corners[1]], [corners[1], corners[2]], [corners[2], corners[3]], [corners[3], corners[0]]];
  const segmentCount = entity.closed ? points.length : points.length - 1;
  for (let index = 0; index < segmentCount; index += 1) { const start = points[index]; const end = points[(index + 1) % points.length]; if (edges.some(([a, b]) => segmentsCross(start, end, a, b))) return true; }
  return false;
}

function chooseLegendPlacement(ctx, model, box, width, height, transform, settings = {}) {
  const margin = 24;
  const requestedSteps = Number(settings.placementGridSteps) || 5;
  const steps = Math.max(3, Math.min(7, Math.round(requestedSteps)));
  const availableX = Math.max(0, box.width - width - margin * 2);
  const availableY = Math.max(0, box.height - height - margin * 2);
  const candidates = [];
  for (let row = 0; row < steps; row += 1) {
    for (let column = 0; column < steps; column += 1) {
      const bottomLeftPreference = row === steps - 1 && column === 0 ? -100 : 0;
      const verticalPreference = (steps - 1 - row) * 8;
      candidates.push({
        name: `grid-${row + 1}-${column + 1}`,
        x: box.x + margin + availableX * column / (steps - 1),
        y: box.y + margin + availableY * row / (steps - 1),
        width,
        height,
        preference: bottomLeftPreference + verticalPreference + column
      });
    }
  }
  const protectedRects = [
    { x: box.x + 20, y: box.y + 18, width: 140, height: 120 },
    { x: box.x + box.width - 390, y: box.y + box.height - 86, width: 390, height: 86 }
  ];
  const projectEntity = (entity) => {
    const points = (entity.points || []).map((point) => ({ x: transform.x(point), y: transform.y(point) }));
    const screenBounds = points.reduce((bounds, point) => ({
      minX: Math.min(bounds.minX, point.x), maxX: Math.max(bounds.maxX, point.x),
      minY: Math.min(bounds.minY, point.y), maxY: Math.max(bounds.maxY, point.y)
    }), { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity });
    return { ...entity, points, radius: (Number(entity.radius) || 0) * transform.scale, screenBounds };
  };
  const screenTransform = { x: (point) => point.x, y: (point) => point.y, scale: 1 };
  const stringEntities = flattenStringEntities(model.strings || []).map(projectEntity);
  const allAreaEntities = (model.areas || []).flatMap((area) => area.entities || []).map(projectEntity);
  const projectedPoints = stringEntities.concat(allAreaEntities).flatMap((entity) => entity.points || []);
  const operationalPoints = (model.firingPoints || []).concat(model.blockingPoints || [], model.cardPoints || [], model.interdictedPoints || []).map((point) => ({ x: transform.x(point), y: transform.y(point) }));
  const solidEntities = allAreaEntities.filter((entity) => entity.closed);
  return candidates.map((candidate) => {
    let score = protectedRects.reduce((total, rect) => total + rectOverlap(candidate, rect) / 1000, 0);
    let areaCollisions = 0;
    solidEntities.forEach((entity) => { if (entityOverlapsRect(entity, candidate, screenTransform)) areaCollisions += 1; });
    stringEntities.forEach((entity) => { if (entityOverlapsRect(entity, candidate, screenTransform)) score += 45; });
    projectedPoints.forEach((point) => { if (pointInRect(point, candidate)) score += 4; });
    operationalPoints.forEach((point) => { if (pointInRect(point, candidate)) score += 20; });
    score += candidate.preference;
    return { ...candidate, score, areaCollisions };
  }).sort((a, b) => a.areaCollisions - b.areaCollisions || a.score - b.score)[0];
}

function drawLegend(ctx, model, box, colors, transform, stringFillOpacity = DEFAULT_STRING_FILL_OPACITY) {
  const strings = sortedStrings(model.strings || []);
  const statusAreas = model.statusAreas || model.areas || [];
  const radiusRows = (model.radiusContours || []).flatMap((contour) => { if (contour.specific) { const isPeople = contour.kind === 'people'; return [{ color: isPeople ? colors.cyan : colors.greenLight, dashed: true, reduced: false, label: `Cx(r)=${formatNumber(contour.radius, 0)} m · RAIO DE SEGURANÇA ESPECÍFICO · ${isPeople ? 'PESSOAS' : 'MÁQUINAS E EQUIPAMENTOS'} · ${contour.stringLabel}` }]; } const sameGeneratedRadius = !contour.kind && Number(model.radii?.people) === Number(model.radii?.machine) && Number(contour.radius) === Number(model.radii?.people); const kinds = sameGeneratedRadius ? ['people', 'machine'] : [contour.kind || (Number(contour.radius) === Number(model.radii?.people) ? 'people' : 'machine')]; return kinds.map((kind) => { const isPeople = kind === 'people'; const reduced = Boolean(model.reducedRadii?.[kind]); return { color: isPeople ? colors.cyan : colors.greenLight, dashed: false, reduced, label: `Cx(r)=${formatNumber(contour.radius, 0)} m · ${reduced ? 'RAIO DE SEGURANÇA REDUZIDO' : 'RAIO DE SEGURANÇA'} · ${isPeople ? 'PESSOAS' : 'MÁQUINAS E EQUIPAMENTOS'}` }; }); });
  const rows = [...radiusRows];
  if (strings.length) rows.push({ color: colors.ink, label: 'POLIGONAIS / STRINGS DE DESMONTE' });
  if (statusAreas.some((area) => area.status === 'evacuar')) rows.push({ swatch: 'evacuar', label: 'EVACUAR' });
  if (statusAreas.some((area) => area.status === 'liberado')) rows.push({ swatch: 'liberado', label: 'LIBERADO' });
  // As três entradas de símbolos aparecem sempre, como no aviso de referência.
  // Com pontos inseridos, o PDE usa o rótulo derivado da estrutura e cada
  // ponto de bloqueio ganha a sua linha numerada na cor do cavalete.
  const legendSettings = model.legendSettings || {};
  if (model.firingPoints?.length) model.firingPoints.forEach((point, index) => rows.push({ icon: 'firing', color: point.color, label: `${model.firingPointLegendLabels?.[index] || legendSettings.firingPointDefaultLabel} · OPÇÃO #${point.optionNumber || index + 1}` }));
  else if (!model.pointCounts?.firing) rows.push({ icon: 'firing', label: legendSettings.firingPointDefaultLabel });
  if (model.blockingPoints?.length) (model.blockingPoints).forEach((point, index) => rows.push({ icon: 'blocking', color: point.color, label: blockingPointLegendLabel(legendSettings.blockingPointLabel, index + 1) }));
  else if (!model.pointCounts?.blocking) rows.push({ icon: 'blocking', color: colors.ink, label: legendSettings.blockingPointDefaultLabel });
  if (model.cardPoints?.length || !model.pointCounts?.card) rows.push({ icon: 'card', label: legendSettings.cardPointLabel });
  // Interditados vêm da planilha. A legenda tem uma única entrada para o tipo, com o rótulo genérico,
  // mesmo quando há vários pontos; ela aparece com pontos visíveis ou enquanto a lista está vazia.
  if (model.interdictedPoints?.length || !model.pointCounts?.interdicted) rows.push({ icon: 'interdicted', label: legendSettings.interdictedDefaultLabel });
  // ROMPAD: uma linha com o status escolhido (liberado ou bloqueado), com o mesmo ícone do croqui. "Não se aplica" não aparece.
  if (model.rompad?.icon && model.rompad.legendLabel && (model.rompad.status === 'liberado' || model.rompad.status === 'bloqueado')) rows.push({ icon: 'rompad', label: model.rompad.legendLabel });
  const shown = strings.slice(0, 24); const nameRows = strings.length ? Math.ceil(shown.length / 2) : 0; const overflow = Math.max(strings.length - shown.length, 0);
  const settings = legendSettings;
  const baseWidth = strings.length ? 470 : 430;
  const minimumScale = Math.max(.55, Math.min(1, Number(settings.minimumScale) || .68));
  const scales = [];
  for (let scale = 1; scale > minimumScale + .001; scale -= .08) scales.push(scale);
  scales.push(minimumScale);
  let scale = 1;
  let width = baseWidth;
  let height = 54 + rows.length * 30 + (strings.length ? 34 + nameRows * 18 + (overflow ? 18 : 0) : 0);
  let placement = null;
  for (const candidateScale of scales) {
    scale = candidateScale;
    width = baseWidth * scale;
    height = (54 + rows.length * 30 + (strings.length ? 34 + nameRows * 18 + (overflow ? 18 : 0) : 0)) * scale;
    placement = chooseLegendPlacement(ctx, model, box, width, height, transform, settings);
    if (placement.areaCollisions === 0) break;
  }
  const { x, y } = placement;
  ctx.save(); ctx.globalAlpha = placement.areaCollisions ? .84 : .96; ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, width, height); ctx.strokeStyle = colors.rule; ctx.lineWidth = 2 * scale; ctx.strokeRect(x, y, width, height); ctx.strokeStyle = '#aeb9b7'; ctx.lineWidth = scale; ctx.strokeRect(x + 7 * scale, y + 7 * scale, width - 14 * scale, height - 14 * scale);
  ctx.fillStyle = colors.ink; ctx.font = `700 ${18 * scale}px Arial`; ctx.textAlign = 'left'; ctx.fillText('LEGENDA:', x + 18 * scale, y + 31 * scale);
  let rowY = y + 57 * scale;
  rows.forEach((item) => {
    const iconY = rowY - 7 * scale;
    if (item.swatch === 'evacuar') drawHatchSwatch(ctx, x + 18 * scale, iconY, 44 * scale, 16 * scale, colors.redHatch, colors.redSoft);
    else if (item.swatch === 'liberado') drawHatchSwatch(ctx, x + 18 * scale, iconY, 44 * scale, 16 * scale, colors.blueHatch, colors.blueSoft);
    else if (item.icon === 'firing') drawLegendIcon(ctx, coloredFiringIcon(model.firingIcon, item.color), x + 18 * scale, rowY - 13 * scale, 26 * scale, (canvas, cx, cy, size) => { canvas.fillStyle = colors.orange; canvas.strokeStyle = colors.ink; canvas.lineWidth = 2 * scale; canvas.beginPath(); canvas.arc(cx, cy, size * .27, 0, Math.PI * 2); canvas.fill(); canvas.stroke(); });
    else if (item.icon === 'blocking') drawCavaleteIcon(ctx, x + 31 * scale, rowY, 26 * scale, item.color, model.blockingIconStyle);
    else if (item.icon === 'card') drawLegendIcon(ctx, model.cardIcon, x + 18 * scale, rowY - 13 * scale, 26 * scale, (canvas, cx, cy, size) => { canvas.strokeStyle = colors.red; canvas.lineWidth = 2 * scale; canvas.strokeRect(cx - size * .3, cy - size * .2, size * .6, size * .4); canvas.fillStyle = colors.red; canvas.fillRect(cx - size * .22, cy - size * .05, size * .44, size * .08); });
    else if (item.icon === 'rompad') drawLegendIcon(ctx, model.rompad.icon, x + 18 * scale, rowY - 13 * scale, 26 * scale, () => {});
    else if (item.icon === 'interdicted') drawLegendIcon(ctx, model.interdictedIcon, x + 18 * scale, rowY - 13 * scale, 26 * scale, (canvas, cx, cy, size) => drawInterditadoSign(canvas, cx, cy, size, colors));
    else { ctx.strokeStyle = item.color; ctx.lineWidth = 3 * scale; ctx.setLineDash(item.dashed ? [10 * scale, 7 * scale] : []); ctx.beginPath(); ctx.moveTo(x + 18 * scale, rowY); ctx.lineTo(x + 62 * scale, rowY); ctx.stroke(); ctx.setLineDash([]); }
    const labelWidth = width - 98 * scale;
    const labelWeight = item.reduced ? 700 : null; const fontSize = fitCanvasFontSize(ctx, item.label, labelWidth, 12 * scale, Math.max(7, (Number(settings.radiusLabelMinFontSize) || 8) * scale), labelWeight);
    ctx.font = item.reduced ? `700 ${fontSize}px Arial` : `${fontSize}px Arial`; const labelText = fitCanvasText(ctx, item.label, labelWidth); const labelX = x + 78 * scale;
    ctx.fillStyle = item.reduced ? colors.reducedHighlight : colors.ink; ctx.fillText(labelText, labelX, rowY + 5 * scale); rowY += 30 * scale;
  });
  if (strings.length) {
    ctx.fillStyle = colors.ink; ctx.font = `700 ${12 * scale}px Arial`; ctx.fillText('REGIÕES DE DESMONTE DE ROCHAS:', x + 18 * scale, rowY + 7 * scale); rowY += 26 * scale;
    const rowsPerColumn = Math.max(1, Math.ceil(shown.length / 2));
    shown.forEach((item, index) => { const column = Math.floor(index / rowsPerColumn); const row = index % rowsPerColumn; const offset = column * (width / 2); const color = stringColor(item, colors); drawStringThumbnail(ctx, item, x + 14 * scale + offset, rowY + row * 18 * scale - 8 * scale, 38 * scale, 16 * scale, color, stringFillOpacity); ctx.fillStyle = colors.ink; ctx.font = `${10 * scale}px Arial`; const type = item.blastType === 'precut' ? 'Pré-Corte' : item.blastType === 'regularization' ? 'Regularização/Bloco' : 'Produção'; ctx.fillText(fitCanvasText(ctx, `${String(index + 1).padStart(2, '0')} ${type}: ${item.label || item.name}`, width / 2 - 64 * scale), x + 50 * scale + offset, rowY + row * 18 * scale + 4 * scale); });
    if (overflow) { ctx.fillStyle = colors.muted; ctx.font = `${10 * scale}px Arial`; ctx.fillText(`+ ${overflow} poligonal(is) não exibida(s) na legenda`, x + 18 * scale, y + height - 14 * scale); }
  }
  ctx.restore(); return placement;
}

// Ícone com borda: uma silhueta na cor do halo é repetida em volta da imagem, que fica centralizada dentro da
// mesma área. A borda (haloRatio, fração da maior dimensão) fica dentro do quadro, então o ícone ocupa o
// tamanho configurado sem vazar. Feito uma vez por carregamento, em report.interditadoIcon.
export function withIconHalo(image, { haloColor, haloRatio }) {
  const width = image.width; const height = image.height;
  const pad = Math.round(Math.max(width, height) * haloRatio);
  const fit = Math.min((width - 2 * pad) / width, (height - 2 * pad) / height);
  const drawWidth = width * fit; const drawHeight = height * fit;
  const x0 = (width - drawWidth) / 2; const y0 = (height - drawHeight) / 2;
  const silhouette = document.createElement('canvas'); silhouette.width = Math.ceil(drawWidth); silhouette.height = Math.ceil(drawHeight);
  const silhouetteContext = silhouette.getContext('2d');
  silhouetteContext.drawImage(image, 0, 0, silhouette.width, silhouette.height);
  silhouetteContext.globalCompositeOperation = 'source-in'; silhouetteContext.fillStyle = haloColor; silhouetteContext.fillRect(0, 0, silhouette.width, silhouette.height);
  const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d');
  for (let step = 0; step < 24; step += 1) {
    const angle = (step / 24) * Math.PI * 2;
    context.drawImage(silhouette, x0 + Math.cos(angle) * pad, y0 + Math.sin(angle) * pad, drawWidth, drawHeight);
  }
  context.drawImage(image, x0, y0, drawWidth, drawHeight);
  return canvas;
}

// Sinal "proibido" em vetor, usado só se a imagem do interditado não carregar: disco vermelho com barra branca.
function drawInterditadoSign(canvas, cx, cy, size, colors) {
  canvas.fillStyle = colors.red; canvas.beginPath(); canvas.arc(cx, cy, size * .46, 0, Math.PI * 2); canvas.fill();
  canvas.fillStyle = '#ffffff'; canvas.fillRect(cx - size * .28, cy - size * .07, size * .56, size * .14);
}

// Ícone de um ponto operacional centrado em (cx, cy), com `size` px. É o único desenho do ponto: o croqui e a
// lista de pontos chamam esta função, então mostram a mesma arte e as mesmas cores. Em options: image (ícone
// de disparo ou de cartões), blockingIcon (geometria do cavalete, já validada) e colors (cores do croqui).
export function drawPointIcon(ctx, kind, point, cx, cy, size, { image = null, blockingIcon = null, colors = {} } = {}) {
  if (kind === 'blocking') { drawCavaleteIcon(ctx, cx, cy, size, point.color, blockingIcon); return; }
  ctx.save(); ctx.globalAlpha = kind === 'firing' ? .82 : 1;
  drawLegendIcon(ctx, kind === 'firing' ? coloredFiringIcon(image, point.color) : image, cx - size / 2, cy - size / 2, size, (canvas, centerX, centerY, markerSize) => {
    if (kind === 'interdicted') { drawInterditadoSign(canvas, centerX, centerY, markerSize, colors); return; }
    if (kind === 'card') { canvas.fillStyle = '#ffffff'; canvas.strokeStyle = colors.red; canvas.lineWidth = 3; canvas.fillRect(centerX - markerSize * .3, centerY - markerSize * .2, markerSize * .6, markerSize * .4); canvas.strokeRect(centerX - markerSize * .3, centerY - markerSize * .2, markerSize * .6, markerSize * .4); return; }
    canvas.fillStyle = colors.orange; canvas.strokeStyle = colors.ink; canvas.lineWidth = 2; canvas.beginPath(); canvas.arc(centerX, centerY, markerSize * .27, 0, Math.PI * 2); canvas.fill(); canvas.stroke();
  });
  ctx.restore();
}

function drawPointMarker(ctx, point, transform, image, colors, kind, iconSizes = {}) {
  const size = Number(iconSizes[kind]) || 48;
  drawPointIcon(ctx, kind, point, transform.x(point), transform.y(point), size, { image, colors });
}

// Seta que aponta para o canto superior esquerdo do ícone de entrega de cartões, para destacá-lo no croqui.
// Proporções vêm de report.cardArrow e acompanham o tamanho do ícone (pointIconSizes.card). Sem configuração
// válida, o desenho falha em vez de usar valores improvisados.
export function drawCardArrow(ctx, point, transform, iconSizes = {}, arrow, colors) {
  const numericKeys = ['lengthFactor', 'gapFactor', 'headLengthFactor', 'headWidthFactor', 'shaftWidthFactor', 'haloWidth'];
  numericKeys.forEach((key) => { if (!Number.isFinite(Number(arrow?.[key]))) throw new Error(`report.cardArrow.${key} precisa ser um número.`); });
  if (typeof arrow.haloColor !== 'string' || !arrow.haloColor) throw new Error('report.cardArrow.haloColor precisa ser uma cor.');
  const size = Number(iconSizes.card) || 48;
  const cx = transform.x(point); const cy = transform.y(point);
  const corner = { x: cx - size / 2, y: cy - size / 2 };
  const dir = { x: Math.SQRT1_2, y: Math.SQRT1_2 };
  const perp = { x: -dir.y, y: dir.x };
  const offset = (p, v, k) => ({ x: p.x + v.x * k, y: p.y + v.y * k });
  const tip = offset(corner, dir, -size * arrow.gapFactor);
  const length = size * arrow.lengthFactor; const headLength = size * arrow.headLengthFactor;
  const halfHead = size * arrow.headWidthFactor / 2; const halfShaft = size * arrow.shaftWidthFactor / 2;
  const tail = offset(tip, dir, -length);
  const shaftEnd = offset(tip, dir, -headLength);
  const outline = [
    offset(tail, perp, halfShaft), offset(shaftEnd, perp, halfShaft), offset(shaftEnd, perp, halfHead),
    tip,
    offset(shaftEnd, perp, -halfHead), offset(shaftEnd, perp, -halfShaft), offset(tail, perp, -halfShaft),
  ];
  ctx.save(); ctx.lineJoin = 'round';
  ctx.beginPath(); outline.forEach((p, index) => (index ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y))); ctx.closePath();
  ctx.strokeStyle = arrow.haloColor; ctx.lineWidth = arrow.haloWidth * 2; ctx.stroke();
  ctx.fillStyle = colors.red; ctx.fill();
  ctx.restore();
}

function projectStructurePoint(structure, bounds, pageMap = {}, transform, mapBox) {
  const map = { x: 61, y: 68, width: 1205, height: 1385, ...pageMap };
  if (structure.worldX !== null && structure.worldX !== undefined && structure.worldY !== null && structure.worldY !== undefined && Number.isFinite(Number(structure.worldX)) && Number.isFinite(Number(structure.worldY))) return { x: Number(structure.worldX), y: Number(structure.worldY) };
  if (map.worldTransform) { const world = map.worldTransform; return { x: world.originX + (Number(structure.pageX) - map.x) * world.scaleX, y: world.originY - (Number(structure.pageY) - map.y) * world.scaleY }; }
  const u = (Number(structure.pageX) - map.x) / map.width;
  const v = (Number(structure.pageY) - map.y) / map.height;
  const screenX = mapBox.x + u * mapBox.width;
  const screenY = mapBox.y + v * mapBox.height;
  return { x: bounds.minX + (screenX - transform.offsetX) / transform.scale, y: bounds.maxY - (screenY - transform.offsetY) / transform.scale };
}

function structureIntersectsReferencedArea(structure, model, contours) {
  const reference = structure.classificationArea;
  if (!reference) return false;
  const area = (model.areas || []).find((candidate) => candidate.catalogId === reference.catalogId);
  const entity = area?.entities?.[Number(reference.entityIndex)];
  return Boolean(entity && areaIntersectsContours([entity], contours));
}

function pointInsideClosedEntity(point, entity) {
  if (!entity?.closed || !entity.points || entity.points.length < 3) return false;
  let inside = false;
  for (let index = 0, previous = entity.points.length - 1; index < entity.points.length; previous = index, index += 1) {
    const current = entity.points[index]; const prior = entity.points[previous];
    const crosses = ((current.y > point.y) !== (prior.y > point.y))
      && point.x < (prior.x - current.x) * (point.y - current.y) / ((prior.y - current.y) || Number.EPSILON) + current.x;
    if (crosses) inside = !inside;
  }
  return inside;
}

function pointNearEntityBoundary(point, entity, tolerance) {
  if (!entity?.closed || !entity.points || entity.points.length < 3 || tolerance <= 0) return false;
  const toleranceSquared = tolerance * tolerance;
  for (let index = 0; index < entity.points.length; index += 1) {
    const start = entity.points[index]; const end = entity.points[(index + 1) % entity.points.length];
    const dx = end.x - start.x; const dy = end.y - start.y;
    const lengthSquared = dx * dx + dy * dy;
    const position = lengthSquared ? Math.max(0, Math.min(1, ((point.x - start.x) * dx + (point.y - start.y) * dy) / lengthSquared)) : 0;
    const distanceX = point.x - (start.x + position * dx); const distanceY = point.y - (start.y + position * dy);
    if (distanceX * distanceX + distanceY * distanceY <= toleranceSquared) return true;
  }
  return false;
}

function normalizedStructureText(value) {
  return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase();
}

function structureAtPoint(point, model, transform) {
  const tolerance = 6 / Math.max(Number(transform?.scale) || 1, .0001);
  const structures = model.structures || [];
  const matches = (model.areas || []).flatMap((area) => area.entities || [])
    .filter((entity) => entity.structureId && (pointInsideClosedEntity(point, entity) || pointNearEntityBoundary(point, entity, tolerance)))
    .map((entity) => {
      const id = String(entity.structureId).replace(/^structure-/, '');
      const structure = structures.find((candidate) => String(candidate.id).replace(/^structure-/, '') === id);
      const name = String(structure?.name || entity.structureName || '').trim();
      const positions = structure?.positions?.length ? structure.positions : [structure].filter(Boolean);
      const distance = positions.reduce((nearest, candidate) => {
        const x = Number(candidate.x ?? candidate.worldX); const y = Number(candidate.y ?? candidate.worldY);
        return Number.isFinite(x) && Number.isFinite(y) ? Math.min(nearest, Math.hypot(point.x - x, point.y - y)) : nearest;
      }, Infinity);
      return { name, distance };
    })
    .filter((candidate) => candidate.name);
  return matches.sort((a, b) => a.distance - b.distance)[0]?.name || '';
}

export function firingPointLegendLabels(model, settings, transform) {
  const tags = settings?.firingPointStructureTags || [];
  const zones = settings?.firingPointZones || [];
  return (model.firingPoints || []).map((point) => {
    // Área do ortomosaico configurada (ex.: PDE Sul): o ponto dentro dela leva o nome dessa área, antes da estrutura.
    const zone = zones.find((item) => (model.baseImages || []).some((layer) => layer?.catalogId === item.orthoId && layer.bounds && point.x >= layer.bounds.minX && point.x <= layer.bounds.maxX && point.y >= layer.bounds.minY && point.y <= layer.bounds.maxY));
    if (zone) return `PONTO DE DISPARO (${String(zone.tag).toUpperCase()})`;
    const structureName = structureAtPoint(point, model, transform);
    if (!structureName) return settings.firingPointDefaultLabel;
    const normalizedName = normalizedStructureText(structureName);
    const alias = tags.find((item) => item?.match && normalizedName.includes(normalizedStructureText(item.match)));
    return `PONTO DE DISPARO (${String(alias?.tag || structureName).toUpperCase()})`;
  });
}

function structureInsideAffectedArea(point, model, contours) {
  return (model.areas || []).some((area) => (area.entities || []).some((entity) => pointInsideClosedEntity(point, entity) && areaIntersectsContours([entity], contours)));
}

function drawStructureMarker(ctx, structure, transform, colors, displayPoint = null, labelSize = 16, showLabel = true) {
  if (!showLabel) return;
  const point = structure.point; const actualX = transform.x(point); const actualY = transform.y(point); const x = displayPoint?.x ?? actualX; const y = displayPoint?.y ?? actualY; const color = structure.status === 'evacuar' ? colors.red : colors.blue;
  ctx.save();
  // Os números ficam limpos sobre o croqui; não desenhar linhas-guia que
  // confundem a leitura das strings e das poligonais na área operacional.
  const number = String(structure.id).replace('structure-', ''); ctx.globalAlpha = 1; ctx.font = `700 ${labelSize}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, labelSize * .34); ctx.strokeStyle = '#ffffff'; ctx.strokeText(number, x, y + 1); ctx.fillStyle = '#111111'; ctx.fillText(number, x, y + 1); ctx.restore();
}

// ROMPAD: layout, em pixels do croqui, do ícone de status e do número da estrutura configurada. O ícone fica acima e
// o número desce logo abaixo dele, centralizados no ponto da estrutura. O conjunto é reduzido e deslocado para caber
// dentro da poligonal dessa estrutura, então o número continua visível e dentro da área. "nao-aplica" não gera layout.
function rompadLayout(rompad, structurePoints, areaEntities, transform, labelSize) {
  if (!rompad?.icon || (rompad.status !== 'liberado' && rompad.status !== 'bloqueado')) return null;
  const structure = structurePoints.find((item) => String(item.id).replace('structure-', '') === rompad.structureId);
  if (!structure?.point) return null;
  const anchor = { x: transform.x(structure.point), y: transform.y(structure.point) };
  const polygon = areaEntities.filter((entity) => entity.structureId === structure.id).flatMap((entity) => entity.points || []).map((point) => ({ x: transform.x(point), y: transform.y(point) }));
  const xs = polygon.map((point) => point.x); const ys = polygon.map((point) => point.y);
  const minX = polygon.length ? Math.min(...xs) : anchor.x; const maxX = polygon.length ? Math.max(...xs) : anchor.x;
  const minY = polygon.length ? Math.min(...ys) : anchor.y; const maxY = polygon.length ? Math.max(...ys) : anchor.y;
  const boxWidth = maxX - minX; const boxHeight = maxY - minY;
  const aspect = rompad.icon.height / rompad.icon.width;
  // Ícone (largura = size), espaço e número precisam caber em 90% da altura da poligonal e 90% da largura.
  let size = Math.max(rompad.minSizePx, rompad.maxBoxFraction * Math.min(boxWidth, boxHeight));
  size = Math.min(size, boxWidth * .9, (boxHeight * .9 - rompad.gapPx - labelSize) / aspect);
  size = Math.max(size, rompad.minSizePx);
  const height = size * aspect;
  const stackHeight = height + rompad.gapPx + labelSize;
  const centerX = boxWidth >= size ? Math.min(Math.max(anchor.x, minX + size / 2), maxX - size / 2) : anchor.x;
  const top = Math.min(Math.max(anchor.y - stackHeight / 2, minY), maxY - stackHeight);
  return { image: rompad.icon, iconX: centerX - size / 2, iconY: top, iconWidth: size, iconHeight: height, labelX: centerX, labelY: top + height + rompad.gapPx + labelSize / 2 };
}

function drawRompadIcon(ctx, layout) {
  if (!layout) return;
  ctx.save(); ctx.globalAlpha = 1;
  ctx.drawImage(layout.image, layout.iconX, layout.iconY, layout.iconWidth, layout.iconHeight);
  ctx.restore();
}

// canvasPoint (opcional) posiciona o número direto em pixels do croqui, usado quando o ROMPAD desloca o número.
function drawStructurePositionLabel(ctx, structure, point, transform, labelSize = 16, canvasPoint = null) {
  if (!point) return;
  const x = canvasPoint ? canvasPoint.x : transform.x(point); const y = canvasPoint ? canvasPoint.y : transform.y(point); const number = String(structure.id).replace('structure-', '');
  ctx.save(); ctx.globalAlpha = 1; ctx.font = `700 ${labelSize}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, labelSize * .34); ctx.strokeStyle = '#ffffff'; ctx.strokeText(number, x, y + 1); ctx.fillStyle = '#111111'; ctx.fillText(number, x, y + 1); ctx.restore();
}
function drawStructurePolygonNumber(ctx, structure, entities, transform, status, labelSize = 16) {
  // A média dos vértices desloca o rótulo para sudoeste em polígonos
  // assimétricos. Use o centróide geométrico do maior contorno fechado.
  const candidate = entities.map((entity) => {
    const points = entity.points || [];
    if (points.length < 3) return null;
    let twiceArea = 0; let x = 0; let y = 0;
    points.forEach((point, index) => { const next = points[(index + 1) % points.length]; const cross = point.x * next.y - next.x * point.y; twiceArea += cross; x += (point.x + next.x) * cross; y += (point.y + next.y) * cross; });
    const area = Math.abs(twiceArea / 2);
    if (area < Number.EPSILON) return null;
    return { area, center: { x: x / (3 * twiceArea), y: y / (3 * twiceArea) } };
  }).filter(Boolean).sort((left, right) => right.area - left.area)[0];
  const points = entities.flatMap((entity) => entity.points || []);
  if (!points.length) return;
  const center = candidate?.center || { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length };
  const x = transform.x(center); const y = transform.y(center); const number = String(structure.id).replace('structure-', '');
  ctx.save(); ctx.globalAlpha = 1; ctx.font = `700 ${labelSize}px Arial`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, labelSize * .34); ctx.strokeStyle = '#ffffff'; ctx.strokeText(number, x, y + 1); ctx.fillStyle = status === 'evacuar' ? '#111111' : '#111111'; ctx.fillText(number, x, y + 1); ctx.restore();
}

function placeStructureMarkers(structures, transform, contours = [], protectedPoints = []) {
  const offsets = [[0, 0]];
  for (let radius = 24; radius <= 96; radius += 24) {
    for (let step = 0; step < 8; step += 1) { const angle = Math.PI * 2 * step / 8; offsets.push([Math.cos(angle) * radius, Math.sin(angle) * radius]); }
  }
  const placed = [];
  const protectedScreenPoints = protectedPoints.map((point) => ({ x: transform.x(point), y: transform.y(point) }));
  return structures.map((structure) => {
    const actual = { x: transform.x(structure.point), y: transform.y(structure.point) };
    const candidates = structure.lockMarkerPosition ? [actual] : offsets.map(([dx, dy]) => ({ x: actual.x + dx, y: actual.y + dy }));
    const validCandidates = candidates.filter((candidate) => {
      if (!contours.length) return true;
      const inside = pointIntersectsContours(transform.world(candidate), contours);
      return structure.status === 'evacuar' ? inside : !inside;
    });
    const chosen = (validCandidates.length ? validCandidates : candidates).sort((a, b) => {
      const score = (candidate) => placed.reduce((total, point) => total + Math.max(0, 22 - Math.hypot(candidate.x - point.x, candidate.y - point.y)), 0)
        + protectedScreenPoints.reduce((total, point) => total + Math.max(0, 34 - Math.hypot(candidate.x - point.x, candidate.y - point.y)) * 2, 0);
      return score(a) - score(b);
    })[0];
    placed.push(chosen); return { structure, displayPoint: chosen };
  });
}

function drawAreaGroup(ctx, areas, title, color, panel, colors, startY, groupHeight = null) {
  const x = panel.x + 10; const width = panel.width - 20; let y = startY; ctx.fillStyle = color; ctx.fillRect(x, y, width, 30); ctx.fillStyle = '#ffffff'; ctx.font = '700 17px Arial'; ctx.textAlign = 'center'; ctx.fillText(title, x + width / 2, y + 21); y += 34;
  const height = groupHeight ?? Math.max(70, areas.length * 18 + 24); ctx.strokeStyle = color; ctx.lineWidth = 2; ctx.strokeRect(x, y, width, height); ctx.textAlign = 'left';
  if (!areas.length) { ctx.font = '12px Arial'; ctx.fillStyle = colors.muted; ctx.fillText('Nenhuma área', x + 10, y + 25); return y + height; }
  areas.forEach((area, index) => { const number = String(area.id || '').replace('structure-', '') || String(index + 1).padStart(2, '0'); const label = String(area.label || area.name); ctx.fillStyle = colors.ink; ctx.font = '700 11px Arial'; ctx.fillText(fitCanvasText(ctx, `${number}  ${label}`, width - 18), x + 9, y + 22 + index * 18); });
  return y + height;
}

function drawPanel(ctx, model, panel, colors) {
  ctx.fillStyle = colors.paper; ctx.fillRect(panel.x, panel.y, panel.width, panel.height); ctx.strokeStyle = colors.rule; ctx.lineWidth = 2; ctx.strokeRect(panel.x, panel.y, panel.width, panel.height);
  const headerX = panel.x + 10; const headerWidth = panel.width - 20;
  if (model.logoImage) { const maxWidth = headerWidth - 12; const maxHeight = 58; const ratio = Math.min(maxWidth / model.logoImage.width, maxHeight / model.logoImage.height); const logoWidth = model.logoImage.width * ratio; const logoHeight = model.logoImage.height * ratio; ctx.drawImage(model.logoImage, panel.x + (panel.width - logoWidth) / 2, panel.y + 8, logoWidth, logoHeight); }
  ctx.fillStyle = colors.muted; ctx.textAlign = 'center'; ctx.font = '700 10px Arial'; wrapCanvasText(ctx, model.meta.company || 'EMPRESA / OPERAÇÃO', headerWidth - 8, 2).forEach((line, index) => ctx.fillText(line, panel.x + panel.width / 2, panel.y + 86 + index * 12));
  const titleY = panel.y + 112; const titleHeight = 62; const titleDate = model.meta.date ? `DESMONTE - ${model.meta.dateLabel}` : 'DATA NÃO INFORMADA'; ctx.fillStyle = colors.green; ctx.fillRect(headerX, titleY, headerWidth, titleHeight); ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center'; ctx.font = '700 15px Arial'; ctx.fillText(fitCanvasText(ctx, 'ÁREA DE INFLUÊNCIA', headerWidth - 12), panel.x + panel.width / 2, titleY + 23); ctx.font = '700 12px Arial'; ctx.fillText(fitCanvasText(ctx, titleDate, headerWidth - 12), panel.x + panel.width / 2, titleY + 46);
  const panelAreas = model.structures?.length ? model.structures : model.areas; const evacuarAreas = panelAreas.filter((area) => area.status === 'evacuar'); const liberadoAreas = panelAreas.filter((area) => area.status === 'liberado'); const startY = titleY + titleHeight + 12; const groupGap = 16; const available = panel.y + panel.height - 10 - startY - groupGap; const evacuarHeight = Math.max(70, evacuarAreas.length * 18 + 24); const liberadoHeight = Math.max(70, liberadoAreas.length * 18 + 24); const scale = Math.min(1, available / (evacuarHeight + liberadoHeight)); let y = startY; y = drawAreaGroup(ctx, evacuarAreas, 'EVACUAR', colors.red, panel, colors, y, Math.max(70, evacuarHeight * scale)); y += groupGap; drawAreaGroup(ctx, liberadoAreas, 'LIBERADO', colors.blue, panel, colors, y, Math.max(70, liberadoHeight * scale));
}

function noticeYear(meta) { return meta.date ? new Date(`${meta.date}T12:00:00`).getFullYear() : 'ANO'; }
function noticeRegions(model) { const typeLabel = { production: 'Produção', precut: 'Pré-Corte', regularization: 'Regularização/Bloco' }; return (model.strings || []).map((item) => `${item.label || item.name || 'REGIÃO'} (${typeLabel[item.blastType] || 'Produção'})`).join(' · '); }
function drawWarningIcon(ctx, cx, cy, icon) {
  const h = icon.size; const halfW = h * 0.55; const halfH = h / 2;
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.lineWidth = icon.lineWidth; ctx.strokeStyle = icon.stroke; ctx.fillStyle = icon.fill;
  ctx.beginPath(); ctx.moveTo(cx, cy - halfH); ctx.lineTo(cx + halfW, cy + halfH); ctx.lineTo(cx - halfW, cy + halfH); ctx.closePath(); ctx.fill(); ctx.stroke();
  ctx.lineWidth = h * 0.13; ctx.beginPath(); ctx.moveTo(cx, cy - h * 0.2); ctx.lineTo(cx, cy + h * 0.1); ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy + h * 0.27, h * 0.085, 0, Math.PI * 2); ctx.fillStyle = icon.stroke; ctx.fill();
  ctx.restore();
}
function drawWarningHeader(ctx, text, cx, baselineY, icon) {
  const iconW = icon.size * 1.1; const total = iconW * 2 + icon.gap * 2 + ctx.measureText(text).width; const left = cx - total / 2; const iconY = baselineY - 6;
  ctx.textAlign = 'left'; drawWarningIcon(ctx, left + iconW / 2, iconY, icon); ctx.fillText(text, left + iconW + icon.gap, baselineY); drawWarningIcon(ctx, left + total - iconW / 2, iconY, icon); ctx.textAlign = 'center';
}
function drawNoticeFooter(ctx, model, footer, colors, warningIcon) {
  const x = footer.x; const y = footer.y; const w = footer.width; const green = '#477a5e'; const orange = '#f15b2a'; const border = '#111111';
  ctx.save(); ctx.fillStyle = '#fff'; ctx.fillRect(x, y, w, footer.height); ctx.strokeStyle = border; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, w, footer.height);
  const titleH = 30; ctx.fillStyle = green; ctx.fillRect(x, y, w, titleH); ctx.fillStyle = '#fff'; ctx.font = '700 17px Arial'; ctx.textAlign = 'center'; ctx.fillText(`AVISO DE DESMONTE - Nº ${model.meta.blastNumber || '____'}/${noticeYear(model.meta)}`, x + w / 2, y + 21);
  const logoW = NOTICE_LOGO_WIDTH; const infoX = x + logoW; const infoH = 96; ctx.strokeStyle = border; ctx.strokeRect(x, y + titleH, logoW, infoH); ctx.strokeRect(infoX, y + titleH, w - logoW, infoH);
  if (model.logoImage) { const ratio = Math.min((logoW - 52) / model.logoImage.width, (infoH - 18) / model.logoImage.height); const lw = model.logoImage.width * ratio; const lh = model.logoImage.height * ratio; ctx.drawImage(model.logoImage, x + (logoW - lw) / 2, y + titleH + (infoH - lh) / 2, lw, lh); }
  const dateText = model.meta.date ? model.meta.dateLabel : 'Não informada'; const timeText = model.meta.time || 'Não informado'; const rowH = 32; ctx.strokeStyle = border; ctx.beginPath(); [1, 2].forEach((index) => { const rowY = y + titleH + rowH * index; ctx.moveTo(infoX, rowY); ctx.lineTo(x + w, rowY); }); ctx.stroke(); ctx.textAlign = 'left'; ctx.fillStyle = '#000'; ctx.font = '700 17px Arial'; ctx.fillText('DATA:', infoX + 8, y + titleH + 22); ctx.font = '17px Arial'; ctx.fillText(dateText, infoX + 78, y + titleH + 22); ctx.font = '700 17px Arial'; ctx.fillText('HORÁRIO:', infoX + 8, y + titleH + 54); ctx.font = '17px Arial'; ctx.fillText(timeText, infoX + 112, y + titleH + 54); ctx.font = '700 17px Arial'; ctx.fillText('REGIÕES DE DESMONTE DE ROCHA:', infoX + 8, y + titleH + 86); const regionsText = noticeRegions(model) || 'NÃO INFORMADAS'; const regionsWidth = w - logoW - NOTICE_REGION_LABEL_WIDTH - NOTICE_REGION_RIGHT_PADDING; const regionsFontSize = fitCanvasFontSize(ctx, regionsText, regionsWidth); ctx.font = `${regionsFontSize}px Arial`; ctx.fillText(regionsText, infoX + NOTICE_REGION_LABEL_WIDTH, y + titleH + 86);
  const obsY = y + titleH + infoH; const obsHeaderH = 30; ctx.fillStyle = green; ctx.fillRect(x, obsY, w, obsHeaderH); ctx.fillStyle = '#fff'; ctx.textAlign = 'center'; ctx.font = '700 17px Arial'; drawWarningHeader(ctx, 'OBSERVAÇÕES', x + w / 2, obsY + 21, warningIcon); const lines = ['O Desmonte será realizado e monitorado na faixa 09 de rádio.', 'Todos devem permanecer abrigados abaixo de área coberta (telhado sobreposto) até que a mina seja liberada pela equipe de desmonte.', 'Qualquer anomalia observada durante o desmonte, deverá ser comunicada imediatamente ao responsável do desmonte.']; ctx.fillStyle = orange; ctx.font = '16px Arial'; lines.forEach((line, index) => { const ly = obsY + obsHeaderH + index * 31; ctx.strokeStyle = border; ctx.strokeRect(x, ly, w, 31); ctx.fillText(fitCanvasText(ctx, line, w - 28), x + w / 2, ly + 22); }); ctx.restore();
}

export function drawNoticeTable(canvas, model, config) {
  const table = config.report.noticeTable;
  const outputScale = Math.max(1, Number(config.report.outputScale) || 1);
  const normalizedModel = { ...model, meta: { ...model.meta, dateLabel: model.meta.date ? new Date(`${model.meta.date}T12:00:00`).toLocaleDateString('pt-BR') : 'DATA NÃO INFORMADA' } };
  const ctx = canvas.getContext('2d');
  const regionsText = noticeRegions(normalizedModel) || 'NÃO INFORMADAS';
  const baseRegionsWidth = table.width - NOTICE_LOGO_WIDTH - NOTICE_REGION_LABEL_WIDTH - NOTICE_REGION_RIGHT_PADDING;
  ctx.font = `${NOTICE_REGION_MIN_FONT_SIZE}px Arial`;
  const requiredRegionsWidth = ctx.measureText(regionsText).width;
  const logicalWidth = table.width + Math.max(0, Math.ceil(requiredRegionsWidth - baseRegionsWidth));
  canvas.width = Math.round(logicalWidth * outputScale); canvas.height = Math.round(table.height * outputScale);
  canvas.style.width = logicalWidth > table.width ? `${logicalWidth}px` : '';
  ctx.setTransform(outputScale, 0, 0, outputScale, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  drawNoticeFooter(ctx, normalizedModel, { x: 0, y: 0, width: logicalWidth, height: table.height }, config.report.colors, table.warningIcon);
  // Borda preta só no contorno externo da tabela: metade da espessura fica dentro do quadro.
  const border = table.border; ctx.save(); ctx.strokeStyle = border.color; ctx.lineWidth = border.width; ctx.strokeRect(border.width / 2, border.width / 2, logicalWidth - border.width, table.height - border.width); ctx.restore();
}

export function drawReport(canvas, model, config, options = {}) {
  const logicalWidth = config.report.canvasWidth; const logicalHeight = config.report.canvasHeight; const requestedOutputScale = options.outputScale ?? config.report.outputScale; const outputScale = Math.max(1, Number(requestedOutputScale) || 1); const width = logicalWidth; const height = logicalHeight; canvas.width = Math.round(width * outputScale); canvas.height = Math.round(height * outputScale);
  const ctx = canvas.getContext('2d'); ctx.setTransform(outputScale, 0, 0, outputScale, 0, 0); ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high'; const colors = config.report.colors; const map = config.report.map; const panel = config.report.panel; const stringFillOpacity = normalizeOpacity(config.report.stringFillOpacity); const stringEntities = flattenStringEntities(model.strings || []);
  const geometryBounds = mergeBounds([boundsOf(stringEntities), ...model.areas.map((area) => boundsOf(area.entities || []))]);
  const contourBounds = boundsOfContours(model.radiusContours || []);
  const operationalBounds = mergeBounds([geometryBounds, contourBounds]);
  const baseImages = model.baseImages?.length ? model.baseImages : model.baseImage ? [model.baseImage] : [];
  const imageBounds = mergeBounds(baseImages.map((image) => image?.bounds));
  const satelliteBounds = baseImages.find((image) => image.name === 'Esri World Imagery')?.bounds;
  const rawBounds = mergeBounds([operationalBounds, satelliteBounds || imageBounds]);
  const bounds = model.boundsMode === 'manual' ? model.manualBounds : fitBoundsToAspect(satelliteBounds ? rawBounds : paddedBounds(rawBounds), map.width / map.height);
  const extentSource = model.boundsMode === 'manual' ? 'manual' : operationalBounds ? (imageBounds ? 'georreferenciado' : 'geometria-e-raios') : 'imagem';
  const transform = makeTransform(bounds, map);
  ctx.fillStyle = colors.paper; ctx.fillRect(0, 0, width, height); ctx.strokeStyle = colors.rule; ctx.lineWidth = 2; ctx.strokeRect(16, 16, width - 32, height - 32);
  ctx.save(); ctx.beginPath(); ctx.rect(map.x, map.y, map.width, map.height); ctx.clip(); ctx.fillStyle = '#dde6e4'; ctx.fillRect(map.x, map.y, map.width, map.height);
  const georeferencedImages = baseImages.filter((image) => image?.bounds);
  const satelliteImage = georeferencedImages.find((image) => image.name === 'Esri World Imagery');
  if (satelliteImage?.image) drawCoverImage(ctx, satelliteImage.image, map);
  else if (!georeferencedImages.length) drawCoverImage(ctx, baseImages[0]?.image || baseImages[0], map);
  georeferencedImages.filter((image) => image !== satelliteImage).forEach((image) => drawGeoImage(ctx, image, transform));
  ctx.restore();
  if (transform) {
    ctx.save(); ctx.beginPath(); ctx.rect(map.x, map.y, map.width, map.height); ctx.clip();
    const areaEntities = model.areas.flatMap((area) => area.entities || []);
    // Hachura os contornos das estruturas, incluindo o sólido da PDE Sul.
    const hatchEntities = model.areas.filter((area) => ['estruturas-proximas', 'pde-sul'].includes(area.catalogId)).flatMap((area) => area.entities || []);
    model.areas.forEach((area) => { area.status = areaIntersectsContours(area.entities || [], model.radiusContours) ? 'evacuar' : 'liberado'; });
    hatchEntities.forEach((entity) => {
      const basePieces = differenceEntityWithContours(entity, model.radiusContours);
      if (basePieces.length) basePieces.forEach((polygon) => drawHatchedPolygon(ctx, polygon, transform, colors.blueHatch, colors.blueSoft, null));
      else if (!entity.closed) drawHatchedEntity(ctx, entity, transform, colors.blueHatch, colors.blueSoft, colors.blue);
      if (entity.closed) drawEntity(ctx, entity, transform, colors.blue);
    });
    // Pinta somente a parcela geométrica atingida pelo raio. O restante da
    // área permanece azul, mas qualquer interseção, mesmo mínima, fica visível.
    hatchEntities.forEach((entity) => intersectEntityWithContours(entity, model.radiusContours).forEach((polygon) => drawHatchedPolygon(ctx, polygon, transform, colors.redHatch, colors.redSoft, colors.red)));
    const structurePoints = (model.structures || []).map((structure) => { const points = (structure.positions || []).map((position) => projectStructurePoint({ ...structure, worldX: position.x, worldY: position.y }, bounds, model.structurePageMap, transform, map)); const point = points[0] || projectStructurePoint(structure, bounds, model.structurePageMap, transform, map); return { ...structure, point, points: points.length ? points : [point] }; });
    structurePoints.forEach((structure) => { const polygonEntities = areaEntities.filter((entity) => entity.structureId === structure.id); const polygonInRadius = polygonEntities.length ? areaIntersectsContours(polygonEntities, model.radiusContours) : false; const pointInRadius = pointIntersectsContours(structure.point, model.radiusContours, model.structureBoundaryTolerance || 0); const automaticStatus = polygonEntities.length ? (polygonInRadius ? 'evacuar' : 'liberado') : (pointInRadius ? 'evacuar' : 'liberado'); structure.status = structure.statusOverride || automaticStatus; const target = model.structures.find((candidate) => candidate.id === structure.id); if (target) { target.status = structure.status; target.point = structure.point; target.points = structure.points; target.polygonEntities = polygonEntities; } });
    drawContours(ctx, model.radiusContours, transform, colors, model.radii, config.report.radiusStroke);
    // Primeiro aplica o preenchimento transparente de todas as strings; em uma
    // segunda passagem, redesenha todas as bordas para que nenhuma interseção
    // entre poligonais reduza a nitidez do contorno operacional.
    // Sobreposição entre arquivos diferentes: a classificação preenche só a parte fora da produção; a
    // interseção fica com o preenchimento vermelho da produção, desenhado por cima. O contorno vem por cima.
    const blastItems = sortedStrings(model.strings || []).reverse(); const overlapping = overlappingWithProduction(blastItems, colors);
    blastItems.forEach((item) => {
      const outside = overlapping.has(item) ? outsideProductionPieces(item, blastItems, colors) : null;
      (item.entities || []).forEach((entity) => {
        if (outside?.has(entity)) fillPolygonPieces(ctx, outside.get(entity), transform, stringColor(item, colors), stringFillOpacity);
        else drawStringEntity(ctx, entity, transform, stringColor(item, colors), stringFillOpacity);
      });
    });
    const outlineOrder = [...blastItems].sort((left, right) => Number(overlapping.has(left)) - Number(overlapping.has(right)));
    outlineOrder.forEach((item) => (item.entities || []).forEach((entity) => drawStringOutline(ctx, entity, transform, stringColor(item, colors))));
    productionOverTopItems(blastItems, colors).forEach((item) => (item.entities || []).forEach((entity) => { drawStringEntity(ctx, entity, transform, stringColor(item, colors), stringFillOpacity); drawStringOutline(ctx, entity, transform, stringColor(item, colors)); }));
    // O buffer já representa a extensão completa da poligonal. Não desenhar
    // círculos adicionais nas extremidades evita a aparência de raios sobrepostos.
    (model.firingPoints || []).forEach((point) => drawPointMarker(ctx, point, transform, model.firingIcon, colors, 'firing', model.pointIconSizes));
    (model.blockingPoints || []).forEach((point) => drawBlockingMarker(ctx, point, transform, config.report.blockingIcon, model.pointIconSizes));
    (model.cardPoints || []).forEach((point) => drawPointMarker(ctx, point, transform, model.cardIcon, colors, 'card', model.pointIconSizes));
    (model.cardPoints || []).forEach((point) => drawCardArrow(ctx, point, transform, model.pointIconSizes, config.report.cardArrow, colors));
    (model.interdictedPoints || []).forEach((point) => drawPointMarker(ctx, point, transform, model.interdictedIcon, colors, 'interdicted', model.pointIconSizes));
    drawStringDraft(ctx, model.stringDrawing, transform, colors);
    // Os números das áreas são a camada de identificação mais importante:
    // desenhe-os por último para permanecerem legíveis sobre strings,
    // contornos, hachuras, pontos operacionais e o rascunho de uma string.
    const rompad = rompadLayout(model.rompad, structurePoints, areaEntities, transform, model.areaNumberSize);
    structurePoints.forEach((structure) => structure.points.forEach((point, index) => {
      const moved = rompad && index === 0 && String(structure.id).replace('structure-', '') === model.rompad.structureId;
      drawStructurePositionLabel(ctx, structure, point, transform, model.areaNumberSize, moved ? { x: rompad.labelX, y: rompad.labelY } : null);
    }));
    drawRompadIcon(ctx, rompad);
    ctx.restore();
  }
  drawNorth(ctx, map, config.report.northArrow); drawScale(ctx, map, transform, bounds, config.report.scaleBar); const legend = transform ? drawLegend(ctx, { ...model, areas: model.areas, statusAreas: model.structures?.length ? model.structures : model.areas, legendSettings: config.report.legend, blockingIconStyle: config.report.blockingIcon, firingPointLegendLabels: firingPointLegendLabels(model, config.report.legend, transform) }, map, colors, transform, stringFillOpacity) : null; drawPanel(ctx, { ...model, meta: { ...model.meta, dateLabel: model.meta.date ? new Date(`${model.meta.date}T12:00:00`).toLocaleDateString('pt-BR') : 'DATA NÃO INFORMADA' } }, panel, colors);
  ctx.fillStyle = colors.ink; ctx.font = '14px Arial'; ctx.textAlign = 'left'; const footerConfig = config.report.footer; const footerLocation = model.meta.location ? `${footerConfig.locationLabel} ${model.meta.location}` : `${footerConfig.locationLabel} ${footerConfig.missingLocationText}`; ctx.fillText(footerLocation, map.x + 8, height - 34); ctx.textAlign = 'right'; ctx.fillText(model.meta.observation || 'Valide os dados operacionais antes da emissão', width - 24, height - 34);
  return { bounds, map: { x: map.x * outputScale, y: map.y * outputScale, width: map.width * outputScale, height: map.height * outputScale }, transform, extentSource, legend, endpointCount: getStringEndpoints(stringEntities).length, areaStatuses: model.areas.map((area) => ({ id: area.id, status: area.status })) };
}
