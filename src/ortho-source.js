import { getCachedSource, saveCachedSource } from './ortho-store.js?v=1.20.59';

// Identifica a versão do arquivo no servidor. Sem ETag nem data + tamanho, o arquivo não é guardado no cache.
export function validatorFrom(headers) {
  const etag = headers.get('ETag');
  if (etag) return `etag:${etag}`;
  const modified = headers.get('Last-Modified');
  const length = headers.get('Content-Length');
  return modified && length ? `modified:${modified}|${length}` : null;
}

// Devolve o blob do ortomosaico do catálogo: da cópia local, se o servidor disser que é a mesma versão, ou baixado com progresso.
export async function loadOrthoSource(path, { onProgress } = {}) {
  const head = await fetch(path, { method: 'HEAD' });
  if (!head.ok) throw new Error(`O ortomosaico ${path} não está disponível (HTTP ${head.status}).`);
  const validator = validatorFrom(head.headers);
  const headSize = Number(head.headers.get('Content-Length')) || 0;
  const cached = validator ? await getCachedSource(path).catch((error) => { console.warn('Cache local de ortomosaicos indisponível:', error); return null; }) : null;
  if (cached?.blob && cached.validator === validator) {
    onProgress?.(cached.blob.size, cached.blob.size);
    return { blob: cached.blob, fromCache: true };
  }
  const response = await fetch(path);
  if (!response.ok || !response.body) throw new Error(`O ortomosaico ${path} não pôde ser baixado (HTTP ${response.status}).`);
  const total = Number(response.headers.get('Content-Length')) || headSize;
  const reader = response.body.getReader();
  const chunks = [];
  let loaded = 0;
  onProgress?.(0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    loaded += value.byteLength;
    onProgress?.(loaded, total);
  }
  const blob = new Blob(chunks, { type: 'image/tiff' });
  if (validator) await saveCachedSource(path, validator, blob).catch((error) => console.warn('Não foi possível guardar o ortomosaico no cache local:', error));
  return { blob, fromCache: false };
}
