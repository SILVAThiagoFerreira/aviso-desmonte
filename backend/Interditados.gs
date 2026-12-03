// Planilha dos pontos interditados (Aviso de Desmonte).
//
// Publicação (uma vez):
//   1. Abra a planilha no Google Sheets (se o arquivo for .xlsx, use Arquivo > Salvar como Planilhas Google)
//      e copie o ID da URL: docs.google.com/spreadsheets/d/ID/edit
//   2. Extensões > Apps Script, apague o conteúdo e cole este arquivo.
//   3. Preencha INTERDITADOS_SHEET_ID e confira que INTERDITADOS_WRITE_TOKEN é igual a interditados.writeToken do config.json.
//   4. Implantar > Nova implantação > Tipo: Aplicativo da Web. Executar como: Eu. Quem tem acesso: Qualquer pessoa.
//   5. Copie a URL terminada em /exec para interditados.endpoint no config.json.
//
// A aba INTERDITADOS guarda uma linha por ponto: id, nome, x, y, atualizado_em.
// x e y são as coordenadas do projeto (EPSG:5534), as mesmas usadas no croqui.

const INTERDITADOS_SHEET_ID = 'COLE_AQUI_O_ID_DA_PLANILHA';
const INTERDITADOS_SHEET_NAME = 'INTERDITADOS';
const INTERDITADOS_WRITE_TOKEN = 'COLE_AQUI_O_MESMO_TOKEN_DO_CONFIG';
const INTERDITADOS_MAX_POINTS = 500;
const INTERDITADOS_NAME_MAX = 70;
const INTERDITADOS_HEADERS = ['id', 'nome', 'x', 'y', 'atualizado_em'];
const INTERDITADOS_LAST_SAVE_KEY = 'interditadosLastSaveId';
const INTERDITADOS_SAVED_AT_KEY = 'interditadosSavedAt';

function doGet(event) {
  try {
    const action = String(event?.parameter?.action || 'getInterditados');
    if (action !== 'getInterditados') throw new Error('Ação não reconhecida.');
    const sheet = interditadosSheet_();
    const properties = PropertiesService.getScriptProperties();
    return respond_({
      ok: true,
      points: readInterditados_(sheet),
      savedAt: properties.getProperty(INTERDITADOS_SAVED_AT_KEY) || null,
      lastSaveId: properties.getProperty(INTERDITADOS_LAST_SAVE_KEY) || null
    }, String(event?.parameter?.callback || ''));
  } catch (error) {
    return respond_({ ok: false, error: String(error.message || error) }, String(event?.parameter?.callback || ''));
  }
}

function doPost(event) {
  try {
    const body = parseBody_(event);
    if (body.action !== 'saveInterditados') throw new Error('Ação não reconhecida.');
    if (body.token !== INTERDITADOS_WRITE_TOKEN) throw new Error('Token de gravação inválido.');
    if (!Array.isArray(body.points)) throw new Error('Lista de interditados inválida.');
    if (body.points.length > INTERDITADOS_MAX_POINTS) throw new Error('A lista excede ' + INTERDITADOS_MAX_POINTS + ' interditados.');
    const saveId = String(body.saveId || '').trim().slice(0, 64);
    if (!saveId) throw new Error('Identificador da gravação ausente.');
    const points = body.points.map(normalizePoint_);
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const savedAt = new Date().toISOString();
      writeInterditados_(interditadosSheet_(), points, savedAt);
      const properties = PropertiesService.getScriptProperties();
      properties.setProperty(INTERDITADOS_LAST_SAVE_KEY, saveId);
      properties.setProperty(INTERDITADOS_SAVED_AT_KEY, savedAt);
      return respond_({ ok: true, count: points.length, savedAt, saveId });
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return respond_({ ok: false, error: String(error.message || error) });
  }
}

function interditadosSheet_() {
  if (!INTERDITADOS_SHEET_ID || INTERDITADOS_SHEET_ID.startsWith('COLE_AQUI')) throw new Error('INTERDITADOS_SHEET_ID não foi configurado em backend/Interditados.gs.');
  const spreadsheet = SpreadsheetApp.openById(INTERDITADOS_SHEET_ID);
  const sheet = spreadsheet.getSheetByName(INTERDITADOS_SHEET_NAME) || spreadsheet.insertSheet(INTERDITADOS_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, INTERDITADOS_HEADERS.length).setValues([INTERDITADOS_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

// Lê as linhas preenchidas. Uma linha incompleta ou inválida interrompe a leitura
// com o número da linha, em vez de descartar o ponto em silêncio.
function readInterditados_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return [];
  const values = sheet.getRange(2, 1, lastRow - 1, INTERDITADOS_HEADERS.length).getValues();
  const points = [];
  values.forEach((row, index) => {
    if (row.every((cell) => String(cell).trim() === '')) return;
    const line = index + 2;
    const id = String(row[0]).trim();
    const label = String(row[1]).trim();
    const x = Number(row[2]);
    const y = Number(row[3]);
    if (!id) throw new Error('Linha ' + line + ': id ausente.');
    if (!label) throw new Error('Linha ' + line + ': nome ausente.');
    if (!Number.isFinite(x) || String(row[2]).trim() === '' || !Number.isFinite(y) || String(row[3]).trim() === '') throw new Error('Linha ' + line + ': x e y precisam ser números.');
    points.push({ id, label, x, y });
  });
  return points;
}

function writeInterditados_(sheet, points, savedAt) {
  const rows = points.map((point) => [point.id, point.label, point.x, point.y, savedAt]);
  sheet.getRange(2, 1, Math.max(sheet.getMaxRows() - 1, 1), INTERDITADOS_HEADERS.length).clearContent();
  if (rows.length) sheet.getRange(2, 1, rows.length, INTERDITADOS_HEADERS.length).setValues(rows);
}

function normalizePoint_(point) {
  const id = String(point?.id || '').trim().slice(0, 64);
  const label = String(point?.label || '').trim().slice(0, INTERDITADOS_NAME_MAX);
  const x = Number(point?.x);
  const y = Number(point?.y);
  if (!id) throw new Error('Interditado sem identificador.');
  if (!label) throw new Error('Interditado ' + id + ' sem nome.');
  if (!Number.isFinite(x) || !Number.isFinite(y)) throw new Error('Interditado ' + id + ' sem posição válida.');
  return { id, label, x, y };
}

function parseBody_(event) {
  const raw = event?.parameter?.payload || event?.postData?.contents || '{}';
  return JSON.parse(raw);
}

function respond_(payload, callback) {
  const safeJson = JSON.stringify(payload);
  if (/^[A-Za-z_$][A-Za-z0-9_$.]*$/.test(callback || '')) {
    return ContentService.createTextOutput(callback + '(' + safeJson + ')')
      .setMimeType(ContentService.MimeType.JAVASCRIPT);
  }
  return ContentService.createTextOutput(safeJson).setMimeType(ContentService.MimeType.JSON);
}
