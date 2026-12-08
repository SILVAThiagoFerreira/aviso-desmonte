// Planilha dos pontos interditados e do Nº do dia de desmonte (Aviso de Desmonte).
//
// Publicação (uma vez):
//   1. Abra a planilha no Google Sheets (se o arquivo for .xlsx, use Arquivo > Salvar como Planilhas Google)
//      e copie o ID da URL: docs.google.com/spreadsheets/d/ID/edit
//   2. Extensões > Apps Script, apague o conteúdo e cole este arquivo.
//   3. Preencha INTERDITADOS_SHEET_ID e confira que INTERDITADOS_WRITE_TOKEN é igual a interditados.writeToken do config.json.
//   4. Implantar > Nova implantação > Tipo: Aplicativo da Web. Executar como: Eu. Quem tem acesso: Qualquer pessoa.
//   5. Copie a URL terminada em /exec para interditados.endpoint no config.json.
//
// Republicação (depois de qualquer alteração neste arquivo; obrigatória para o app usar o código novo):
//   O app chama a versão publicada, não o código salvo no editor. Sem publicar a nova versão, nada muda.
//   1. Extensões > Apps Script: salve o código (Ctrl+S).
//   2. Implantar > Gerenciar implantações > ícone de lápis na implantação do Aplicativo da Web.
//   3. Em Versão, escolha "Nova versão" e clique em Implantar.
//   4. A URL terminada em /exec continua a mesma: não é preciso mudar interditados.endpoint no config.json.
//   Se o Google pedir autorização de novo, aceite (a permissão de planilha e propriedades já existe).
//
// Abas da planilha:
//   INTERDITADOS: uma linha por ponto, cabeçalho na linha 1: id, nome, x, y, atualizado_em.
//     x e y são as coordenadas do projeto (EPSG:5534), as mesmas usadas no croqui.
//   CONTROLE (criada na primeira leitura após a republicação): chave, valor, atualizado_em.
//     Linha 2: numero_dia = Nº do dia de desmonte (inteiro de 1 a 9999).
//     Linha 3: data_aviso = data do aviso no momento da gravação (AAAA-MM-DD, pode ficar vazia).
//     Outras chaves são ignoradas. Os limites de numero_dia precisam bater com interditados.diaDesmonte no config.json.

const INTERDITADOS_SHEET_ID = 'COLE_AQUI_O_ID_DA_PLANILHA';
const INTERDITADOS_SHEET_NAME = 'INTERDITADOS';
const INTERDITADOS_WRITE_TOKEN = 'COLE_AQUI_O_MESMO_TOKEN_DO_CONFIG';
const INTERDITADOS_MAX_POINTS = 500;
const INTERDITADOS_NAME_MAX = 70;
const INTERDITADOS_HEADERS = ['id', 'nome', 'x', 'y', 'atualizado_em'];
const CONTROL_SHEET_NAME = 'CONTROLE';
const CONTROL_HEADERS = ['chave', 'valor', 'atualizado_em'];
const DIA_DESMONTE_KEY = 'numero_dia';
const DATA_AVISO_KEY = 'data_aviso';
const DIA_DESMONTE_MIN = 1;
const DIA_DESMONTE_MAX = 9999;
const WRITE_ACTIONS = ['saveInterditados', 'saveDiaDesmonte'];
const INTERDITADOS_LAST_SAVE_KEY = 'interditadosLastSaveId';
const INTERDITADOS_SAVED_AT_KEY = 'interditadosSavedAt';

function doGet(event) {
  const callback = String(event?.parameter?.callback || '');
  try {
    const action = String(event?.parameter?.action || 'getInterditados');
    if (action !== 'getInterditados') throw new Error('Ação não reconhecida.');
    const properties = PropertiesService.getScriptProperties();
    return respond_({
      ok: true,
      points: readInterditados_(interditadosSheet_()),
      diaDesmonte: readDiaDesmonte_(controlSheet_()),
      savedAt: properties.getProperty(INTERDITADOS_SAVED_AT_KEY) || null,
      lastSaveId: properties.getProperty(INTERDITADOS_LAST_SAVE_KEY) || null
    }, callback);
  } catch (error) {
    return respond_({ ok: false, error: String(error.message || error) }, callback);
  }
}

function doPost(event) {
  try {
    const body = parseBody_(event);
    if (!WRITE_ACTIONS.includes(body.action)) throw new Error('Ação não reconhecida.');
    if (body.token !== INTERDITADOS_WRITE_TOKEN) throw new Error('Token de gravação inválido.');
    const saveId = String(body.saveId || '').trim().slice(0, 64);
    if (!saveId) throw new Error('Identificador da gravação ausente.');
    // Validação antes do lock e de qualquer escrita: payload inválido não grava nada.
    const points = body.action === 'saveInterditados' ? validatePoints_(body.points) : null;
    const diaDesmonte = body.action === 'saveDiaDesmonte' ? normalizeDiaDesmonte_(body.diaDesmonte) : null;
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const savedAt = new Date().toISOString();
      let response;
      if (points) {
        writeInterditados_(interditadosSheet_(), points, savedAt);
        response = { ok: true, count: points.length, savedAt, saveId };
      } else {
        writeDiaDesmonte_(controlSheet_(), diaDesmonte, savedAt);
        response = { ok: true, diaDesmonte, savedAt, saveId };
      }
      const properties = PropertiesService.getScriptProperties();
      properties.setProperty(INTERDITADOS_LAST_SAVE_KEY, saveId);
      properties.setProperty(INTERDITADOS_SAVED_AT_KEY, savedAt);
      return respond_(response);
    } finally {
      lock.releaseLock();
    }
  } catch (error) {
    return respond_({ ok: false, error: String(error.message || error) });
  }
}

function interditadosSpreadsheet_() {
  if (!INTERDITADOS_SHEET_ID || INTERDITADOS_SHEET_ID.startsWith('COLE_AQUI')) throw new Error('INTERDITADOS_SHEET_ID não foi configurado em backend/Interditados.gs.');
  return SpreadsheetApp.openById(INTERDITADOS_SHEET_ID);
}

function interditadosSheet_() {
  const spreadsheet = interditadosSpreadsheet_();
  const sheet = spreadsheet.getSheetByName(INTERDITADOS_SHEET_NAME) || spreadsheet.insertSheet(INTERDITADOS_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, INTERDITADOS_HEADERS.length).setValues([INTERDITADOS_HEADERS]);
    sheet.setFrozenRows(1);
  }
  return sheet;
}

function controlSheet_() {
  const spreadsheet = interditadosSpreadsheet_();
  const sheet = spreadsheet.getSheetByName(CONTROL_SHEET_NAME) || spreadsheet.insertSheet(CONTROL_SHEET_NAME);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, CONTROL_HEADERS.length).setValues([CONTROL_HEADERS]);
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

// Lê o Nº do dia da aba CONTROLE. Sem a linha numero_dia devolve null (nada gravado ainda).
// Valor inválido interrompe a leitura com o número da linha, como nos interditados.
function readDiaDesmonte_(sheet) {
  const lastRow = sheet.getLastRow();
  if (lastRow < 2) return null;
  const values = sheet.getRange(2, 1, lastRow - 1, CONTROL_HEADERS.length).getValues();
  const rows = {};
  values.forEach((row, index) => {
    const key = String(row[0]).trim();
    if (key) rows[key] = { value: row[1], line: index + 2 };
  });
  const numeroRow = rows[DIA_DESMONTE_KEY];
  if (!numeroRow) return null;
  const numeroText = String(numeroRow.value).trim();
  const numero = /^\d+$/.test(numeroText) ? Number(numeroText) : NaN;
  if (!Number.isInteger(numero) || numero < DIA_DESMONTE_MIN || numero > DIA_DESMONTE_MAX) throw new Error('CONTROLE linha ' + numeroRow.line + ': numero_dia precisa ser um inteiro entre ' + DIA_DESMONTE_MIN + ' e ' + DIA_DESMONTE_MAX + '.');
  const dataRow = rows[DATA_AVISO_KEY];
  const data = dataRow ? readDataCell_(dataRow.value) : '';
  if (data === null) throw new Error('CONTROLE linha ' + dataRow.line + ': data_aviso precisa estar em AAAA-MM-DD.');
  return { numero, data: data || null };
}

// A data pode voltar como Date se a planilha converter o texto: nesse caso é formatada no fuso do script.
function readDataCell_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, Session.getScriptTimeZone(), 'yyyy-MM-dd');
  const text = String(value ?? '').trim();
  if (text === '') return '';
  return isValidIsoDate_(text) ? text : null;
}

// Regrava as duas linhas do controle como texto, para a planilha não converter a data em data nativa.
function writeDiaDesmonte_(sheet, diaDesmonte, savedAt) {
  sheet.getRange(2, 1, 2, CONTROL_HEADERS.length).setNumberFormat('@').setValues([
    [DIA_DESMONTE_KEY, String(diaDesmonte.numero), savedAt],
    [DATA_AVISO_KEY, diaDesmonte.data || '', savedAt]
  ]);
}

// Nº do dia: inteiro de 1 a 9999 (texto numérico ou número); data opcional em AAAA-MM-DD. Qualquer outro valor é recusado.
function normalizeDiaDesmonte_(raw) {
  const value = raw?.numero;
  const numero = typeof value === 'number' ? value : (typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : NaN);
  if (!Number.isInteger(numero) || numero < DIA_DESMONTE_MIN || numero > DIA_DESMONTE_MAX) throw new Error('Nº do dia inválido: use um número inteiro entre ' + DIA_DESMONTE_MIN + ' e ' + DIA_DESMONTE_MAX + '. Nada foi gravado.');
  const data = raw?.data === null || raw?.data === undefined || raw?.data === '' ? '' : String(raw.data);
  if (data && !isValidIsoDate_(data)) throw new Error('Data do aviso inválida (use AAAA-MM-DD). Nada foi gravado.');
  return { numero, data: data || null };
}

function isValidIsoDate_(text) {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

function validatePoints_(points) {
  if (!Array.isArray(points)) throw new Error('Lista de interditados inválida.');
  if (points.length > INTERDITADOS_MAX_POINTS) throw new Error('A lista excede ' + INTERDITADOS_MAX_POINTS + ' interditados.');
  return points.map(normalizePoint_);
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
