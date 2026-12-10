#!/usr/bin/env python3
"""
Build offline 24-bit Terrarium DEM packs for ScriptureWorks from AWS Open Data Terrain Tiles
(https://registry.opendata.aws/terrain-tiles/ — Tilezen/Mapzen Terrarium: NASA/USGS SRTM,
USGS GMTED2010, NOAA ETOPO1).

CRITICAL: Always decodes Terrarium RGB -> float meters BEFORE bilinear resampling into
equirectangular coordinates, then re-encodes float meters -> Terrarium RGB so no 256m
wrap-around spikes occur along channel rollovers.

Outputs:
  - apps/web/public/packs/dem-biblical-world.png (512x256 equirectangular, lon [-10, 62], lat [18, 48])
  - apps/web/public/packs/dem-levant-hd.png      (512x512 equirectangular, lon [33.4, 37.2], lat [29.2, 34.4])
"""

import io
import math
import os
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from PIL import Image

ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
PACKS_DIR = os.path.join(ROOT_DIR, "apps/web/public/packs")
TILE_URL = "https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png"

WORLD_SPEC = {
    "filename": "dem-biblical-world.png",
    "width": 512,
    "height": 256,
    "min_lon": -10.0,
    "max_lon": 62.0,
    "min_lat": 18.0,
    "max_lat": 48.0,
    "zoom": 5,
}

LEVANT_SPEC = {
    "filename": "dem-levant-hd.png",
    "width": 512,
    "height": 512,
    "min_lon": 33.4,
    "max_lon": 37.2,
    "min_lat": 29.2,
    "max_lat": 34.4,
    "zoom": 8,
}


def decode_terrarium(r: int, g: int, b: int) -> float:
    return (r * 256.0 + g + b / 256.0) - 32768.0


def encode_terrarium(elev: float) -> tuple[int, int, int]:
    v = max(0.0, min(65535.996, elev + 32768.0))
    r = int(v // 256.0)
    rem = v - r * 256.0
    g = int(rem)
    b = int(round((rem - g) * 256.0))
    if b >= 256:
        b = 0
        g += 1
    if g >= 256:
        g = 0
        r = min(255, r + 1)
    return (r, g, b)


def lonlat_to_tile_pixel(lon: float, lat: float, z: int) -> tuple[float, float]:
    n = 1 << z
    px = (lon + 180.0) / 360.0 * n * 256.0
    lat_clamped = max(-85.0511, min(85.0511, lat))
    lat_rad = math.radians(lat_clamped)
    py = (1.0 - math.asinh(math.tan(lat_rad)) / math.pi) * 0.5 * n * 256.0
    return (px, py)


def fetch_tile_meters(z: int, x: int, y: int) -> list[float]:
    url = TILE_URL.format(z=z, x=x, y=y)
    req = urllib.request.Request(url, headers={"User-Agent": "ScriptureWorks-DEMBuilder/1.0"})
    with urllib.request.urlopen(req, timeout=30) as resp:
        raw = resp.read()
    img = Image.open(io.BytesIO(raw)).convert("RGB")
    pixels = img.getdata()
    return [decode_terrarium(r, g, b) for (r, g, b) in pixels]


def build_pack(spec: dict) -> tuple[str, Image.Image]:
    z = spec["zoom"]
    width = spec["width"]
    height = spec["height"]
    min_lon = spec["min_lon"]
    max_lon = spec["max_lon"]
    min_lat = spec["min_lat"]
    max_lat = spec["max_lat"]

    x0_px, y0_px = lonlat_to_tile_pixel(min_lon, max_lat, z)
    x1_px, y1_px = lonlat_to_tile_pixel(max_lon, min_lat, z)

    tx_min = int(math.floor(x0_px / 256.0))
    tx_max = int(math.floor(x1_px / 256.0)) + 1
    ty_min = int(math.floor(y0_px / 256.0))
    ty_max = int(math.floor(y1_px / 256.0)) + 1

    coords = [(z, tx, ty) for tx in range(tx_min, tx_max + 1) for ty in range(ty_min, ty_max + 1)]
    print(f"[{spec['filename']}] Fetching {len(coords)} Terrarium tiles at z={z}...")

    tiles: dict[tuple[int, int], list[float]] = {}
    with ThreadPoolExecutor(max_workers=8) as pool:
        futs = {pool.submit(fetch_tile_meters, z, tx, ty): (tx, ty) for (_, tx, ty) in coords}
        for fut, key in futs.items():
            tiles[key] = fut.result()

    n_tiles = 1 << z
    max_global_px = n_tiles * 256 - 1

    def sample_global_meters(gpx: int, gpy: int) -> float:
        gpx = max(0, min(max_global_px, gpx))
        gpy = max(0, min(max_global_px, gpy))
        tx = gpx // 256
        ty = gpy // 256
        lx = gpx % 256
        ly = gpy % 256
        tile = tiles.get((tx, ty))
        if tile is None:
            return 0.0
        return tile[ly * 256 + lx]

    out = Image.new("RGB", (width, height))
    out_pixels: list[tuple[int, int, int]] = []

    for py_out in range(height):
        # Row 0 = max_lat, row height-1 = min_lat (pixel centers)
        lat = max_lat - ((py_out + 0.5) / height) * (max_lat - min_lat)
        for px_out in range(width):
            lon = min_lon + ((px_out + 0.5) / width) * (max_lon - min_lon)
            fx, fy = lonlat_to_tile_pixel(lon, lat, z)
            ix = int(math.floor(fx))
            iy = int(math.floor(fy))
            wx = fx - ix
            wy = fy - iy
            e00 = sample_global_meters(ix, iy)
            e10 = sample_global_meters(ix + 1, iy)
            e01 = sample_global_meters(ix, iy + 1)
            e11 = sample_global_meters(ix + 1, iy + 1)
            elev = (
                e00 * (1.0 - wx) * (1.0 - wy)
                + e10 * wx * (1.0 - wy)
                + e01 * (1.0 - wx) * wy
                + e11 * wx * wy
            )
            out_pixels.append(encode_terrarium(elev))

    out.putdata(out_pixels)
    out_path = os.path.join(PACKS_DIR, spec["filename"])
    out.save(out_path, format="PNG", optimize=True, compress_level=9)
    size_kb = os.path.getsize(out_path) / 1024.0
    print(f"[{spec['filename']}] Wrote {out_path} ({size_kb:.1f} KB)")
    return (out_path, out)


def spot_check(img: Image.Image, spec: dict, lon: float, lat: float) -> float:
    fx = (lon - spec["min_lon"]) / (spec["max_lon"] - spec["min_lon"]) * spec["width"] - 0.5
    fy = (spec["max_lat"] - lat) / (spec["max_lat"] - spec["min_lat"]) * spec["height"] - 0.5
    px = max(0, min(spec["width"] - 1, int(round(fx))))
    py = max(0, min(spec["height"] - 1, int(round(fy))))
    r, g, b = img.getpixel((px, py))
    return decode_terrarium(r, g, b)


def main() -> None:
    os.makedirs(PACKS_DIR, exist_ok=True)
    _, world_img = build_pack(WORLD_SPEC)
    _, levant_img = build_pack(LEVANT_SPEC)

    checks = [
        ("Jerusalem (35.2137, 31.7767)", 35.2137, 31.7767),
        ("Dead Sea (35.4800, 31.5000)", 35.4800, 31.5000),
        ("Sea of Galilee (35.5800, 32.8200)", 35.5800, 32.8200),
        ("Mt. Hermon (35.8570, 33.4160)", 35.8570, 33.4160),
    ]
    print("\nSpot checks:")
    for label, lon, lat in checks:
        w_e = spot_check(world_img, WORLD_SPEC, lon, lat)
        l_e = spot_check(levant_img, LEVANT_SPEC, lon, lat)
        print(f"  {label}: world={w_e:.1f} m, levant_hd={l_e:.1f} m")


if __name__ == "__main__":
    main()
