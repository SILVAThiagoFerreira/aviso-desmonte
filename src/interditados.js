// Pontos interditados: regras puras (sem DOM) para validar a configuração, a
// resposta da planilha e o payload de gravação. A planilha é a fonte da verdade:
// o app lê os pontos ao abrir e regrava a lista inteira a cada inserção, remoção
// ou movimento. Qualquer registro inválido gera erro com a linha, nunca é ignorado.

export const INTERDITADOS_SHEET_HEADERS = ['id', 'nome', 'x', 'y', 'atualizado_em'];
const NAME_MAX_FALLBACK = 70;

export function validateInterditadosConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('interditados precisa estar configurado no config.json.');
  if (typeof config.enabled !== 'boolean') throw new Error('interditados.enabled precisa ser true ou false.');
  if (typeof config.endpoint !== 'string') throw new Error('interditados.endpoint precisa ser um texto (vazio enquanto a planilha não estiver publicada).');
  if (config.endpoint && !/^https:\/\//.test(config.endpoint)) throw new Error('interditados.endpoint precisa começar com https://.');
  if (typeof config.writeToken !== 'string') throw new Error('interditados.writeToken precisa ser um texto.');
  if (!Number.isFinite(config.timeoutMs) || config.timeoutMs <= 0) throw new Error('interditados.timeoutMs precisa ser um número maior que zero.');
  if (typeof config.icon !== 'string' || !config.icon.trim()) throw new Error('interditados.icon precisa informar o caminho do ícone.');
  if (!Number.isInteger(config.maxPoints) || config.maxPoints < 1) throw new Error('interditados.maxPoints precisa ser um inteiro maior que zero.');
  return config;
}

// Mensagem para quando o app ainda não sabe gravar na planilha. Não impede o uso
// do restante do aplicativo; o motivo aparece na faixa de status dos interditados.
export function interditadosSetupProblem(config) {
  if (!config?.enabled) return 'Interditados desativados em config.json.';
  if (!config.endpoint) return 'Planilha dos interditados não configurada: publique backend/Interditados.gs e informe interditados.endpoint no config.json.';
  return null;
}

// Interpreta a resposta da planilha (getInterditados). Qualquer campo inválido
// interrompe a leitura e informa a linha, para o usuário corrigir a planilha.
export function parseInterditadosPayload(payload, { maxLabelLength = NAME_MAX_FALLBACK, maxPoints = Infinity } = {}) {
  if (!payload?.ok) throw new Error(payload?.error || 'Resposta inválida da planilha dos interditados.');
  if (!Array.isArray(payload.points)) throw new Error('A planilha dos interditados não devolveu a lista de pontos.');
  if (payload.points.length > maxPoints) throw new Error(`A planilha tem mais de ${maxPoints} interditados.`);
  const seen = new Set();
  const points = payload.points.map((item, index) => {
    const row = index + 2;
    const id = typeof item?.id === 'string' ? item.id.trim() : '';
    const label = typeof item?.label === 'string' ? item.label.trim() : '';
    if (!id) throw new Error(`Linha ${row} da planilha: id ausente.`);
    if (seen.has(id)) throw new Error(`Linha ${row} da planilha: id repetido (${id}).`);
    seen.add(id);
    if (!label) throw new Error(`Linha ${row} da planilha: nome ausente.`);
    if (label.length > maxLabelLength) throw new Error(`Linha ${row} da planilha: nome com mais de ${maxLabelLength} caracteres.`);
    if (!Number.isFinite(item.x) || !Number.isFinite(item.y)) throw new Error(`Linha ${row} da planilha: x e y precisam ser números.`);
    return { id, label, x: item.x, y: item.y };
  });
  return { points, savedAt: payload.savedAt || null, lastSaveId: payload.lastSaveId || null };
}

// Lista enviada à planilha: só os campos gravados, validados antes do envio.
export function serializeInterditadosPoints(points, { maxLabelLength = NAME_MAX_FALLBACK, maxPoints = Infinity } = {}) {
  if (points.length > maxPoints) throw new Error(`Não é possível gravar mais de ${maxPoints} interditados na planilha.`);
  return points.map((point, index) => {
    const label = String(point.label || '').trim();
    if (!point.id) throw new Error(`Interditado ${index + 1} sem identificador.`);
    if (!label) throw new Error(`Interditado ${index + 1} sem nome.`);
    if (label.length > maxLabelLength) throw new Error(`Interditado ${index + 1}: nome com mais de ${maxLabelLength} caracteres.`);
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error(`Interditado ${index + 1} sem posição válida.`);
    return { id: String(point.id), label, x: point.x, y: point.y };
  });
}

export function interditadoLabel(title, number) {
  return `${title} ${number}`;
}

// Identificador estável por ponto: a planilha guarda o id para reconhecer o mesmo registro.
export function newInterditadoId(random = Math.random, now = Date.now()) {
  return `int-${now.toString(36)}-${Math.floor(random() * 0x100000000).toString(36)}`;
}
