// Raio específico por string de desmonte (v1.20.37). Módulo puro, sem DOM.
// Cada string pode ter raio próprio para pessoas e máquinas. Uma string com raio
// específico sai do cálculo do raio geral e recebe apenas os seus círculos, para
// que nenhuma geometria gere dois raios. Cada raio específico usa um tom da cor do
// seu tipo geral (ciano para pessoas, verde para máquinas e equipamentos), sorteado
// entre os tons livres do config.json.
import { buildRadiusContours, flattenStringEntities } from './geometry.js';
import { hexToRgb, isHexColor, rgbToLab } from './points.js';

export const SPECIFIC_RADIUS_KINDS = ['people', 'machine'];

const kindLabel = (kind) => (kind === 'people' ? 'pessoas' : 'máquinas');

export function defaultStringRadius() {
  return { specific: false, people: null, machine: null, colors: { people: null, machine: null } };
}

// Zero significa "sem raio deste tipo", como o campo vazio; negativo, NaN ou texto é erro.
function validateRadiusValue(value, kind) {
  if (value === null || value === 0) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    throw new Error(`Raio específico de ${kindLabel(kind)} inválido: use um número positivo em metros ou deixe vazio.`);
  }
  return value;
}

function validateRadiusColor(value, kind) {
  if (value === null) return null;
  if (!isHexColor(value)) throw new Error(`Cor do raio específico de ${kindLabel(kind)} inválida: ${value}`);
  return value;
}

// Valida o campo `radius` de uma string. Ausente (projetos anteriores à v1.20.37) vale o padrão: raio geral.
export function normalizeStringRadius(value) {
  if (value === undefined) return defaultStringRadius();
  if (!value || typeof value !== 'object' || typeof value.specific !== 'boolean') {
    throw new Error('Configuração de raio específico da poligonal inválida.');
  }
  const colors = value.colors ?? {};
  if (typeof colors !== 'object') throw new Error('Cores do raio específico da poligonal inválidas.');
  return {
    specific: value.specific,
    people: validateRadiusValue(value.people ?? null, 'people'),
    machine: validateRadiusValue(value.machine ?? null, 'machine'),
    colors: {
      people: validateRadiusColor(colors.people ?? null, 'people'),
      machine: validateRadiusColor(colors.machine ?? null, 'machine'),
    },
  };
}

// Converte o texto de um campo de raio. Vazio ou zero significa "sem raio deste tipo"; negativo ou não numérico é erro.
export function parseSpecificRadius(text, kind) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Raio específico de ${kindLabel(kind)} inválido: use um número positivo em metros ou deixe vazio.`);
  }
  return value === 0 ? null : value;
}

function colorDistance(first, second) {
  const a = rgbToLab(hexToRgb(first));
  const b = rgbToLab(hexToRgb(second));
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

// Valida os tons dos raios específicos do config.json. Cada tipo tem sua lista de tons; todos
// precisam ser hexadecimais, distintos entre si (ΔE CIE76 mínimo) e distintos das cores dos raios gerais,
// para que cada círculo se distinga dos demais e do raio geral.
export function validateSpecificRadiusConfig(config, general = {}) {
  if (!config || typeof config !== 'object') throw new Error('report.specificRadiusColors ausente no config.json.');
  const { minimumDeltaE } = config;
  if (!Number.isFinite(minimumDeltaE) || minimumDeltaE <= 0) throw new Error('specificRadiusColors.minimumDeltaE precisa ser um número positivo.');
  SPECIFIC_RADIUS_KINDS.forEach((kind) => {
    if (!Array.isArray(config[kind]) || !config[kind].length) throw new Error(`specificRadiusColors.${kind} precisa ter ao menos um tom.`);
    if (!isHexColor(general[kind])) throw new Error(`Cor do raio geral de ${kindLabel(kind)} ausente para validar os tons.`);
  });
  const tones = SPECIFIC_RADIUS_KINDS.flatMap((kind) => config[kind].map((color) => ({ color, kind })));
  tones.forEach(({ color }) => { if (!isHexColor(color)) throw new Error(`specificRadiusColors contém cor inválida: ${color}`); });
  tones.forEach((tone, index) => {
    tones.slice(index + 1).forEach((other) => {
      if (colorDistance(tone.color, other.color) < minimumDeltaE) throw new Error(`Tons de raios específicos parecidos demais: ${tone.color} e ${other.color}.`);
    });
    SPECIFIC_RADIUS_KINDS.forEach((kind) => {
      if (colorDistance(tone.color, general[kind]) < minimumDeltaE) throw new Error(`O tom ${tone.color} se confunde com o raio geral de ${kindLabel(kind)} (${general[kind]}).`);
    });
  });
}

// Sorteia um tom para cada raio específico com valor informado, dentro da lista do seu tipo.
// Mantém o tom já atribuído quando ele ainda pertence à lista e não está em uso por outro raio.
// Sem tom livre, repete um e o conta em `reused`, para que a interface avise o usuário.
export function assignSpecificRadiusColors(items, { tones, random = Math.random } = {}) {
  SPECIFIC_RADIUS_KINDS.forEach((kind) => { if (!Array.isArray(tones?.[kind]) || !tones[kind].length) throw new Error(`Lista de tons de ${kindLabel(kind)} vazia.`); });
  const entries = [];
  items.forEach((item) => {
    const radius = normalizeStringRadius(item.radius);
    item.radius = { ...radius, colors: { ...radius.colors } };
    if (!radius.specific) return;
    SPECIFIC_RADIUS_KINDS.forEach((kind) => { if (radius[kind]) entries.push({ colors: item.radius.colors, kind }); });
  });
  const claimed = new Set();
  const pending = [];
  entries.forEach((entry) => {
    const current = entry.colors[entry.kind];
    const valid = current && tones[entry.kind].some((tone) => tone.toLowerCase() === current.toLowerCase());
    if (valid && !claimed.has(current.toLowerCase())) claimed.add(current.toLowerCase());
    else pending.push(entry);
  });
  let reused = 0;
  pending.forEach((entry) => {
    const list = tones[entry.kind];
    const free = list.filter((tone) => !claimed.has(tone.toLowerCase()));
    let color;
    if (free.length) {
      color = free[Math.min(free.length - 1, Math.floor(random() * free.length))];
    } else {
      reused += 1;
      color = list[Math.min(list.length - 1, Math.floor(random() * list.length))];
    }
    entry.colors[entry.kind] = color;
    claimed.add(color.toLowerCase());
  });
  return { reused };
}

// Separa as strings visíveis entre as que usam o raio geral e as que têm raio específico.
export function splitStringsByRadius(items = []) {
  const general = [];
  const specific = [];
  items.forEach((item) => (normalizeStringRadius(item.radius).specific ? specific : general).push(item));
  return { general, specific };
}

// Círculos próprios de cada string com raio específico: um contorno por tipo (pessoas, máquinas) com valor informado.
export function specificRadiusContours(items = []) {
  return items.flatMap((item) => {
    const radius = normalizeStringRadius(item.radius);
    return SPECIFIC_RADIUS_KINDS.flatMap((kind) => {
      const value = radius[kind];
      if (!value) return [];
      if (!radius.colors[kind]) throw new Error(`Raio específico de ${kindLabel(kind)} da poligonal ${item.label || item.name} sem cor atribuída.`);
      return buildRadiusContours(flattenStringEntities([item]), [value]).map((contour) => ({
        ...contour,
        kind,
        specific: true,
        color: radius.colors[kind],
        stringId: item.id,
        stringLabel: item.label || item.name,
      }));
    });
  });
}

// Como o raio aparece (v1.20.37). Há um único raio por tipo (pessoas e máquinas): o geral e os específicos do
// mesmo tipo formam uma envoltória, e só o contorno dessa envoltória aparece.
// - específico com o mesmo valor e a mesma posição do geral é o próprio geral: conta uma vez, na cor do geral;
// - nos demais casos, cada círculo do tipo perde o traço que cai dentro de qualquer outro círculo do mesmo
//   tipo (`mask`, recortado no desenho). Sobra só a extremidade de cada um: o trecho do geral segue sólido e o
//   trecho do específico que avança para fora segue tracejado, na cor geral do tipo.
// Um específico totalmente coberto por outros do tipo não aparece e sai da legenda.
// Tipos diferentes não se ocultam entre si. Os polígonos (`polygons`) não mudam, então a união dos contornos e
// a classificação de áreas e hachura continuam iguais.
export function resolveRadiusDisplay(generalContours = [], specificContours = [], generalRadii = {}) {
  const clip = globalThis.polygonClipping;
  if (!clip?.union || !clip?.difference) throw new Error('Biblioteca de recorte de polígonos indisponível para o raio específico.');
  const general = generalContours.map((contour) => ({ ...contour }));
  const displayed = [];
  // Dois contornos são o mesmo quando cada um cobre o outro por inteiro (mesma geometria, qualquer ordem dos vértices).
  const sameShape = (first, second) => !clip.difference(first.polygons, second.polygons).length && !clip.difference(second.polygons, first.polygons).length;
  SPECIFIC_RADIUS_KINDS.forEach((kind) => {
    const match = general.find((contour) => contour.kind === kind)
      || general.find((contour) => !contour.kind && Number(contour.radius) === Number(generalRadii[kind]));
    // O geral vem primeiro: se um específico for idêntico a ele, o geral é mantido e o específico não aparece.
    const entries = match ? [match] : [];
    specificContours.filter((contour) => contour.kind === kind).forEach((specific) => entries.push({ ...specific }));
    const unique = [];
    entries.forEach((entry) => { if (!unique.some((kept) => sameShape(kept, entry))) unique.push(entry); });
    unique.forEach((entry, index) => {
      const others = unique.filter((_, other) => other !== index).map((other) => other.polygons);
      if (others.length) entry.mask = clip.union(...others);
      const visible = others.length ? clip.difference(entry.polygons, entry.mask) : entry.polygons;
      if (entry.specific && visible.length) displayed.push(entry);
    });
  });
  return [...general, ...displayed];
}

// Chave estável para detectar mudanças no raio ou na cor de uma string no cache de contornos.
export function specificRadiusKey(item) {
  const radius = normalizeStringRadius(item.radius);
  return `${radius.specific ? 1 : 0}:${radius.people ?? ''}:${radius.machine ?? ''}:${radius.colors.people ?? ''}:${radius.colors.machine ?? ''}`;
}
