// Raio específico por string de desmonte (v1.20.37). Módulo puro, sem DOM.
// Cada string pode ter raio próprio para pessoas e máquinas. Uma string com raio
// específico sai do cálculo do raio geral e recebe apenas os seus círculos, para
// que nenhuma geometria gere dois raios.
import { buildRadiusContours, flattenStringEntities } from './geometry.js';

export const SPECIFIC_RADIUS_KINDS = ['people', 'machine'];

export function defaultStringRadius() {
  return { specific: false, people: null, machine: null };
}

function validateRadiusValue(value, kind) {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(`Raio específico de ${kind === 'people' ? 'pessoas' : 'máquinas'} inválido: use um número positivo em metros ou deixe vazio.`);
  }
  return value;
}

// Valida o campo `radius` de uma string. Ausente (projetos anteriores à v1.20.37) vale o padrão: raio geral.
export function normalizeStringRadius(value) {
  if (value === undefined) return defaultStringRadius();
  if (!value || typeof value !== 'object' || typeof value.specific !== 'boolean') {
    throw new Error('Configuração de raio específico da poligonal inválida.');
  }
  return {
    specific: value.specific,
    people: validateRadiusValue(value.people ?? null, 'people'),
    machine: validateRadiusValue(value.machine ?? null, 'machine'),
  };
}

// Converte o texto de um campo de raio. Vazio ou zero significa "sem raio deste tipo"; negativo ou não numérico é erro.
export function parseSpecificRadius(text, kind) {
  const trimmed = String(text ?? '').trim();
  if (trimmed === '') return null;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) {
    throw new Error(`Raio específico de ${kind === 'people' ? 'pessoas' : 'máquinas'} inválido: use um número positivo em metros ou deixe vazio.`);
  }
  return value === 0 ? null : value;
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
      return buildRadiusContours(flattenStringEntities([item]), [value]).map((contour) => ({
        ...contour,
        kind,
        specific: true,
        stringId: item.id,
        stringLabel: item.label || item.name,
      }));
    });
  });
}

// Chave estável para detectar mudanças no raio de uma string no cache de contornos.
export function specificRadiusKey(item) {
  const radius = normalizeStringRadius(item.radius);
  return `${radius.specific ? 1 : 0}:${radius.people ?? ''}:${radius.machine ?? ''}`;
}
