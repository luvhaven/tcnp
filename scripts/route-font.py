"""Builds app/fonts/route.woff2 from Google's Overpass variable font.

    python scripts/route-font.py <Overpass[wght].ttf> app/fonts/route.woff2

Needs fonttools and brotli. Four things are wrong with the original for us:
1. A letter with a dot below has no attachment point for a tone mark, so the
   mark in names such as Sẹ́gun lands on the next letter. The points are copied
   from the plain letter, which has the same shape and width.
2. The letters sit low in their box, and Safari ignores ascent-override, so the
   vertical metrics are set in the file.
3. It carries many letters and features the app never uses.
4. The middle dot and a few accents that stand alone are labelled as marks, so
   browsers give them no width and the space after a dot disappears.
The licence (SIL OFL) asks for the changes to be stated; hence the new name.
"""
import copy
import sys
import unicodedata

from fontTools.subset import Options, Subsetter
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables import otTables
from fontTools.varLib import instancer

ASCENT, DESCENT = 0.97, 0.27
FAMILY = 'Route'
# dotted letter: the plain letter it is built on
DOTTED = {0x1EB9: 'e', 0x1ECD: 'o', 0x1E63: 's', 0x1EE5: 'u', 0x1EA1: 'a', 0x1ECB: 'i',
          0x1EB8: 'E', 0x1ECC: 'O', 0x1E62: 'S', 0x1EE4: 'U', 0x1EA0: 'A', 0x1ECA: 'I'}
RANGES = [(0x20, 0x7E), (0xA0, 0x17F), (0x186, 0x186), (0x18E, 0x18E), (0x190, 0x190), (0x1F8, 0x1F9),
          (0x218, 0x21B), (0x253, 0x257), (0x25B, 0x25B), (0x2BC, 0x2BC), (0x300, 0x304), (0x306, 0x30C),
          (0x323, 0x323), (0x331, 0x331), (0x1E00, 0x1EFF), (0x2010, 0x2015), (0x2018, 0x201E),
          (0x2020, 0x2022), (0x2026, 0x2026), (0x2030, 0x2033), (0x2039, 0x203A), (0x20A6, 0x20A6),
          (0x20AC, 0x20AC), (0x2122, 0x2122), (0x2190, 0x2193), (0x2212, 0x2212)]
FEATURES = ['kern', 'mark', 'mkmk', 'ccmp', 'locl', 'tnum', 'case']


def add_mark_points(font):
    cmap = font.getBestCmap()
    order = font.getReverseGlyphMap()
    done = set()
    for lookup in font['GPOS'].table.LookupList.Lookup:
        for sub in lookup.SubTable:
            sub = getattr(sub, 'ExtSubTable', sub)
            if not isinstance(sub, otTables.MarkBasePos):
                continue
            top = {r.Class for m, r in zip(sub.MarkCoverage.glyphs, sub.MarkArray.MarkRecord) if m == 'acutecomb'}
            if not top:
                continue
            top = top.pop()
            bases = dict(zip(sub.BaseCoverage.glyphs, sub.BaseArray.BaseRecord))
            for code, plain in DOTTED.items():
                name = cmap[code]
                if name in bases:
                    continue
                assert font['hmtx'][name][0] == font['hmtx'][plain][0], f'{name} is not as wide as {plain}'
                record = copy.deepcopy(bases[plain])
                if record.BaseAnchor[top] is None:  # i keeps its dot, so the mark goes above it
                    record.BaseAnchor[top] = copy.deepcopy(bases['dotlessi'].BaseAnchor[top])
                    record.BaseAnchor[top].YCoordinate = 1440
                # never hang a second mark from the place where the dot already is
                record.BaseAnchor = [a if k == top else None for k, a in enumerate(record.BaseAnchor)]
                bases[name] = record
                done.add(code)
            glyphs = sorted(bases, key=order.get)
            sub.BaseCoverage.glyphs = glyphs
            sub.BaseArray.BaseRecord = [bases[g] for g in glyphs]
            sub.BaseArray.BaseCount = len(glyphs)
    assert done == set(DOTTED), f'no tone mark point for {set(DOTTED) - done}'


def give_width_back(font):
    """Only a true combining mark may be classed as a mark (3); the rest are letters (1)."""
    classes = font['GDEF'].table.GlyphClassDef.classDefs
    for code, name in font.getBestCmap().items():
        if classes.get(name) == 3 and not unicodedata.category(chr(code)).startswith('M'):
            classes[name] = 1


def main(source, target):
    font = TTFont(source)
    upm = font['head'].unitsPerEm
    add_mark_points(font)
    font = instancer.instantiateVariableFont(font, {'wght': (400, 400, 900)})

    options = Options()
    options.layout_features = FEATURES
    options.flavor = 'woff2'
    options.hinting = False
    options.drop_tables += ['DSIG']
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    subsetter = Subsetter(options)
    subsetter.populate(unicodes=[c for a, b in RANGES for c in range(a, b + 1)])
    subsetter.subset(font)
    give_width_back(font)

    up, down = round(ASCENT * upm), round(DESCENT * upm)
    hhea, os2 = font['hhea'], font['OS/2']
    hhea.ascent, hhea.descent, hhea.lineGap = up, -down, 0
    os2.sTypoAscender, os2.sTypoDescender, os2.sTypoLineGap = up, -down, 0
    os2.usWinAscent, os2.usWinDescent = up, down
    os2.fsSelection |= 1 << 7

    for record in list(font['name'].names):
        if record.nameID in (1, 4):
            record.string = FAMILY
        elif record.nameID == 6:
            record.string = f'{FAMILY}-Regular'
        elif record.nameID == 3:
            record.string = f'{FAMILY};changed from Overpass'
        elif record.nameID == 5:
            record.string = 'Version 1.000; changed from Overpass: tone marks, dot width, metrics, subset'
    font.flavor = 'woff2'
    font.save(target)


if __name__ == '__main__':
    main(*sys.argv[1:3])
