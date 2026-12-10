import { parseDxf, parseGeoJson } from './src/dxf.js';
import { boundsOfContours, buildRadiusContours, boundsOf, dedupeEntities, fitBoundsToAspect, flattenStringEntities, mergeBounds, paddedBounds, pointInRing, unionContourPolygons } from './src/geometry.js?v=1.20.55';
import { decodeGeoTiff } from './src/geotiff.js?v=1.20.60';
import { loadOrthoSource } from './src/ortho-source.js?v=1.20.60';
import { PROJECT_CRS } from './src/crs.js';
import { drawBlockingBackground, drawNoticeTable, drawReport, geoToCanvasPosition, drawPointIcon, sampleBlockingFootprint, withIconHalo } from './src/render.js?v=1.20.60';
import { DIA_DESMONTE_REPUBLISH_MESSAGE, buildDiaDesmonteSaveBody, formatDiaDesmonteSummary, interditadosSetupProblem, isSameDiaDesmonte, newInterditadoId, newSaveId, parseDiaDesmonteNumber, parseDiaDesmontePayload, parseInterditadosPayload, resolveDiaDesmonteFill, serializeInterditadosPoints, validateDiaDesmonteConfig, validateInterditadosConfig } from './src/interditados.js?v=1.20.63';
import { assignSpecificRadiusColors, normalizeStringRadius, parseSpecificRadius, resolveRadiusDisplay, specificRadiusContours, specificRadiusKey, splitStringsByRadius, validateSpecificRadiusConfig } from './src/specific-radius.js?v=1.20.37';
import { assignFiringPointIdentity, assignMissingBlockingPointColors, pointKindAllowsDrag, rgbToLab, settleBlockingPointColor, validateBlockingPointConfig } from './src/points.js?v=1.20.63';
import { downloadReportPdf, reportPdfBytes, safeFileName } from './src/pdf.js?v=1.20.61';
import { buildZip } from './src/zip.js?v=1.20.61';
import { exportPackageNames, validateExportPackageConfig } from './src/export-package.js?v=1.20.61';
import { getOrthoOverride, listOrthoOverrides, removeOrthoOverride, saveOrthoOverride } from './src/ortho-store.js?v=1.20.60';
import { setupPreviewZoom } from './src/preview-zoom.js?v=1.20.29';
import { createPointPopover } from './src/point-popover.js?v=1.20.29';
import { stringThumbnailSvg } from './src/string-thumbnail.js?v=1.20.28';
import { convertHoleEntities, validateHoleStringConfig } from './src/holes.js?v=1.20.30';

const state = { config: null, structureCatalog: null, publishedStructures: [], structures: [], isAdmin: false, structuresDirty: false, structuresSavePending: false, onlineCatalogStatus: 'unknown', onlineRevision: null, baseImage: null, baseImages: [], orthoLayers: [], logoImage: null, enaexLogo: null, firingIcon: null, cardIcon: null, strings: [], areas: [], firingPoints: [], blockingPoints: [], cardPoints: [], interditadoPoints: [], interditadoIcon: null, interditadoLoaded: false, rompadIcons: {}, sheetWriteRequests: new Set(), sheetWriteRun: null, diaDesmonteSaved: null, diaDesmonteSupported: true, diaDesmonteTimer: 0,placementMode: null, pointPlacementSessionPoints: [], stringDrawing: null, pointGesture: null, lastRender: null, radiusContours: [], importedRadiusContours: { people: null, machine: null }, contourKey: '', boundsMode: 'auto', manualBounds: null, orthoOverrides: new Map(), savedOverrideIds: new Set(), radiusColorNoticeShown: false };
const DEFAULT_DATE = '2026-08-04';
const DEFAULT_COMPANY = 'MVV / Gerência de Mina';
const REPORT_PNG_EXPORT_SCALE = 3;
const STRUCTURE_STORAGE_KEY = 'aviso-desmonte-structure-edits-v1';
const STRUCTURE_STATUS_OVERRIDE_KEY = 'aviso-desmonte-structure-status-overrides-v1';
const PROJECT_FILE_FORMAT = 'aviso-desmonte-project';
const PROJECT_FILE_VERSION = 1;
const DEFAULT_OBSERVATION = 'Setor Técnico de Operações - Enaex Brasil.';
const ADMIN_USERNAME = 'admin';
const ADMIN_PASSWORD = 'admin';
const $ = (id) => document.getElementById(id);
const BLAST_TYPES = { production: 'Produção', precut: 'Pré-Corte', regularization: 'Regularização/Bloco' };

function setLoadingProgress(percent, message) {
  const value = Math.max(0, Math.min(100, Math.round(percent)));
  const bar = $('loadingBar'); const label = $('loadingPercent'); const text = $('loadingMessage');
  if (bar) { bar.style.width = `${value}%`; bar.parentElement?.setAttribute('aria-valuenow', String(value)); }
  if (label) label.textContent = `${value}%`;
  if (text && message) text.textContent = message;
}

function finishLoading() {
  setLoadingProgress(100, 'Projeto pronto para conferência.');
  window.setTimeout(() => {
    $('loadingGate').hidden = true;
    if (!state.isAdmin) requestAnimationFrame(() => $('loginUsername').focus());
  }, 220);
}

function showLoadingError(error) {
  $('loadingTitle').textContent = 'Não foi possível preparar o croqui';
  $('loadingMessage').textContent = error.message || 'Recarregue a página para tentar novamente.';
  $('loadingGate').classList.add('loading-error');
  const retry = $('loadingRetry');
  retry.onclick = () => window.location.reload();
  retry.hidden = false;
  retry.focus();
}

function notify(message, type = '') { const toast = $('toast'); toast.textContent = message; toast.className = `toast show ${type}`; window.clearTimeout(notify.timer); notify.timer = window.setTimeout(() => { toast.className = 'toast'; }, 4200); }
function isAdmin() { return state.isAdmin; }
function structureNumber(structure) { return String(structure.id || '').replace('structure-', ''); }
function finiteOrNull(value) { return value === null || value === undefined || value === '' ? null : Number.isFinite(Number(value)) ? Number(value) : null; }
function normalizeStructure(structure) { const id = String(structure.id || '').replace(/^structure-/, ''); let name = String(structure.name || 'ESTRUTURA').trim() || 'ESTRUTURA'; if (id === '02' && name === 'PILHA DE ESTÉRIL') name = 'PILHA DE ESTÉRIL - NORTE'; if (id === '56' && name === 'PDE SUL (Pilha de Estéril Sul)') name = 'PILHA DE ESTÉRIL - SUL'; return { ...structure, id, name, pageX: finiteOrNull(structure.pageX), pageY: finiteOrNull(structure.pageY), worldX: finiteOrNull(structure.worldX), worldY: finiteOrNull(structure.worldY), positions: Array.isArray(structure.positions) ? structure.positions.map((point) => ({ x: finiteOrNull(point.x), y: finiteOrNull(point.y) })).filter((point) => point.x != null && point.y != null) : [], lockMarkerPosition: Boolean(structure.lockMarkerPosition), statusOverride: ['evacuar', 'liberado'].includes(structure.statusOverride) ? structure.statusOverride : null }; }
function runtimeStructure(structure) { const normalized = normalizeStructure(structure); const primary = normalized.positions[0]; return { ...normalized, id: `structure-${normalized.id}`, worldX: normalized.worldX ?? primary?.x ?? null, worldY: normalized.worldY ?? primary?.y ?? null, status: 'liberado' }; }
function serializableStructure(structure) { const { status, point, statusOverride, ...record } = normalizeStructure(structure); return record; }
function readSavedStructures() { try { const raw = localStorage.getItem(STRUCTURE_STORAGE_KEY); if (!raw) return null; const parsed = JSON.parse(raw); if (!Array.isArray(parsed?.structures)) return null; return parsed.structures.map(normalizeStructure); } catch { return null; } }
function readStatusOverrides() { try { const parsed = JSON.parse(localStorage.getItem(STRUCTURE_STATUS_OVERRIDE_KEY) || '{}'); return parsed && typeof parsed === 'object' ? parsed : {}; } catch { return {}; } }
function applyStatusOverrides(structures) { const overrides = readStatusOverrides(); return structures.map((structure) => ({ ...structure, statusOverride: overrides[structureNumber(structure)] || structure.statusOverride || null })); }
function onlineCatalogConfig() { return state.config?.onlineCatalog?.enabled === false ? null : state.config?.onlineCatalog || null; }
function onlineCatalogUrl(params = {}) { const endpoint = onlineCatalogConfig()?.endpoint; if (!endpoint) return null; const url = new URL(endpoint); Object.entries(params).forEach(([key, value]) => url.searchParams.set(key, value)); return url.toString(); }
function loadOnlineCatalog() {
  const url = onlineCatalogUrl({ action: 'getStructures', callback: `__avisoCatalog_${Date.now()}_${Math.random().toString(36).slice(2)}`, t: Date.now() });
  if (!url) return Promise.reject(new Error('Catálogo online não configurado.'));
  return new Promise((resolve, reject) => {
    const callback = new URL(url).searchParams.get('callback');
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => { cleanup(); reject(new Error('O catálogo online não respondeu.')); }, onlineCatalogConfig().timeoutMs || 10000);
    const cleanup = () => { window.clearTimeout(timeout); delete window[callback]; script.remove(); };
    window[callback] = (payload) => { cleanup(); if (!payload?.ok || !Array.isArray(payload.structures)) { reject(new Error(payload?.error || 'Resposta online inválida.')); return; } resolve(payload); };
    script.onerror = () => { cleanup(); reject(new Error('Não foi possível acessar o catálogo online.')); };
    script.src = url;
    document.head.append(script);
  });
}
function structurePayload(structures) { return structures.map(serializableStructure); }
function sameStructureCatalog(left, right) { return JSON.stringify(structurePayload(left).map(normalizeStructure)) === JSON.stringify(structurePayload(right).map(normalizeStructure)); }
async function publishOnlineCatalog(structures) {
  const config = onlineCatalogConfig();
  if (!config?.endpoint) throw new Error('Catálogo online não configurado.');
  const iframeName = `catalogPublish_${Date.now()}`;
  const iframe = document.createElement('iframe'); iframe.name = iframeName; iframe.hidden = true;
  const form = document.createElement('form'); form.method = 'POST'; form.action = config.endpoint; form.target = iframeName; form.hidden = true;
  const field = document.createElement('input'); field.name = 'payload'; field.value = JSON.stringify({ action: 'saveStructures', token: config.writeToken, structures: structurePayload(structures) }); form.append(field);
  document.body.append(iframe, form);
  try {
    form.submit();
    const deadline = Date.now() + (config.timeoutMs || 10000);
    let latest = null;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      try { latest = await loadOnlineCatalog(); } catch { continue; }
      if (sameStructureCatalog(latest.structures, structures)) return latest;
    }
    throw new Error(latest?.error || 'A publicação não foi confirmada pelo catálogo online.');
  } finally { iframe.remove(); form.remove(); }
}
function markStructuresDirty() { state.structuresDirty = true; updateStructureSaveState(); }
async function saveStructureEdits(showToast = true) {
  if (!isAdmin() || state.structuresSavePending) return;
  const records = structurePayload(state.structures);
  state.structuresSavePending = true; updateStructureSaveState();
  try {
    const payload = await publishOnlineCatalog(records);
    state.publishedStructures = payload.structures.map(normalizeStructure);
    state.onlineRevision = payload.revision || null;
    state.onlineCatalogStatus = 'online';
    localStorage.setItem(STRUCTURE_STORAGE_KEY, JSON.stringify({ version: 1, source: 'online-cache', savedAt: new Date().toISOString(), structures: records }));
    state.structuresDirty = false;
    updateStructureSaveState();
    if (showToast) notify('Alterações publicadas online e disponíveis para todos.');
  } catch (error) {
    localStorage.setItem(STRUCTURE_STORAGE_KEY, JSON.stringify({ version: 1, source: 'local-draft', savedAt: new Date().toISOString(), structures: records }));
    state.structuresDirty = true;
    state.onlineCatalogStatus = 'error';
    updateStructureSaveState();
    notify(`Não foi possível publicar online. A cópia local foi mantida: ${error.message}`, 'error');
  } finally { state.structuresSavePending = false; updateStructureSaveState(); }
}
function updateStructureSaveState() {
  const element = $('structureSaveState'); if (!element) return;
  const text = state.structuresSavePending ? 'Publicando online…' : state.structuresDirty ? 'Alterações não publicadas' : state.onlineCatalogStatus === 'online' ? 'Salvo online · visível para todos' : state.onlineCatalogStatus === 'fallback' ? 'Catálogo local · sem conexão' : 'Catálogo online';
  element.textContent = text; element.className = `save-state${state.structuresDirty || state.structuresSavePending ? ' dirty' : ''}`;
}
function updateStructureSourceLabel() {
  const label = $('loadProjectAreasButton').nextElementSibling;
  if (!label || !state.structures.length) return;
  const positions = state.structures.reduce((count, structure) => count + structure.positions.length, 0);
  label.textContent = `${state.structures.length} estruturas · ${positions} posições · poligonais atualizadas`;
}
function entityCentroid(entity) { const points = entity?.points || []; if (!points.length) return null; return { x: points.reduce((sum, point) => sum + point.x, 0) / points.length, y: points.reduce((sum, point) => sum + point.y, 0) / points.length }; }
function annotateStructurePolygons() {
  const portariaG3 = state.structures.find((structure) => structureNumber(structure) === '55');
  const pdeSul = state.structures.find((structure) => structureNumber(structure) === '56');
  const g3Anchor = state.structureCatalog?.structures.find((structure) => structure.id === '55')?.positions[0]
    ?? portariaG3?.positions[0];
  const polygonArea = state.areas.find((area) => area.catalogId === 'estruturas-proximas');
  const associate = (entity, structure) => ({ ...entity, structureId: structure.id, structureName: structure.name });
  const pdeSulArea = state.areas.find((area) => area.catalogId === 'pde-sul');
  if (pdeSulArea && pdeSul) pdeSulArea.entities = pdeSulArea.entities.map((entity) => associate(entity, pdeSul));
  if (!polygonArea) return;
  const otherStructures = state.structures.filter((structure) => structure !== portariaG3 && structure !== pdeSul);
  polygonArea.entities = polygonArea.entities.map((entity) => {
    if (portariaG3 && (entity.structureId === portariaG3.id || (g3Anchor && entity.closed && entity.points.length >= 3
      && pointInRing(g3Anchor, entity.points.map(({ x, y }) => [x, y]))))) return associate(entity, portariaG3);
    const center = entityCentroid(entity);
    if (!center) return entity;
    let nearest = null;
    let nearestDistance = Infinity;
    for (const structure of otherStructures) {
      for (const position of structure.positions) {
        const distance = Math.hypot(center.x - position.x, center.y - position.y);
        if (distance < nearestDistance) {
          nearestDistance = distance;
          nearest = structure;
        }
      }
    }
    return nearest ? associate(entity, nearest) : entity;
  });
}
function setAdminSession(active) { state.isAdmin = active; document.body.classList.toggle('admin-active', active); $('authGate').hidden = active; $('adminTools').hidden = !active; $('adminSession').hidden = !active; $('logoutButton').hidden = !active; renderAreaList(); updateStructureSaveState(); if (active) $('loginPassword').value = ''; }
function logIn(event) { event.preventDefault(); const username = $('loginUsername').value.trim(); const password = $('loginPassword').value; if (username !== ADMIN_USERNAME || password !== ADMIN_PASSWORD) { $('loginFeedback').textContent = 'Usuário ou senha inválidos.'; $('loginPassword').focus(); return; } $('loginFeedback').textContent = ''; sessionStorage.setItem('aviso-desmonte-admin', '1'); setAdminSession(true); notify('Área administrativa liberada.'); }
function logOut() { if (state.structuresDirty && !window.confirm('Existem alterações não salvas. Sair mesmo assim?')) return; sessionStorage.removeItem('aviso-desmonte-admin'); setAdminSession(false); notify('Sessão administrativa encerrada.'); }
function readNumber(id) { const value = Number($(id).value); return Number.isFinite(value) && value >= 0 ? value : 0; }
function radii() { return { people: readNumber('peopleRadius'), machine: readNumber('machineRadius') }; }
function reducedRadii() { return { people: $('peopleRadiusReduced').checked, machine: $('machineRadiusReduced').checked }; }
function syncReducedRadius(kind) { const input = $(`${kind}RadiusReduced`); input.closest('.field').classList.toggle('is-reduced', input.checked); }
function setReducedRadii(value = {}) { ['people', 'machine'].forEach((kind) => { $(`${kind}RadiusReduced`).checked = value?.[kind] === true; syncReducedRadius(kind); }); }
function pointIconSizes() { const defaults = state.config?.defaultPreset?.pointIconSizes || {}; return { firing: Math.max(16, Math.min(120, readNumber('firingPointSize') || defaults.firing || 48)), blocking: Math.max(16, Math.min(120, readNumber('blockingPointSize') || defaults.blocking || 25)), card: Math.max(16, Math.min(120, readNumber('cardPointSize') || defaults.card || 30)), interdicted: Math.max(16, Math.min(120, readNumber('firingPointSize') || defaults.firing || 48)) }; }
function areaNumberSize() { return Math.max(4, Math.min(48, readNumber('areaNumberSize') || state.config?.defaultPreset?.areaNumberSize || 10)); }
function dateLabel() { const value = $('date').value; return value ? new Date(`${value}T12:00:00`).toLocaleDateString('pt-BR') : 'data não informada'; }
function visibleItems(items) { return items.filter((item) => item.hidden !== true); }
function stringEntities() { return flattenStringEntities(visibleItems(state.strings)); }
function model() { return { meta: { company: $('company').value.trim(), blastNumber: $('blastNumber').value.trim(), date: $('date').value, time: $('time').value, location: $('location').value.trim(), observation: $('observation').value.trim(), dateLabel: dateLabel() }, baseImage: state.baseImage, baseImages: state.baseImages, logoImage: state.logoImage, firingIcon: state.firingIcon, cardIcon: state.cardIcon, pointIconSizes: pointIconSizes(), areaNumberSize: areaNumberSize(), structureBoundaryTolerance: Number(state.config.report.structureBoundaryTolerance || 0), strings: visibleItems(state.strings), stringDrawing: state.stringDrawing, areas: state.areas, structures: state.structures, structurePageMap: state.structureCatalog?.pageMap, firingPoints: visibleItems(state.firingPoints), blockingPoints: visibleItems(state.blockingPoints), cardPoints: visibleItems(state.cardPoints), interdictedPoints: visibleItems(state.interditadoPoints), interdictedIcon: state.interditadoIcon, rompad: rompadModel(), pointCounts: { firing: state.firingPoints.length, blocking: state.blockingPoints.length, card: state.cardPoints.length, interdicted: state.interditadoPoints.length }, radii: radii(), reducedRadii: reducedRadii(), radiusContours: state.radiusContours, boundsMode: state.boundsMode, manualBounds: state.manualBounds }; }
function projectFileData() { return { format: PROJECT_FILE_FORMAT, version: PROJECT_FILE_VERSION, exportedAt: new Date().toISOString(), meta: { company: $('company').value, blastNumber: $('blastNumber').value, date: $('date').value, time: $('time').value, location: $('location').value, observation: $('observation').value }, radii: radii(), reducedRadii: reducedRadii(), pointIconSizes: pointIconSizes(), areaNumberSize: areaNumberSize(), strings: state.strings, areas: state.areas, structures: state.structures.map(serializableStructure), firingPoints: state.firingPoints, blockingPoints: state.blockingPoints, cardPoints: state.cardPoints, boundsMode: state.boundsMode, manualBounds: state.manualBounds, rompadStatus: $('rompadStatus').value, importedRadiusContours: state.importedRadiusContours, baseLayers: [...new Set((state.baseImages || []).map((image) => image?.name).filter(Boolean))] }; }
function projectFileText() { return JSON.stringify(projectFileData(), null, 2); }
function downloadProjectFile() { const blob = new Blob([projectFileText()], { type: 'application/json' }); const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = `aviso-desmonte-projeto-${$('date').value || 'sem-data'}.json`; link.click(); URL.revokeObjectURL(url); $('projectFileState').textContent = 'Arquivo de projeto exportado com sucesso.'; notify('Arquivo de projeto exportado.'); }
function downloadNoticeImage() { const source = $('noticeCanvas'); const link = document.createElement('a'); link.href = source.toDataURL('image/png'); link.download = `aviso-desmonte-tabela-${$('date').value || 'sem-data'}.png`; link.click(); notify('Tabela do aviso exportada como imagem PNG.'); }
function updateReportPngButton() { const button = $('exportReportPngButton'); const report = state.config?.report; if (!button || !report) return; const width = Math.round(report.canvasWidth * REPORT_PNG_EXPORT_SCALE); const height = Math.round(report.canvasHeight * REPORT_PNG_EXPORT_SCALE); const dimensions = `${width.toLocaleString('pt-BR')} × ${height.toLocaleString('pt-BR')} px`; button.title = `Exporta o croqui em ${dimensions}. Textos e geometrias são renderizados novamente em alta resolução; a nitidez do fundo depende da imagem de origem.`; button.setAttribute('aria-label', `Exportar croqui PNG em alta qualidade, ${dimensions}`); }
async function renderReportPng(outputScale) {
  const canvas = document.createElement('canvas');
  try {
    const exportModel = model();
    exportModel.areas = exportModel.areas.map((area) => ({ ...area }));
    exportModel.structures = exportModel.structures.map((structure) => ({ ...structure }));
    drawReport(canvas, exportModel, state.config, { outputScale });
    const width = canvas.width; const height = canvas.height;
    const blob = await new Promise((resolve, reject) => {
      try { canvas.toBlob((result) => result ? resolve(result) : reject(new Error('O navegador não conseguiu montar o arquivo PNG.')), 'image/png'); }
      catch (error) { reject(error); }
    });
    if (!blob.size) throw new Error('O arquivo PNG gerado está vazio.');
    return { blob, width, height };
  } finally {
    canvas.width = 0; canvas.height = 0;
  }
}
async function downloadReportPng() {
  const button = $('exportReportPngButton'); const label = button.querySelector('.export-image-label'); const originalLabel = label.textContent;
  button.disabled = true; button.setAttribute('aria-busy', 'true'); label.textContent = 'Gerando PNG…';
  try {
    await new Promise((resolve) => requestAnimationFrame(resolve));
    const { blob, width, height } = await renderReportPng(REPORT_PNG_EXPORT_SCALE);
    const url = URL.createObjectURL(blob); const link = document.createElement('a'); const parts = ['aviso-desmonte-croqui', $('blastNumber').value.trim(), $('date').value || 'sem-data'];
    link.href = url; link.download = `${safeFileName(parts.filter(Boolean).join('-'))}.png`; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    notify(`Croqui exportado em PNG · ${width.toLocaleString('pt-BR')} × ${height.toLocaleString('pt-BR')} px.`);
  } catch (error) {
    notify(`Não foi possível exportar o croqui em PNG: ${error.message || 'falha na renderização em alta resolução.'}`, 'error');
  } finally {
    label.textContent = originalLabel; button.disabled = false; button.removeAttribute('aria-busy');
  }
}
// Baixar ZIP (exportPackage no config.json): quatro arquivos gerados pelas mesmas funções dos botões individuais.
// Se um deles falhar, o ZIP não é montado nem baixado: o erro aparece na tela e no console.
function updateExportPackageButton() { const button = $('exportPackageButton'); const config = state.config?.exportPackage; if (!button || !config) return; button.querySelector('.export-package-label').textContent = config.buttonLabel; button.title = config.buttonTitle; button.setAttribute('aria-label', config.buttonLabel); }
async function pngBytesFromCanvas(canvas) {
  const blob = await new Promise((resolve, reject) => { try { canvas.toBlob((result) => (result ? resolve(result) : reject(new Error('O navegador não conseguiu montar o arquivo PNG.'))), 'image/png'); } catch (error) { reject(error); } });
  if (!blob.size) throw new Error('o arquivo PNG gerado está vazio.');
  return new Uint8Array(await blob.arrayBuffer());
}
async function downloadExportPackage() {
  const button = $('exportPackageButton'); const label = button.querySelector('.export-package-label'); const originalLabel = label.textContent; const config = state.config.exportPackage;
  button.disabled = true; button.setAttribute('aria-busy', 'true'); label.textContent = config.busyLabel;
  const startedAt = performance.now();
  try {
    if (!state.strings.length && !state.areas.length) throw new Error('Adicione ao menos uma string ou área antes de baixar o ZIP.');
    if (state.boundsMode === 'manual') state.manualBounds = parseManualBounds();
    const names = exportPackageNames(config, { blastNumber: $('blastNumber').value.trim(), date: $('date').value });
    console.info(`[Baixar ZIP] Gerando ${names.zipName}.`);
    const produced = [];
    const addEntry = async (id, produce) => {
      const name = names.files.find((file) => file.id === id).name;
      try { await nextPaint(); const data = await produce(); if (!data.length) throw new Error('o arquivo gerado está vazio.'); produced.push({ name, data }); }
      catch (error) { throw new Error(`${name}: ${error.message || 'falha desconhecida'}`); }
    };
    await addEntry('aviso-pdf', async () => reportPdfBytes($('reportCanvas'), model(), state.config));
    await addEntry('croqui-png', async () => { const { blob } = await renderReportPng(REPORT_PNG_EXPORT_SCALE); return new Uint8Array(await blob.arrayBuffer()); });
    await addEntry('tabela-png', () => pngBytesFromCanvas($('noticeCanvas')));
    await addEntry('projeto-json', async () => new TextEncoder().encode(projectFileText()));
    const zipBytes = buildZip(produced, { modifiedAt: new Date() });
    const url = URL.createObjectURL(new Blob([zipBytes], { type: 'application/zip' }));
    const link = document.createElement('a'); link.href = url; link.download = names.zipName; document.body.append(link); link.click(); link.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 1500);
    console.info(`[Baixar ZIP] ${names.zipName}: ${produced.length} arquivos, ${zipBytes.length} bytes, ${((performance.now() - startedAt) / 1000).toFixed(1)} s.`, produced.map((file) => `${file.name} (${file.data.length} bytes)`).join('; '));
    notify(`ZIP baixado com ${produced.length} arquivos: ${names.zipName}.`);
  } catch (error) {
    console.error('[Baixar ZIP] Nenhum arquivo foi baixado.', error);
    notify(`Não foi possível baixar o ZIP; nenhum arquivo foi baixado. ${error.message || 'Falha desconhecida.'}`, 'error');
  } finally {
    label.textContent = originalLabel; button.disabled = false; button.removeAttribute('aria-busy');
  }
}
function nextPaint() { return new Promise((resolve) => requestAnimationFrame(() => resolve())); }
function setProjectImportProgress(value, message, { active = true, error = false } = {}) { const container = $('projectImportProgress'); const track = $('projectImportTrack'); const bar = $('projectImportBar'); const percent = Math.max(0, Math.min(100, Math.round(value))); container.hidden = false; container.classList.toggle('is-error', error); track.classList.toggle('is-active', active && !error); bar.style.width = `${percent}%`; track.setAttribute('aria-valuenow', String(percent)); track.setAttribute('aria-valuetext', message); $('projectImportStatus').textContent = message; $('projectImportPercent').value = `${percent}%`; $('projectImportPercent').textContent = `${percent}%`; }
function validateProjectFile(project) { if (!project || project.format !== PROJECT_FILE_FORMAT || project.version !== PROJECT_FILE_VERSION) throw new Error('Arquivo de projeto inválido ou incompatível.'); (Array.isArray(project.strings) ? project.strings : []).forEach((item) => normalizeStringRadius(item?.radius)); }
function applyProjectFile(project) { validateProjectFile(project); if (project.rompadStatus !== undefined && !ROMPAD_STATUSES.includes(project.rompadStatus)) throw new Error(`Status do ROMPAD inválido no arquivo de projeto: ${project.rompadStatus}`); $('rompadStatus').value = project.rompadStatus ?? 'nao-aplica'; const assignedBlockingColors = assignMissingBlockingPointColors(Array.isArray(project.blockingPoints) ? project.blockingPoints : [], state.config.report.blockingPointColors); const meta = project.meta || {}; ['company', 'date', 'time', 'location', 'observation'].forEach((id) => { if (Object.prototype.hasOwnProperty.call(meta, id)) $(id).value = meta[id] ?? ''; }); const sizes = project.pointIconSizes || {}; [['firingPointSize', sizes.firing], ['blockingPointSize', sizes.blocking], ['cardPointSize', sizes.card], ['areaNumberSize', project.areaNumberSize]].forEach(([id, value]) => { if (value != null) $(id).value = value; }); if (project.radii) { $('peopleRadius').value = project.radii.people ?? ''; $('machineRadius').value = project.radii.machine ?? ''; } setReducedRadii(project.reducedRadii); state.placementMode = null; state.pointPlacementSessionPoints = []; state.stringDrawing = null; state.pointGesture = null; $('reportCanvas').classList.remove('placing-point'); resetStringDrawingUi(); state.strings = Array.isArray(project.strings) ? project.strings : []; state.areas = Array.isArray(project.areas) ? project.areas : []; state.structures = Array.isArray(project.structures) ? project.structures.map(runtimeStructure) : []; state.firingPoints = assignFiringPointIdentity(Array.isArray(project.firingPoints) ? project.firingPoints : []); state.blockingPoints = Array.isArray(project.blockingPoints) ? project.blockingPoints : []; state.cardPoints = Array.isArray(project.cardPoints) ? project.cardPoints : []; state.importedRadiusContours = project.importedRadiusContours && typeof project.importedRadiusContours === 'object' ? project.importedRadiusContours : { people: null, machine: null }; state.contourKey = ''; state.boundsMode = project.boundsMode === 'manual' ? 'manual' : 'auto'; state.manualBounds = project.manualBounds || null; $('autoExtent').checked = state.boundsMode === 'auto'; $('manualBounds').hidden = $('autoExtent').checked; if (state.manualBounds) Object.entries(state.manualBounds).forEach(([key, value]) => { if ($(key)) $(key).value = value; }); return { assignedBlockingColors }; }
// Projeto padrão (defaultPreset.defaultProjectFile): carregado ao abrir a página pelo mesmo caminho da importação.
// Substitui strings, áreas, estruturas, pontos e raios do preset, como qualquer arquivo de projeto.
async function applyDefaultProjectFile() {
  const path = state.config.defaultPreset?.defaultProjectFile;
  if (!path) return;
  try {
    const response = await fetch(path, { cache: 'no-store' });
    if (!response.ok) throw new Error('arquivo não encontrado');
    const blob = await response.blob();
    await importProjectFile(new File([blob], path.split('/').pop(), { type: 'application/json' }));
  } catch (error) {
    notify(`Projeto padrão não carregado (${path}): ${error.message}`, 'error');
  }
}
async function importProjectFile(file) { if (!file) return; const startedAt = performance.now(); try { setProjectImportProgress(8, 'Lendo arquivo do projeto…'); await nextPaint(); const text = await file.text(); setProjectImportProgress(34, 'Validando dados e versão do projeto…'); await nextPaint(); const project = JSON.parse(text); validateProjectFile(project); setProjectImportProgress(58, 'Aplicando configuração, pontos e geometrias…'); await nextPaint(); const { assignedBlockingColors } = applyProjectFile(project); const contrastChanges = revalidateBlockingColors(); const colorNotice = [assignedBlockingColors ? ` ${assignedBlockingColors} ${assignedBlockingColors === 1 ? 'ponto de bloqueio recebeu' : 'pontos de bloqueio receberam'} cor aleatória por não tê-la no arquivo.` : '', contrastChanges.changed ? ` ${contrastChanges.changed} ${contrastChanges.changed === 1 ? 'ponto de bloqueio trocou' : 'pontos de bloqueio trocaram'} de cor para se destacar do fundo.` : '', contrastChanges.inadequate ? ` ${contrastChanges.inadequate} ${contrastChanges.inadequate === 1 ? 'ponto de bloqueio continua' : 'pontos de bloqueio continuam'} com pouco contraste; ${contrastChanges.inadequate === 1 ? 'mova-o' : 'mova-os'} para outra área.` : ''].join(''); if (Object.prototype.hasOwnProperty.call(project.meta || {}, 'blastNumber')) $('blastNumber').value = project.meta.blastNumber ?? ''; setProjectImportProgress(82, 'Atualizando listas, raios e prancha…'); await nextPaint(); annotateStructurePolygons(); renderStringList(); renderAreaList(); renderPointList(); render(); $('projectFileState').textContent = `Projeto importado · ${project.exportedAt ? new Date(project.exportedAt).toLocaleString('pt-BR') : 'data não informada'}.`; notify(`Arquivo de projeto importado. Confira a prancha antes de emitir.${colorNotice}`); setProjectImportProgress(100, 'Projeto carregado. Confira a prancha.'); await new Promise((resolve) => window.setTimeout(resolve, Math.max(0, 420 - (performance.now() - startedAt)))); } catch (error) { $('projectFileState').textContent = `Falha ao importar o arquivo de projeto: ${error.message}`; setProjectImportProgress(100, 'Não foi possível carregar este projeto.', { active: false, error: true }); notify(error.message, 'error'); await new Promise((resolve) => window.setTimeout(resolve, 900)); } finally { $('projectImportProgress').hidden = true; $('projectImportTrack').classList.remove('is-active'); $('projectImportProgress').classList.remove('is-error'); } }
function allEntities() { return [stringEntities(), ...state.areas.map((area) => area.entities || [])].flat(); }
function importedContour(parsed, radius) { const polygons = (parsed.entities || []).filter((entity) => (entity.points || []).length >= 3).map((entity) => { const ring = entity.points.map((point) => [point.x, point.y]); if (ring.length && (ring[0][0] !== ring[ring.length - 1][0] || ring[0][1] !== ring[ring.length - 1][1])) ring.push(ring[0]); return [ring]; }); const merged = unionContourPolygons(polygons); return merged.length ? { radius, polygons: merged } : null; }
// Raio geral: calculado só com as strings sem raio específico. Cada string com raio específico gera
// apenas os próprios círculos (specificRadiusContours), e por isso nunca entra nos dois cálculos.
// Cores dos raios específicos (v1.20.37): cada raio usa um tom sorteado da cor do seu tipo geral (pessoas: ciano; máquinas: verde).
function assignRadiusColors(visible) { const { reused } = assignSpecificRadiusColors(visible, { tones: state.config.report.specificRadiusColors }); if (reused && !state.radiusColorNoticeShown) notify('Há mais raios específicos do que tons disponíveis: alguns tons se repetem. Amplie as listas people/machine de specificRadiusColors no config.json.', 'error'); state.radiusColorNoticeShown = reused > 0; }
// Raio específico conversa com o geral do mesmo tipo (ver resolveRadiusDisplay). Se o recorte falhar, o aviso é visível e os dois conjuntos são mostrados sem recorte.
function displayRadiusContours(generalContours, specificContours, currentRadii) { try { return resolveRadiusDisplay(generalContours, specificContours, currentRadii); } catch (error) { notify(`Raio específico não pôde ser recortado pelo geral: ${error.message}`, 'error'); return [...generalContours, ...specificContours]; } }
// Pinta a bolinha de cor de cada raio específico com a cor atribuída (só quando o raio tem valor).
function paintRadiusSwatches() { document.querySelectorAll('.radius-color-swatch[data-string-id]').forEach((swatch) => { const item = state.strings.find((candidate) => candidate.id === swatch.dataset.stringId); const color = item?.radius?.specific && item.radius[swatch.dataset.kind] ? item.radius.colors?.[swatch.dataset.kind] : null; swatch.style.background = color || 'transparent'; swatch.style.borderColor = color || 'var(--line)'; }); }
function ensureContours(currentRadii = radii()) { const visible = visibleItems(state.strings); assignRadiusColors(visible); const key = `${visible.map((item) => `${item.id}=${specificRadiusKey(item)}`).join('|')}|${currentRadii.people}|${currentRadii.machine}|${state.importedRadiusContours.people?.sourceId || ''}|${state.importedRadiusContours.machine?.sourceId || ''}`; if (key !== state.contourKey) { const { general, specific } = splitStringsByRadius(visible); const generated = buildRadiusContours(flattenStringEntities(general), [currentRadii.people, currentRadii.machine]); const generalContours = [state.importedRadiusContours.people, state.importedRadiusContours.machine].filter(Boolean).length ? [state.importedRadiusContours.people || generated.find((item) => Number(item.radius) === Number(currentRadii.people)), state.importedRadiusContours.machine || generated.find((item) => Number(item.radius) === Number(currentRadii.machine))].filter(Boolean) : generated; state.radiusContours = displayRadiusContours(generalContours, specificRadiusContours(specific), currentRadii); state.contourKey = key; if (state.radiusContours.some((contour) => contour.fallback)) notify('Uma poligonal importada exigiu simplificação: o cerco foi preservado como um único contorno externo seguro.', 'error'); } }
function useGeneratedRadius(kind) { state.importedRadiusContours[kind] = null; state.contourKey = ''; const stateId = kind === 'people' ? 'peopleRadiusFileState' : 'machineRadiusFileState'; $(stateId).textContent = 'Usando o raio calculado a partir das strings.'; render(); notify(`Raio de ${kind === 'people' ? 'pessoas' : 'equipamentos'} recalculado pela distância informada.`); }
function ensureRadiusControls() { [['people', 'peopleRadiusFile'], ['machine', 'machineRadiusFile']].forEach(([kind, fileId]) => { const fileInput = $(fileId); const buttonId = `${kind}RadiusGeneratedButton`; if (!fileInput || $(buttonId)) return; const button = document.createElement('button'); button.id = buttonId; button.type = 'button'; button.className = 'radius-generated-button'; button.textContent = 'Usar distância do site'; fileInput.closest('.field')?.insertBefore(button, $(`${kind}RadiusFileState`)); }); }
function updateStatusBadges() { paintStructureThumbs(); [...state.areas, ...state.structures].forEach((area) => { const badge = document.querySelector(`[data-area-status="${CSS.escape(area.id)}"], [data-structure-status="${CSS.escape(area.id)}"]`); if (badge) { badge.textContent = area.status === 'evacuar' ? 'RAIO · EVACUAR' : 'FORA DO RAIO · LIBERADO'; badge.className = `area-status ${area.status}`; } }); }
function ensureStructureOverrideControls() { document.querySelectorAll('.structure-item').forEach((row) => { if (row.querySelector('[data-structure-override]')) return; const id = row.querySelector('[data-structure-status]')?.dataset.structureStatus; const structure = state.structures.find((candidate) => candidate.id === id); if (!structure) return; const select = document.createElement('select'); select.className = 'status-override'; select.dataset.structureOverride = id; select.title = `Classificação manual da estrutura ${structureNumber(structure)}`; [['', 'Automático'], ['evacuar', 'EVACUAR'], ['liberado', 'LIBERADO']].forEach(([value, label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; select.append(option); }); select.value = structure.statusOverride || ''; select.addEventListener('change', () => { structure.statusOverride = select.value || null; const overrides = readStatusOverrides(); if (structure.statusOverride) overrides[structureNumber(structure)] = structure.statusOverride; else delete overrides[structureNumber(structure)]; localStorage.setItem(STRUCTURE_STATUS_OVERRIDE_KEY, JSON.stringify(overrides)); renderAreaList(); render(); }); (row.querySelector('.structure-actions') || row).prepend(select); }); }
function updateMetrics(renderResult) { $('geometryCount').textContent = allEntities().length; $('endpointCount').textContent = renderResult.endpointCount; $('scaleWarning').textContent = renderResult.extentSource === 'manual' ? 'limites informados' : renderResult.extentSource === 'geometria-e-raios' ? 'geometria + raios' : renderResult.extentSource === 'georreferenciado' ? 'GeoTIFF georreferenciada + raios' : 'extensão automática'; $('extentState').textContent = renderResult.extentSource === 'manual' ? 'Extensão manual ativa. Revise os quatro limites antes de emitir.' : renderResult.extentSource === 'georreferenciado' ? 'Extensão automática inclui a geometria dos raios sobre o ortomosaico georreferenciado.' : renderResult.extentSource === 'geometria-e-raios' ? 'Extensão automática inclui strings, áreas e os raios carregados.' : 'Extensão automática calculada a partir dos dados carregados.'; $('statusText').textContent = state.strings.length || state.areas.length ? 'Dados prontos para conferência' : 'Aguardando dados'; updateStatusBadges(); }
function render() { if (!state.config) return; ensureStructureOverrideControls(); ensureContours(); paintRadiusSwatches(); const reportModel = model(); state.lastRender = drawReport($('reportCanvas'), reportModel, state.config); drawNoticeTable($('noticeCanvas'), reportModel, state.config); updateMetrics(state.lastRender); }

// ROMPAD: status do ponto 04 (liberado, bloqueado ou não se aplica). O ícone é escolhido pelo status e desenhado no croqui e no PDF.
const ROMPAD_STATUSES = ['liberado', 'bloqueado', 'nao-aplica'];
function rompadModel() {
  const config = state.config.rompad; const status = $('rompadStatus')?.value || 'nao-aplica';
  return { status, icon: state.rompadIcons[status] || null, legendLabel: config.legendLabels?.[status] || null, structureId: config.structureId, maxBoxFraction: config.maxBoxFraction, gapPx: config.gapPx, minSizePx: config.minSizePx };
}
// Interditados e Nº do dia: a planilha é a fonte da verdade. Os dois passam pela mesma fila de gravação (uma por vez).
// Os interditados regravam a lista inteira a cada alteração; o Nº do dia grava só o número e a data do aviso.
// Enquanto a leitura dos interditados não tiver sido feita com sucesso, a gravação deles fica bloqueada.
function interditadosConfig() { return state.config?.interditados || null; }
function diaDesmonteConfig() { return state.config?.interditados?.diaDesmonte || null; }
function setInterditadosStatus(kind, message) { const element = $('interditadoSyncState'); if (!element) return; element.textContent = message; element.className = `save-state${kind === 'error' ? ' dirty' : ''}`; }
function setDiaDesmonteStatus(kind, message) { const element = $('blastNumberSyncState'); if (!element) return; element.textContent = message; element.className = `save-state${kind === 'error' || kind === 'invalid' ? ' dirty' : ''}`; }
// Texto do indicador do Nº do dia. Erro ou campo inválido mostram também o último valor gravado, que não se perde.
function renderDiaDesmonteStatus(kind, detail = '') {
  const config = diaDesmonteConfig(); if (!config) return;
  const summary = formatDiaDesmonteSummary(state.diaDesmonteSaved, config);
  const lastText = summary ? `${config.lastLabel}: ${summary}` : config.emptyLabel;
  const sentence = String(detail).replace(/[.\s]+$/, '');
  const messages = {
    loading: config.loadingLabel,
    saving: config.savingLabel,
    saved: lastText,
    invalid: `${detail} ${lastText}`,
    readError: `${config.readErrorLabel}: ${sentence}. ${lastText}`,
    error: `${config.errorLabel}: ${sentence}. ${lastText}`,
  };
  setDiaDesmonteStatus(kind, messages[kind] || lastText);
}
function jsonpRequest(url, timeoutMs, callbackName) {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    const timeout = window.setTimeout(() => { cleanup(); reject(new Error('A planilha dos interditados não respondeu a tempo.')); }, timeoutMs);
    const cleanup = () => { window.clearTimeout(timeout); delete window[callbackName]; script.remove(); };
    window[callbackName] = (payload) => { cleanup(); resolve(payload); };
    script.onerror = () => { cleanup(); reject(new Error('Não foi possível acessar a planilha dos interditados.')); };
    script.src = url;
    document.head.append(script);
  });
}
function fetchInterditadosPayload() {
  const config = interditadosConfig();
  const problem = interditadosSetupProblem(config);
  if (problem) return Promise.reject(new Error(problem));
  const url = new URL(config.endpoint);
  const callbackName = `__interditados_${Date.now()}_${Math.random().toString(36).slice(2)}`;
  url.searchParams.set('action', 'getInterditados'); url.searchParams.set('callback', callbackName); url.searchParams.set('t', String(Date.now()));
  return jsonpRequest(url.toString(), config.timeoutMs, callbackName);
}
// Aplica o Nº do dia lido da planilha. Só preenche o campo quando ele está vazio; campo já preenchido não é sobrescrito.
// Em caso de erro, o último valor válido continua valendo (state.diaDesmonteSaved só muda com leitura bem-sucedida).
function applyDiaDesmontePayload(payload) {
  const config = diaDesmonteConfig();
  state.diaDesmonteSupported = payload?.diaDesmonte !== undefined;
  try {
    const saved = parseDiaDesmontePayload(payload?.diaDesmonte, config);
    state.diaDesmonteSaved = saved;
    const fill = resolveDiaDesmonteFill($('blastNumber').value, saved);
    if (fill !== null) { $('blastNumber').value = fill; if (saved.data) $('date').value = saved.data; render(); }
    renderDiaDesmonteStatus('saved');
    return true;
  } catch (error) {
    renderDiaDesmonteStatus('readError', error.message);
    notify(`Nº do dia não lido da planilha: ${error.message}`, 'error');
    return false;
  }
}
async function loadInterditadosFromSheet() {
  const config = interditadosConfig();
  const problem = interditadosSetupProblem(config);
  if (problem) { state.interditadoLoaded = false; setInterditadosStatus('error', problem); renderDiaDesmonteStatus('readError', problem); return false; }
  setInterditadosStatus('loading', 'Lendo interditados da planilha…');
  renderDiaDesmonteStatus('loading');
  let payload;
  try { payload = await fetchInterditadosPayload(); }
  catch (error) {
    state.interditadoLoaded = false;
    setInterditadosStatus('error', `Interditados não carregados: ${error.message}`);
    renderDiaDesmonteStatus('readError', error.message);
    notify(`Interditados não carregados: ${error.message}`, 'error');
    return false;
  }
  applyDiaDesmontePayload(payload);
  try {
    const parsed = parseInterditadosPayload(payload, { maxLabelLength: state.config.validation.maxLabelLength, maxPoints: config.maxPoints });
    state.interditadoPoints = parsed.points;
    state.interditadoLoaded = true;
    setInterditadosStatus('saved', `${parsed.points.length} interditado(s) lidos da planilha`);
    renderPointList(); render();
    return true;
  } catch (error) {
    state.interditadoLoaded = false;
    setInterditadosStatus('error', `Interditados não carregados: ${error.message}`);
    notify(`Interditados não carregados: ${error.message}`, 'error');
    return false;
  }
}
async function reloadInterditados() {
  if (state.sheetWriteRun) { notify('Aguarde a gravação em andamento terminar antes de recarregar.', 'error'); return; }
  if (state.placementMode === 'interdicted' || state.placementMode?.kind === 'interdicted') { state.placementMode = null; state.pointPlacementSessionPoints = []; $('reportCanvas').classList.remove('placing-point'); renderPointPlacementControls(); }
  closePointPopover();
  if (await loadInterditadosFromSheet()) notify('Interditados recarregados da planilha.');
}
// Fila única da planilha: pedidos se juntam e entram na rodada seguinte com os dados atuais. Uma gravação por vez.
// O Promise.resolve().then evita que a rodada termine antes de a referência ser guardada.
function enqueueSheetWrite(kind) {
  state.sheetWriteRequests.add(kind);
  if (!state.sheetWriteRun) state.sheetWriteRun = Promise.resolve().then(runSheetWrites);
  return state.sheetWriteRun;
}
async function runSheetWrites() {
  try {
    while (state.sheetWriteRequests.size) {
      const [kind] = state.sheetWriteRequests;
      state.sheetWriteRequests.delete(kind);
      if (kind === 'interditados') await publishInterditados(); else await publishDiaDesmonte();
    }
  } finally { state.sheetWriteRun = null; }
}
function saveInterditados() {
  if (!state.interditadoLoaded) { setInterditadosStatus('error', 'Gravação bloqueada: a planilha ainda não foi lida.'); notify('Os interditados ainda não foram lidos da planilha. A gravação foi bloqueada para não sobrescrever os dados.', 'error'); return Promise.resolve(); }
  return enqueueSheetWrite('interditados');
}
// Envia uma gravação pelo formulário (iframe oculto) e confirma só quando a planilha devolve o saveId enviado.
async function submitSheetPayload(body) {
  const config = interditadosConfig();
  const problem = interditadosSetupProblem(config);
  if (problem) throw new Error(problem);
  const saveId = newSaveId();
  const iframe = document.createElement('iframe'); iframe.name = `sheetSave_${saveId}`; iframe.hidden = true;
  const form = document.createElement('form'); form.method = 'POST'; form.action = config.endpoint; form.target = iframe.name; form.hidden = true;
  const field = document.createElement('input'); field.name = 'payload'; field.value = JSON.stringify({ ...body, token: config.writeToken, saveId }); form.append(field);
  document.body.append(iframe, form);
  try {
    form.submit();
    const deadline = Date.now() + config.timeoutMs * 3;
    let lastError = null;
    while (Date.now() < deadline) {
      await new Promise((resolve) => window.setTimeout(resolve, 900));
      try {
        const latest = await fetchInterditadosPayload();
        if (latest?.ok && latest.lastSaveId === saveId) return;
        lastError = new Error(latest?.error || 'a planilha ainda não confirmou a gravação');
      } catch (error) { lastError = error; }
    }
    throw new Error(lastError?.message || 'a planilha não confirmou a gravação');
  } finally { iframe.remove(); form.remove(); }
}
async function publishInterditados() {
  try {
    const points = serializeInterditadosPoints(state.interditadoPoints, { maxLabelLength: state.config.validation.maxLabelLength, maxPoints: interditadosConfig().maxPoints });
    setInterditadosStatus('saving', 'Salvando na planilha…');
    await submitSheetPayload({ action: 'saveInterditados', points });
    const time = new Date().toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
    setInterditadosStatus('saved', `Salvo na planilha às ${time} · ${points.length} interditado(s)`);
  } catch (error) {
    setInterditadosStatus('error', `Não confirmado na planilha: ${error.message}. Use Recarregar da planilha para ver o que está salvo.`);
    notify(`Interditados não gravados: ${error.message}`, 'error');
  }
}
// Agenda a gravação do Nº do dia após o atraso de config (diaDesmonte.debounceMs), para não gravar a cada tecla.
function scheduleDiaDesmonteSave() {
  const config = diaDesmonteConfig(); if (!config) return;
  window.clearTimeout(state.diaDesmonteTimer);
  state.diaDesmonteTimer = window.setTimeout(() => { state.diaDesmonteTimer = 0; void enqueueSheetWrite('diaDesmonte'); }, config.debounceMs);
}
// Campo vazio não grava nada. Campo inválido não grava e aparece na tela. Valor igual ao já gravado não gera gravação.
async function publishDiaDesmonte() {
  const config = diaDesmonteConfig();
  let body;
  try {
    const numero = parseDiaDesmonteNumber($('blastNumber').value, config);
    if (numero === null) return;
    body = buildDiaDesmonteSaveBody({ numero, data: $('date').value }, config);
  } catch (error) { renderDiaDesmonteStatus('invalid', error.message); return; }
  if (isSameDiaDesmonte(body.diaDesmonte, state.diaDesmonteSaved)) { renderDiaDesmonteStatus('saved'); return; }
  if (!state.diaDesmonteSupported) { renderDiaDesmonteStatus('error', DIA_DESMONTE_REPUBLISH_MESSAGE); notify(`Nº do dia não gravado: ${DIA_DESMONTE_REPUBLISH_MESSAGE}`, 'error'); return; }
  renderDiaDesmonteStatus('saving');
  try {
    await submitSheetPayload(body);
    state.diaDesmonteSaved = body.diaDesmonte;
    renderDiaDesmonteStatus('saved');
  } catch (error) {
    renderDiaDesmonteStatus('error', error.message);
    notify(`Nº do dia não gravado: ${error.message}`, 'error');
  }
}
function loadImageBlob(blob) { return new Promise((resolve, reject) => { const image = new Image(); image.onload = () => { URL.revokeObjectURL(image.src); resolve(image); }; image.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.')); image.src = URL.createObjectURL(blob); }); }
function loadTransparentIcon(blob) { return loadImageBlob(blob).then((image) => { const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth || image.width; canvas.height = image.naturalHeight || image.height; const context = canvas.getContext('2d'); context.drawImage(image, 0, 0); const pixels = context.getImageData(0, 0, canvas.width, canvas.height); const { data, width, height } = pixels; const visited = new Uint8Array(width * height); const queue = []; const isWhite = (offset) => data[offset] > 248 && data[offset + 1] > 248 && data[offset + 2] > 248; const enqueue = (x, y) => { if (x < 0 || y < 0 || x >= width || y >= height) return; const index = y * width + x; if (visited[index]) return; visited[index] = 1; const offset = index * 4; if (isWhite(offset)) queue.push(index); }; for (let x = 0; x < width; x += 1) { enqueue(x, 0); enqueue(x, height - 1); } for (let y = 1; y < height - 1; y += 1) { enqueue(0, y); enqueue(width - 1, y); } for (let cursor = 0; cursor < queue.length; cursor += 1) { const index = queue[cursor]; data[index * 4 + 3] = 0; const x = index % width; const y = Math.floor(index / width); enqueue(x - 1, y); enqueue(x + 1, y); enqueue(x, y - 1); enqueue(x, y + 1); } context.putImageData(pixels, 0, 0); return canvas; }); }
// Lê a GeoTIFF no nível de resolução definido em config.json (orthomosaicDecode.maxSidePx), sem reduzir além do tamanho impresso do mapa.
function decodeOrtho(source, name) { return decodeGeoTiff(source, { maxSidePx: state.config.orthomosaicDecode.maxSidePx, name }); }
// Ortomosaico do catálogo: usa a cópia local quando o servidor confirma a mesma versão; senão baixa (com progresso) e decodifica.
async function loadCatalogLayer(item, onProgress) { const { blob } = await loadOrthoSource(item.path, { onProgress }); return decodeOrtho(blob, item.path.split('/').pop()); }
async function handleBackground(file) { const extension = file.name.toLowerCase().split('.').pop(); const image = ['tif', 'tiff'].includes(extension) ? await decodeOrtho(file) : { image: await loadImageBlob(file), bounds: null, name: file.name }; state.baseImages = [...(state.baseImages || []), image]; state.orthoLayers = [...(state.orthoLayers || []), image]; state.baseImage = image; $('backgroundState').textContent = `${state.baseImages.length} imagem(ns) em camadas${image.bounds ? ' · GeoTIFF georreferenciada.' : '.'}`; render(); }
function populateOrthoCatalog() { const select = $('orthomosaicSelect'); select.innerHTML = ''; (state.config.ortomosaicos || []).forEach((item) => { const option = document.createElement('option'); option.value = item.id; option.textContent = `${item.label}${state.savedOverrideIds.has(item.id) ? ' · atualização local' : ''}`; select.append(option); }); }
function selectedOrtho() { return (state.config.ortomosaicos || []).find((item) => item.id === $('orthomosaicSelect').value); }
async function loadCatalogOrthomosaic(item = selectedOrtho()) { if (!item) throw new Error('Nenhum ortomosaico foi configurado no catálogo.'); let image = state.orthoOverrides.get(item.id); let local = Boolean(image); if (!image && state.savedOverrideIds.has(item.id)) { const saved = await getOrthoOverride(item.id); if (saved?.blob) { image = await decodeOrtho(saved.blob); image.name = saved.fileName || image.name; state.orthoOverrides.set(item.id, image); local = true; } } const layer = image || await loadCatalogLayer(item); layer.catalogId = item.id; state.baseImages = [...(state.baseImages || []), layer]; state.orthoLayers = [...(state.orthoLayers || []), layer]; state.baseImage = layer; $('backgroundState').textContent = `${state.baseImages.length} imagem(ns) em camadas · último: ${item.label}${local ? ' · substituição local ativa.' : ''}`; $('basemapState').textContent = 'Pronto · sem chave'; $('basemapState').className = 'status-pill muted'; render(); notify(`Ortomosaico adicionado: ${item.label}.`); }
async function loadProjectGeoTiff() { await loadCatalogOrthomosaic((state.config.ortomosaicos || [])[0]); }
async function loadAllCatalogOrthomosaics(onProgress) { const entries = state.config.ortomosaicos || []; if (!entries.length) throw new Error('Nenhum ortomosaico foi configurado no catálogo.'); let completed = 0; const progress = entries.map(() => ({ loaded: 0, total: 0 })); const report = () => onProgress?.({ done: completed, total: entries.length, loaded: progress.reduce((sum, part) => sum + part.loaded, 0), bytes: progress.reduce((sum, part) => sum + part.total, 0) }); const images = (await Promise.all(entries.map(async (item, index) => { try { let image = state.orthoOverrides.get(item.id); if (!image && state.savedOverrideIds.has(item.id)) { const saved = await getOrthoOverride(item.id); if (saved?.blob) { image = await decodeOrtho(saved.blob); image.name = saved.fileName || image.name; state.orthoOverrides.set(item.id, image); } } const layer = image || await loadCatalogLayer(item, (loaded, total) => { progress[index] = { loaded, total }; report(); }); layer.catalogId = item.id; return layer; } catch (error) { notify(`${item.label}: ${error.message}`, 'error'); return null; } finally { completed += 1; report(); } }))).filter(Boolean); if (!images.length) throw new Error('Nenhum ortomosaico pôde ser carregado.'); state.orthoLayers = images; state.baseImages = images; state.baseImage = images[0]; $('backgroundState').textContent = `${images.length} ortomosaico(s) exibido(s) como camadas georreferenciadas.`; render(); notify(`${images.length} ortofoto(s) carregada(s) no mapa.`); }
async function replaceCatalogOrthomosaic(file) { const item = selectedOrtho(); if (!item) throw new Error('Selecione primeiro qual ortomosaico será substituído.'); if (file.size > state.config.validation.maxDxfBytes * 4) throw new Error('O ortomosaico excede o limite de 200 MB.'); const decoded = await decodeOrtho(file); await saveOrthoOverride(item.id, file, { fileName: file.name }); state.savedOverrideIds.add(item.id); state.orthoOverrides.set(item.id, { ...decoded, name: file.name, catalogId: item.id }); populateOrthoCatalog(); $('orthomosaicSelect').value = item.id; state.baseImage = state.orthoOverrides.get(item.id); state.orthoLayers = [state.baseImage]; state.baseImages = [state.baseImage]; $('backgroundState').textContent = `${file.name} · substituição local de ${item.label}.`; render(); notify(`Ortomosaico substituído e salvo nesta máquina: ${item.label}.`); }
async function restoreCatalogOrthomosaic() { const item = selectedOrtho(); if (!item) throw new Error('Selecione primeiro qual ortomosaico será restaurado.'); await removeOrthoOverride(item.id); state.savedOverrideIds.delete(item.id); state.orthoOverrides.delete(item.id); populateOrthoCatalog(); $('orthomosaicSelect').value = item.id; await loadCatalogOrthomosaic(item); notify(`Original restaurado: ${item.label}.`); }
function satelliteBounds() { ensureContours(); const candidates = [...(state.orthoLayers || []).map((entry) => entry?.bounds), boundsOf(stringEntities()), ...state.areas.map((area) => boundsOf(area.entities || [])), boundsOfContours(state.radiusContours)]; const padded = paddedBounds(mergeBounds(candidates.filter(Boolean)), 0.08); const map = state.config?.report?.map; return fitBoundsToAspect(padded, map?.width / map?.height || 1); }
async function loadAutomaticSatellite() { const bounds = satelliteBounds(); if (!bounds) throw new Error('Carregue primeiro um GeoTIFF ou uma geometria para definir a extensão do satélite.'); const worldWidth = Math.max(bounds.maxX - bounds.minX, 1); const worldHeight = Math.max(bounds.maxY - bounds.minY, 1); let width = 1600; let height = Math.max(700, Math.round(width * worldHeight / worldWidth)); if (height > 2000) { height = 2000; width = Math.max(700, Math.round(height * worldWidth / worldHeight)); } const params = new URLSearchParams({ bbox: [bounds.minX, bounds.minY, bounds.maxX, bounds.maxY].join(','), bboxSR: PROJECT_CRS.replace('EPSG:', ''), imageSR: PROJECT_CRS.replace('EPSG:', ''), size: `${width},${height}`, format: 'jpg', transparent: 'false', f: 'image' }); const response = await fetch(`https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/export?${params}`); if (!response.ok) throw new Error('O fundo satelital automático não respondeu. A prancha continuará disponível com o GeoTIFF local.'); const image = await loadImageBlob(await response.blob()); state.baseImage = { image, bounds, sourceCrs: PROJECT_CRS, projectCrs: PROJECT_CRS, name: 'Esri World Imagery' }; state.baseImages = [state.baseImage, ...(state.orthoLayers || []).filter((entry) => entry !== state.baseImage)]; $('basemapState').textContent = 'Esri World Imagery ativo · EPSG:5534'; $('basemapState').className = 'status-pill online'; $('backgroundState').textContent = `Fundo satelital automático cobrindo todo o croqui${state.orthoLayers?.length ? ` atrás de ${state.orthoLayers.length} ortofoto(s)` : ''}.`; render(); notify('Fundo satelital automático ajustado ao croqui em EPSG:5534.'); }
async function loadAutomaticSatelliteWithRetry() { let lastError; for (let attempt = 0; attempt < 2; attempt += 1) { try { await loadAutomaticSatellite(); return; } catch (error) { lastError = error; if (attempt === 0) await new Promise((resolve) => window.setTimeout(resolve, 700)); } } throw lastError; }
async function applyDefaultPreset() {
  const preset = state.config.defaultPreset || {};
  if (preset.peopleRadius != null) $('peopleRadius').value = preset.peopleRadius;
  if (preset.machineRadius != null) $('machineRadius').value = preset.machineRadius;
  $('observation').value = preset.observation || DEFAULT_OBSERVATION;
  $('time').value = preset.time ?? '';
  $('firingPointSize').value = preset.pointIconSizes?.firing || 48;
  $('blockingPointSize').value = preset.pointIconSizes?.blocking || 25;
  $('cardPointSize').value = preset.pointIconSizes?.card || 30;
  $('areaNumberSize').value = preset.areaNumberSize || 10;
  if (preset.loadAllOrthomosaics) {
    await loadAllCatalogOrthomosaics(({ done, total, loaded, bytes }) => {
      const fraction = bytes ? loaded / bytes : done / total;
      const megabytes = (value) => (value / 1048576).toFixed(0);
      const sizeText = bytes ? ` · ${megabytes(loaded)} de ${megabytes(bytes)} MB` : '';
      setLoadingProgress(35 + 25 * fraction, `Carregando ortomosaicos (${done} de ${total} prontos${sizeText})…`);
    });
  }
  if (preset.loadProjectStrings) { setLoadingProgress(60, 'Importando poligonais de desmonte…'); await loadBundledStrings(); }
  if (preset.loadProjectAreas) { setLoadingProgress(75, 'Carregando áreas e estruturas…'); await loadBundledAreas(); }
  setLoadingProgress(88, 'Preparando o fundo do mapa…');
  if (preset.loadSatelliteBackground && state.baseImage?.bounds) { try { await loadAutomaticSatelliteWithRetry(); } catch (error) { $('basemapState').textContent = 'GeoTIFF local'; $('basemapState').className = 'status-pill muted'; notify(`Fundo automático indisponível: ${error.message}`, 'error'); } }
}
// Furos (POINT, CIRCLE pequeno ou LINE sem comprimento, como no OPIT) viram o contorno que passa pelo centro dos furos da extremidade.
async function handleStrings(files) { const messages = []; let hasError = false; for (const file of files) { try { if (file.size > state.config.validation.maxDxfBytes) throw new Error('O DXF excede o limite de 50 MB.'); const { notices, ...parsed } = convertHoleEntities(parseDxf(await file.text()), state.config.holeStrings); state.strings.push({ id: `${file.name}-${file.lastModified}-${Math.random()}`, name: file.name, label: file.name.replace(/\.[^.]+$/, ''), blastType: 'production', ...parsed }); notices.forEach((notice) => messages.push(`${file.name}: ${notice}`)); } catch (error) { hasError = true; messages.push(`${file.name}: ${error.message}`); } } renderStringList(); state.contourKey = ''; render(); if (messages.length) notify(messages.join(' '), hasError ? 'error' : ''); }
async function parseAreaFile(file) { if (file.size > state.config.validation.maxDxfBytes) throw new Error(`O arquivo ${file.name} excede o limite de 50 MB.`); const extension = file.name.toLowerCase().split('.').pop(); const parsed = extension === 'dxf' ? parseDxf(await file.text()) : parseGeoJson(await file.text()); return { id: `${file.name}-${file.lastModified}-${Math.random()}`, name: file.name, label: file.name.replace(/\.[^.]+$/, ''), status: 'liberado', ...parsed, entities: dedupeEntities(parsed.entities) }; }
async function handleRadiusDxf(file, kind) { if (!file) return; if (file.size > state.config.validation.maxDxfBytes) throw new Error('O DXF do raio excede o limite de 50 MB.'); const parsed = parseDxf(await file.text()); const radius = radii()[kind]; const contour = importedContour(parsed, radius); if (!contour) throw new Error('O DXF do raio não contém uma poligonal fechada válida.'); contour.kind = kind; contour.sourceId = `${kind}-${file.name}-${file.lastModified}`; state.importedRadiusContours[kind] = contour; state.contourKey = ''; $(kind === 'people' ? 'peopleRadiusFileState' : 'machineRadiusFileState').textContent = `${file.name} · DXF importado`; render(); notify(`Raio de ${kind === 'people' ? 'pessoas' : 'equipamentos'} importado do DXF.`); }
async function loadBundledStrings() { const entries = state.config.poligonaisProjeto || []; if (!entries.length) throw new Error('Nenhuma poligonal de projeto foi configurada.'); let loaded = 0; for (const entry of entries) { try { const response = await fetch(entry.path); if (!response.ok) throw new Error('arquivo não disponível'); const parsed = parseDxf(await response.text()); state.strings.push({ id: `project-string-${entry.id}-${Date.now()}-${Math.random()}`, name: entry.path, label: entry.label, blastType: 'production', ...parsed }); loaded += 1; } catch (error) { notify(`${entry.label}: ${error.message}`, 'error'); } } if (!loaded) throw new Error('Nenhuma poligonal de projeto pôde ser importada.'); renderStringList(); state.contourKey = ''; render(); notify(`${loaded} poligonal(is) do projeto importada(s).`); }
async function loadStructureCatalog() {
  if (state.publishedStructures.length) return;
  const path = state.config.defaultPreset?.structureCatalog || state.config.structureCatalog;
  if (!path) throw new Error('O catálogo de estruturas não foi configurado.');
  const response = await fetch(path, { cache: 'no-store' });
  if (!response.ok) throw new Error('O catálogo de estruturas não está disponível.');
  state.structureCatalog = await response.json();
  const bundledStructures = (state.structureCatalog.structures || []).map(normalizeStructure);
  try {
    const online = await loadOnlineCatalog();
    const onlineStructures = online.structures.map(normalizeStructure);
    // The workbook import is the authoritative release for this project. Keep
    // an older online catalog from silently replacing the newly supplied
    // names, IDs, XY positions, and compound structures.
    const sameIds = onlineStructures.length === bundledStructures.length
      && onlineStructures.every((structure, index) => structure.id === bundledStructures[index]?.id);
    state.publishedStructures = sameIds ? onlineStructures : bundledStructures;
    state.onlineRevision = online.revision || null;
    state.onlineCatalogStatus = sameIds ? 'online' : 'fallback';
  } catch (error) {
    const saved = readSavedStructures();
    const cached = saved && bundledStructures.every((structure) => saved.some((record) => record.id === structure.id)) ? saved : null;
    state.publishedStructures = (cached || bundledStructures).map(normalizeStructure);
    state.onlineCatalogStatus = 'fallback';
    if (!cached) notify(`Catálogo online indisponível. Usando a versão publicada no site: ${error.message}`, 'error');
  }
  state.structures = applyStatusOverrides(state.publishedStructures.map(runtimeStructure));
  state.structuresDirty = false;
  annotateStructurePolygons();
  updateStructureSaveState();
}
async function loadBundledAreas() { const entries = state.config.areasProjeto || []; if (!entries.length) throw new Error('Nenhuma área de projeto foi configurada.'); let loaded = 0; if (!state.areas.length) for (const entry of entries) { try { const response = await fetch(entry.path); if (!response.ok) throw new Error('arquivo não disponível'); const parsed = parseDxf(await response.text()); state.areas.push({ id: `project-area-${entry.id}-${Date.now()}-${Math.random()}`, catalogId: entry.id, name: entry.path, label: entry.label, status: 'liberado', ...parsed, entities: dedupeEntities(parsed.entities) }); loaded += 1; } catch (error) { notify(`${entry.label}: ${error.message}`, 'error'); } } await loadStructureCatalog(); if (!loaded && !state.areas.length) throw new Error('Nenhuma área de projeto pôde ser importada.'); renderAreaList(); render(); if (loaded) notify(`${loaded} base(s) de áreas e ${state.structures.length} estruturas importadas.`); }
function stringThumbColor(item) { const colors = state.config?.report?.colors || {}; return colors[item?.blastType] || colors.ink; }
function syncStringThumbLabel(element, item) { const label = item.label || item.name || 'string'; element.title = label; element.setAttribute('aria-label', `Prévia geométrica de ${label}`); }
function paintStringThumb(element, item) { element.innerHTML = stringThumbnailSvg(item, { color: stringThumbColor(item) }); syncStringThumbLabel(element, item); }
function stringThumbElement(item) { const element = document.createElement('div'); element.className = 'string-thumb'; element.setAttribute('role', 'img'); paintStringThumb(element, item); return element; }
function renderStringList() { const container = $('stringList'); container.innerHTML = ''; if (!state.strings.length) { container.innerHTML = '<div class="empty-state">Nenhuma poligonal carregada.</div>'; return; } state.strings.forEach((item) => { const row = document.createElement('div'); row.className = `string-item${item.hidden ? ' is-hidden' : ''}`; const thumb = stringThumbElement(item); const copy = document.createElement('div'); copy.className = 'string-item-copy'; const select = document.createElement('select'); select.className = 'string-type-select'; select.setAttribute('aria-label', `Tipo da poligonal ${item.name}`); Object.entries(BLAST_TYPES).forEach(([value, label]) => { const option = document.createElement('option'); option.value = value; option.textContent = label; option.selected = item.blastType === value; select.append(option); }); select.addEventListener('change', () => { item.blastType = select.value; paintStringThumb(thumb, item); render(); }); const input = document.createElement('input'); input.value = item.label; input.maxLength = state.config.validation.maxLabelLength; input.setAttribute('aria-label', `Nome da poligonal ${item.name}`); input.addEventListener('input', () => { item.label = input.value; syncStringThumbLabel(thumb, item); render(); }); const meta = document.createElement('small'); if (item.holes) { const contours = item.holes.contours === 1 ? '1 contorno' : `${item.holes.contours} contornos`; meta.textContent = `${item.holes.count.toLocaleString('pt-BR')} furos · ${contours} · ${item.sourceType.toUpperCase()}`; meta.title = `Contorno gerado a partir dos furos: ${item.holes.contourVertices} vértices.`; } else { meta.textContent = `${item.entities.length} entidades · ${item.sourceType.toUpperCase()}`; } const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-button'; remove.textContent = '×'; remove.title = `Remover ${item.name}`; remove.addEventListener('click', () => { state.strings = state.strings.filter((candidate) => candidate.id !== item.id); state.contourKey = ''; renderStringList(); render(); }); const visibility = visibilityButton(item, `poligonal ${item.label || item.name}`, () => { state.contourKey = ''; renderStringList(); render(); }); copy.append(select, input, meta, stringRadiusControl(item)); row.append(thumb, copy, visibility, remove); container.append(row); }); }
// Raio específico da poligonal (v1.20.37): a caixa liga o cálculo próprio; vazio não desenha o raio daquele tipo.
function stringRadiusControl(item) {
  item.radius = normalizeStringRadius(item.radius);
  const wrap = document.createElement('div'); wrap.className = 'string-radius';
  const toggle = document.createElement('label'); toggle.className = 'radius-reduced-toggle';
  const check = document.createElement('input'); check.type = 'checkbox'; check.checked = item.radius.specific; check.setAttribute('aria-label', `Raio específico da poligonal ${item.name}`);
  toggle.append(check, ' Raio específico');
  const fields = document.createElement('div'); fields.className = 'string-radius-fields'; fields.hidden = !item.radius.specific;
  // Sem nenhum valor a poligonal sai do raio geral e não gera cerco: o aviso evita que isso passe despercebido.
  const note = document.createElement('small'); note.className = 'string-radius-note';
  const updateNote = () => { const empty = item.radius.specific && !item.radius.people && !item.radius.machine; note.textContent = empty ? 'Sem raio informado: esta poligonal não gera cerco.' : ''; note.hidden = !empty; };
  ['people', 'machine'].forEach((kind) => {
    const kindLabel = kind === 'people' ? 'pessoas' : 'máquinas';
    const label = document.createElement('label'); const caption = document.createElement('span'); const swatch = document.createElement('i'); swatch.className = 'radius-color-swatch'; swatch.dataset.stringId = item.id; swatch.dataset.kind = kind; caption.append(swatch, kind === 'people' ? ' Pessoas (m)' : ' Máquinas (m)');
    const input = document.createElement('input'); input.type = 'number'; input.min = '0'; input.step = '1'; input.value = item.radius[kind] ?? ''; input.placeholder = 'sem raio'; input.setAttribute('aria-label', `Raio específico de ${kindLabel} da poligonal ${item.name}`);
    input.addEventListener('input', () => { if (input.validity.badInput) return; try { item.radius[kind] = parseSpecificRadius(input.value, kind); } catch (error) { notify(error.message, 'error'); return; } state.contourKey = ''; updateNote(); render(); });
    label.append(caption, input); fields.append(label);
  });
  check.addEventListener('change', () => { item.radius.specific = check.checked; fields.hidden = !check.checked; state.contourKey = ''; updateNote(); render(); });
  wrap.append(toggle, fields, note); updateNote(); return wrap;
}
function renderAreaList() { updateStructureSourceLabel(); const container = $('areaList'); container.innerHTML = ''; if (state.structures.length) { const summary = document.createElement('div'); summary.className = 'structure-summary'; summary.textContent = `${state.structures.length} estruturas nomeadas · classificação automática pelos raios`; container.append(summary); state.structures.forEach((structure) => { const row = document.createElement('div'); row.className = 'area-item structure-item'; const thumb = structureThumbElement(structure); const copy = document.createElement('div'); copy.className = 'area-item-copy'; if (isAdmin()) { const input = document.createElement('input'); input.value = structure.name; input.maxLength = state.config.validation.maxLabelLength; input.setAttribute('aria-label', `Nome da estrutura ${structureNumber(structure)}`); input.addEventListener('input', () => { structure.name = input.value; markStructuresDirty(); render(); }); copy.append(input); } else { const name = document.createElement('strong'); name.textContent = `${structureNumber(structure)}  ${structure.name}`; copy.append(name); } const meta = document.createElement('small'); meta.textContent = structure.worldX != null ? 'Posição ajustada manualmente · clique no croqui para substituir' : 'Posição extraída do PDF'; copy.append(meta); const badge = document.createElement('span'); badge.dataset.structureStatus = structure.id; badge.className = `area-status ${structure.status}`; badge.textContent = structure.status === 'evacuar' ? 'RAIO · EVACUAR' : 'FORA DO RAIO · LIBERADO'; const actions = document.createElement('div'); actions.className = 'structure-actions'; row.append(thumb, copy, badge, actions); if (isAdmin()) { const move = document.createElement('button'); move.type = 'button'; move.className = 'edit-button'; move.textContent = 'Mover'; move.title = `Mover ${structureNumber(structure)} no croqui`; move.addEventListener('click', () => activatePlacement({ type: 'structure', structureId: structure.id })); const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-button'; remove.textContent = '×'; remove.title = `Remover ${structureNumber(structure)}`; remove.addEventListener('click', () => { if (!window.confirm(`Remover a estrutura ${structureNumber(structure)} · ${structure.name}?`)) return; state.structures = state.structures.filter((candidate) => candidate.id !== structure.id); markStructuresDirty(); renderAreaList(); render(); notify('Estrutura removida da edição local.'); }); actions.append(move, remove); } container.append(row); }); return; } if (!state.areas.length) { container.innerHTML = '<div class="empty-state">Nenhuma área carregada.</div>'; return; } state.areas.forEach((area) => { const row = document.createElement('div'); row.className = 'area-item'; const copy = document.createElement('div'); copy.className = 'area-item-copy'; const input = document.createElement('input'); input.value = area.label; input.maxLength = state.config.validation.maxLabelLength; input.setAttribute('aria-label', `Nome da área ${area.name}`); input.addEventListener('input', () => { area.label = input.value; render(); }); const meta = document.createElement('small'); meta.textContent = `${area.entities.length} entidades · classificação automática`; copy.append(input, meta); const badge = document.createElement('span'); badge.dataset.areaStatus = area.id; badge.className = `area-status ${area.status}`; badge.textContent = area.status === 'evacuar' ? 'RAIO · EVACUAR' : 'FORA DO RAIO · LIBERADO'; const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-button'; remove.textContent = '×'; remove.title = `Remover ${area.name}`; remove.addEventListener('click', () => { state.areas = state.areas.filter((candidate) => candidate.id !== area.id); renderAreaList(); render(); }); row.append(copy, badge, remove); container.append(row); }); }
function visibilityIcon(hidden) {
  const ns = 'http://www.w3.org/2000/svg'; const svg = document.createElementNS(ns, 'svg');
  Object.entries({ viewBox: '0 0 24 24', width: '14', height: '14', fill: 'none', stroke: 'currentColor', 'stroke-width': '1.6', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' }).forEach(([name, value]) => svg.setAttribute(name, value));
  const eye = document.createElementNS(ns, 'path'); eye.setAttribute('d', 'M2 12C4.5 7.5 8 5 12 5C16 5 19.5 7.5 22 12C19.5 16.5 16 19 12 19C8 19 4.5 16.5 2 12z');
  const pupil = document.createElementNS(ns, 'circle'); pupil.setAttribute('cx', '12'); pupil.setAttribute('cy', '12'); pupil.setAttribute('r', '3');
  svg.append(eye, pupil);
  if (hidden) { const slash = document.createElementNS(ns, 'path'); slash.setAttribute('d', 'M3.5 3.5L20.5 20.5'); svg.append(slash); }
  return svg;
}
function visibilityButton(item, label, onToggle) { const button = document.createElement('button'); button.type = 'button'; button.className = 'visibility-button'; button.append(visibilityIcon(item.hidden === true)); button.setAttribute('aria-label', `${item.hidden ? 'Mostrar' : 'Ocultar'} ${label} no croqui`); button.setAttribute('aria-pressed', String(item.hidden !== true)); button.title = `${item.hidden ? 'Mostrar' : 'Ocultar'} ${label} no croqui`; button.addEventListener('click', () => { item.hidden = item.hidden !== true; onToggle(); }); return button; }
const PLACEABLE_POINT_KINDS = ['firing', 'blocking', 'card', 'interdicted'];
function pointCollection(kind) { return kind === 'firing' ? state.firingPoints : kind === 'blocking' ? state.blockingPoints : kind === 'interdicted' ? state.interditadoPoints : state.cardPoints; }
function pointTitle(kind) { return ({ firing: 'Ponto de disparo', blocking: 'Ponto de bloqueio', card: 'Entrega de cartões', interdicted: 'Interditado' })[kind] || 'Ponto operacional'; }
function pointImage(kind) { return kind === 'firing' ? state.firingIcon : kind === 'card' ? state.cardIcon : kind === 'interdicted' ? state.interditadoIcon : null; }
function renderPointPlacementControls() {
  const toolbar = $('pointPlacementToolbar');
  if (!toolbar) return;
  const activeKind = PLACEABLE_POINT_KINDS.includes(state.placementMode) ? state.placementMode : null;
  toolbar.classList.toggle('has-active', Boolean(activeKind));
  document.querySelectorAll('[data-point-type]').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.pointType === activeKind)));
  $('finishPointPlacementButton').hidden = !activeKind;
  const status = $('pointPlacementStatus');
  if (activeKind) {
    const added = state.pointPlacementSessionPoints.filter((point) => pointCollection(activeKind).includes(point)).length;
    const quantity = `${added} ${added === 1 ? 'ponto inserido' : 'pontos inseridos'}`;
    status.textContent = added
      ? `${pointTitle(activeKind)} · ${quantity}. Continue no croqui ou clique novamente no botão ativo para concluir.`
      : `${pointTitle(activeKind)} ativo · marque pontos no croqui. Clique novamente no botão ativo para concluir.`;
  } else if (state.placementMode?.type === 'structure') {
    const structure = state.structures.find((item) => item.id === state.placementMode.structureId);
    status.textContent = `Reposicionamento ativo · clique no croqui para mover ${structure?.name || 'a estrutura'}.`;
  } else if (state.placementMode?.type === 'point') {
    status.textContent = `Reposicionamento ativo · clique no croqui para mover ${state.placementMode.point?.label || pointTitle(state.placementMode.kind).toLowerCase()}.`;
  } else if (state.stringDrawing) {
    status.textContent = 'Desenho de string ativo · clique no croqui para adicionar vértices.';
  } else {
    status.textContent = '';
  }
}
function finishPointPlacement() {
  if (!PLACEABLE_POINT_KINDS.includes(state.placementMode)) return;
  const kind = state.placementMode;
  const added = state.pointPlacementSessionPoints.filter((point) => pointCollection(kind).includes(point)).length;
  const returnFocus = document.activeElement === $('finishPointPlacementButton');
  state.placementMode = null;
  state.pointPlacementSessionPoints = [];
  $('reportCanvas').classList.remove('placing-point');
  renderPointPlacementControls();
  if (returnFocus) document.querySelector(`[data-point-type="${kind}"]`)?.focus();
  notify(added ? `Inserção concluída · ${added} ${added === 1 ? 'ponto adicionado' : 'pontos adicionados'}.` : 'Inserção de pontos concluída.');
}
function togglePointPlacement(type) {
  if (state.placementMode === type) { finishPointPlacement(); return; }
  activatePlacement(type);
}
function updateStringDrawingControls() { const drawing = state.stringDrawing; const tools = $('stringDrawingTools'); const count = $('drawingPointCount'); const finish = $('finishStringButton'); if (!tools) return; tools.hidden = !drawing; if (count) count.textContent = `${drawing?.points.length || 0} ${(drawing?.points.length || 0) === 1 ? 'vértice' : 'vértices'}`; if (finish) finish.disabled = !drawing || drawing.points.length < 2; }
function resetStringDrawingUi() { state.stringDrawing = null; updateStringDrawingControls(); const canvas = $('reportCanvas'); if (canvas) canvas.classList.remove('drawing-string'); if ($('drawStringName')) $('drawStringName').value = 'PP000000'; if ($('drawStringType')) $('drawStringType').value = 'production'; }
function activateStringDrawing() { if (!state.lastRender?.bounds) { notify('Carregue um ortomosaico ou uma geometria antes de desenhar uma string.', 'error'); return; } state.placementMode = null; state.pointPlacementSessionPoints = []; state.pointGesture = null; state.stringDrawing = { points: [], previewPoint: null }; const canvas = $('reportCanvas'); canvas.classList.remove('placing-point'); canvas.classList.add('drawing-string'); updateStringDrawingControls(); renderPointPlacementControls(); $('drawStringName').focus(); render(); notify('Modo de desenho ativo. Clique no croqui para adicionar os vértices da nova string.'); }
function cancelStringDrawing(showToast = true) { const hadDrawing = Boolean(state.stringDrawing); resetStringDrawingUi(); renderPointPlacementControls(); if (hadDrawing && showToast) { render(); notify('Desenho da string cancelado.'); } }
function finishStringDrawing() { const drawing = state.stringDrawing; if (!drawing) return; const points = drawing.points.filter((point, index, list) => index === 0 || Math.hypot(point.x - list[index - 1].x, point.y - list[index - 1].y) > 0.01); if (points.length < 2) { notify('Adicione pelo menos dois vértices para concluir a string.', 'error'); return; } const label = $('drawStringName').value.trim() || 'PP000000'; const blastType = $('drawStringType').value || 'production'; state.strings.push({ id: `drawn-string-${Date.now()}-${Math.random()}`, name: label, label, blastType, sourceType: 'site', unsupported: [], entities: [{ type: 'polyline', points: points.map((point) => ({ ...point })), closed: false, layer: 'SITE' }] }); state.contourKey = ''; cancelStringDrawing(false); renderStringList(); render(); notify(`String ${label} criada no croqui.`); }
function renderPointList() {
  const container = $('pointList'); if (!container) return; container.innerHTML = ''; renderPointPlacementControls();
  const groups = [['firing', 'Ponto de disparo', state.firingPoints], ['blocking', 'Ponto de bloqueio', state.blockingPoints], ['card', 'Entrega de cartões', state.cardPoints], ['interdicted', 'Interditado', state.interditadoPoints]];
  const total = groups.reduce((sum, [, , points]) => sum + points.length, 0);
  if (!total) { container.innerHTML = '<div class="empty-state">Nenhum ponto marcado no croqui.</div>'; return; }
  groups.forEach(([kind, title, points]) => points.forEach((point, index) => {
    const row = document.createElement('div'); row.className = `point-item${point.hidden ? ' is-hidden' : ''}`;
    const swatch = pointIconElement(kind, point);
    const copy = document.createElement('div'); copy.className = 'point-item-copy';
    const name = document.createElement('input'); name.className = 'point-name-input'; name.type = 'text'; name.value = point.label || `${title} ${index + 1}`; name.maxLength = state.config.validation.maxLabelLength; name.setAttribute('aria-label', `Nome de ${title.toLowerCase()} ${index + 1}`); name.addEventListener('input', () => { point.label = name.value; render(); }); if (kind === 'interdicted') name.addEventListener('change', () => { void saveInterditados(); });
    const x = Number.isFinite(Number(point.x)) ? Number(point.x).toFixed(2) : '—'; const y = Number.isFinite(Number(point.y)) ? Number(point.y).toFixed(2) : '—';
    const meta = document.createElement('small'); meta.textContent = `${title} · X ${x} · Y ${y}`;
    const move = document.createElement('button'); move.type = 'button'; move.className = 'edit-button'; move.textContent = 'Mover'; move.title = `Mover ${title} ${index + 1} no croqui`; move.disabled = point.hidden === true; move.addEventListener('click', () => activatePlacement({ type: 'point', kind, point }));
    copy.append(name, meta); const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'remove-button'; remove.textContent = '×'; remove.title = `Remover ${title} ${index + 1}`;
    remove.addEventListener('click', () => { const target = pointCollection(kind); target.splice(target.indexOf(point), 1); renderPointList(); render(); if (kind === 'interdicted') void saveInterditados(); });
    const visibility = visibilityButton(point, `${title.toLowerCase()} ${index + 1}`, () => { if (point.hidden && state.placementMode?.point === point) { state.placementMode = null; $('reportCanvas').classList.remove('placing-point'); } renderPointList(); render(); }); row.append(swatch, copy, move, visibility, remove); container.append(row);
  }));
}
function activatePlacement(type) {
  if (!state.lastRender?.bounds) { notify('Carregue um ortomosaico ou uma geometria antes de marcar pontos.', 'error'); return; }
  const placementKind = typeof type === 'object' ? type.kind : type;
  if (placementKind === 'interdicted' && !state.interditadoLoaded) { notify('Os interditados ainda não foram lidos da planilha. Use Recarregar da planilha antes de inserir ou mover.', 'error'); return; }
  state.stringDrawing = null;
  updateStringDrawingControls();
  state.placementMode = type;
  state.pointPlacementSessionPoints = [];
  $('reportCanvas').classList.remove('drawing-string');
  $('reportCanvas').classList.add('placing-point');
  renderPointPlacementControls();
  if (typeof type === 'object' && type.type === 'structure') {
    const structure = state.structures.find((candidate) => candidate.id === type.structureId);
    notify(`Clique no croqui para posicionar ${structureNumber(structure)} · ${structure?.name || 'a estrutura'}.`);
    return;
  }
  if (typeof type === 'object' && type.type === 'point') {
    notify(`Clique no croqui para mover ${pointTitle(type.kind).toLowerCase()} “${type.point.label || 'sem nome'}”.`);
    return;
  }
  notify(`${pointTitle(type)} selecionado. Clique no croqui para inserir quantos pontos precisar; clique novamente neste botão para concluir.`);
}
function canvasPixelPoint(event) { const result = state.lastRender; const canvas = $('reportCanvas'); if (!result?.bounds || !result.map || !canvas) return null; const rect = canvas.getBoundingClientRect(); if (!rect.width || !rect.height) return null; return { x: (event.clientX - rect.left) * canvas.width / rect.width, y: (event.clientY - rect.top) * canvas.height / rect.height }; }
function mapPixelTransform() { const result = state.lastRender; if (!result?.bounds || !result.map) return null; const bounds = result.bounds; const map = result.map; const worldWidth = Math.max(bounds.maxX - bounds.minX, 1); const worldHeight = Math.max(bounds.maxY - bounds.minY, 1); const scale = Math.min(map.width / worldWidth, map.height / worldHeight); return { scale, offsetX: map.x + (map.width - worldWidth * scale) / 2, offsetY: map.y + (map.height - worldHeight * scale) / 2, bounds, map }; }
function canvasToGeo(event) { const pixel = canvasPixelPoint(event); const transform = mapPixelTransform(); if (!pixel || !transform) return null; if (pixel.x < transform.map.x || pixel.x > transform.map.x + transform.map.width || pixel.y < transform.map.y || pixel.y > transform.map.y + transform.map.height) return null; return { x: transform.bounds.minX + (pixel.x - transform.offsetX) / transform.scale, y: transform.bounds.maxY - (pixel.y - transform.offsetY) / transform.scale }; }
function geoToCanvas(point) { const result = state.lastRender; if (!result?.bounds || !result.map || !point) return null; return geoToCanvasPosition(result, point); }
function nearestOperationalPoint(event) { const pixel = canvasPixelPoint(event); if (!pixel) return null; const outputScale = Math.max(1, Number(state.config?.report?.outputScale) || 1); const candidates = [['firing', state.firingPoints], ['blocking', state.blockingPoints], ['card', state.cardPoints], ['interdicted', state.interditadoPoints]].flatMap(([kind, points]) => points.map((point, index) => ({ kind, point, index, position: geoToCanvas(point) })).filter(({ point }) => point.hidden !== true)).filter((candidate) => candidate.position); const sizes = pointIconSizes(); return candidates.map((candidate) => ({ ...candidate, distance: Math.hypot(candidate.position.x - pixel.x, candidate.position.y - pixel.y), threshold: Math.max(18, (Number(sizes[candidate.kind]) || 30) * outputScale / 2 + 10) })).filter((candidate) => candidate.distance <= candidate.threshold).sort((left, right) => left.distance - right.distance)[0] || null; }
// Cor do ponto de bloqueio escolhida pelo fundo que o ícone cobre. O fundo é o
// croqui sem pontos de bloqueio, medido na área do próprio ícone.
let pointPopover = null;
let canvasRenderFrame = 0;
const POINT_ICON_CSS_PX = 32;
const POINT_ICON_DRAW_PX = 28;
// Ícone da lista de pontos: o mesmo desenho do croqui (drawPointIcon), em canvas com a densidade da tela.
function paintPointIcon(element, kind, point) {
  const ratio = Math.max(1, Math.min(3, window.devicePixelRatio || 1));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(POINT_ICON_CSS_PX * ratio); canvas.height = canvas.width;
  canvas.style.width = `${POINT_ICON_CSS_PX}px`; canvas.style.height = `${POINT_ICON_CSS_PX}px`;
  const ctx = canvas.getContext('2d'); ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  const center = POINT_ICON_CSS_PX / 2;
  if (kind !== 'blocking' || point.color) drawPointIcon(ctx, kind, point, center, center, POINT_ICON_DRAW_PX, { image: pointImage(kind), blockingIcon: state.config.report.blockingIcon, colors: state.config.report.colors });
  element.replaceChildren(canvas);
}
function pointIconElement(kind, point) { const element = document.createElement('span'); element.className = `point-icon ${kind}`; element.setAttribute('aria-hidden', 'true'); paintPointIcon(element, kind, point); return element; }
// Miniatura do polígono da estrutura (mesmo desenho das strings), na cor da classificação do croqui: vermelho em EVACUAR, azul em LIBERADO.
function structurePolygonEntities(structure) { return (state.areas || []).flatMap((area) => area.entities || []).filter((entity) => entity.structureId === structure.id); }
function structureThumbColor(structure) { const colors = state.config?.report?.colors || {}; return structure.status === 'evacuar' ? colors.red : colors.blue; }
function paintStructureThumb(element, structure) {
  const color = structureThumbColor(structure);
  const entities = structurePolygonEntities(structure);
  const label = `${structureNumber(structure)} · ${structure.name}`;
  const title = entities.length ? `Polígono da estrutura ${label}` : `Sem polígono no projeto: ${label}`;
  element.title = title; element.setAttribute('aria-label', title);
  if (element.dataset.thumbColor === color && element.dataset.thumbCount === String(entities.length)) return;
  element.dataset.thumbColor = color; element.dataset.thumbCount = String(entities.length);
  element.innerHTML = stringThumbnailSvg({ entities }, { color });
}
function structureThumbElement(structure) { const element = document.createElement('div'); element.className = 'string-thumb structure-thumb'; element.setAttribute('role', 'img'); element.dataset.structureThumb = structure.id; paintStructureThumb(element, structure); return element; }
function paintStructureThumbs() { document.querySelectorAll('[data-structure-thumb]').forEach((element) => { const structure = state.structures.find((candidate) => candidate.id === element.dataset.structureThumb); if (structure) paintStructureThumb(element, structure); }); }
// Gestos sobre os pontos do croqui: o limiar de arraste vem de previewZoom.dragThresholdPx.
function pointDragThreshold() { return Number(state.config?.previewZoom?.dragThresholdPx) || 4; }
function scheduleCanvasRender() { if (canvasRenderFrame) return; canvasRenderFrame = requestAnimationFrame(() => { canvasRenderFrame = 0; render(); }); }
function cancelScheduledCanvasRender() { if (!canvasRenderFrame) return; cancelAnimationFrame(canvasRenderFrame); canvasRenderFrame = 0; }
// Ícone e raio em px CSS, relativos à caixa do croqui, mais o deslocamento dessa caixa dentro da moldura da prévia.
// O popover usa essas medidas, então acompanha o zoom e a rolagem.
function pointScreenAnchor(kind, point) {
  const canvas = $('reportCanvas'); const stage = $('previewStage'); const position = geoToCanvas(point);
  if (!position || !canvas.width || !canvas.clientWidth) return null;
  const canvasRect = canvas.getBoundingClientRect(); const stageRect = stage.getBoundingClientRect();
  const scale = canvas.clientWidth / canvas.width;
  const logicalWidth = Number(state.config.report.canvasWidth) || canvas.width;
  return {
    x: position.x * scale, y: position.y * scale, radius: (Number(pointIconSizes()[kind]) || 30) / 2 * (canvas.clientWidth / logicalWidth),
    boxWidth: canvas.clientWidth, boxHeight: canvas.clientHeight,
    offsetX: canvasRect.left + canvas.clientLeft - stageRect.left - stage.clientLeft + stage.scrollLeft,
    offsetY: canvasRect.top + canvas.clientTop - stageRect.top - stage.clientTop + stage.scrollTop,
  };
}
function openPointPopover(kind, point) { const anchor = pointScreenAnchor(kind, point); if (!anchor) return; pointPopover.open({ target: { kind, point }, label: point.label || pointTitle(kind), ...anchor }); }
function closePointPopover() { pointPopover?.close(); }
function createOperationalPointPopover() { pointPopover = createPointPopover({ host: $('previewStage'), onMove: (target) => activatePlacement({ type: 'point', kind: target.kind, point: target.point }), onDelete: deletePointFromMap }); }
function deletePointFromMap({ kind, point }) {
  const collection = pointCollection(kind); const index = collection.indexOf(point); if (index < 0) return;
  collection.splice(index, 1);
  state.pointPlacementSessionPoints = state.pointPlacementSessionPoints.filter((item) => item !== point);
  if (state.placementMode?.point === point) { state.placementMode = null; $('reportCanvas').classList.remove('placing-point'); }
  renderPointList(); render(); if (kind === 'interdicted') void saveInterditados(); notify(`${pointTitle(kind)} excluído do croqui.`);
}
// Soltar um arraste segue o fluxo do Mover: revalida a cor do bloqueio e atualiza a lista e o croqui.
function commitPointMove({ kind, point }) {
  cancelScheduledCanvasRender();
  const contrast = kind === 'blocking' ? refreshBlockingColor(point) : null;
  renderPointList(); render();
  if (contrast && !contrast.adequate) notify(LOW_CONTRAST_MESSAGE, 'error'); else notify(`${pointTitle(kind)} reposicionado no croqui.`);
}
// Cancela o arraste em andamento e devolve o ponto à posição em que estava ao ser pressionado.
function cancelPointGesture() {
  const gesture = state.pointGesture; if (!gesture) return;
  state.pointGesture = null; cancelScheduledCanvasRender();
  const canvas = $('reportCanvas'); canvas.classList.remove('dragging-point');
  try { canvas.releasePointerCapture?.(gesture.pointerId); } catch { }
  if (gesture.moved && gesture.draggable) { gesture.point.x = gesture.origin.x; gesture.point.y = gesture.origin.y; render(); }
}
const LOW_CONTRAST_MESSAGE = 'Nenhuma cor da paleta se destaca do fundo neste ponto; usei a de maior contraste. Mova o ponto para outra área.';
function blockingBackground() { ensureContours(); annotateStructurePolygons(); return drawBlockingBackground(model(), state.config); }
function releaseBlockingBackground(background) { background.canvas.width = 0; background.canvas.height = 0; }
function blockingFootprintRadius() { const outputScale = Math.max(1, Number(state.config.report.outputScale) || 1); return pointIconSizes().blocking * outputScale * state.config.report.blockingPointContrast.footprintRatio; }
// Decide a cor de um ponto contra o fundo medido sob o ícone (regra em points.js).
function settleBlockingColor(point, background) {
  const contrast = state.config.report.blockingPointContrast;
  const backgroundLabs = sampleBlockingFootprint(background, point, blockingFootprintRadius(), contrast.sampleStep).map(rgbToLab);
  const decision = settleBlockingPointColor({ palette: state.config.report.blockingPointColors, currentColor: point.color, otherColors: state.blockingPoints.filter((item) => item !== point).map((item) => item.color), backgroundLabs, contrast });
  point.color = decision.color;
  return decision;
}
// Revalida a cor de um ponto inserido ou movido; devolve a decisão para que o chamador avise o usuário.
function refreshBlockingColor(point) {
  let background = null;
  try { background = blockingBackground(); return settleBlockingColor(point, background); }
  finally { if (background) releaseBlockingBackground(background); }
}
// Reavalia todos os pontos contra o fundo atual, por exemplo ao importar um projeto antigo.
function revalidateBlockingColors() {
  const result = { changed: 0, inadequate: 0 };
  if (!state.blockingPoints.length) return result;
  let background = null;
  try {
    background = blockingBackground();
    state.blockingPoints.forEach((point) => {
      const before = point.color;
      const decision = settleBlockingColor(point, background);
      if (point.color !== before) result.changed += 1;
      if (!decision.adequate) result.inadequate += 1;
    });
  } finally { if (background) releaseBlockingBackground(background); }
  return result;
}
function handleCanvasClick(event) {
  if (state.stringDrawing) {
    const point = canvasToGeo(event);
    if (!point) { notify('Clique dentro da área do mapa para continuar o desenho.', 'error'); return; }
    const last = state.stringDrawing.points.at(-1);
    if (!last || Math.hypot(last.x - point.x, last.y - point.y) > 0.01) state.stringDrawing.points.push(point);
    state.stringDrawing.previewPoint = null;
    updateStringDrawingControls();
    render();
    return;
  }
  if (!state.placementMode) return;
  const point = canvasToGeo(event);
  if (!point) { notify('Clique dentro da área do mapa para posicionar o ponto.', 'error'); return; }
  const placement = state.placementMode;
  if (typeof placement === 'object' && placement.type === 'structure') {
    const structure = state.structures.find((candidate) => candidate.id === placement.structureId);
    if (!structure) return;
    structure.worldX = point.x;
    structure.worldY = point.y;
    markStructuresDirty();
    state.placementMode = null;
    $('reportCanvas').classList.remove('placing-point');
    renderPointPlacementControls();
    renderAreaList();
    render();
    notify(`${structureNumber(structure)} · ${structure.name} reposicionada no croqui.`);
    return;
  }
  if (typeof placement === 'object' && placement.type === 'point') {
    placement.point.x = point.x;
    placement.point.y = point.y;
    if (placement.kind === 'interdicted') void saveInterditados();
    const contrast = placement.kind === 'blocking' ? refreshBlockingColor(placement.point) : null;
    state.placementMode = null;
    $('reportCanvas').classList.remove('placing-point');
    renderPointPlacementControls();
    renderPointList();
    render();
    if (contrast && !contrast.adequate) notify(LOW_CONTRAST_MESSAGE, 'error'); else notify(`${pointTitle(placement.kind)} reposicionado no croqui.`);
    return;
  }
  const type = placement;
  if (!PLACEABLE_POINT_KINDS.includes(type)) return;
  const collection = pointCollection(type);
  const title = pointTitle(type);
  let number = collection.length + 1;
  const existingNames = new Set(collection.map((item) => item.label));
  while (existingNames.has(`${title} ${number}`)) number += 1;
  const record = { ...point, label: `${title} ${number}`, ...(type === 'interdicted' ? { id: newInterditadoId() } : {}) }; const contrast = type === 'blocking' ? refreshBlockingColor(record) : null;
  collection.push(record);
  if (type === 'interdicted') void saveInterditados();
  if (type === 'firing') assignFiringPointIdentity(collection);
  state.pointPlacementSessionPoints.push(record);
  renderPointList();
  renderPointPlacementControls();
  render();
  if (contrast && !contrast.adequate) notify(LOW_CONTRAST_MESSAGE, 'error'); else notify(`${title} ${number} marcado. Continue no croqui ou clique novamente no botão ativo para concluir.`);
}
function handleCanvasDoubleClick(event) { if (!state.stringDrawing) return; event.preventDefault(); finishStringDrawing(); }
function handleCanvasPointerDown(event) {
  if ((event.pointerType !== 'touch' && event.button !== 0) || state.placementMode || state.stringDrawing) return;
  const hit = nearestOperationalPoint(event); if (!hit) return;
  event.preventDefault();
  closePointPopover();
  // Interditado não arrasta: o gesto só seleciona (clique abre o popover com Mover). O movimento vem apenas do Mover.
  state.pointGesture = { kind: hit.kind, point: hit.point, pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin: { x: hit.point.x, y: hit.point.y }, moved: false, draggable: pointKindAllowsDrag(hit.kind) };
  $('reportCanvas').setPointerCapture?.(event.pointerId);
}
function handleCanvasPointerMove(event) {
  const gesture = state.pointGesture;
  if (gesture && event.pointerId === gesture.pointerId) {
    if (!gesture.moved) {
      if (Math.hypot(event.clientX - gesture.startX, event.clientY - gesture.startY) < pointDragThreshold()) return;
      gesture.moved = true;
      if (!gesture.draggable) return;
      $('reportCanvas').classList.add('dragging-point');
    }
    if (!gesture.draggable) return;
    const point = canvasToGeo(event); if (!point) return;
    gesture.point.x = point.x; gesture.point.y = point.y;
    scheduleCanvasRender();
    return;
  }
  if (state.stringDrawing) { const point = canvasToGeo(event); const previous = state.stringDrawing.previewPoint; if (point && (!previous || Math.hypot(previous.x - point.x, previous.y - point.y) > 0.01)) { state.stringDrawing.previewPoint = point; render(); } return; }
  if (!gesture) $('reportCanvas').classList.toggle('over-point', event.pointerType !== 'touch' && Boolean(nearestOperationalPoint(event)));
}
function handleCanvasPointerUp(event) {
  const gesture = state.pointGesture;
  if (!gesture || (event.pointerId != null && gesture.pointerId !== event.pointerId)) return;
  state.pointGesture = null;
  const canvas = $('reportCanvas'); canvas.classList.remove('dragging-point');
  try { canvas.releasePointerCapture?.(gesture.pointerId); } catch { }
  if (!gesture.moved) openPointPopover(gesture.kind, gesture.point);
  else if (gesture.draggable) commitPointMove(gesture);
}
function handleCanvasPointerCancel(event) {
  const gesture = state.pointGesture;
  if (!gesture || (event.pointerId != null && gesture.pointerId !== event.pointerId)) return;
  cancelPointGesture();
}
function addStructure() { if (!isAdmin()) return; const numericIds = state.structures.map((structure) => Number(structureNumber(structure))).filter(Number.isFinite); const nextId = String(Math.max(0, ...numericIds) + 1).padStart(2, '0'); const bounds = state.lastRender?.bounds; const structure = runtimeStructure({ id: nextId, name: 'NOVA ESTRUTURA', statusFromPdf: 'liberado', worldX: bounds ? (bounds.minX + bounds.maxX) / 2 : null, worldY: bounds ? (bounds.minY + bounds.maxY) / 2 : null }); state.structures.push(structure); markStructuresDirty(); renderAreaList(); render(); notify(`Estrutura ${nextId} adicionada. Renomeie e use Mover para posicioná-la.`); }
function restorePublishedStructures() { if (!isAdmin() || !window.confirm('Restaurar o catálogo online e apagar as correções pendentes?')) return; localStorage.removeItem(STRUCTURE_STORAGE_KEY); state.structures = state.publishedStructures.map(runtimeStructure); state.structuresDirty = false; state.placementMode = null; state.pointPlacementSessionPoints = []; renderPointPlacementControls(); $('reportCanvas').classList.remove('placing-point'); renderAreaList(); render(); updateStructureSaveState(); notify('Catálogo online restaurado.'); }
function parseManualBounds() { const values = ['minX', 'minY', 'maxX', 'maxY'].map((id) => Number($(id).value)); if (values.some((value) => !Number.isFinite(value))) return null; const [minX, minY, maxX, maxY] = values; if (maxX <= minX || maxY <= minY) throw new Error('Os limites do mapa precisam formar uma extensão válida.'); return { minX, minY, maxX, maxY }; }
async function loadReference() { const image = await loadImageBlob(await fetch('assets/referencia-base.jpg').then((response) => { if (!response.ok) throw new Error('A imagem de referência não está disponível.'); return response.blob(); })); state.baseImage = { image, bounds: null, name: 'referencia-base.jpg' }; state.orthoLayers = []; state.baseImages = [state.baseImage]; $('backgroundState').textContent = 'Mapa de referência carregado, sem georreferenciamento.'; render(); notify('Mapa de referência carregado.'); }
function clearAll() { state.baseImage = null; state.baseImages = []; state.orthoLayers = []; state.strings = []; state.areas = []; state.structures = state.publishedStructures.length ? state.publishedStructures.map(runtimeStructure) : []; state.structuresDirty = false; state.structureCatalog = null; state.firingPoints = []; state.blockingPoints = []; state.cardPoints = []; state.placementMode = null; state.pointPlacementSessionPoints = []; state.pointGesture = null; resetStringDrawingUi(); state.radiusContours = []; state.importedRadiusContours = { people: null, machine: null }; state.contourKey = ''; state.boundsMode = 'auto'; state.manualBounds = null; $('reportForm').reset(); setReducedRadii(); $('company').value = DEFAULT_COMPANY; $('date').value = DEFAULT_DATE; $('blastNumber').value = ''; populateOrthoCatalog(); $('autoExtent').checked = true; $('manualBounds').hidden = true; $('basemapState').textContent = 'Pronto · sem chave'; $('basemapState').className = 'status-pill muted'; $('backgroundState').textContent = 'Sem imagem de fundo. A prancha usará o fundo técnico.'; $('peopleRadiusFileState').textContent = 'Usando o raio calculado a partir das strings.'; $('machineRadiusFileState').textContent = 'Usando o raio calculado a partir das strings.'; $('reportCanvas').classList.remove('placing-point', 'dragging-point'); renderStringList(); renderAreaList(); renderPointList(); updateStructureSaveState(); render(); notify('Formulário limpo.'); }
function resetPresetFields() { const preset = state.config?.defaultPreset || {}; $('peopleRadius').value = preset.peopleRadius ?? ''; $('machineRadius').value = preset.machineRadius ?? ''; $('observation').value = preset.observation || DEFAULT_OBSERVATION; $('firingPointSize').value = preset.pointIconSizes?.firing || 48; $('blockingPointSize').value = preset.pointIconSizes?.blocking || 25; $('cardPointSize').value = preset.pointIconSizes?.card || 30; $('areaNumberSize').value = preset.areaNumberSize || 10; $('time').value = preset.time ?? ''; }
function wire() {
  ensureRadiusControls();
  createOperationalPointPopover();
  setupPreviewZoom({ stage: $('previewStage'), canvas: $('reportCanvas'), zoomInButton: $('previewZoomIn'), zoomOutButton: $('previewZoomOut'), resetButton: $('previewZoomReset'), levelOutput: $('previewZoomLevel'), config: state.config.previewZoom, onViewChange: closePointPopover });
  $('loginForm').addEventListener('submit', logIn);
  $('logoutButton').addEventListener('click', logOut);
  $('addStructureButton').addEventListener('click', addStructure);
  $('saveStructuresButton').addEventListener('click', () => { void saveStructureEdits(true); });
  $('restoreStructuresButton').addEventListener('click', restorePublishedStructures);
  $('backgroundFile').addEventListener('change', async (event) => { if (!event.target.files[0]) return; try { await handleBackground(event.target.files[0]); } catch (error) { notify(error.message, 'error'); } });
  $('projectGeoTiffButton').addEventListener('click', async () => { try { await loadProjectGeoTiff(); } catch (error) { notify(error.message, 'error'); } });
  $('peopleRadiusFile').addEventListener('change', async (event) => { try { await handleRadiusDxf(event.target.files[0], 'people'); } catch (error) { notify(error.message, 'error'); } event.target.value = ''; });
  $('peopleRadiusGeneratedButton').addEventListener('click', () => useGeneratedRadius('people'));
  $('machineRadiusFile').addEventListener('change', async (event) => { try { await handleRadiusDxf(event.target.files[0], 'machine'); } catch (error) { notify(error.message, 'error'); } event.target.value = ''; });
  $('machineRadiusGeneratedButton').addEventListener('click', () => useGeneratedRadius('machine'));
  ['people', 'machine'].forEach((kind) => { $(`${kind}RadiusReduced`).addEventListener('change', () => { syncReducedRadius(kind); render(); }); });
  $('rompadStatus').addEventListener('change', () => render());
  // Tela cheia do croqui: alterna o estágio do croqui em tela cheia e mantém o rótulo do botão de acordo.
  $('fullscreenButton').addEventListener('click', async () => {
    try { if (document.fullscreenElement === $('previewStage')) await document.exitFullscreen(); else await $('previewStage').requestFullscreen(); }
    catch (error) { notify(`Tela cheia indisponível: ${error.message}`, 'error'); }
  });
  document.addEventListener('fullscreenchange', () => { $('fullscreenButton').textContent = document.fullscreenElement === $('previewStage') ? 'Sair da tela cheia' : 'Tela cheia'; });
  $('loadAllOrthomosaicsButton').addEventListener('click', async () => { try { await loadAllCatalogOrthomosaics(); } catch (error) { notify(error.message, 'error'); } });
  $('loadOrthomosaicButton').addEventListener('click', async () => { try { await loadCatalogOrthomosaic(); } catch (error) { notify(error.message, 'error'); } });
  $('orthomosaicReplacementFile').addEventListener('change', async (event) => { if (!event.target.files[0]) return; try { await replaceCatalogOrthomosaic(event.target.files[0]); } catch (error) { notify(error.message, 'error'); } event.target.value = ''; });
  $('restoreOrthoButton').addEventListener('click', async () => { try { await restoreCatalogOrthomosaic(); } catch (error) { notify(error.message, 'error'); } });
  $('automaticSatelliteButton').addEventListener('click', async () => { try { await loadAutomaticSatellite(); } catch (error) { $('basemapState').textContent = 'GeoTIFF local'; $('basemapState').className = 'status-pill muted'; notify(error.message, 'error'); } });
  $('stringFile').addEventListener('change', async (event) => { const files = [...event.target.files]; if (!files.length) return; await handleStrings(files); event.target.value = ''; });
  $('loadProjectStringsButton').addEventListener('click', async () => { try { await loadBundledStrings(); } catch (error) { notify(error.message, 'error'); } });
  $('drawStringButton').addEventListener('click', activateStringDrawing);
  $('finishStringButton').addEventListener('click', finishStringDrawing);
  $('cancelStringButton').addEventListener('click', () => cancelStringDrawing());
  $('areaFiles').addEventListener('change', async (event) => { for (const file of [...event.target.files]) { try { state.areas.push(await parseAreaFile(file)); } catch (error) { notify(`${file.name}: ${error.message}`, 'error'); } } renderAreaList(); render(); event.target.value = ''; });
  $('loadProjectAreasButton').addEventListener('click', async () => { try { await loadBundledAreas(); } catch (error) { notify(error.message, 'error'); } });
  $('addFiringPointButton').addEventListener('click', () => togglePointPlacement('firing'));
  $('addBlockingPointButton').addEventListener('click', () => togglePointPlacement('blocking'));
  $('addCardPointButton').addEventListener('click', () => togglePointPlacement('card'));
  $('addInterdictedPointButton').addEventListener('click', () => togglePointPlacement('interdicted'));
  $('interditadoReloadButton').addEventListener('click', () => { void reloadInterditados(); });
  $('finishPointPlacementButton').addEventListener('click', finishPointPlacement);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && PLACEABLE_POINT_KINDS.includes(state.placementMode)) finishPointPlacement(); });
  $('previewStage').addEventListener('scroll', closePointPopover);
  window.addEventListener('resize', closePointPopover);
  document.addEventListener('keydown', (event) => { if (event.key === 'Escape') cancelPointGesture(); });
  $('reportCanvas').addEventListener('pointerdown', handleCanvasPointerDown);
  $('reportCanvas').addEventListener('pointermove', handleCanvasPointerMove);
  $('reportCanvas').addEventListener('pointerup', handleCanvasPointerUp);
  $('reportCanvas').addEventListener('pointercancel', handleCanvasPointerCancel);
  $('reportCanvas').addEventListener('click', handleCanvasClick);
  $('reportCanvas').addEventListener('dblclick', handleCanvasDoubleClick);
  ['company', 'time', 'location', 'observation', 'peopleRadius', 'machineRadius', 'firingPointSize', 'blockingPointSize', 'cardPointSize', 'areaNumberSize'].forEach((id) => $(id).addEventListener('input', () => { if (id.includes('Radius')) state.contourKey = ''; render(); }));
  // Nº do dia: só a digitação do usuário agenda a gravação. Preenchimento ao abrir e Limpar não gravam.
  const dayConfig = diaDesmonteConfig(); if (dayConfig) { $('blastNumber').min = String(dayConfig.min); $('blastNumber').max = String(dayConfig.max); }
  // O agendamento vem depois do render: o croqui é pesado, e um temporizador iniciado antes poderia expirar durante a
  // redesenho e gravar um valor intermediário da digitação rápida.
  $('blastNumber').addEventListener('input', () => { render(); scheduleDiaDesmonteSave(); });
  // Data do aviso: grava junto com o Nº (mesma regra), para a planilha guardar o par Nº + data.
  $('date').addEventListener('input', () => { render(); scheduleDiaDesmonteSave(); });
  $('autoExtent').addEventListener('change', () => { state.boundsMode = $('autoExtent').checked ? 'auto' : 'manual'; $('manualBounds').hidden = $('autoExtent').checked; if (!$('autoExtent').checked) { ensureContours(); const bounds = mergeBounds([boundsOf(stringEntities()), ...state.areas.map((area) => boundsOf(area.entities || [])), boundsOfContours(state.radiusContours), ...(state.baseImages || []).map((image) => image?.bounds), state.baseImage?.bounds]); if (bounds) Object.entries(bounds).forEach(([key, value]) => { $(key).value = value; }); } render(); });
  ['minX', 'minY', 'maxX', 'maxY'].forEach((id) => $(id).addEventListener('input', () => { try { state.manualBounds = parseManualBounds(); render(); } catch { } }));
  $('referenceButton').addEventListener('click', async () => { try { await loadReference(); } catch (error) { notify(error.message, 'error'); } });
  $('clearButton').addEventListener('click', () => { clearAll(); resetPresetFields(); });
  $('pdfButton').addEventListener('click', () => { try { if (!state.strings.length && !state.areas.length) throw new Error('Adicione ao menos uma string ou área antes de gerar o PDF.'); if (state.boundsMode === 'manual') state.manualBounds = parseManualBounds(); downloadReportPdf($('reportCanvas'), model(), state.config); notify('PDF gerado e baixado.'); } catch (error) { notify(error.message, 'error'); } });
  $('exportProjectButton').addEventListener('click', downloadProjectFile);
  $('noticeImageButton').addEventListener('click', downloadNoticeImage);
  $('exportReportPngButton').addEventListener('click', downloadReportPng);
  $('exportPackageButton').addEventListener('click', downloadExportPackage);
  // Importação feita pelo usuário também grava o Nº do dia que o arquivo trouxe (o projeto padrão, no início, não grava).
  $('importProjectFile').addEventListener('change', async (event) => { await importProjectFile(event.target.files[0]); scheduleDiaDesmonteSave(); event.target.value = ''; });
}

async function start() { try { setLoadingProgress(8, 'Carregando a configuração do projeto…'); const response = await fetch('./config.json', { cache: 'no-store' }); if (!response.ok) throw new Error('Não foi possível carregar a configuração do projeto.'); state.config = await response.json(); if (!(Number.isInteger(state.config.orthomosaicDecode?.maxSidePx) && state.config.orthomosaicDecode.maxSidePx > 0)) throw new Error('config.json precisa de orthomosaicDecode.maxSidePx como inteiro positivo.'); validateBlockingPointConfig(state.config.report); validateHoleStringConfig(state.config.holeStrings); validateSpecificRadiusConfig(state.config.report.specificRadiusColors, { people: state.config.report.colors.cyan, machine: state.config.report.colors.greenLight }); validateExportPackageConfig(state.config.exportPackage);validateDiaDesmonteConfig(state.config.interditados?.diaDesmonte);setLoadingProgress(18, 'Carregando recursos visuais…'); try { state.logoImage = await loadImageBlob(await fetch('assets/mvv-logo.png').then((asset) => asset.blob())); } catch { state.logoImage = null; } try { state.enaexLogo = await loadImageBlob(await fetch('assets/enaex-logo-white.png').then((asset) => asset.blob())); } catch { state.enaexLogo = null; } try { state.firingIcon = await loadTransparentIcon(await fetch('assets/ponto-disparo.png').then((asset) => asset.blob())); } catch { state.firingIcon = null; } try { state.cardIcon = await loadImageBlob(await fetch('assets/cartao-bloqueio.png').then((asset) => asset.blob())); } catch { state.cardIcon = null; } try { validateInterditadosConfig(state.config.interditados); const halo = state.config.report.interditadoIcon; if (!halo || !/^#[0-9a-f]{6}$/i.test(halo.haloColor) || !(halo.haloRatio >= 0 && halo.haloRatio < 0.5)) throw new Error('report.interditadoIcon precisa de haloColor #rrggbb e haloRatio entre 0 e 0,5.'); const icon = await loadImageBlob(await fetch(state.config.interditados.icon).then((asset) => { if (!asset.ok) throw new Error('arquivo não encontrado'); return asset.blob(); })); state.interditadoIcon = withIconHalo(icon, halo); } catch (error) { state.interditadoIcon = null; notify(`Ícone do interditado não carregado: ${error.message}`, 'error'); } try { const cfg = state.config.rompad; if (!cfg?.structureId || !cfg.icons?.liberado || !cfg.icons?.bloqueado || !(cfg.maxBoxFraction > 0 && cfg.maxBoxFraction <= 1) || !(cfg.gapPx >= 0) || !(cfg.minSizePx > 0)) throw new Error('config.json precisa de rompad.structureId, rompad.icons (liberado e bloqueado), maxBoxFraction (entre 0 e 1), gapPx e minSizePx.'); for (const [status, path] of Object.entries(cfg.icons)) state.rompadIcons[status] = await loadImageBlob(await fetch(path).then((asset) => { if (!asset.ok) throw new Error(`arquivo ${path} não encontrado`); return asset.blob(); })); } catch (error) { state.rompadIcons = {}; notify(`ROMPAD: ${error.message}`, 'error'); } try { state.savedOverrideIds = new Set((await listOrthoOverrides()).map((item) => item.id)); } catch { state.savedOverrideIds = new Set(); } $('appName').textContent = state.config.app.name; $('appVersion').textContent = `v${state.config.app.version}`; updateReportPngButton(); updateExportPackageButton(); populateOrthoCatalog(); wire(); renderStringList(); renderAreaList(); renderPointList(); render(); await applyDefaultPreset(); setLoadingProgress(92, 'Aplicando o projeto padrão e os raios de segurança…'); await applyDefaultProjectFile(); setLoadingProgress(96, 'Consultando os pontos interditados…'); await loadInterditadosFromSheet(); setAdminSession(sessionStorage.getItem('aviso-desmonte-admin') === '1'); finishLoading(); } catch (error) { $('statusText').textContent = 'Erro de configuração'; showLoadingError(error); } }
start();
