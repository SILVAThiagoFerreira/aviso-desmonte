// Montagem de um arquivo ZIP sem dependências e sem DOM.
// Método STORE: os dados entram sem compressão, porque PDF e PNG já são comprimidos.
// Cada entrada leva CRC-32; os nomes são UTF-8 (flag bit 11). Sem ZIP64: até 65.535 entradas e 4 GiB no total.

const LOCAL_HEADER_SIGNATURE = 0x04034b50;
const CENTRAL_HEADER_SIGNATURE = 0x02014b50;
const END_OF_CENTRAL_DIRECTORY_SIGNATURE = 0x06054b50;
const VERSION = 20;
const UTF8_NAME_FLAG = 0x0800;
const METHOD_STORE = 0;
const LOCAL_HEADER_SIZE = 30;
const CENTRAL_HEADER_SIZE = 46;
const END_RECORD_SIZE = 22;
const MAX_ENTRIES = 0xffff;
const MAX_NAME_BYTES = 0xffff;
const MAX_UINT32 = 0xffffffff;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

// CRC-32 padrão (polinômio 0xEDB88320). Referência: CRC-32 de "123456789" = 0xCBF43926.
export function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// Data e hora no formato MS-DOS usado pelo ZIP. A hora local é gravada com precisão de 2 s.
export function dosDateTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) throw new Error('A data de modificação do ZIP precisa ser uma data válida.');
  const year = date.getFullYear();
  if (year < 1980 || year > 2107) throw new Error('A data de modificação do ZIP precisa estar entre 1980 e 2107.');
  const time = (date.getHours() << 11) | (date.getMinutes() << 5) | Math.floor(date.getSeconds() / 2);
  const day = ((year - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
  return { time, date: day };
}

function validateEntryName(name, seen) {
  if (typeof name !== 'string' || !name.trim()) throw new Error('Entrada do ZIP sem nome.');
  if (name.includes('\\') || name.startsWith('/') || name.split('/').includes('..')) throw new Error(`Nome de entrada do ZIP inválido: ${name}`);
  if (seen.has(name)) throw new Error(`Nome repetido no ZIP: ${name}`);
  seen.add(name);
}

// entries: [{ name, data: Uint8Array }]. Devolve os bytes completos do ZIP. Qualquer entrada inválida lança erro:
// nunca há um ZIP parcial.
export function buildZip(entries, { modifiedAt = new Date() } = {}) {
  if (!Array.isArray(entries) || entries.length === 0) throw new Error('O ZIP precisa de ao menos uma entrada.');
  if (entries.length > MAX_ENTRIES) throw new Error(`O ZIP aceita no máximo ${MAX_ENTRIES} entradas.`);
  const { time, date } = dosDateTime(modifiedAt);
  const encoder = new TextEncoder();
  const seen = new Set();
  const items = entries.map((entry) => {
    validateEntryName(entry?.name, seen);
    if (!(entry.data instanceof Uint8Array)) throw new Error(`Os dados da entrada ${entry.name} precisam ser Uint8Array.`);
    const nameBytes = encoder.encode(entry.name);
    if (nameBytes.length > MAX_NAME_BYTES) throw new Error(`Nome de entrada do ZIP longo demais: ${entry.name}`);
    if (entry.data.length > MAX_UINT32) throw new Error(`Entrada do ZIP grande demais (ZIP64 não suportado): ${entry.name}`);
    return { nameBytes, data: entry.data, crc: crc32(entry.data), offset: 0 };
  });

  let offset = 0;
  for (const item of items) {
    item.offset = offset;
    offset += LOCAL_HEADER_SIZE + item.nameBytes.length + item.data.length;
    if (offset > MAX_UINT32) throw new Error('O ZIP passou de 4 GiB (ZIP64 não suportado).');
  }
  const centralStart = offset;
  const centralSize = items.reduce((total, item) => total + CENTRAL_HEADER_SIZE + item.nameBytes.length, 0);
  if (centralStart > MAX_UINT32 || centralSize > MAX_UINT32) throw new Error('O ZIP passou de 4 GiB (ZIP64 não suportado).');
  const out = new Uint8Array(centralStart + centralSize + END_RECORD_SIZE);
  const view = new DataView(out.buffer);

  let pos = 0;
  for (const item of items) {
    const { nameBytes, data, crc } = item;
    view.setUint32(pos, LOCAL_HEADER_SIGNATURE, true);
    view.setUint16(pos + 4, VERSION, true);
    view.setUint16(pos + 6, UTF8_NAME_FLAG, true);
    view.setUint16(pos + 8, METHOD_STORE, true);
    view.setUint16(pos + 10, time, true);
    view.setUint16(pos + 12, date, true);
    view.setUint32(pos + 14, crc, true);
    view.setUint32(pos + 18, data.length, true);
    view.setUint32(pos + 22, data.length, true);
    view.setUint16(pos + 26, nameBytes.length, true);
    view.setUint16(pos + 28, 0, true);
    out.set(nameBytes, pos + LOCAL_HEADER_SIZE);
    out.set(data, pos + LOCAL_HEADER_SIZE + nameBytes.length);
    pos += LOCAL_HEADER_SIZE + nameBytes.length + data.length;
  }

  for (const item of items) {
    const { nameBytes, data, crc } = item;
    view.setUint32(pos, CENTRAL_HEADER_SIGNATURE, true);
    view.setUint16(pos + 4, VERSION, true);
    view.setUint16(pos + 6, VERSION, true);
    view.setUint16(pos + 8, UTF8_NAME_FLAG, true);
    view.setUint16(pos + 10, METHOD_STORE, true);
    view.setUint16(pos + 12, time, true);
    view.setUint16(pos + 14, date, true);
    view.setUint32(pos + 16, crc, true);
    view.setUint32(pos + 20, data.length, true);
    view.setUint32(pos + 24, data.length, true);
    view.setUint16(pos + 28, nameBytes.length, true);
    view.setUint16(pos + 30, 0, true);
    view.setUint16(pos + 32, 0, true);
    view.setUint16(pos + 34, 0, true);
    view.setUint16(pos + 36, 0, true);
    view.setUint32(pos + 38, 0, true);
    view.setUint32(pos + 42, item.offset, true);
    out.set(nameBytes, pos + CENTRAL_HEADER_SIZE);
    pos += CENTRAL_HEADER_SIZE + nameBytes.length;
  }

  view.setUint32(pos, END_OF_CENTRAL_DIRECTORY_SIGNATURE, true);
  view.setUint16(pos + 4, 0, true);
  view.setUint16(pos + 6, 0, true);
  view.setUint16(pos + 8, items.length, true);
  view.setUint16(pos + 10, items.length, true);
  view.setUint32(pos + 12, centralSize, true);
  view.setUint32(pos + 16, centralStart, true);
  view.setUint16(pos + 20, 0, true);
  return out;
}
