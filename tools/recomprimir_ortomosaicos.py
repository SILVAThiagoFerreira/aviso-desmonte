"""Recomprime, sem perda, os ortomosaicos pesados do catálogo (LZW -> DEFLATE com predictor 2).

Os pixels, os overviews, o CRS e a transformação afim são preservados; a verificação compara
todos os níveis pixel a pixel antes de substituir o arquivo.

Uso (na raiz do projeto):  python tools/recomprimir_ortomosaicos.py <arquivo.tif> [<arquivo.tif> ...]
Sem argumentos, processa os três pesados atuais (Mina, PDE Norte e Estoque).
"""
import os
import shutil
import sys
import tempfile

import numpy as np
import rasterio
from rasterio.shutil import copy as rcopy

HEAVY_DEFAULT = [
    "ORTOMOSAICO/20261201_Estoque_Reduzido.tif",
    "ORTOMOSAICO/20261201_PDE NORTE_REDUZIDA.tif",
    "ORTOMOSAICO/20261202_Mina_Reduzida.tif",
]


def same_pixels(src_path, dst_path):
    with rasterio.open(src_path) as a, rasterio.open(dst_path) as b:
        if a.crs != b.crs or tuple(a.transform) != tuple(b.transform) or a.bounds != b.bounds:
            return False, "georreferência diferente"
        if a.overviews(1) != b.overviews(1) or a.colorinterp != b.colorinterp:
            return False, "overviews ou bandas diferentes"
        for factor in [None] + a.overviews(1):
            if factor is None:
                x, y = a.read(), b.read()
            else:
                shape = (a.count, a.height // factor, a.width // factor)
                x, y = a.read(out_shape=shape), b.read(out_shape=shape)
            if not np.array_equal(x, y):
                return False, f"pixels diferentes no nível {factor or 1}"
    return True, "ok"


def recompress(path):
    directory = os.path.dirname(os.path.abspath(path))
    with tempfile.TemporaryDirectory(dir=directory) as tmp:
        out = os.path.join(tmp, os.path.basename(path))
        rcopy(path, out, driver="GTiff", COPY_SRC_OVERVIEWS=True, COMPRESS="DEFLATE",
              PREDICTOR=2, TILED=True, BLOCKXSIZE=256, BLOCKYSIZE=256, ZLEVEL=9, BIGTIFF="IF_SAFER")
        ok, reason = same_pixels(path, out)
        if not ok:
            raise SystemExit(f"{path}: verificação falhou ({reason}); original mantido.")
        before, after = os.path.getsize(path), os.path.getsize(out)
        shutil.move(out, path)
    print(f"{path}: {before / 1048576:.1f} MB -> {after / 1048576:.1f} MB (pixels e georreferência verificados)")


if __name__ == "__main__":
    for item in sys.argv[1:] or HEAVY_DEFAULT:
        recompress(item)
