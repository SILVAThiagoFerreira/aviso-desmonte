import { GEOTIFF_CRS, PROJECT_CRS, transformBounds } from './crs.js';

let decodePool = null;

function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(value)));
}

// Os decodificadores da GeoTIFF rodam em workers (Pool), para que os ortomosaicos sejam lidos em paralelo.
function getDecodePool() {
  if (!globalThis.GeoTIFF) throw new Error('O leitor de GeoTIFF não carregou. Recarregue a página e tente novamente.');
  if (!decodePool) decodePool = new globalThis.GeoTIFF.Pool();
  return decodePool;
}

// levels vai da imagem completa (índice 0) para os overviews, cada vez menores.
// Escolhe o menor nível cujo lado maior ainda atende maxSidePx; se nenhum atende, usa a imagem completa.
export function chooseDecodeLevel(levels, maxSidePx) {
  let chosen = 0;
  levels.forEach((level, index) => {
    if (Math.max(level.width, level.height) >= maxSidePx) chosen = index;
  });
  return chosen;
}

export async function decodeGeoTiff(source, { maxSidePx, name } = {}) {
  if (!(Number.isInteger(maxSidePx) && maxSidePx > 0)) throw new Error('O lado máximo de leitura do ortomosaico precisa ser um inteiro positivo (orthomosaicDecode.maxSidePx no config.json).');
  const blob = source instanceof Blob ? source : await fetch(source).then((response) => {
    if (!response.ok) throw new Error('A GeoTIFF do projeto não está disponível.');
    return response.blob();
  });
  const tiff = await globalThis.GeoTIFF.fromBlob(blob);
  const fullImage = await tiff.getImage(0);
  const levelCount = await tiff.getImageCount();
  const levels = [{ width: fullImage.getWidth(), height: fullImage.getHeight(), image: fullImage }];
  for (let index = 1; index < levelCount; index += 1) {
    const level = await tiff.getImage(index);
    levels.push({ width: level.getWidth(), height: level.getHeight(), image: level });
  }
  const chosen = levels[chooseDecodeLevel(levels, maxSidePx)];
  const image = chosen.image;
  const width = image.getWidth();
  const height = image.getHeight();
  const samples = image.getSamplesPerPixel();
  const raster = await image.readRasters({ interleave: true, pool: getDecodePool() });
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: false });
  const pixels = context.createImageData(width, height);
  if (samples === 4 && raster instanceof Uint8Array) {
    pixels.data.set(raster);
  } else {
    const green = Math.min(1, samples - 1);
    const blue = Math.min(2, samples - 1);
    for (let index = 0; index < width * height; index += 1) {
      const offset = index * samples;
      pixels.data[index * 4] = clampByte(raster[offset]);
      pixels.data[index * 4 + 1] = clampByte(raster[offset + green]);
      pixels.data[index * 4 + 2] = clampByte(raster[offset + blue]);
      pixels.data[index * 4 + 3] = samples >= 4 ? clampByte(raster[offset + 3]) : 255;
    }
  }
  context.putImageData(pixels, 0, 0);
  const bbox = fullImage.getBoundingBox();
  const nativeBounds = { minX: bbox[0], minY: bbox[1], maxX: bbox[2], maxY: bbox[3] };
  return {
    image: canvas,
    bounds: transformBounds(nativeBounds, GEOTIFF_CRS, PROJECT_CRS),
    nativeBounds,
    sourceCrs: GEOTIFF_CRS,
    projectCrs: PROJECT_CRS,
    width,
    height,
    sourceWidth: fullImage.getWidth(),
    sourceHeight: fullImage.getHeight(),
    level: levels.indexOf(chosen),
    name: name || (source instanceof File ? source.name : decodeURIComponent(String(source).split('/').pop() || 'ortomosaico.tif'))
  };
}
