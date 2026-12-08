import { safeFileName } from './pdf.js?v=1.20.61';

// Pacote de quatro arquivos do botão "Baixar ZIP". Lógica pura, sem DOM: valida o bloco exportPackage do
// config.json e monta o nome do ZIP e dos arquivos internos. Os rótulos e os modelos de nome vêm do config.json;
// os identificadores abaixo são os quatro arquivos que o app sabe gerar.
export const EXPORT_PACKAGE_ENTRY_IDS = ['aviso-pdf', 'croqui-png', 'tabela-png', 'projeto-json'];
const EXTENSION_BY_ID = { 'aviso-pdf': '.pdf', 'croqui-png': '.png', 'tabela-png': '.png', 'projeto-json': '.json' };
const ID_PLACEHOLDER = '{id}';

function requireText(value, path) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${path} precisa ser um texto não vazio no config.json.`);
  return value;
}

function validateTemplate(template, path, extension) {
  requireText(template, path);
  if (!template.endsWith(extension)) throw new Error(`${path} precisa terminar em ${extension}.`);
  if (!template.includes(ID_PLACEHOLDER)) throw new Error(`${path} precisa conter o marcador ${ID_PLACEHOLDER}, para que o nome identifique a execução.`);
  if (/[\\/]/.test(template)) throw new Error(`${path} não pode conter barras.`);
  if (/[{}]/.test(template.split(ID_PLACEHOLDER).join(''))) throw new Error(`${path} aceita apenas o marcador ${ID_PLACEHOLDER}.`);
}

// Falha alta: qualquer falta ou erro no bloco impede o início do app (ver start() em app.js).
export function validateExportPackageConfig(config) {
  if (!config || typeof config !== 'object') throw new Error('exportPackage precisa estar configurado no config.json.');
  requireText(config.buttonLabel, 'exportPackage.buttonLabel');
  requireText(config.buttonTitle, 'exportPackage.buttonTitle');
  requireText(config.busyLabel, 'exportPackage.busyLabel');
  requireText(config.idFallback, 'exportPackage.idFallback');
  if (safeFileName(config.idFallback) !== config.idFallback) throw new Error('exportPackage.idFallback precisa ser um nome seguro, com letras minúsculas, números, - e _.');
  validateTemplate(config.zipNameTemplate, 'exportPackage.zipNameTemplate', '.zip');
  if (!Array.isArray(config.entries) || config.entries.length !== EXPORT_PACKAGE_ENTRY_IDS.length) {
    throw new Error(`exportPackage.entries precisa ter exatamente ${EXPORT_PACKAGE_ENTRY_IDS.length} itens: ${EXPORT_PACKAGE_ENTRY_IDS.join(', ')}.`);
  }
  for (const id of EXPORT_PACKAGE_ENTRY_IDS) {
    const count = config.entries.filter((entry) => entry?.id === id).length;
    if (count !== 1) throw new Error(`exportPackage.entries precisa ter exatamente uma entrada com id "${id}".`);
  }
  for (const entry of config.entries) {
    validateTemplate(entry.nameTemplate, `exportPackage.entries[${entry.id}].nameTemplate`, EXTENSION_BY_ID[entry.id]);
  }
  if (new Set(config.entries.map((entry) => entry.nameTemplate)).size !== config.entries.length) throw new Error('exportPackage.entries não pode repetir nomes.');
  return config;
}

// {id} = número do dia de desmonte e data, no padrão de safeFileName (ex.: 58-2026-08-04).
// Sem número, fica só a data; sem data, usa idFallback.
export function exportPackageId({ blastNumber = '', date = '' } = {}, idFallback) {
  const parts = [String(blastNumber ?? '').trim(), String(date ?? '').trim() || idFallback].filter(Boolean);
  return safeFileName(parts.join('-'));
}

export function exportPackageNames(config, meta) {
  validateExportPackageConfig(config);
  const id = exportPackageId(meta, config.idFallback);
  const expand = (template) => template.split(ID_PLACEHOLDER).join(id);
  return {
    zipName: expand(config.zipNameTemplate),
    files: config.entries.map((entry) => ({ id: entry.id, name: expand(entry.nameTemplate) })),
  };
}
