"""Apply Seedream material statistics to geometry and shading rendered by the client."""

from __future__ import annotations

from io import BytesIO
from random import Random

from PIL import Image, ImageChops, ImageFilter, ImageOps, ImageStat, PngImagePlugin


# Region values match the exact RGB IDs in the client renderer.
MATERIAL_REGIONS = (32, 64, 96, 128, 160)
PRESERVED_REGIONS = (0, 192, 224)
_MAX_TEXTURE = (4, 3, 6, 7, 0)


def _sample(sheet: Image.Image, index: int) -> Image.Image:
    column, row = index % 3, index // 3
    # Read the center of each swatch, away from neighboring swatches and the watermark.
    return sheet.crop((
        round((column + 0.16) * sheet.width / 3), round((row + 0.16) * sheet.height / 2),
        round((column + 0.84) * sheet.width / 3), round((row + 0.84) * sheet.height / 2),
    ))


def _gain(base: int, target: int, light: float) -> float:
    return min(1.35, max(0.72, (target + 24) / (base + 24) * light))


def _fine_texture(swatch: Image.Image, size: tuple[int, int], limit: int) -> Image.Image | None:
    minor_patch, tile_side = 8, 128
    if limit == 0 or min(swatch.size) < minor_patch:
        return None
    luminance = swatch.convert("L")
    high_pass = ImageChops.subtract(luminance, luminance.filter(ImageFilter.GaussianBlur(1.2)), offset=128)
    bounded = high_pass.point(lambda value: 128 + min(limit, max(-limit, round((value - 128) * 0.55))))
    if bounded.getextrema() == (128, 128):
        return None

    # Reshuffle tiny patches to retain local material grain or striation. Every provider outline
    # loses its position and continuity beyond a patch, and the signed detail is strictly bounded.
    sample = Random(7685731)
    tile = Image.new("L", (tile_side, tile_side))
    for y in range(0, tile_side, minor_patch):
        for x in range(0, tile_side, minor_patch):
            u = sample.randrange(bounded.width - minor_patch + 1)
            v = sample.randrange(bounded.height - minor_patch + 1)
            tile.paste(bounded.crop((u, v, u + minor_patch, v + minor_patch)), (x, y))
    mirrored = ImageOps.mirror(tile)
    row = Image.new("L", (2 * tile_side, tile_side))
    row.paste(tile, (0, 0))
    row.paste(mirrored, (tile_side, 0))
    flipped_row = ImageOps.flip(row)
    texture = Image.new("L", size)
    for y in range(0, size[1], tile_side):
        for x in range(0, size[0], 2 * tile_side):
            texture.paste(row if y % (2 * tile_side) == 0 else flipped_row, (x, y))
    return texture


def _add_texture(styled: Image.Image, original: Image.Image, texture: Image.Image) -> Image.Image:
    luminance = original.convert("L")
    light = ImageChops.multiply(texture.point(lambda value: max(0, value - 128)), luminance)
    dark = ImageChops.multiply(texture.point(lambda value: max(0, 128 - value)), luminance)
    return Image.merge("RGB", tuple(ImageChops.subtract(ImageChops.add(band, light), dark) for band in styled.split()))


def compose_materials(source: Image.Image, regions: Image.Image, swatches: Image.Image) -> bytes:
    if min(swatches.size) < 24:
        raise ValueError("Material swatches are too small")
    result = source.copy()
    light_swatch = _sample(swatches, 5)
    light_reference = ImageStat.Stat(light_swatch).median
    light_level = ImageStat.Stat(light_swatch.convert("L")).median[0]
    exposure = min(1.07, max(0.94, (light_level + 960) / (128 + 960)))
    light = [min(1.08, max(0.92, (channel + 64) / (light_level + 64))) * exposure for channel in light_reference]
    for index, region in enumerate(MATERIAL_REGIONS):
        mask = regions.point([255 if value == region else 0 for value in range(256)])
        bounds = mask.getbbox()
        if bounds is None:
            continue
        mask = mask.crop(bounds)
        original = source.crop(bounds)
        sample = _sample(swatches, index)
        sample.thumbnail((384, 384))
        base = ImageStat.Stat(original, mask).median
        target = ImageStat.Stat(sample).median
        lookup = []
        for original_level, target_level, light_gain in zip(base, target, light, strict=True):
            gain = _gain(original_level, target_level, light_gain)
            # Monotone lookup in the original shading, rolling off near white to preserve highlights.
            lookup.extend(round(pixel * gain / (1 + (gain - 1) * pixel / 255)) for pixel in range(256))
        styled = original.point(lookup)
        texture = _fine_texture(sample, original.size, _MAX_TEXTURE[index])
        if texture is not None:
            styled = _add_texture(styled, original, texture)
        result.paste(styled, bounds[:2], mask)

    data = BytesIO()
    provenance = PngImagePlugin.PngInfo()
    provenance.add_text("Description", "AI-assisted materials and lighting by Seedream. Geometry from the project 3D view.")
    result.save(data, "PNG", pnginfo=provenance)
    return data.getvalue()
