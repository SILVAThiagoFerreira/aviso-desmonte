// Pontos interditados e Nº do dia de desmonte: regras puras (sem DOM) para validar a configuração, a resposta da
// planilha e o payload de gravação. A planilha é a fonte da verdade: o app lê ao abrir e grava após cada alteração.
// Qualquer registro inválido gera erro com a linha ou o campo, nunca é ignorado nem trocado por valor padrão.

export const INTERDITADOS_SHEET_HEADERS = ['id', 'nome', 'x', 'y', 'atualizado_em'];
export const DIA_DESMONTE_REPUBLISH_MESSAGE = 'a planilha não devolveu o Nº do dia: republique backend/Interditados.gs no Apps Script (Gerenciar implantações > editar > Nova versão).';
const NAME_MAX_FALLBACK = 70;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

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

// Bloco interditados.diaDesmonte: intervalo do Nº, atraso da gravação e rótulos do indicador. Falha alta na inicialização.
export function validateDiaDesmonteConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('interditados.diaDesmonte precisa estar configurado no config.json.');
  if (!Number.isInteger(config.min) || config.min < 1) throw new Error('interditados.diaDesmonte.min precisa ser um inteiro maior que zero.');
  if (!Number.isInteger(config.max) || config.max < config.min) throw new Error('interditados.diaDesmonte.max precisa ser um inteiro igual ou maior que min.');
  if (!Number.isInteger(config.debounceMs) || config.debounceMs < 0 || config.debounceMs > 5000) throw new Error('interditados.diaDesmonte.debounceMs precisa ser um inteiro entre 0 e 5000.');
  ['separator', 'lastLabel', 'emptyLabel', 'loadingLabel', 'savingLabel', 'readErrorLabel', 'errorLabel'].forEach((key) => {
    if (typeof config[key] !== 'string' || !config[key].trim()) throw new Error(`interditados.diaDesmonte.${key} precisa ser um texto não vazio.`);
  });
  if (typeof config.invalidLabel !== 'string' || !config.invalidLabel.includes('{min}') || !config.invalidLabel.includes('{max}')) throw new Error('interditados.diaDesmonte.invalidLabel precisa conter {min} e {max}.');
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

export function isIsoDate(value) {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function isValidDiaNumber(value, config) {
  return Number.isSafeInteger(value) && value >= config.min && value <= config.max;
}

function invalidDiaNumberMessage(config) {
  return config.invalidLabel.replace('{min}', String(config.min)).replace('{max}', String(config.max));
}

// Campo Nº do dia: vazio não grava nada (devolve null); texto que não é inteiro no intervalo é recusado com a mensagem do config.
export function parseDiaDesmonteNumber(raw, config) {
  const text = String(raw ?? '').trim();
  if (text === '') return null;
  const numero = /^\d+$/.test(text) ? Number(text) : NaN;
  if (!isValidDiaNumber(numero, config)) throw new Error(invalidDiaNumberMessage(config));
  return numero;
}

// Corpo da gravação do Nº do dia: número validado e data do aviso (AAAA-MM-DD) ou null. Nada inválido sai daqui.
export function buildDiaDesmonteSaveBody({ numero, data }, config) {
  if (!isValidDiaNumber(numero, config)) throw new Error(invalidDiaNumberMessage(config));
  const iso = data ? String(data) : null;
  if (iso !== null && !isIsoDate(iso)) throw new Error('Data do aviso inválida (use AAAA-MM-DD). Nada foi gravado.');
  return { action: 'saveDiaDesmonte', diaDesmonte: { numero, data: iso } };
}

// Campo diaDesmonte da resposta da planilha. undefined = backend sem o campo (precisa republicar); null = nada gravado ainda.
export function parseDiaDesmontePayload(raw, config) {
  if (raw === undefined) throw new Error(DIA_DESMONTE_REPUBLISH_MESSAGE);
  if (raw === null) return null;
  const numeroText = typeof raw?.numero === 'string' ? raw.numero.trim() : raw?.numero;
  const numero = typeof numeroText === 'number' ? numeroText : (/^\d+$/.test(String(numeroText ?? '')) ? Number(numeroText) : NaN);
  if (!isValidDiaNumber(numero, config)) throw new Error(`CONTROLE da planilha: numero_dia precisa ser um inteiro entre ${config.min} e ${config.max}.`);
  const data = raw.data === undefined || raw.data === null || raw.data === '' ? null : raw.data;
  if (data !== null && !isIsoDate(data)) throw new Error('CONTROLE da planilha: data_aviso precisa estar em AAAA-MM-DD.');
  return { numero, data };
}

export function formatDiaDesmonteDate(iso) {
  if (!isIsoDate(iso)) return '';
  const [year, month, day] = iso.split('-');
  return `${day}/${month}/${year}`;
}

// Texto do último Nº gravado, como "58 · 04/08/2026" (sem data quando a planilha não tem data).
export function formatDiaDesmonteSummary(saved, config) {
  if (!saved) return null;
  const date = formatDiaDesmonteDate(saved.data);
  return date ? `${saved.numero}${config.separator}${date}` : String(saved.numero);
}

// Regra de abertura: o campo Nº só recebe o valor da planilha quando está vazio. Campo já preenchido não é sobrescrito.
export function resolveDiaDesmonteFill(fieldValue, saved) {
  if (!saved || String(fieldValue ?? '').trim() !== '') return null;
  return String(saved.numero);
}

export function isSameDiaDesmonte(left, right) {
  return Boolean(left && right) && left.numero === right.numero && (left.data ?? null) === (right.data ?? null);
}

export function interditadoLabel(title, number) {
  return `${title} ${number}`;
}

// Identificador estável por ponto: a planilha guarda o id para reconhecer o mesmo registro.
export function newInterditadoId(random = Math.random, now = Date.now()) {
  return `int-${now.toString(36)}-${Math.floor(random() * 0x100000000).toString(36)}`;
}

// Identificador de cada gravação enviada: a planilha devolve o mesmo valor em lastSaveId para confirmar.
export function newSaveId(random = Math.random, now = Date.now()) {
  return `gravacao-${now.toString(36)}-${Math.floor(random() * 0x100000000).toString(36)}`;
}
