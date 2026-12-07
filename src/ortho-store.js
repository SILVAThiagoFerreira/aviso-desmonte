const DB_NAME = 'aviso-desmonte-ortomosaicos';
const STORE_NAME = 'overrides';
const SOURCE_STORE = 'sources';

function openStore() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 2);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(SOURCE_STORE)) db.createObjectStore(SOURCE_STORE, { keyPath: 'path' });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function saveOrthoOverride(id, blob, metadata = {}) {
  const db = await openStore();
  await new Promise((resolve, reject) => { const request = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).put({ id, blob, ...metadata, importedAt: new Date().toISOString() }); request.onsuccess = resolve; request.onerror = () => reject(request.error); });
  db.close();
}

export async function getOrthoOverride(id) {
  const db = await openStore();
  const value = await new Promise((resolve, reject) => { const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).get(id); request.onsuccess = () => resolve(request.result || null); request.onerror = () => reject(request.error); });
  db.close();
  return value;
}

export async function listOrthoOverrides() {
  const db = await openStore();
  const values = await new Promise((resolve, reject) => { const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll(); request.onsuccess = () => resolve(request.result || []); request.onerror = () => reject(request.error); });
  db.close();
  return values.map(({ id, fileName, importedAt }) => ({ id, fileName, importedAt }));
}

// Cópia local dos ortomosaicos originais do catálogo, guardada com o validador do servidor (ETag ou data + tamanho).
export async function getCachedSource(path) {
  const db = await openStore();
  const value = await new Promise((resolve, reject) => { const request = db.transaction(SOURCE_STORE, 'readonly').objectStore(SOURCE_STORE).get(path); request.onsuccess = () => resolve(request.result || null); request.onerror = () => reject(request.error); });
  db.close();
  return value;
}

export async function saveCachedSource(path, validator, blob) {
  const db = await openStore();
  await new Promise((resolve, reject) => { const request = db.transaction(SOURCE_STORE, 'readwrite').objectStore(SOURCE_STORE).put({ path, validator, blob, savedAt: new Date().toISOString() }); request.onsuccess = resolve; request.onerror = () => reject(request.error); });
  db.close();
}

export async function removeOrthoOverride(id) {
  const db = await openStore();
  await new Promise((resolve, reject) => { const request = db.transaction(STORE_NAME, 'readwrite').objectStore(STORE_NAME).delete(id); request.onsuccess = resolve; request.onerror = () => reject(request.error); });
  db.close();
}
