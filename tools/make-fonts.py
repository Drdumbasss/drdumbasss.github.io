"""Makes the website's two font files (site/fonts/) from the full variable fonts in the
@fontsource-variable packages: only the weights and widths the styles use, only the Latin
characters. Together 56 KB instead of 138. Both licences (SIL Open Font License 1.1, no reserved
names) allow it; their texts lie beside the files.

Needed only when a font, or the weights the styles use, change:

  npm install --no-save @fontsource-variable/archivo@5.3.1 @fontsource-variable/inter@5.3.2
  pip install fonttools brotli
  python3 tools/make-fonts.py
"""
import io
import shutil
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

ROOT = Path(__file__).resolve().parent.parent
SOURCE = ROOT / 'node_modules/@fontsource-variable'
OUT = ROOT / 'site/fonts'
FEATURES = ['kern', 'liga', 'calt', 'ccmp', 'locl', 'mark', 'mkmk', 'tnum']

FONTS = [
    # headings and big figures: weight 800, 75 to 100 % wide
    ('archivo', 'archivo/files/archivo-latin-standard-normal.woff2', {'wght': 800, 'wdth': (75, 100)}),
    # everything else: weight 400 to 700
    ('inter', 'inter/files/inter-latin-wght-normal.woff2', {'wght': (400, 700)}),
]

OUT.mkdir(parents=True, exist_ok=True)
for name, source, limits in FONTS:
    font = instancer.instantiateVariableFont(TTFont(SOURCE / source), limits)
    font.flavor = None
    buffer = io.BytesIO()
    font.save(buffer)   # the subsetter needs the font as it will be stored
    buffer.seek(0)
    font = TTFont(buffer)
    options = subset.Options()
    options.layout_features = FEATURES
    options.name_IDs = ['*']
    options.hinting = False
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=list(font.getBestCmap()))
    cutter.subset(font)
    font.flavor = 'woff2'
    font.save(OUT / f'{name}.woff2')
    shutil.copy(SOURCE / name / 'LICENSE', OUT / f'{name}-license.txt')
    axes = ', '.join(f'{a.axisTag} {a.minValue:g}-{a.maxValue:g}' for a in font['fvar'].axes)
    print(f'{name}: {(SOURCE / source).stat().st_size} -> {(OUT / f"{name}.woff2").stat().st_size} bytes, {axes}')
