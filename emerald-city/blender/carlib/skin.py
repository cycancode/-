"""Body skin: analytic grid -> panel gaps, glazing, lamp apertures, arches."""
import math
import numpy as np
import bpy
import bmesh
import body as bodymod
import geo
from geo import Frame, SIDE, TOP, FRONT, REAR

GAP = 0.006       # panel gap width
GAP_D = 0.009     # panel gap depth
GLASS_D = 0.005   # glazing sits this far below the body surface


# --------------------------------------------------------------------------- outlines
def _fix(fn, x0):
    x = x0
    for _ in range(40):
        x = float(fn(x))
    return x


def region_poly(lower, upper, side, xg, n=20):
    """symmetric region in a (x, y) projection: lower(x) <= y <= upper(x), |x| <= side(y)."""
    x1 = _fix(lambda x: side(lower(x)), xg)
    x2 = _fix(lambda x: side(upper(x)), xg)
    pts = [(x, float(lower(abs(x)))) for x in np.linspace(-x1, x1, 2 * n + 1)]
    ys = np.linspace(float(lower(x1)), float(upper(x2)), n + 2)[1:-1]
    pts += [(float(side(y)), y) for y in ys]
    pts += [(x, float(upper(abs(x)))) for x in np.linspace(x2, -x2, 2 * n + 1)]
    pts += [(-float(side(y)), y) for y in ys[::-1]]
    return np.array(pts)


def outlines(B):
    d = B.d
    g = d['gh']
    X, Z = B.X, B.Z
    o = {}
    fa, ra = d['axles']

    # ---- hood (top view): fender-crest line wrapped round the nose + cowl curve
    ln = B.line('B')
    xa = X('R', g['a_base'])
    yc = lambda x: g['ws_base'] - g['cowl'] + g['ws_sweep'] * (np.abs(x) / xa) ** 2
    half = [(0.0, float(ln[0, 1]))]
    for p in ln[1:]:
        if p[1] >= yc(p[0]):
            break
        half.append((float(p[0]), float(p[1])))
    xe = half[-1][0]
    half += [(x, float(yc(x))) for x in np.linspace(xe, 0, 14)[:-1]]
    full = half + [(-x, y) for x, y in half[::-1][:-1]]
    hood = geo.offset(geo.resample(geo.ccw(full), 0.03), -g['hood_inset'])
    o['hood'] = geo.smooth_poly(hood, 0.03, 0.02)

    # ---- windscreen (top view)
    ws_lo = lambda x: g['ws_base'] + 0.03 + g['ws_sweep'] * (np.abs(x) / xa) ** 2
    xh = X('R', g['ws_top'] + g['ws_top_sweep'])
    ws_hi = lambda x: g['ws_top'] - 0.035 + g['ws_top_sweep'] * (np.abs(x) / xh) ** 2
    ws_side = lambda y: X('R', y) - g['a_pillar']
    o['windscreen'] = geo.smooth_poly(region_poly(ws_lo, ws_hi, ws_side, 0.6), 0.022, 0.015)

    # ---- rear glass (top view)
    rg_lo = lambda x: g['rg_top'] + g['rg_top_sweep'] * (np.abs(x) / 0.6) ** 2
    rg_hi = lambda x: g['rg_bot'] + g['rg_bot_sweep'] * (np.abs(x) / 0.6) ** 2
    rg_side = lambda y: X('R', y) - g['c_inset']
    if 'rg_rear' in g:      # upright tailgate glass: outline in the rear view (u = -x, v = z)
        rx, rz0, rz1 = g['rg_rear']
        o['rearglass'] = geo.fillet([(-rx - 0.03, rz0), (rx + 0.03, rz0), (rx, rz1), (-rx, rz1)], 0.05, 5)
    else:
        o['rearglass'] = geo.smooth_poly(region_poly(rg_lo, rg_hi, rg_side, 0.5), 0.025, 0.015)

    # ---- side glass / DLO (side view)
    lo = lambda y: Z('B', y) + g['belt_up']
    y0, y1 = g['dlo'][0], g['dlo'][1]
    yt = g['dlo_taper']
    ys = np.linspace(y0, y1, 90)
    full_h = Z('R', ys) - g['rail_down'] - lo(ys)
    env = 1 - bodymod.smoother((ys - yt) / (y1 - yt)) ** g.get('dlo_pow', 1.25)
    h = np.maximum(full_h * env, 0)
    keep = h > 0.004
    ysk = ys[keep]
    dlo = [(y, float(lo(y))) for y in ysk] + [(y, float(lo(y) + hh)) for y, hh in zip(ysk[::-1], h[keep][::-1])]
    o['dlo'] = geo.smooth_poly(dlo, 0.012, 0.012)
    o['bpillar'] = g['bpillar']

    # ---- door (side view, open path)
    yf, yr = g['door']
    zb = 0.265
    door = [(yf + 0.035, float(lo(yf + 0.035)) + 0.01), (yf - 0.015, 0.62), (yf + 0.03, zb), (yr - 0.07, zb),
            (yr + 0.035, 0.56), (yr, float(lo(yr)) + 0.01)]
    o['door'] = geo.fillet(door, [0, 0.4, 0.07, 0.11, 0.4, 0], 8, closed=False)
    if 'door2' in g:        # rear door: shares the B-pillar cut, sweeps up round the rear arch
        y2, y2t = g['door2']
        o['door2'] = geo.fillet([(yr - 0.07, zb), (y2 - 0.09, zb), (y2, 0.52), (y2t, float(lo(y2t)) + 0.01)],
                                [0, 0.10, 0.25, 0], 6, closed=False)
    if 'tailgate' in g:     # upright tailgate outline in the rear view
        tx, tz0, tz1 = g['tailgate']
        o['tailgate'] = geo.resample(geo.fillet([(-tx, tz0), (tx, tz0), (tx - 0.05, tz1), (-tx + 0.05, tz1)], 0.07, 5), 0.04)

    # ---- trunk lid (top view U + rear view U)
    xs = g['trunk_x']
    yt0 = g['rg_bot'] + 0.07
    o['trunk_top'] = geo.fillet([(xs, 2.6), (xs, yt0), (-xs, yt0), (-xs, 2.6)], [0, 0.07, 0.07, 0], 6, closed=False)
    zt = g['trunk_z']
    o['trunk_rear'] = geo.fillet([(xs, zt + 0.2), (xs, zt), (-xs, zt), (-xs, zt + 0.2)], [0, 0.05, 0.05, 0], 6,
                                 closed=False)
    # ---- bumper seams (side view)
    ra_ = d['wheels'][0]['r_arch']
    a = math.radians(30)
    o['seam_f'] = np.array([(fa - (ra_ - 0.02) * math.cos(a), 0.35 + (ra_ - 0.02) * math.sin(a)),
                            (fa - ra_ * math.cos(a) - 0.10, 0.35 + ra_ * math.sin(a) + 0.035),
                            (fa - ra_ * math.cos(a) - 0.30, 0.35 + ra_ * math.sin(a) + 0.075)])
    a = math.radians(26)
    o['seam_r'] = geo.fillet([(ra + (ra_ - 0.02) * math.cos(a), 0.35 + (ra_ - 0.02) * math.sin(a)),
                              (ra + 0.60, 0.60), (ra + 0.76, 0.86)], [0, 0.15, 0], 6, closed=False)
    # ---- fuel flap (side view)
    fy, fz = g['fuel']
    o['fuel'] = geo.rrect(fy - 0.075, fz - 0.065, fy + 0.075, fz + 0.065, 0.035, 6)

    hy, hz = d['handle']
    o['handle'] = geo.rrect(hy - 0.115, hz - 0.026, hy + 0.115, hz + 0.026, 0.02, 5)
    if 'vent' in d:
        o['vent'] = geo.fillet(d['vent'], 0.022, 5)

    # ---- arches
    o['arch_f'] = geo.ellipse(fa, d['wheels'][0]['z'], ra_, ra_, 72)
    o['arch_r'] = geo.ellipse(ra, d['wheels'][1]['z'], d['wheels'][1]['r_arch'], d['wheels'][1]['r_arch'], 72)

    # ---- front fascia (front view)
    gr = d['grille']
    o['grille'] = geo.fillet(gr['main'], gr.get('main_r', 0.045), 5)
    o['intake'] = geo.fillet(gr['side'], gr.get('side_r', 0.03), 6)
    # ---- rear fascia (rear view, u = -x)
    tl = d['tail']
    xs_ = np.linspace(-tl['lamp_x'], tl['lamp_x'], 41)
    grow = bodymod.smoother((np.abs(xs_) - tl['lamp_grow'][0]) / (tl['lamp_grow'][1] - tl['lamp_grow'][0]))
    top = tl['lamp_top'] + 0 * xs_
    bot = tl['lamp_top'] - tl['lamp_h'][0] - (tl['lamp_h'][1] - tl['lamp_h'][0]) * grow
    lamp = [(x, z) for x, z in zip(xs_, bot)] + [(x, z) for x, z in zip(xs_[::-1], top[::-1])]
    o['taillamp'] = geo.smooth_poly(lamp, 0.012, 0.012)
    px, pz0, pz1 = tl['plate']
    o['plate_r'] = geo.rrect(-px, pz0, px, pz1, 0.03, 5)
    dx0, dx1, dz = tl['diffuser']
    o['diffuser'] = geo.fillet([(-dx1, 0.10), (dx1, 0.10), (dx0, dz), (-dx0, dz)], [0, 0, 0.05, 0.05], 6)
    o['valance'] = geo.fillet(tl['valance'], [0, 0, 0.05, 0.05, 0.05, 0.05], 5) if 'valance' in tl else o['diffuser']
    if 'diff_open' in tl:
        o['diff_open'] = geo.fillet(tl['diff_open'], [0, 0, 0.04, 0.04], 5)
        o['exh'] = geo.fillet([(-x, z) for x, z in tl['exh']], 0.03, 5)      # rear view: u = -x
        o['bumper_line'] = np.array([(x, tl['line_z']) for x in np.linspace(-0.89, 0.89, 9)])
    if 'plate' in gr:
        px_, pz0_, pz1_ = gr['plate']
        o['plate_f'] = geo.rrect(-px_, pz0_, px_, pz1_, 0.02, 4)
    return o


def headlight_frame(B, ref):
    h = B.d['headlight']
    cx, cy = h['center']
    p = ref.ray((cx, cy, 2.0), (0, 0, -1))
    _, n, _ = ref.lookup(np.array([p]))
    w = n[0] * 0.6 + np.array(h.get('bias', (0.1, -0.5, 0.6)))
    w /= np.linalg.norm(w)
    u = np.array([h['dir'][0], h['dir'][1], 0.0])
    u = u - w * np.dot(u, w)
    fr = Frame(p, u, np.cross(w, u))
    return fr


# --------------------------------------------------------------------------- build
def grid_object(name, V, mat):
    nk, nr, _ = V.shape
    verts = V.reshape(-1, 3)
    faces = bodymod.grid_faces(nk, nr)
    f = faces[(nk // 2) * (nr - 1) + (nr // 3)]
    p = verts[list(f)]
    n = np.cross(p[1] - p[0], p[2] - p[0])
    c = p.mean(0)
    if np.dot(n, [c[0], 0, c[2] - 0.6]) < 0:
        faces = bodymod.grid_faces(nk, nr, flip=True)
    ob = geo.new_obj(name, verts, faces, mat)
    # drop degenerate faces at the tips
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-6)
    bmesh.ops.dissolve_degenerate(bm, dist=1e-6, edges=bm.edges)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def make_ref(B):
    V, _, _ = B.grid(n_cap=40, step=0.022, mult=2.5)
    return geo.Ref(V, bodymod.grid_normals(V))


class SkinBuilder:
    def __init__(self, B, ref=None, lod=False, grid=None):
        self.B = B
        self.lod = lod
        self.ref = ref or make_ref(B)
        self.o = outlines(B)
        self.cutters = {}
        gp = grid or (dict(n_cap=8, step=0.19, mult=0.42) if lod else dict(n_cap=28, step=0.04, mult=1.3))
        V, rows, Y = B.grid(**gp)
        self.skin = grid_object('skin', V, 'paint')
        self.skin0 = geo.dup(self.skin, 'skin0')
        self.parts = []      # extra objects that get mirrored with the half skin
        self.hl_frame = headlight_frame(B, self.ref)
        # front bumper seam runs from the arch to the outer tip of the headlamp
        hs = np.asarray(B.d['headlight']['shape'], float)
        tip = hs[np.argmax(hs[:, 0])]
        p0 = self.hl_frame.to_world(tip + np.array([-0.012, -0.004]), 0.0)
        hit = self.ref.ray(p0 + self.hl_frame.W * 0.4, -self.hl_frame.W)
        if hit is not None:
            a = self.o['seam_f'][0]
            b = np.array([hit[1], hit[2]])
            mid = (a + b) / 2 + np.array([0.0, -0.012])
            self.o['seam_f'] = geo.fillet([a, mid, b], [0, 0.2, 0], 5, closed=False)

    # cutter factory -----------------------------------------------------------
    def cut(self, key, pts, frame, d0, d1, expand=0.0):
        k = (key, round(expand, 5))
        if k not in self.cutters:
            p = geo.ccw(pts)
            if expand:
                p = geo.offset(p, expand)
            self.cutters[k] = geo.prism('cut_' + key, p, frame, d0, d1)
        return self.cutters[k]

    def slot(self, key, path, frame, d0, d1, closed, width=GAP):
        k = (key, 'slot')
        if k not in self.cutters:
            self.cutters[k] = geo.slot_prism('slot_' + key, path, width, frame, d0, d1, closed)
        return self.cutters[k]

    def cleanup(self):
        for c in self.cutters.values():
            geo.remove(c)
        self.cutters = {}
        geo.remove(self.skin0)

    # LOD: paint a region with another material ---------------------------------
    def region(self, cutter, mat, depth=0.0):
        pc = geo.dup(self.skin, 'pc')
        geo.boolean(pc, cutter, 'INTERSECT')
        geo.boolean(self.skin, cutter, 'DIFFERENCE')
        geo.set_mat(pc, mat)
        return pc

    def pane(self, cutter, mat, depth=GLASS_D):
        pc = geo.dup(self.skin0, 'pane')
        geo.boolean(pc, cutter, 'INTERSECT')
        if depth:
            geo.displace(pc, self.ref, depth)
        geo.set_mat(pc, mat)
        return pc

    def split_pane(self, pane, clear_cutters, band_mat, clear_mat):
        """pane -> opaque band + clear areas"""
        out = []
        band = pane
        for c in clear_cutters:
            cl = geo.dup(pane, 'clear')
            geo.boolean(cl, c, 'INTERSECT')
            geo.set_mat(cl, clear_mat)
            out.append(cl)
        for c in clear_cutters:
            geo.boolean(band, c, 'DIFFERENCE')
        geo.set_mat(band, band_mat)
        out.append(band)
        return out
