"""Mid-detail traffic cars (on-foot range): one mesh, wheels merged, opaque glazing.
Same analytic bodies and outlines as the LODs, but a finer skin, real shut-line grooves, inset
glazing with pillars, lamp units with depth, arch lips, grille bars and modelled wheels."""
import math
import numpy as np
import bpy
import body as bodymod
import geo
import skin as skinmod
import hero
import parts
import wheel
from geo import SIDE, TOP, FRONT, REAR
from mb import MB
from parts import Probe, basis_from_x, _span

GAP, GAP_D, GLASS_D = 0.006, 0.008, 0.0025


def _shift(ob, vec):
    co = np.array([v.co[:] for v in ob.data.vertices]) + np.asarray(vec, float)
    ob.data.vertices.foreach_set('co', co.ravel())


def build_mid(design, name='car', grid=None):
    d = design
    g = d['gh']
    B = bodymod.Body(d)
    ref = skinmod.make_ref(B)
    sd = list(B.subdiv)
    B.subdiv = [max(2, int(round(n * 0.6))) for n in sd[:6]] + [2, 1, 1]      # few rows under the sill
    sb = skinmod.SkinBuilder(B, ref, grid=grid or d.get('mid_grid') or dict(n_cap=10, step=0.135, mult=1))
    # glazing is cut from a coarser copy of the surface: glass is nearly flat and gets analytic normals
    B.subdiv = sd
    Vc, _, _ = B.grid(n_cap=8, step=0.2, mult=0.42)
    coarse = skinmod.grid_object('coarse', Vc, 'paint')
    o, skin = sb.o, sb.skin
    surf, extra = [], []
    pr = Probe(ref)
    rear_glass_rear = 'rg_rear' in g
    # coarser outlines than the hero: every outline vertex costs wall and floor triangles
    for key, step, closed in (('hood', 0.10, True), ('windscreen', 0.085, True), ('rearglass', 0.085, True),
                              ('dlo', 0.07, True), ('door', 0.09, False), ('door2', 0.09, False),
                              ('trunk_top', 0.09, False), ('trunk_rear', 0.09, False), ('tailgate', 0.09, True),
                              ('valance', 0.10, True), ('taillamp', 0.07, True), ('grille', 0.07, True),
                              ('intake', 0.06, True)):
        if key in o:
            o[key] = geo.resample(o[key], step, closed)

    # ---- shut lines: a 6 mm slot through the skin with a dark strip 4 mm below it.  The strip is cut
    # wider than the slot so it tucks under both edges (no walls -> half the triangles of a groove)
    def shut(make):
        fl = geo.dup(skin, 'shut')
        geo.boolean(fl, make(GAP + 0.018, 'w'), 'INTERSECT')
        geo.boolean(skin, make(GAP, 'n'), 'DIFFERENCE')
        geo.displace(fl, ref, 0.004)
        geo.set_mat(fl, 'trim_black')
        surf.append(fl)

    mk = lambda key, frame, d0, d1, closed: (lambda w, tag: sb.slot(key + tag, o[key], frame, d0, d1, closed, width=w))
    shut(mk('hood', TOP, 0.5, 2.0, True))
    shut(mk('door', SIDE, 0.3, 1.3, False))
    if 'door2' in o:
        shut(mk('door2', SIDE, 0.3, 1.3, False))
    if 'tailgate' in o:
        shut(mk('tailgate', REAR, 1.5, 2.9, True))
    else:
        def trunk(w, tag):
            c1 = sb.slot('trunk_top' + tag, o['trunk_top'], TOP, g['trunk_z'] - 0.002, 2.0, False, width=w)
            return geo.union(c1, sb.slot('trunk_rear' + tag, o['trunk_rear'], REAR, 1.8, 2.9, False, width=w))
        shut(trunk)
    geo.groove(skin, sb.cut('plate_r', o['plate_r'], REAR, 1.8, 2.9), ref, vec=(0, -0.015, 0), floor='paint')
    if 'plate_f' in o:
        geo.groove(skin, sb.cut('plate_f', o['plate_f'], FRONT, 1.6, 2.9), ref, vec=(0, 0.012, 0), floor='paint')

    # ---- glazing: opaque glass set into the body with a black surround and pillars
    def glazing(key, frame, d0, d1, clear):
        pane = geo.dup(coarse, 'pane')
        geo.boolean(pane, sb.cut(key, o[key], frame, d0, d1, expand=0.010), 'INTERSECT')
        geo.displace(pane, ref, GLASS_D)
        geo.set_mat(pane, 'trim_black')
        geo.boolean(skin, sb.cut(key, o[key], frame, d0, d1), 'DIFFERENCE')
        cl = [sb.cut(key + '_c%d' % i, p, frame, d0, d1) for i, p in enumerate(clear)]
        surf.extend(sb.split_pane(pane, cl, 'trim_black', 'glass'))

    glazing('windscreen', TOP, 0.7, 2.0, [geo.offset(geo.ccw(o['windscreen']), -0.035)])
    if rear_glass_rear:
        glazing('rearglass', REAR, 1.5, 2.9, [geo.offset(geo.ccw(o['rearglass']), -0.03)])
    else:
        glazing('rearglass', TOP, 0.8, 2.0, [geo.offset(geo.ccw(o['rearglass']), -0.035)])
    inner = geo.offset(geo.ccw(o['dlo']), -0.018)
    b0, b1 = o['bpillar']
    panes = [geo.clip_halfplane(inner, -1, 0, b0), geo.clip_halfplane(inner, 1, 0, -b1)]
    if 'door2' in g:        # second pillar where the rear door ends
        c0 = g['door2'][1] - 0.02
        panes = [panes[0], geo.clip_halfplane(panes[1], -1, 0, c0), geo.clip_halfplane(panes[1], 1, 0, -(c0 + 0.06))]
    glazing('dlo', SIDE, 0.3, 1.3, [p for p in panes if len(p) >= 3 and abs(geo.poly_area(p)) > 0.004])

    # ---- lamp units: bucket + clear cover + light elements
    hl = d['headlight']
    fr = sb.hl_frame
    hs = geo.fillet(hl['shape'], hl.get('r', 0.03), 3)
    hc = sb.cut('headlight', hs, fr, -0.14, 0.2)
    surf.append(sb.pane(hc, 'lamp_glass', depth=0.0008))
    vec = -fr.W * 0.05
    piece = geo.cut_hole(skin, hc, vec=vec, wall='trim_black')
    _shift(piece, vec)
    geo.set_mat(piece, 'trim_black')
    sb.parts.append(piece)
    tc = sb.cut('taillamp', o['taillamp'], REAR, 1.5, 2.9)
    surf.append(sb.pane(tc, 'lamp_glass', depth=0.0008))
    piece = geo.cut_hole(skin, tc, vec=(0, -0.03, 0), wall='trim_black')
    _shift(piece, (0, -0.03, 0))
    geo.set_mat(piece, 'trim_black')
    sb.parts.append(piece)

    # ---- grille, intakes, valance
    for key, depth in (('grille', 0.07), ('intake', 0.05)):
        gc = sb.cut(key, o[key], FRONT, 1.6, 2.9)
        piece = geo.cut_hole(skin, gc, vec=(0, depth, 0), wall='trim_black')
        _shift(piece, (0, depth, 0))
        geo.set_mat(piece, 'trim_black')
        sb.parts.append(piece)
    y_val = d['axles'][1] + d['wheels'][1]['r_arch'] + 0.055
    val = geo.cut_hole(skin, sb.cut('valance', o['valance'], REAR, y_val, 2.9))
    geo.set_mat(val, 'trim_black')
    surf.append(val)

    if 'vent' in o:          # side vent behind the front wheel (coupe)
        piece = geo.cut_hole(skin, sb.cut('vent', geo.resample(o['vent'], 0.06), SIDE, 0.5, 1.3), vec=(-0.03, 0, 0),
                             wall='trim_black')
        _shift(piece, (-0.03, 0, 0))
        geo.set_mat(piece, 'trim_black')
        sb.parts.append(piece)
    # ---- arches with a rolled lip
    for key, wh in (('arch_f', d['wheels'][0]), ('arch_r', d['wheels'][1])):
        ac = sb.cut(key, geo.resample(o[key], 0.085), SIDE, 0.52, 1.3)
        geo.cut_hole(skin, ac, move=hero.arch_lip(wh), keep=False, steps=2,
                     edge_filter=lambda e: min(e.verts[0].co.x, e.verts[1].co.x) > 0.6)

    # ---- parts built on the +X side and mirrored with the skin
    m = MB()
    gr = d['grille']
    zs = np.array([p[1] for p in gr['main']])
    xs_ = np.array([p[0] for p in gr['main']])
    for i in range(4):
        z = zs.min() + (zs.max() - zs.min()) * (i + 0.5) / 4
        m.bar([parts._on_front(pr, B, x, z, 0.03) for x in np.linspace(-xs_.max() - 0.04, xs_.max() + 0.04, 9)], 0.022, 0.012,
              'trim_black')
    sl = m.obj('slats', None)
    geo.boolean(sl, sb.cut('grille', o['grille'], FRONT, 1.6, 2.9), 'INTERSECT', solid=True)
    geo.smooth_by_angle(sl, 35)
    extra.append(sl)

    for ob in [skin] + surf + sb.parts:
        geo.mirror_x(ob)
    sb.cleanup()
    geo.remove(coarse)
    for ob in [skin] + surf:
        geo.set_normals(ob, ref)
    for ob in sb.parts:
        geo.smooth_by_angle(ob, 40)

    # ---- symmetric add-ons
    m = MB()
    shape = hs
    u0, u1 = shape[:, 0].min(), shape[:, 0].max()

    def lens_pt(u, v, depth):
        p0 = fr.to_world(np.array([u, v]), 0.0)
        hit = ref.ray(p0 + fr.W * 0.4, -fr.W)
        return (hit if hit is not None else p0) - fr.W * depth

    tl = d['tail']
    for sx in (1, -1):
        mir = (lambda p: p) if sx > 0 else parts.mirrored
        us = np.linspace(u0 + 0.06, u1 - 0.04, 6)
        path = mir(np.array([lens_pt(u, _span(shape, u)[1] - 0.02, 0.012) for u in us]))
        m.bar(path, 0.011, 0.012, 'headlight', up=mir(np.tile(fr.W, (len(path), 1))))
        Rm = basis_from_x(np.array([0.06 * sx, -1.0, 0.10]))
        for f, r in ((0.32, 0.032), (0.60, 0.027)):
            u = u0 + (u1 - u0) * f
            lo, hi = _span(shape, u)
            c = mir(np.array([lens_pt(u, lo + (hi - lo) * 0.38, 0.03)]))[0]
            m.lathe([(-0.02, r), (0.004, r), (0.008, r * 0.6), (0.010, 0.0)], 8, 'headlight', orient=('dir', (1, 0.2, 0)),
                    R=Rm, T=c)
    X = tl['lamp_x'] - 0.04
    rear_pt = lambda x, z, dep: np.array([x, (pr.rear(x, z) if pr.rear(x, z) is not None else [0, B.y1 - 0.2])[1] - dep, z])
    m.bar([rear_pt(x, tl['lamp_top'] - 0.022, 0.012) for x in np.linspace(-X, X, 15)], 0.012, 0.016, 'taillight')
    for sx in (1, -1):
        xi = np.linspace(tl['lamp_grow'][0] + 0.12, X, 4) * sx
        m.bar([rear_pt(x, tl['lamp_top'] - tl['lamp_h'][1] * (0.35 + 0.45 * i / 3), 0.012) for i, x in enumerate(xi)],
              0.010, 0.014, 'taillight')
    # plates
    if 'plate' in gr:
        zc = (gr['plate'][1] + gr['plate'][2]) / 2
        y = parts._on_front(pr, B, 0.0, zc)[1] + 0.012 - 0.003
    else:
        zc = zs.min() + 0.09
        y = parts._on_front(pr, B, 0.0, zc)[1] - 0.004
        m.box((0, y + 0.012, zc), (0.33, 0.02, 0.165), 'trim_black', bevel=0.004, seg=1)
    m.quad([(-0.1525, y, zc - 0.068), (0.1525, y, zc - 0.068), (0.1525, y, zc + 0.068), (-0.1525, y, zc + 0.068)],
           'plate', orient=('dir', (0, -1, 0)))
    zc = (tl['plate'][1] + tl['plate'][2]) / 2
    y = pr.rear(0.0, zc)[1] - 0.015 + 0.003
    m.quad([(-0.1525, y, zc - 0.076), (0.1525, y, zc - 0.076), (0.1525, y, zc + 0.076), (-0.1525, y, zc + 0.076)],
           'plate', orient=('dir', (0, 1, 0)))
    # exhaust tips in the valance
    vz = np.array([p[1] for p in tl.get('valance', [(0, tl['diffuser'][2])])]).max()
    for sx in (1, -1):
        cx, cz = 0.46 * sx * d['W'] / 1.95, vz - 0.085
        hs_ = pr.rear(cx, cz)
        if hs_ is None:
            continue
        Rm = basis_from_x((0, 1, 0)) @ np.diag([1.0, 1.6, 1.0])
        m.lathe([(-0.07, 0.036), (0.004, 0.040), (0.006, 0.036), (-0.05, 0.032), (-0.05, 0.0)], 10, 'chrome',
                orient=('away', (-0.03, 0, 0)), R=Rm, T=(cx, hs_[1], cz))
    # mirrors (same outer extent as the LOD boxes), handles
    ym = g['dlo'][0] + 0.115
    zm = B.Z('B', ym) - 0.012
    for sx in (1, -1):
        p = pr.side(ym, zm, sx)
        x0 = p[0]
        m.box((x0 + 0.02 * sx, ym, zm + 0.04), (0.10, 0.055, 0.03), 'trim_black', bevel=0.006, seg=1)
        secs = []
        for dx, hs2, dep in ((0.035, 0.7, 0.05), (0.09, 1.0, 0.10), (0.155, 0.95, 0.09), (0.185, 0.6, 0.05)):
            cx = x0 + dx * sx
            hh = 0.052 * hs2
            yb = ym + 0.035
            zc_ = zm + 0.092
            secs.append([(cx, yb, zc_ - hh), (cx, yb, zc_ + hh), (cx, yb - dep * 0.55, zc_ + hh * 0.85), (cx, yb - dep, zc_),
                         (cx, yb - dep * 0.55, zc_ - hh * 0.9)])
        m.loft(secs, 'paint')
        m.quad([(x0 + 0.05 * sx, ym + 0.036, zm + 0.052), (x0 + 0.172 * sx, ym + 0.036, zm + 0.055),
                (x0 + 0.172 * sx, ym + 0.036, zm + 0.132), (x0 + 0.05 * sx, ym + 0.036, zm + 0.135)], 'chrome',
               orient=('dir', (0, 1, 0)))
        for hy, hz in g.get('handles', [d['handle']]):
            pts = [pr.side(y, hz, sx) for y in (hy - 0.085, hy, hy + 0.085)]
            m.bar([q + np.array([0.0015 * sx, 0, 0]) for q in pts], 0.004, 0.040, 'trim_black', up=(0, 0, 1))
            m.bar([q + np.array([0.007 * sx, 0, 0.004]) for q in pts], 0.010, 0.020, 'chrome', up=(0, 0, 1))
    # wheels
    R, W, tr = d['wheel_r'], d['wheel_w'], d['track']
    for i, ya in enumerate(d['axles']):
        for sx in (1, -1):
            wheel.build_wheel_mid(m, (tr * sx, ya, R), R, W, side=sx, front=(i == 0))
    extra.append(m.obj('addons', 40.0))
    extra.append(parts.arch_liners(B, ref, seg=14, inset=0.010))
    if d.get('verbose', False):
        me_ = skin.data
        wa = me_.attributes.get('wall')
        wv = np.zeros(len(me_.polygons), int)
        wa.data.foreach_get('value', wv)
        nt = np.array([len(p.vertices) - 2 for p in me_.polygons])
        mi = np.array([p.material_index for p in me_.polygons])
        print('   skin: wall tris %d, surface tris by material %s, polygons %d' % (
            nt[wv == 1].sum(), {me_.materials[i].name: int(nt[(wv == 0) & (mi == i)].sum()) for i in set(mi)}, len(nt)))
        print('   tris: skin %d, glazing/covers/valance %d, buckets %d, %s' % (
            geo.tri_count(skin), sum(geo.tri_count(q) for q in surf), sum(geo.tri_count(q) for q in sb.parts),
            ', '.join('%s %d' % (q.name, geo.tri_count(q)) for q in extra)))
    car = geo.final_join(name, [skin] + surf + sb.parts + extra)
    return car, B
