"""Traffic LOD: one mesh, wheels merged, opaque glazing, same outlines and material names as the hero."""
import math
import numpy as np
import bpy
import bmesh
import body as bodymod
import geo
import skin as skinmod
import wheel
from geo import SIDE, TOP, FRONT, REAR
from mb import MB
from parts import Probe


def build_lod(design, name='car', grid=None):
    B = bodymod.Body(design)
    ref = skinmod.make_ref(B)
    sb = skinmod.SkinBuilder(B, ref, lod=True, grid=grid or design.get('lod_grid'))
    o = sb.o
    d = design
    pieces = []
    reg = lambda key, frame, d0, d1, mat: pieces.append(sb.region(sb.cut(key, o[key], frame, d0, d1), mat))
    reg('windscreen', TOP, 0.7, 2.0, 'glass')
    if 'rg_rear' in d['gh']:
        reg('rearglass', REAR, 1.5, 2.9, 'glass')
    else:
        reg('rearglass', TOP, 0.8, 2.0, 'glass')
    reg('dlo', SIDE, 0.3, 1.3, 'glass')
    hl = d['headlight']
    hs = geo.fillet(hl['shape'], hl.get('r', 0.03), 3)
    pieces.append(sb.region(sb.cut('headlight', hs, sb.hl_frame, -0.14, 0.2), 'headlight'))
    reg('taillamp', REAR, 1.5, 2.9, 'taillight')
    reg('grille', FRONT, 1.6, 2.9, 'trim_black')
    reg('intake', FRONT, 1.6, 2.9, 'trim_black')
    reg('valance', REAR, d['axles'][1] + d['wheels'][1]['r_arch'] + 0.055, 2.9, 'trim_black')
    if 'vent' in o:
        reg('vent', SIDE, 0.5, 1.3, 'trim_black')
    for key in ('arch_f', 'arch_r'):
        geo.boolean(sb.skin, sb.cut(key, geo.resample(o[key], 0.11), SIDE, 0.52, 1.3), 'DIFFERENCE')
    objs = [sb.skin] + pieces
    for ob in objs:
        geo.mirror_x(ob)
        geo.set_normals(ob, ref)
    sb.cleanup()
    # ---- add-ons: liners, wheels, plates, mirrors
    m = MB()
    pr = Probe(ref)
    R, W, tr = d['wheel_r'], d['wheel_w'], d['track']
    for wh, ya in zip(d['wheels'], d['axles']):
        for sx in (1, -1):
            wheel.build_wheel_lod(m, (tr * sx, ya, R), R, W, side=sx)
    zc = np.array([p[1] for p in d['grille']['main']]).min() + 0.105
    h = pr.front(0.0, zc)
    if h is not None:
        y = h[1] - 0.004
        m.quad([(-0.1525, y, zc - 0.076), (0.1525, y, zc - 0.076), (0.1525, y, zc + 0.076), (-0.1525, y, zc + 0.076)],
               'plate', orient=('dir', (0, -1, 0)))
    tl = d['tail']
    zc = (tl['plate'][1] + tl['plate'][2]) / 2
    h = pr.rear(0.0, zc)
    if h is not None:
        y = h[1] + 0.004
        m.quad([(-0.1525, y, zc - 0.076), (0.1525, y, zc - 0.076), (0.1525, y, zc + 0.076), (-0.1525, y, zc + 0.076)],
               'plate', orient=('dir', (0, 1, 0)))
    g = d['gh']
    ym = g['dlo'][0] + 0.115
    zm = B.Z('B', ym) - 0.012
    for sx in (1, -1):
        p = pr.side(ym, zm, sx)
        if p is None:
            continue
        m.box((p[0] + 0.10 * sx, ym - 0.01, zm + 0.09), (0.17, 0.09, 0.10), 'paint', bevel=0.02, seg=1)
        m.box((p[0] + 0.02 * sx, ym, zm + 0.04), (0.10, 0.05, 0.03), 'trim_black')
    extra = m.obj('extra', 40.0)
    import parts
    liners = parts.arch_liners(B, ref, seg=9, inset=0.004)
    car = geo.final_join(name, objs + [extra, liners])
    return car, B
