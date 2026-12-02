"""Hard-surface parts of the hero body: lamps, grille, aero, mirrors, wipers, liners."""
import math
import numpy as np
import bpy
import geo
import body as bodymod
from mb import MB, rot_x, rot_y, rot_z
from geo import SIDE, TOP, FRONT, REAR


def basis_from_x(d):
    d = np.asarray(d, float)
    d = d / np.linalg.norm(d)
    up = np.array([0, 0, 1.0]) if abs(d[2]) < 0.9 else np.array([0, 1.0, 0])
    b = np.cross(up, d)
    b /= np.linalg.norm(b)
    c = np.cross(d, b)
    return np.stack([d, b, c], axis=1)      # columns: x->d


class Probe:
    def __init__(self, ref):
        self.ref = ref

    def down(self, x, y):
        return self.ref.ray((x, y, 3.0), (0, 0, -1))

    def side(self, y, z, sx=1):
        return self.ref.ray((3.0 * sx, y, z), (-sx, 0, 0))

    def rear(self, x, z):
        return self.ref.ray((x, 4.0, z), (0, -1, 0))

    def front(self, x, z):
        return self.ref.ray((x, -4.0, z), (0, 1, 0))

    def normal(self, p):
        return self.ref.lookup(np.array([p]))[1][0]


def mirrored(pts):
    p = np.asarray(pts, float).copy()
    p[..., 0] *= -1
    return p


# --------------------------------------------------------------------------- arch liners
def arch_liners(B, ref, seg=28, inset=0.012):
    """wheel-house liners: a barrel that runs out to just inside the skin all round the arch,
    plus the inner wall, so nothing behind the arch lip is ever see-through."""
    pr = Probe(ref)
    m = MB()
    for wh in B.d['wheels']:
        rl = wh['r_arch'] + 0.03
        angs = np.radians(np.linspace(-24, 204, seg + 1))
        xo = []
        for a in angs:
            y, z = wh['y'] + rl * math.cos(a), wh['z'] + rl * math.sin(a)
            h = pr.side(y, max(z, 0.12))
            xo.append((h[0] if h is not None else 0.95) - inset)
        xo = np.array(xo)
        xo[0] = xo[1]
        xo[-1] = xo[-2]
        for sx in (1, -1):
            verts, faces = [], []
            for a, x in zip(angs, xo):
                y, z = wh['y'] + rl * math.cos(a), wh['z'] + rl * math.sin(a)
                verts += [(0.50 * sx, y, z), (x * sx, y, z)]
            c = len(verts)
            verts.append((0.50 * sx, wh['y'], wh['z']))
            for i in range(seg):
                faces.append((2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2))
                faces.append((c, 2 * i, 2 * i + 2))
            m.add(verts, faces, 'trim_black', ('toward', (0.75 * sx, wh['y'], wh['z'])))
    return m.obj('liners', 50.0)


# --------------------------------------------------------------------------- headlights
def _span(poly, u):
    """(vmin, vmax) of polygon at abscissa u."""
    vs = []
    n = len(poly)
    for i in range(n):
        a, b = poly[i], poly[(i + 1) % n]
        if (a[0] - u) * (b[0] - u) <= 0 and abs(a[0] - b[0]) > 1e-9:
            t = (u - a[0]) / (b[0] - a[0])
            vs.append(a[1] + (b[1] - a[1]) * t)
    return (min(vs), max(vs)) if vs else (0.0, 0.0)


def headlights(B, ref, fr):
    """internals built for the +X lamp in the lamp frame; mirrored copy for -X."""
    hl = B.d['headlight']
    shape = geo.fillet(hl['shape'], hl.get('r', 0.03), 6)
    u0, u1 = shape[:, 0].min(), shape[:, 0].max()
    m = MB()

    def lens_pt(u, v, depth):
        p0 = fr.to_world(np.array([u, v]), 0.0)
        hit = ref.ray(p0 + fr.W * 0.4, -fr.W)
        if hit is None:
            hit = p0
        return hit - fr.W * depth

    for sx in (1, -1):
        mir = (lambda p: p) if sx > 0 else mirrored
        # DRL blade along the upper edge, hooks down at the inner end
        us = np.linspace(u0 + 0.075, u1 - 0.045, 14)
        vt = np.array([_span(shape, u)[1] for u in us]) - 0.020
        ui = u0 + 0.05
        lo_i, hi_i = _span(shape, ui)
        path = [lens_pt(ui + 0.02, lo_i + 0.018, 0.014), lens_pt(ui, (lo_i + hi_i) / 2, 0.014)] + \
               [lens_pt(u, v, 0.014) for u, v in zip(us, vt)]
        upv = mir(np.tile(fr.W, (len(path), 1)))
        m.bar(mir(np.array(path)), 0.011, 0.012, 'headlight', up=upv)
        path2 = mir(np.array([lens_pt(u, v - 0.013, 0.028) for u, v in zip(us, vt)]))
        m.bar(path2, 0.016, 0.008, 'chrome', up=upv[:len(path2)])
        # projectors
        fdir = np.array([0.06 * sx, -1.0, 0.10])
        Rm = basis_from_x(fdir)
        for (f, r) in ((0.30, 0.034), (0.52, 0.031), (0.72, 0.025)):
            u = u0 + (u1 - u0) * f
            lo, hi = _span(shape, u)
            c = mir(np.array([lens_pt(u, lo + (hi - lo) * 0.40, 0.034)]))[0]
            m.lathe([(-0.05, r * 0.85), (0.0, r), (0.006, r), (0.006, r - 0.006)], 14, 'chrome',
                    orient=('away', (-0.02, 0, 0)), R=Rm, T=c)
            m.lathe([(0.004, r - 0.006), (0.010, (r - 0.006) * 0.7), (0.013, 0.0)], 14, 'headlight',
                    orient=('dir', (1, 0, 0)), R=Rm, T=c)
        # indicator blade on the lower edge (outer half)
        us2 = np.linspace(u0 + (u1 - u0) * 0.50, u1 - 0.07, 7)
        path3 = mir(np.array([lens_pt(u, _span(shape, u)[0] + 0.016, 0.016) for u in us2]))
        m.bar(path3, 0.008, 0.010, 'indicator', up=upv[:len(path3)])
    return m.obj('headlights', 40.0)


# --------------------------------------------------------------------------- tail lights
def taillights(B, ref):
    pr = Probe(ref)
    tl = B.d['tail']
    m = MB()
    X = tl['lamp_x'] - 0.035
    top = tl['lamp_top']

    def bot(x):
        g = bodymod.smoother((abs(x) - tl['lamp_grow'][0]) / (tl['lamp_grow'][1] - tl['lamp_grow'][0]))
        return top - tl['lamp_h'][0] - (tl['lamp_h'][1] - tl['lamp_h'][0]) * g

    def pt(x, z, depth):
        h = pr.rear(x, z)
        if h is None:
            h = np.array([x, B.y1 - 0.2, z])
        return np.array([x, h[1] - depth, z])

    xs = np.linspace(-X, X, 49)
    # main full-width blade under the upper edge
    m.bar([pt(x, top - 0.020, 0.016) for x in xs], 0.014, 0.014, 'taillight')
    for sx in (1, -1):
        xw = np.linspace(tl['lamp_grow'][0] + 0.08, X, 12) * sx
        # lower blade of the wing (C shape) + amber indicator between
        low = [pt(x, bot(x) + 0.020, 0.016) for x in xw]
        m.bar(low, 0.014, 0.012, 'taillight')
        end = [pt(X * sx, z, 0.016) for z in np.linspace(bot(X) + 0.020, top - 0.020, 4)]
        m.bar(end, 0.012, 0.014, 'taillight', up=(sx, 0, 0))
        xi = np.linspace(tl['lamp_grow'][0] + 0.17, X - 0.03, 8) * sx
        m.bar([pt(x, (bot(x) + top) / 2 + 0.0, 0.022) for x in xi], 0.010, 0.010, 'indicator')
    # low reflectors on the bumper corners
    for sx in (1, -1):
        zr = tl['diffuser'][2] + 0.035
        xr = np.linspace(0.60, 0.80, 5) * sx
        m.bar([pt(x, zr, -0.002) for x in xr], 0.006, 0.016, 'taillight')
    # thin chrome carrier across the centre
    xc = np.linspace(-tl['lamp_grow'][0] - 0.05, tl['lamp_grow'][0] + 0.05, 21)
    m.bar([pt(x, top - 0.038, 0.026) for x in xc], 0.008, 0.006, 'chrome')
    return m.obj('taillights', 40.0)


# --------------------------------------------------------------------------- grille
def _on_front(pr, B, x, z, back=0.0):
    h = pr.front(x, z)
    return np.array([x, (h[1] if h is not None else B.y0 + 0.3) + back, z])


def grille(B, ref, sb):
    pr = Probe(ref)
    o = sb.o
    gr = B.d['grille']
    objs = []
    # ---- main grille: thin horizontal bars + struts, set back behind a bright frame
    m = MB()
    zs = np.array([p[1] for p in gr['main']])
    xs_ = np.array([p[0] for p in gr['main']])
    z0, z1 = zs.min(), zs.max()
    xm = xs_.max() + 0.05
    n = gr.get('slats', 8)
    for i in range(n):
        z = z0 + (z1 - z0) * (i + 0.5) / n
        m.bar([_on_front(pr, B, x, z, 0.045) for x in np.linspace(-xm, xm, 29)], 0.030, 0.007, 'trim_black')
    for x in (-0.50, -0.345, 0.345, 0.50):
        m.bar([_on_front(pr, B, x, z, 0.043) for z in np.linspace(z0 - 0.02, z1 + 0.02, 5)], 0.009, 0.034,
              'trim_black', up=(0, 1, 0))
    sl = m.obj('slats', None)
    geo.boolean(sl, sb.cut('grille', o['grille'], FRONT, 1.6, 2.6), 'INTERSECT', solid=True)
    geo.smooth_by_angle(sl, 35)
    objs.append(sl)
    # frame: bright bezel following the opening, sitting just inside the aperture
    m = MB()
    ring = geo.resample(geo.offset(geo.ccw(o['grille']), -0.004), 0.03)
    pts = [_on_front(pr, B, x, z, 0.006) for x, z in ring]
    pts.append(pts[0])
    m.bar(pts, 0.012, 0.007, 'chrome', up=(0, 1, 0), caps=False)
    # ---- brake ducts: three raked vertical vanes + frame (built +X, mirrored)
    zi = np.array([p[1] for p in gr['side']])
    xi = np.array([p[0] for p in gr['side']])
    mi = MB()
    for f in (0.25, 0.5, 0.75):
        x = xi.min() + (xi.max() - xi.min()) * f
        mi.bar([_on_front(pr, B, x + 0.03 * (z - zi.min()), z, 0.03) for z in np.linspace(zi.min() - 0.03, zi.max() + 0.03, 5)],
               0.008, 0.045, 'trim_black', up=(0, 1, 0))
    zmid = (zi.min() + zi.max()) / 2
    mi.bar([_on_front(pr, B, x, zmid, 0.034) for x in np.linspace(xi.min() - 0.04, xi.max() + 0.04, 7)], 0.03, 0.008,
           'trim_black')
    si = mi.obj('intake_vanes', None)
    geo.boolean(si, sb.cut('intake', o['intake'], FRONT, 1.6, 2.6), 'INTERSECT', solid=True)
    geo.mirror_x(si)
    geo.smooth_by_angle(si, 35)
    objs.append(si)
    for sx in (1, -1):
        ring = geo.resample(geo.offset(geo.ccw(o['intake']), -0.003), 0.03)
        pts = [_on_front(pr, B, x * sx, z, 0.005) for x, z in ring]
        pts.append(pts[0])
        m.bar(pts, 0.009, 0.006, 'trim_black', up=(0, 1, 0), caps=False)
    # ---- plates in their recesses
    px, pz0, pz1 = gr.get('plate', (0.17, z0 + 0.03, z0 + 0.18))
    zc = (pz0 + pz1) / 2
    y = _on_front(pr, B, 0.0, zc)[1] + 0.014 - 0.003
    m.quad([(-0.1525, y, zc - 0.068), (0.1525, y, zc - 0.068), (0.1525, y, zc + 0.068), (-0.1525, y, zc + 0.068)],
           'plate', orient=('dir', (0, -1, 0)))
    tl = B.d['tail']
    zc = (tl['plate'][1] + tl['plate'][2]) / 2
    h = pr.rear(0.0, zc)
    y = h[1] - 0.018 + 0.003
    m.quad([(-0.1525, y, zc - 0.076), (0.1525, y, zc - 0.076), (0.1525, y, zc + 0.076), (-0.1525, y, zc + 0.076)],
           'plate', orient=('dir', (0, 1, 0)))
    # raised lip round the rear plate pocket
    ring = geo.resample(geo.offset(geo.ccw(sb.o['plate_r']), 0.006), 0.03)
    pts = []
    for u, z in ring:
        hh = pr.rear(-u, z)
        pts.append((-u, hh[1] + 0.001, z))
    pts.append(pts[0])
    m.bar(pts, 0.010, 0.006, 'trim_black', up=(0, 1, 0), caps=False)
    objs.append(m.obj('plates', 30))
    return objs


# --------------------------------------------------------------------------- aero: splitter, skirts, diffuser, exhaust
def aero(B, ref):
    m = MB()
    d = B.d
    fa, ra = d['axles']
    K = B.line('K')
    # front splitter along the rocker line round the nose
    front = K[K[:, 1] < fa - d['wheels'][0]['r_arch'] - 0.02]
    half = front[::2]
    path = np.vstack([mirrored(half)[::-1][:-1], half]) if half[0][0] < 1e-6 else np.vstack([mirrored(half)[::-1], half])
    # push inward a little so the lip never exceeds the bumper tip
    c = path.copy()
    nrm = np.zeros_like(c)
    t = np.gradient(c, axis=0)
    nrm[:, 0], nrm[:, 1] = t[:, 1], -t[:, 0]
    nrm /= np.maximum(np.linalg.norm(nrm, axis=1, keepdims=True), 1e-9)
    if nrm[len(c) // 2, 1] > 0:
        nrm = -nrm                     # outward (forward at the nose)
    c += nrm * 0.002
    c[:, 2] -= 0.014
    m.bar(c, 0.056, 0.012, 'trim_black')
    # side skirts between the arches
    mid = K[(K[:, 1] > fa + d['wheels'][0]['r_arch'] + 0.01) & (K[:, 1] < ra - d['wheels'][1]['r_arch'] - 0.01)][::3]
    for sx in (1, -1):
        p = mid.copy()
        p[:, 0] = (p[:, 0] + 0.002) * sx
        p[:, 2] -= 0.010
        m.bar(p, 0.034, 0.028, 'trim_black')
    # splitter end plates
    e = c[0], c[-1]
    for q in e:
        sx = 1 if q[0] > 0 else -1
        m.box((q[0] + 0.004 * sx, q[1] + 0.02, q[2] + 0.03), (0.008, 0.11, 0.075), 'trim_black', bevel=0.002, seg=1)
    # ---- rear diffuser inside the valance opening: ramp, back wall, seven thin fins
    pr = Probe(ref)
    tl = d['tail']
    do = np.array(tl['diff_open'])
    hw_top, ztop = do[2][0], do[2][1]
    hw_bot = do[1][0]
    yb = pr.rear(0.0, ztop - 0.06)[1] - 0.03
    y0 = ra + d['wheels'][1]['r_arch'] + 0.115
    zf = B.Z('U', y0) - 0.002
    zr = ztop - 0.012
    m.quad([(-hw_bot - 0.02, y0, zf), (hw_bot + 0.02, y0, zf), (hw_top + 0.02, yb, zr), (-hw_top - 0.02, yb, zr)],
           'trim_black', orient=('dir', (0, 0, -1)))
    z_at = lambda y: zf + (zr - zf) * (y - y0) / (yb - y0)
    for x in np.linspace(-0.33, 0.33, 7):
        ya, yc = y0 + 0.05, yb + 0.022
        t = 0.0035
        fin = [[(x - t, ya, z_at(ya) + 0.002), (x + t, ya, z_at(ya) + 0.002), (x + t, ya, z_at(ya) - 0.01),
                (x - t, ya, z_at(ya) - 0.01)],
               [(x - t, yb - 0.08, z_at(yb - 0.08) + 0.002), (x + t, yb - 0.08, z_at(yb - 0.08) + 0.002),
                (x + t, yb - 0.08, z_at(yb - 0.08) - 0.07), (x - t, yb - 0.08, z_at(yb - 0.08) - 0.07)],
               [(x - t, yc, zr + 0.004), (x + t, yc, zr + 0.004), (x + t, yc, zr - 0.095), (x - t, yc, zr - 0.095)]]
        m.loft(fin, 'trim_black')
    # centre rear fog lamp in the valance
    hf = pr.rear(0.0, ztop + 0.03)
    m.box((0.0, hf[1] - 0.004, ztop + 0.03), (0.11, 0.012, 0.022), 'taillight', bevel=0.003, seg=1)
    # ---- exhaust finishers: oval, double-walled, sitting inside the valance cut-outs
    ex = np.array(tl['exh'])
    cx, cz = ex[:, 0].mean(), ex[:, 1].mean()
    for sx in (1, -1):
        hs = pr.rear(cx * sx, cz)
        y1 = hs[1] - 0.006
        Rm = basis_from_x((0, 1, 0)) @ np.diag([1.0, 1.85, 1.0])
        m.lathe([(-0.075, 0.041), (-0.004, 0.0445), (0.0, 0.043), (-0.002, 0.039), (-0.012, 0.037), (-0.075, 0.035)],
                18, 'chrome', orient=('away', (-0.04, 0, 0)), R=Rm, T=(cx * sx, y1, cz))
        m.lathe([(-0.012, 0.0335), (-0.07, 0.031), (-0.07, 0.0)], 18, 'trim_black', orient=('toward', (-0.03, 0, 0)),
                R=Rm, T=(cx * sx, y1, cz))
    # ---- side marker lamps
    for sx in (1, -1):
        for (y, z, mat) in ((fa - 0.47, 0.60, 'indicator'), (ra + 0.52, 0.66, 'taillight')):
            pts = []
            for yy in np.linspace(y - 0.045, y + 0.045, 4):
                p = pr.side(yy, z, sx)
                pts.append(p + np.array([0.0015 * sx, 0, 0]))
            m.bar(pts, 0.005, 0.016, mat, up=(0, 0, 1))
    # ---- side vent vanes
    if 'vent' in d:
        vv = np.array(d['vent'])
        for sx in (1, -1):
            for f in (0.3, 0.55, 0.8):
                z = vv[:, 1].min() + (vv[:, 1].max() - vv[:, 1].min()) * f
                pts = []
                for yy in np.linspace(vv[:, 0].min() + 0.01 + 0.06 * f * 0.5, vv[:, 0].max() - 0.008, 4):
                    p = pr.side(yy, z, sx)
                    pts.append(p - np.array([0.012 * sx, 0, 0]))
                m.bar(pts, 0.02, 0.009, 'paint', up=(0, 0, 1))
    return m.obj('aero', 40.0)


# --------------------------------------------------------------------------- mirrors, handles, wipers, antenna
def exterior_bits(B, ref):
    pr = Probe(ref)
    g = B.d['gh']
    m = MB()
    mm = MB()
    # ---- door mirrors: wedge housing on a sculpted foot, separate mirror face, indicator strip
    ym = g['dlo'][0] + 0.115
    zm = B.Z('B', ym) - 0.012
    for sx in (1, -1):
        p = pr.side(ym, zm, sx)
        x0 = p[0]
        # foot: blends out of the door shoulder and sweeps up to the housing
        secs = []
        for t, (w, h, dz, dy) in zip((-0.012, 0.03, 0.065), ((0.115, 0.034, 0.0, 0.0), (0.085, 0.026, 0.022, -0.006),
                                                              (0.06, 0.022, 0.052, -0.012))):
            cx = x0 + t * sx
            secs.append([(cx, ym + dy - w * 0.5, zm + dz - h / 2), (cx, ym + dy + w * 0.42, zm + dz - h / 2),
                         (cx, ym + dy + w * 0.5, zm + dz + h / 2), (cx, ym + dy - w * 0.35, zm + dz + h / 2)])
        m.loft(secs, 'trim_black')
        # housing: sections across the car, flat rear face, pointed leading edge
        yb_ = ym + 0.032                                  # rear (mirror) face plane
        zc_ = zm + 0.108
        secs = []
        prof = ((0.050, 0.60, 0.050), (0.075, 0.90, 0.090), (0.150, 1.0, 0.118), (0.215, 0.92, 0.105), (0.243, 0.62, 0.060))
        for (dx, hs, dep) in prof:
            cx = x0 + dx * sx
            hh = 0.062 * hs
            sweep = 0.035 * (dx - 0.05) / 0.19            # outer end trails back slightly
            yb2 = yb_ + sweep * 0.3
            ring = [(cx, yb2, zc_ - hh), (cx, yb2, zc_ + hh * 0.92)]
            for a in np.linspace(0.12, 0.88, 9) * math.pi:      # smooth nose from top round to bottom
                ring.append((cx, yb2 - 0.012 - (dep - 0.012) * math.sin(a) ** 0.8,
                             zc_ + hh * (1.0 if a < math.pi / 2 else 1.02) * math.cos(a)))
            secs.append(ring)
        mm.loft(secs, 'paint')
        # mirror face (inset frame + glass)
        fx0, fx1 = x0 + 0.082 * sx, x0 + 0.232 * sx
        yf = yb_ + 0.0035
        m.quad([(fx0, yf + 0.004, zc_ - 0.050), (fx1, yf + 0.006, zc_ - 0.046), (fx1, yf + 0.006, zc_ + 0.044),
                (fx0, yf + 0.004, zc_ + 0.050)], 'chrome', orient=('dir', (0, 1, 0)))
        m.box(((fx0 + fx1) / 2, yb_ + 0.001, zc_), (abs(fx1 - fx0) + 0.014, 0.008, 0.112), 'trim_black', bevel=0.003,
              seg=1)
        # indicator strip along the leading edge
        m.bar([(x0 + 0.13 * sx, yb_ - 0.112, zc_ + 0.003), (x0 + 0.19 * sx, yb_ - 0.10, zc_ + 0.003),
               (x0 + 0.232 * sx, yb_ - 0.066, zc_ + 0.003)], 0.006, 0.007, 'indicator', up=(0, 0, 1))
    # ---- flush door handles: bright blade floating in a dark pocket
    hy, hz = B.d['handle']
    for sx in (1, -1):
        pts = []
        for y in np.linspace(hy - 0.095, hy + 0.095, 5):
            p = pr.side(y, hz + 0.004, sx)
            pts.append(p + np.array([-0.003 * sx, 0, 0]))
        m.bar(pts, 0.010, 0.026, 'paint', up=(0, 0, 1))
        m.bar([q + np.array([0.0045 * sx, 0, -0.008]) for q in pts[1:4]], 0.003, 0.005, 'chrome', up=(0, 0, 1))
    # ---- wipers (tandem, parked along the screen base)
    xa = B.X('R', g['a_base'])
    base_y = lambda x: g['ws_base'] + 0.03 + g['ws_sweep'] * (abs(x) / xa) ** 2
    for (xp, x_end) in ((0.47, -0.10), (-0.05, -0.60)):
        def on_glass(x, dy, lift):
            y = base_y(x) + dy
            p = pr.down(x, y)
            n = pr.normal(p)
            return p + n * lift
        blade = [on_glass(x, 0.040 + 0.015 * math.sin((x - xp) / (x_end - xp) * math.pi), 0.009)
                 for x in np.linspace(xp - 0.03, x_end, 7)]
        ups = [pr.normal(q) for q in blade]
        m.bar(blade, 0.010, 0.010, 'rubber', up=np.array(ups))
        m.bar([q + u * 0.007 for q, u in zip(blade, ups)], 0.014, 0.005, 'trim_black', up=np.array(ups))
        piv = on_glass(xp + 0.02, 0.012, 0.010)
        arm = [piv, on_glass(xp * 0.6 + x_end * 0.4, 0.022, 0.020), blade[4] + ups[4] * 0.011]
        m.bar(arm, 0.013, 0.006, 'trim_black', up=np.array([pr.normal(q) for q in arm]))
        m.lathe([(-0.006, 0.015), (0.008, 0.012), (0.010, 0.0)], 10, 'trim_black', axis='z', orient=('dir', (0, 0, 1)),
                T=piv)
    # ---- antenna fin
    ya = g['rg_top'] - 0.14
    secs = []
    for t in np.linspace(0, 1, 7):
        y = ya + 0.13 * t
        p = pr.down(0.0, y)
        h = 0.034 * (t ** 0.8) * (1 - 0.25 * t ** 6) + 0.002
        w = 0.016 * math.sin(min(1.0, t * 1.15) * math.pi * 0.62) + 0.003
        z0 = p[2] - 0.004
        secs.append([(-w, y, z0), (-w * 0.55, y + 0.012 * t, z0 + h * 0.75), (0, y + 0.02 * t, z0 + h),
                     (w * 0.55, y + 0.012 * t, z0 + h * 0.75), (w, y, z0)])
    m.loft(secs, 'trim_black', closed_ring=True, caps=True, orient='closed')
    return [m.obj('bits', 42.0), mm.obj('mirror_housings', 72.0)]
