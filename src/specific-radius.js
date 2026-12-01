// Raio específico por string de desmonte (v1.20.37). Módulo puro, sem DOM.
// Cada string pode ter raio próprio para pessoas e máquinas. Uma string com raio
// específico sai do cálculo do raio geral e recebe apenas os seus círculos, para
// que nenhuma geometria gere dois raios. Cada raio específico tem uma cor própria,
// começando pelo primeiro item da paleta (laranja) e depois sorteada entre as livres.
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

// Valida a paleta de raios específicos do config.json: cores hexadecimais distintas entre si e
// da cor do raio geral, com ΔE CIE76 mínimo, para que cada círculo se distinga dos demais.
export function validateSpecificRadiusConfig(config, reservedColors = []) {
  if (!config || typeof config !== 'object') throw new Error('report.specificRadiusColors ausente no config.json.');
  const { palette, minimumDeltaE } = config;
  if (!Array.isArray(palette) || palette.length < 2) throw new Error('specificRadiusColors.palette precisa ter ao menos duas cores.');
  if (!Number.isFinite(minimumDeltaE) || minimumDeltaE <= 0) throw new Error('specificRadiusColors.minimumDeltaE precisa ser um número positivo.');
  palette.forEach((color) => { if (!isHexColor(color)) throw new Error(`specificRadiusColors.palette contém cor inválida: ${color}`); });
  palette.forEach((color, index) => {
    palette.slice(index + 1).forEach((other) => {
      if (colorDistance(color, other) < minimumDeltaE) throw new Error(`Cores da paleta de raios específicos parecidas demais: ${color} e ${other}.`);
    });
    reservedColors.forEach((reserved) => {
      if (colorDistance(color, reserved) < minimumDeltaE) throw new Error(`A cor ${color} da paleta de raios específicos se confunde com o raio geral ${reserved}.`);
    });
  });
}

// Sorteia cores para os raios específicos com valor informado. Mantém a cor já atribuída quando ela
// ainda está livre, dá o laranja (primeiro item da paleta) ao primeiro raio específico e sorteia o restante
// entre as cores livres. Retorna quantos raios receberam cor repetida por falta de cores livres.
export function assignSpecificRadiusColors(items, { palette, reservedColors = [], random = Math.random } = {}) {
  if (!Array.isArray(palette) || !palette.length) throw new Error('A paleta de raios específicos está vazia.');
  const entries = [];
  items.forEach((item) => {
    const radius = normalizeStringRadius(item.radius);
    item.radius = { ...radius, colors: { ...radius.colors } };
    if (!radius.specific) return;
    SPECIFIC_RADIUS_KINDS.forEach((kind) => { if (radius[kind]) entries.push({ colors: item.radius.colors, kind }); });
  });
  const claimed = new Set(reservedColors.map((color) => color.toLowerCase()));
  const pending = [];
  entries.forEach((entry) => {
    const current = entry.colors[entry.kind];
    if (current && !claimed.has(current.toLowerCase())) claimed.add(current.toLowerCase());
    else pending.push(entry);
  });
  let reused = 0;
  pending.forEach((entry) => {
    const free = palette.filter((color) => !claimed.has(color.toLowerCase()));
    const reservedCount = reservedColors.length;
    const specificClaimed = claimed.size - reservedCount;
    let color;
    if (free.length) {
      const orange = palette[0];
      color = specificClaimed === 0 && free.includes(orange) ? orange : free[Math.min(free.length - 1, Math.floor(random() * free.length))];
    } else {
      reused += 1;
      color = palette[Math.min(palette.length - 1, Math.floor(random() * palette.length))];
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

// Chave estável para detectar mudanças no raio ou na cor de uma string no cache de contornos.
export function specificRadiusKey(item) {
  const radius = normalizeStringRadius(item.radius);
  return `${radius.specific ? 1 : 0}:${radius.people ?? ''}:${radius.machine ?? ''}:${radius.colors.people ?? ''}:${radius.colors.machine ?? ''}`;
}
