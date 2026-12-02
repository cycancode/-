"""Queen Anne (Seattle) house kit: builds, bakes and exports three houses.

    /home/user/.bpy/bin/python houses.py            # everything (a b c), full quality
    /home/user/.bpy/bin/python houses.py a          # just house A
    /home/user/.bpy/bin/python houses.py --fast     # 1024 atlas, low samples (iteration)
    /home/user/.bpy/bin/python houses.py --nobake   # geometry + stats only
    /home/user/.bpy/bin/python houses.py --final    # highest AO sample count
    /home/user/.bpy/bin/python houses.py --reexport # rebuild + export reusing the last baked textures
    /home/user/.bpy/bin/python houses.py --review   # also render the review sheets (house_review.py)

Bake intermediates go to $HOUSE_WORK (default: <tmp>/emerald_house_bake).

Output: ../assets/house_{a,b,c}.glb   (front = Blender -Y = glTF +Z, metres, origin at ground centre)
Materials: house_siding (neutral cladding, tint me), house_body (everything else), house_glass.
"""
import bpy, sys, os, math, time, tempfile
import numpy as np
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import hk_core as hk
from hk_core import (Builder, Wall, window, door, roof_plane, gable_roof, hip_roof, ridge_cap, corner_board,
                     steps, skirt, band, balustrade, X, Y, Z, V)

ASSETS = os.path.join(os.path.dirname(HERE), 'assets')
WORK = os.environ.get('HOUSE_WORK', os.path.join(tempfile.gettempdir(), 'emerald_house_bake'))
ZMIN = -2.5

EXPORT_OF = {'lap': 'house_siding', 'shake': 'house_siding', 'scale': 'house_siding', 'glass': 'house_glass'}


# ---------------------------------------------------------------------------
#  shared detail helpers
# ---------------------------------------------------------------------------
def rake_board(b, p_low, p_high, out, h=0.20, t=0.03, mat='trim', dens=0.6, top=True):
    """Barge/rake board hanging from the roof edge p_low->p_high (top edge), outward normal `out`."""
    a = Vector(p_low); c = Vector(p_high); o = Vector(out).normalized()
    d = Z * h
    b.strip_begin()
    b.poly([a + o * t, c + o * t, c + o * t - d, a + o * t - d], mat, dens, face=o)
    b.poly([a, c, c - d, a - d], mat, dens, face=-o)
    b.poly([a - d, c - d, c - d + o * t, a - d + o * t], mat, dens, face=-Z)
    if top:
        b.poly([a, c, c + o * t, a + o * t], mat, dens, face=Z)
    run = (c - a); run.z = 0
    b.poly([a, a + o * t, a + o * t - d, a - d], mat, dens, face=-run)
    b.strip_end()


def rafter_tails(b, xs, y0, y1, zfun, sec=(0.05, 0.13), mat='trim', dens=0.5, axis='x'):
    """Exposed rafter tails under an eave: from y0 (wall/beam) out to y1 (eave), following the roof
    underside zfun(y).  Spaced at xs along the eave (eave runs along `axis`)."""
    for x in xs:
        if axis == 'x':
            p0 = Vector((x, y0, zfun(y0))); p1 = Vector((x, y1, zfun(y1)))
        else:
            p0 = Vector((y0, x, zfun(y0))); p1 = Vector((y1, x, zfun(y1)))
        ax = (p1 - p0); L = ax.length; ax.normalize()
        side = X if axis == 'x' else Y
        az = ax.cross(side)
        if az.z < 0:
            az = -az
        ay = az.cross(ax)
        b.obox(p0, ax, ay, az, (0, L), (-sec[0] / 2, sec[0] / 2), (-sec[1], 0), mat, dens, skip='+z-x')


def knee_brace(b, p, out, reach=0.5, drop=0.55, sec=0.10, mat='trim', dens=0.5, beam_h=0.14):
    """Craftsman knee brace: horizontal outlooker beam with top at p (on the wall plane) projecting
    `reach` along `out`, plus a diagonal strut back to the wall."""
    p = Vector(p); o = Vector(out).normalized()
    side = Z.cross(o)
    # beam: local axes (o, side, Z)
    b.obox(p, o, side, Z, (0, reach), (-sec / 2, sec / 2), (-beam_h, 0), mat, dens, skip='-x+z')
    a = p + Z * (-beam_h - drop + 0.06)                # foot on the wall
    c = p + o * (reach - 0.10) + Z * (-beam_h)         # under the beam
    ax = (c - a); L = ax.length; ax.normalize()
    az = ax.cross(side)
    s2 = sec * 0.8
    b.obox(a, ax, side, az, (-0.04, L + 0.04), (-s2 / 2, s2 / 2), (-s2 / 2, s2 / 2), mat, dens, skip='-x+x')
    # wall leg
    b.obox(p, o, side, Z, (0, 0.035), (-s2 / 2, s2 / 2), (-beam_h - drop, -beam_h), mat, dens, skip='-x+z')


def plinth(b, x0, x1, y0, y1, ztop, mat='conc', dens=0.6, skip='', top=None, below='conc'):
    """Solid block standing on the ground with its buried skirt down to ZMIN."""
    b.box(x0, x1, y0, y1, 0.0, ztop, mat, dens, skip='-z' + skip, mats=({'+z': top} if top else None))
    b.box(x0, x1, y0, y1, ZMIN, 0.0, below, 0.3, skip='-z+z' + skip)


def vent(b, W, uc, zc, w=0.42, h=0.6, mat='vent'):
    """Louvred attic vent with a flat frame."""
    cw = 0.07
    b.strip_begin()
    W.q(uc - w / 2 - cw, zc - h / 2 - cw, uc + w / 2 + cw, zc + h / 2 + cw, 0.02, 'trim', 0.6)
    b.strip_end()
    W.q(uc - w / 2, zc - h / 2, uc + w / 2, zc + h / 2, 0.026, mat, 1.5)


def post(b, x, y, z0, z1, s=0.14, mat='trim', dens=0.6, base=0.0, cap=0.0, neck=0.0):
    b.box(x - s / 2, x + s / 2, y - s / 2, y + s / 2, z0, z1, mat, dens, skip='-z+z')
    if neck > 0:
        e = s / 2 + 0.018
        b.box(x - e, x + e, y - e, y + e, z1 - cap - neck - 0.04, z1 - cap - neck, mat, dens)
    if base > 0:
        e = s / 2 + 0.03
        b.box(x - e, x + e, y - e, y + e, z0, z0 + base, mat, dens, skip='-z')
    if cap > 0:
        e = s / 2 + 0.035
        b.box(x - e, x + e, y - e, y + e, z1 - cap, z1, mat, dens, skip='+z')


def gutter(b, p0, p1, out, w=0.11, h=0.10, mat='trim', dens=0.5):
    """Fascia gutter along the eave line p0->p1 (points on the outer top edge of the eave)."""
    p0 = Vector(p0); p1 = Vector(p1); o = Vector(out).normalized()
    ax = (p1 - p0); L = ax.length; ax.normalize()
    ay = Z.cross(ax)
    ry = (0.0, w) if ay.dot(o) > 0 else (-w, 0.0)
    back = '-y' if ay.dot(o) > 0 else '+y'
    b.obox(p0 - Z * 0.015, ax, ay, Z, (0, L), ry, (-h, 0), mat, dens, skip=back)


def downspout(b, top, wall_xy, z0=0.12, sec=0.07, mat='trim', dens=0.5):
    """Downspout: from under the gutter at `top`, an offset elbow back to wall_xy, then down."""
    top = Vector(top)
    wp = Vector((wall_xy[0], wall_xy[1], top.z - 0.10 - 0.9 * (Vector((wall_xy[0], wall_xy[1], 0)) - Vector((top.x, top.y, 0))).length))
    a = top - Z * 0.10
    ax = (wp - a); L = ax.length
    if L > 0.05:
        ax.normalize()
        side = Vector((ax.y, -ax.x, 0.0))
        if side.length < 1e-6:
            side = X.copy()
        side.normalize()
        az = ax.cross(side)
        b.obox(a, ax, side, az, (-0.03, L + 0.03), (-sec / 2, sec / 2), (-sec / 2, sec / 2), mat, dens, skip='-x+x')
    b.box(wp.x - sec / 2, wp.x + sec / 2, wp.y - sec / 2, wp.y + sec / 2, z0, wp.z + 0.03, mat, dens, skip='-z+z')


def canopy(b, xc, y, z, w=1.5, d=0.75, sign=1, mat_under='soffit'):
    """Small bracketed shed canopy over a back door on a wall at y (facing sign*Y)."""
    y1 = y + sign * d
    pts = [(xc - w / 2, y, z + 0.30), (xc + w / 2, y, z + 0.30), (xc + w / 2, y1, z), (xc - w / 2, y1, z)]
    roof_plane(b, pts, t=0.07, under=mat_under, edges=[0, 1, 1, 1], under_dens=0.5)
    for sx in (-1, 1):
        knee_brace(b, (xc + sx * (w / 2 - 0.12), y, z + 0.30 - 0.07 - 0.02), (0, sign, 0), reach=d - 0.12, drop=0.45,
                   sec=0.07, beam_h=0.09)


def lantern(b, W, u, z):
    """Wall lantern beside a door (black frame, warm glass body)."""
    W.lbox(u - 0.05, u + 0.05, z - 0.02, z + 0.20, 0.0, 0.012, 'metal', 0.6, skip='+y')
    W.lbox(u - 0.055, u + 0.055, z, z + 0.16, 0.03, 0.14, 'lamp', 0.8, skip='-z+z')
    W.lbox(u - 0.075, u + 0.075, z + 0.16, z + 0.195, 0.012, 0.16, 'metal', 0.6, skip='')
    W.lbox(u - 0.065, u + 0.065, z - 0.025, z, 0.012, 0.15, 'metal', 0.6, skip='')


def chimney_pot(b, x, y, z, mat='clay'):
    b.frustum(x, y, z, z + 0.32, 0.13, 0.13, 0.10, 0.10, mat, 0.6, skip='-z')


# ---------------------------------------------------------------------------
#  HOUSE A  -  Craftsman bungalow, 1.5 storey, side gable, integral full-width porch
# ---------------------------------------------------------------------------
def house_a():
    b = Builder()
    XW = 4.5
    yf, yb, yp = -2.4, 5.0, -4.9          # front wall, back wall, porch front
    zfl = 0.80; zdk = 0.78                # interior floor / porch deck
    zwt = 0.66                            # top of foundation
    zbm0, zbm1 = 3.40, 3.68               # porch beam / belly band
    pitch = 0.70
    yr = (yp + yb) / 2
    zr = 7.40
    tr = 0.12
    ov_e, ov_r = 0.60, 0.55
    ztop = lambda y: zr - abs(y - yr) * pitch
    zund = lambda y: ztop(y) - tr
    ybm = yp + 0.14                       # beam front face
    WIN = dict(ears=0.035, ch=0.15, sash='sash', cap=0.035)

    # ---- foundation -----------------------------------------------------
    xo = XW - 0.04; ypo = yp + 0.04
    fp = [(-xo, ypo), (xo, ypo), (xo, yf), (XW, yf), (XW, yb), (-XW, yb), (-XW, yf), (-xo, yf)]
    ztops = [0.20, 0.20, zwt, zwt, zwt, zwt, zwt, 0.20]
    skirt(b, fp, ztops, windows={3: [(1.6, 0.75), (6.4, 0.75)], 5: [(1.3, 0.75), (5.6, 0.75)], 4: [(6.6, 0.75)]})
    band(b, [(XW, yf), (XW, yb), (-XW, yb), (-XW, yf)], zwt - 0.02, zwt + 0.10, proj=0.035, closed=False)

    # ---- walls ----------------------------------------------------------
    wf = Wall(b, (-XW, yf), (XW, yf))
    wf.rect(zwt, 3.67, 'lap')
    door(b, wf, XW, zfl, w=0.95, h=2.10, mat='door', ears=0.035, ch=0.15,
         lites=[(0.14, 1.56, 0.335, 1.92), (0.3775, 1.56, 0.5725, 1.92), (0.615, 1.56, 0.81, 1.92)])
    for sx in (-1, 1):
        window(b, wf, XW + sx * 2.55, 1.40, [0.55, 1.15, 0.55], 1.50, rail=0.68, upper=(3, 1), **WIN)
    lantern(b, wf, XW + 0.86, zfl + 1.62)
    wf.build()

    wr = Wall(b, (XW, ybm), (XW, yb))             # right side, u = y - ybm
    ur = lambda y: y - ybm
    wr.rect(zwt, zbm0, 'lap', u0=ur(yf), u1=ur(yb))
    wr.part([(0, zbm1), (ur(yb), zbm1), (ur(yb), zund(yb) + 0.03), (ur(yr), zund(yr) + 0.03), (0, zund(ybm) + 0.03)], 'shake')
    ych = 1.6
    for dy in (-1.3, 1.3):
        window(b, wr, ur(ych + dy), 2.15, 0.62, 0.72, rail=0, upper=(2, 2), apron=0.0, **WIN)
    window(b, wr, ur(4.1), 1.45, 0.80, 1.45, upper=(3, 1), **WIN)
    window(b, wr, ur(-1.35), 1.45, 0.80, 1.45, upper=(3, 1), **WIN)
    window(b, wr, ur(yr), 4.45, [0.72, 0.72], 1.25, upper=(3, 1), **WIN)
    wr.build()

    wl = Wall(b, (-XW, yb), (-XW, ybm))           # left side, u = yb - y
    ul = lambda y: yb - y
    wl.rect(zwt, zbm0, 'lap', u0=0, u1=ul(yf))
    wl.part([(0, zbm1), (ul(ybm), zbm1), (ul(ybm), zund(ybm) + 0.03), (ul(yr), zund(yr) + 0.03), (0, zund(yb) + 0.03)], 'shake')
    window(b, wl, ul(-0.9), 1.45, 0.85, 1.45, upper=(3, 1), **WIN)
    window(b, wl, ul(1.7), 1.45, [0.78, 0.78], 1.45, upper=(3, 1), **WIN)
    window(b, wl, ul(4.0), 1.95, 0.62, 0.95, upper=(2, 1), **WIN)
    window(b, wl, ul(yr), 4.45, [0.72, 0.72], 1.25, upper=(3, 1), **WIN)
    wl.build()

    wb = Wall(b, (XW, yb), (-XW, yb))             # back, u = XW - x
    wb.rect(zwt, zund(yb) + 0.03, 'lap')
    door(b, wb, XW - 2.7, zfl, w=0.86, h=2.05, mat='door2', lites=[(0.16, 1.15, 0.70, 1.88)])
    window(b, wb, XW - 0.5, 1.85, 1.05, 1.05, upper=(3, 1), **WIN)
    window(b, wb, XW + 2.5, 1.45, [0.78, 0.78], 1.45, upper=(3, 1), **WIN)
    wb.build()

    for sx in (-1, 1):
        corner_board(b, sx * XW, yf, sx, -1, zwt + 0.10, zbm0, w=0.12)
        corner_board(b, sx * XW, yb, sx, 1, zwt + 0.10, zund(yb), w=0.12)

    # belly band along the sides (continues the porch beam line), and back frieze
    for sx in (-1, 1):
        b.box(sx * (XW - 0.24), sx * (XW + 0.025), ybm + 0.28, yf, zbm0, zbm1, 'trim', 0.6, skip='+z')
        b.box(sx * (XW - 0.01), sx * (XW + 0.025), yf, yb + 0.025, zbm0, zbm1, 'trim', 0.6,
              skip=('-x' if sx > 0 else '+x') + '-y')

    # ---- porch ----------------------------------------------------------
    piers = [-4.22, -1.25, 1.25, 4.22]
    pyc = yp + 0.28
    for px in piers:
        b.box(px - 0.28, px + 0.28, pyc - 0.28, pyc + 0.28, 0.0, 1.62, 'stone', 1.3, skip='-z+z')
        b.box(px - 0.28, px + 0.28, pyc - 0.28, pyc + 0.28, ZMIN, 0.0, 'conc', 0.3, skip='-z+z')
        b.box(px - 0.33, px + 0.33, pyc - 0.33, pyc + 0.33, 1.62, 1.70, 'conc', 0.7)
        b.box(px - 0.20, px + 0.20, pyc - 0.20, pyc + 0.20, 1.70, 1.76, 'trim', 0.6, skip='-z')
        b.frustum(px, pyc, 1.76, zbm0 - 0.06, 0.165, 0.165, 0.115, 0.115, 'trim', 0.7)
        b.box(px - 0.16, px + 0.16, pyc - 0.16, pyc + 0.16, zbm0 - 0.06, zbm0, 'trim', 0.6, skip='+z')
    # beam + frieze
    b.box(-XW - 0.025, XW + 0.025, ybm, ybm + 0.28, zbm0, zbm1, 'trim', 0.7, skip='+z')
    b.poly([(-XW, ybm + 0.05, zbm1), (XW, ybm + 0.05, zbm1), (XW, ybm + 0.05, zund(ybm + 0.05) + 0.02),
            (-XW, ybm + 0.05, zund(ybm + 0.05) + 0.02)], 'trim', 0.6, face=-Y)
    # ceiling
    b.poly([(-XW + 0.24, ybm + 0.28, 3.66), (XW - 0.24, ybm + 0.28, 3.66), (XW - 0.24, yf, 3.66), (-XW + 0.24, yf, 3.66)],
           'ceil', 0.6, face=-Z)
    # solid shingled balustrade walls (outer + inner + cap)
    hw_top = 1.56
    def halfwall(p0, p1):
        w = Wall(b, p0, p1)
        b.planar(w.O, w.U, Z, [(0, 0.20), (w.L, 0.20), (w.L, hw_top), (0, hw_top)], [], 'lap', 1.0, snap=True)
        wi = Wall(b, (p1[0] - w.N.x * 0.16, p1[1] - w.N.y * 0.16), (p0[0] - w.N.x * 0.16, p0[1] - w.N.y * 0.16))
        b.planar(wi.O, wi.U, Z, [(0, zdk), (wi.L, zdk), (wi.L, hw_top), (0, hw_top)], [], 'lap', 0.7, snap=True)
        # cap board
        o = w.O + w.N * 0.035 + Z * hw_top
        b.obox(o, w.U, -w.N, Z, (0, w.L), (0, 0.23), (0, 0.055), 'trim', 0.6, skip='-x+x')
        # base board
        o = w.O + Z * 0.20
        b.obox(o, w.U, -w.N, Z, (0, w.L), (-0.04, 0.0), (0, 0.11), 'trim', 0.6, skip='-x+x+y-z')
    halfwall((-3.94, ypo + 0.01), (-1.53, ypo + 0.01))
    halfwall((1.53, ypo + 0.01), (3.94, ypo + 0.01))
    halfwall((xo - 0.01, pyc + 0.28), (xo - 0.01, yf))
    halfwall((-xo + 0.01, yf), (-xo + 0.01, pyc + 0.28))
    # deck
    b.poly([(-XW + 0.2, yp + 0.2, zdk), (XW - 0.2, yp + 0.2, zdk), (XW - 0.2, yf, zdk), (-XW + 0.2, yf, zdk)], 'deck_y', 1.0, face=Z)
    b.strip_begin()
    b.poly([(-0.97, yp - 0.03, zdk), (0.97, yp - 0.03, zdk), (0.97, yp + 0.2, zdk), (-0.97, yp + 0.2, zdk)], 'deck_y', 1.0, face=Z)
    b.poly([(-0.97, yp - 0.03, zdk - 0.16), (0.97, yp - 0.03, zdk - 0.16), (0.97, yp - 0.03, zdk), (-0.97, yp - 0.03, zdk)], 'trim', 0.6, face=-Y)
    b.strip_end()
    steps(b, -0.97, 0.97, yp, zdk, 5, run=0.28, tread='deck_x', riser='trim', side='trim')
    # cheek walls flanking the steps
    for sx in (-1, 1):
        x0 = sx * 0.97; x1 = sx * 1.53
        b.box(x0, x1, yp - 1.0, yp, 0.0, 0.60, 'stone', 1.3, skip='-z+z+y')
        b.box(x0, x1, yp - 1.0, yp, ZMIN, 0.0, 'conc', 0.3, skip='-z+z+y')
        b.box(min(x0, x1) - 0.04, max(x0, x1) + 0.04, yp - 1.04, yp + 0.0, 0.60, 0.67, 'conc', 0.7, skip='+y')

    # ---- main roof ------------------------------------------------------
    ye0 = yp - ov_e; ye1 = yb + ov_e; xr = XW + ov_r
    roof_plane(b, [(-xr, ye0, ztop(ye0)), (xr, ye0, ztop(ye0)), (xr, yr, zr), (-xr, yr, zr)], t=tr,
               under='soffit', edges=[1, 0, 0, 0])
    roof_plane(b, [(xr, ye1, ztop(ye1)), (-xr, ye1, ztop(ye1)), (-xr, yr, zr), (xr, yr, zr)], t=tr,
               under='soffit', edges=[1, 0, 0, 0])
    ridge_cap(b, (-xr, yr, zr), (xr, yr, zr), slope=pitch)
    for sx in (-1, 1):
        for ye in (ye0 - 0.02, ye1 + 0.02):
            zz = ztop(ye) + 0.012
            rake_board(b, (sx * xr, ye, zz), (sx * xr, yr, zr + 0.012 + 0.014), (sx, 0, 0), h=0.22, t=0.035)
    xs = [(-4.8 + i * 0.6) for i in range(17)]
    rafter_tails(b, xs, ybm + 0.02, ye0 + 0.04, zund)
    rafter_tails(b, xs, yb, ye1 - 0.04, zund)
    for sx in (-1, 1):
        for y in (ybm + 0.14, -2.35, yr, 2.55, yb - 0.12):
            zt = zund(y) - (0.045 if y != yr else 0.045)
            knee_brace(b, (sx * XW, y, zt), (sx, 0, 0), reach=ov_r - 0.03)

    # ---- front dormer (gabled) -------------------------------------------
    i0 = b.mark()
    yd = -3.0; hw = 2.15; zdp = 6.32; pd = 0.36; td = 0.10
    zdr = zdp + hw * pd
    zdt = lambda x: zdr - abs(x) * pd
    wd = Wall(b, (-hw, yd), (hw, yd))
    wd.part([(0, 5.0), (2 * hw, 5.0), (2 * hw, zdt(hw) - td + 0.02), (hw, zdr - td + 0.02), (0, zdt(hw) - td + 0.02)], 'shake')
    window(b, wd, hw, 5.43, [0.72, 0.72, 0.72, 0.72], 0.78, rail=0, upper=(2, 2), apron=0.0, cw=0.10,
           **{**WIN, 'cap': 0.0, 'ch': 0.11})
    wd.build()
    for sx in (-1, 1):
        w = Wall(b, (hw, yd), (hw, yr)) if sx > 0 else Wall(b, (-hw, yr), (-hw, yd))
        w.rect(5.0, zdt(hw) - td + 0.02, 'shake')
        w.build()
        corner_board(b, sx * hw, yd, sx, -1, 5.0, zdt(hw) - td, w=0.10)
    xe = hw + 0.35; yfd = yd - 0.42
    for sx in (-1, 1):
        roof_plane(b, [(sx * xe, yfd, zdt(xe)), (sx * xe, yr, zdt(xe)), (0, yr, zdr), (0, yfd, zdr)], t=td,
                   under='soffit', edges=[1, 0, 0, 0])
        rake_board(b, (sx * xe, yfd - 0.02, zdt(xe) + 0.012), (0, yfd - 0.02, zdr + 0.026), (0, -1, 0), h=0.18, t=0.03)
        knee_brace(b, (sx * (hw - 0.06), yd, zdt(hw - 0.06) - td - 0.03), (0, -1, 0), reach=0.38, drop=0.34, sec=0.08, beam_h=0.11)
        rafter_tails(b, [yd - 0.2 + i * 0.55 for i in range(6)], sx * hw, sx * (xe - 0.03), lambda x: zdt(x) - td,
                     sec=(0.045, 0.10), axis='y')
    knee_brace(b, (0, yd, zdr - td - 0.03), (0, -1, 0), reach=0.38, drop=0.34, sec=0.08, beam_h=0.11)
    ridge_cap(b, (0, yfd, zdr), (0, yr, zdr), slope=pd, w=0.12)
    n = Vector((0, -pitch, 1.0))
    b.clip(i0, (0, yr, zr + 0.0), n)

    # ---- chimney (exterior, right side) -----------------------------------
    cx0, cx1 = XW - 0.18, XW + 0.48
    b.box(cx0, cx1, ych - 0.72, ych + 0.72, 0.0, 3.25, 'brick', 1.5, skip='-x-z+z')
    b.box(cx0, cx1, ych - 0.72, ych + 0.72, ZMIN, 0.0, 'conc', 0.3, skip='-x-z+z')
    P = [[[Vector((x, ych + sy * (0.72 if k == 0 else 0.46), (3.25, 3.85)[k])) for k in (0, 1)] for sy in (-1, 1)] for x in (cx0, cx1)]
    b.hexa(P, 'brick', 1.5, skip='-x-z+z')
    b.box(cx0, cx1, ych - 0.46, ych + 0.46, 3.85, 8.05, 'brick', 1.5, skip='-z+z')
    b.box(cx0 - 0.04, cx1 + 0.04, ych - 0.50, ych + 0.50, 7.85, 8.05, 'brick', 1.5, skip='+z')
    b.box(cx0 - 0.07, cx1 + 0.07, ych - 0.53, ych + 0.53, 8.05, 8.15, 'conc', 0.7)
    chimney_pot(b, (cx0 + cx1) / 2, ych - 0.2, 8.15)
    chimney_pot(b, (cx0 + cx1) / 2, ych + 0.2, 8.15)

    # ---- gutters / downspouts / back canopy --------------------------------
    gutter(b, (-xr + 0.06, ye0, ztop(ye0)), (xr - 0.06, ye0, ztop(ye0)), (0, -1, 0))
    gutter(b, (-xr + 0.06, ye1, ztop(ye1)), (xr - 0.06, ye1, ztop(ye1)), (0, 1, 0))
    for sx in (-1, 1):
        downspout(b, (sx * (XW - 0.25), ye1 + 0.05, ztop(ye1) - 0.1), (sx * (XW - 0.25), yb + 0.06))
    canopy(b, 2.7, yb, 3.02, w=1.6, d=0.8)
    # ---- back stoop -------------------------------------------------------
    sxc = 2.7
    plinth(b, sxc - 0.75, sxc + 0.75, yb, yb + 0.9, zfl - 0.03, 'conc', skip='-y')
    plinth(b, sxc - 0.75 - 0.3, sxc - 0.75, yb, yb + 0.9, (zfl - 0.03) * 2 / 3, 'conc', skip='-y+x')
    plinth(b, sxc - 0.75 - 0.6, sxc - 0.75 - 0.3, yb, yb + 0.9, (zfl - 0.03) / 3, 'conc', skip='-y+x')
    return b


PAL_A = dict(roof=(0.080, 0.068, 0.058), moss=0.22, trim=(0.78, 0.74, 0.63), sash=(0.085, 0.05, 0.04),
             door=(0.23, 0.10, 0.045), door_wood=True, deck=(0.30, 0.27, 0.24), lap_e=0.125, shake_e=0.15,
             door_panels=[(0.14, 0.22, 0.335, 1.40), (0.3775, 0.22, 0.5725, 1.40), (0.615, 0.22, 0.81, 1.40)],
             door_w=0.95, door_h=2.10,
             door2=(0.30, 0.31, 0.27), door2_panels=[(0.14, 0.2, 0.40, 0.98), (0.46, 0.2, 0.72, 0.98)],
             brick1=(0.30, 0.10, 0.065), brick2=(0.17, 0.065, 0.05))


def turned_post(b, x, y, z0, z1, s=0.13, mat='trim', dens=0.6):
    """Victorian turned porch post: square pedestal, slender shaft, collar, square head."""
    hb = 0.95
    b.box(x - s / 2, x + s / 2, y - s / 2, y + s / 2, z0, z0 + hb, mat, dens, skip='-z+z')
    r = s * 0.36
    b.box(x - r, x + r, y - r, y + r, z0 + hb, z1 - 0.42, mat, dens, skip='-z+z')
    e = s / 2 + 0.015
    b.box(x - e, x + e, y - e, y + e, z0 + hb, z0 + hb + 0.05, mat, dens)
    b.box(x - s / 2, x + s / 2, y - s / 2, y + s / 2, z1 - 0.42, z1, mat, dens, skip='+z')


def spandrel(b, p, d, size=0.34, mat='trim', dens=0.6):
    """Flat sawn corner bracket (double sided) under a beam at point p, extending along d."""
    p = Vector(p); d = Vector(d).normalized()
    a = p + d * size; c = p - Z * size; q = p + d * (size * 0.30) - Z * (size * 0.30)
    n = d.cross(Z)
    for s in (1, -1):
        isl = b.new_island()
        o = n * (s * 0.015)
        b.poly([p + o, c + o, q + o], mat, dens, isl=isl, face=n * s)
        b.poly([p + o, q + o, a + o], mat, dens, isl=isl, face=n * s)


def handrail(b, p0, p1, sec=(0.07, 0.05), mat='trim', dens=0.55):
    p0 = Vector(p0); p1 = Vector(p1)
    ax = (p1 - p0); L = ax.length; ax.normalize()
    side = Vector((ax.y, -ax.x, 0.0)).normalized() if abs(ax.z) < 0.999 else X
    az = ax.cross(side)
    if az.z < 0:
        side = -side; az = -az
    b.obox(p0, ax, side, az, (0, L), (-sec[0] / 2, sec[0] / 2), (-sec[1], 0), mat, dens, skip='')


# ---------------------------------------------------------------------------
#  HOUSE B  -  Seattle box / American Foursquare, hipped roof, hipped dormer
# ---------------------------------------------------------------------------
def house_b():
    b = Builder()
    XW = 4.2; yf, yb, yp = -2.6, 5.3, -4.9
    zfl = 0.95; zdk = 0.93; zwt = 0.81
    zb0, zb1 = 3.78, 3.96
    zfr, zsof = 6.30, 6.52
    z_eave = 6.72; pitch = 0.5; ov = 0.55
    WIN = dict(cw=0.115, ch=0.14, cap=0.045, capd=0.045)
    W2 = dict(cw=0.115, ch=0.10, cap=0.0)

    fp = [(-XW, yf), (XW, yf), (XW, yb), (-XW, yb)]
    skirt(b, fp, zwt, windows={1: [(2.0, 0.8), (6.2, 0.8)], 3: [(1.6, 0.8), (5.4, 0.8)], 2: [(6.2, 0.8)]})
    band(b, fp, zwt - 0.02, zwt + 0.11, proj=0.04)
    band(b, fp, zb0, zb1, proj=0.035, skip_edges=(0,))
    band(b, fp, zfr, zsof, proj=0.03)

    def storeys(w):
        w.rect(zwt, zb0, 'lap')
        w.rect(zb1, zfr, 'shake')

    # ---- front wall
    wf = Wall(b, (-XW, yf), (XW, yf)); storeys(wf)
    door(b, wf, XW - 2.6, zfl, w=0.95, h=2.10, mat='door', lites=[(0.19, 1.02, 0.76, 1.88)])
    wf.hole(XW + 0.22, zwt + 0.03, XW + 3.18, 3.70)
    for sx in (-1, 1):
        window(b, wf, XW + sx * 2.05, 4.75, [0.8, 0.8], 1.45, **W2)
    window(b, wf, XW, 5.30, 0.62, 0.90, rail=0, upper=(2, 3), apron=0.07, **W2)
    lantern(b, wf, XW - 2.6 + 0.84, zfl + 1.62)
    wf.build()
    # canted bay under the porch
    bp = [(0.2, yf), (0.75, yf - 0.55), (2.65, yf - 0.55), (3.2, yf)]
    for i in range(3):
        w = Wall(b, bp[i], bp[i + 1])
        w.rect(zdk - 0.03, 3.66, 'lap')
        if i == 1:
            window(b, w, w.L / 2, 1.45, 1.15, 1.65, upper=(1, 1), rail=0.62, **WIN)
        else:
            window(b, w, w.L / 2, 1.45, 0.40, 1.65, cw=0.09, ch=0.14, cap=0.045, capd=0.03, rail=0.62)
        w.build()

    # ---- right wall (box bay / oriel)
    wr = Wall(b, (XW, yf), (XW, yb)); storeys(wr)
    ur = lambda y: y - yf
    y0, y1 = -0.4, 2.0; xb = XW + 0.45; zo0 = 1.36
    wr.hole(ur(y0) + 0.02, zo0 + 0.04, ur(y1) - 0.02, 3.30)
    window(b, wr, ur(-1.5), 1.55, 0.80, 1.55, **WIN)
    window(b, wr, ur(3.9), 1.55, 0.80, 1.55, **WIN)
    window(b, wr, ur(-1.3), 4.75, 0.80, 1.45, **W2)
    window(b, wr, ur(1.3), 5.25, 0.62, 0.95, **W2)
    window(b, wr, ur(4.0), 4.75, 0.80, 1.45, **W2)
    wr.build()
    zo1 = 3.34; zow = 3.62
    w = Wall(b, (XW, y0), (xb, y0)); w.part([(0, zo0), (0.45, zo0), (0.45, zo1), (0, zow)], 'lap'); w.build()
    w = Wall(b, (xb, y1), (XW, y1)); w.part([(0, zo0), (0.45, zo0), (0.45, zow), (0, zo1)], 'lap'); w.build()
    w = Wall(b, (xb, y0), (xb, y1)); w.rect(zo0, zo1, 'lap')
    window(b, w, w.L / 2, 1.62, [0.55, 0.80, 0.55], 1.45, **WIN)
    w.build()
    b.poly([(XW, y0, zo0), (xb, y0, zo0), (xb, y1, zo0), (XW, y1, zo0)], 'trim', 0.6, face=-Z)
    for y in (y0 + 0.25, y1 - 0.25):
        knee_brace(b, (XW, y, zo0), (1, 0, 0), reach=0.42, drop=0.34, sec=0.07, beam_h=0.08)
    corner_board(b, xb, y0, 1, -1, zo0, zo1, w=0.09)
    corner_board(b, xb, y1, 1, 1, zo0, zo1, w=0.09)
    roof_plane(b, [(XW, y0 - 0.12, 3.72), (xb + 0.15, y0 - 0.12, 3.35), (xb + 0.15, y1 + 0.12, 3.35), (XW, y1 + 0.12, 3.72)],
               t=0.07, under='trim', edges=[1, 1, 1, 0])

    # ---- left wall
    wl = Wall(b, (-XW, yb), (-XW, yf)); storeys(wl)
    ul = lambda y: yb - y
    window(b, wl, ul(-1.2), 1.55, 0.80, 1.55, **WIN)
    window(b, wl, ul(1.4), 2.30, 0.75, 1.25, rail=0, upper=(3, 4), **WIN)
    window(b, wl, ul(3.9), 2.00, 1.00, 1.10, **WIN)
    window(b, wl, ul(-1.3), 4.75, 0.80, 1.45, **W2)
    window(b, wl, ul(3.7), 4.75, 0.80, 1.45, **W2)
    wl.build()

    # ---- back wall
    wb = Wall(b, (XW, yb), (-XW, yb)); storeys(wb)
    door(b, wb, XW - 2.4, zfl, w=0.86, h=2.05, mat='door2', lites=[(0.16, 1.15, 0.70, 1.88)])
    window(b, wb, XW + 1.6, 1.85, [0.8, 0.8], 1.25, **WIN)
    window(b, wb, XW - 2.0, 4.75, 0.80, 1.45, **W2)
    window(b, wb, XW + 2.0, 4.75, 0.80, 1.45, **W2)
    wb.build()
    for sx in (-1, 1):
        for sy, y in ((-1, yf), (1, yb)):
            corner_board(b, sx * XW, y, sx, sy, zwt + 0.11, zfr, w=0.12)

    # ---- main roof + dormer + chimney
    hip_roof(b, -XW - ov, XW + ov, yf - ov, yb + ov, z_eave, pitch, t=0.2, wall_rect=(-XW, XW, yf, yb))
    i0 = b.mark()
    yd = -1.9; hwd = 1.3; zed = 8.15; td = 0.14
    wd = Wall(b, (-hwd, yd), (hwd, yd)); wd.rect(7.2, zed - td, 'shake')
    window(b, wd, hwd, 7.42, [0.72, 0.72], 0.50, rail=0, upper=(3, 2), apron=0.0, cw=0.09, ch=0.09, cap=0.0)
    wd.build()
    w = Wall(b, (hwd, yd), (hwd, 1.6)); w.rect(7.2, zed - td, 'shake'); w.build()
    w = Wall(b, (-hwd, 1.6), (-hwd, yd)); w.rect(7.2, zed - td, 'shake'); w.build()
    for sx in (-1, 1):
        corner_board(b, sx * hwd, yd, sx, -1, 7.2, zed - td, w=0.09)
    hip_roof(b, -hwd - 0.25, hwd + 0.25, yd - 0.25, 2.2, zed, 0.5, t=td, wall_rect=(-hwd, hwd, yd, 2.2))
    b.clip(i0, (0, yf - ov, z_eave), (0, -pitch, 1))
    cx0, cx1, cy0, cy1 = -2.35, -1.65, 2.6, 3.3
    b.box(cx0, cx1, cy0, cy1, 7.9, 9.45, 'brick', 1.5, skip='-z+z')
    b.box(cx0 - 0.04, cx1 + 0.04, cy0 - 0.04, cy1 + 0.04, 9.25, 9.45, 'brick', 1.5, skip='+z')
    b.box(cx0 - 0.07, cx1 + 0.07, cy0 - 0.07, cy1 + 0.07, 9.45, 9.54, 'conc', 0.7)
    chimney_pot(b, -2.0, 2.95, 9.54)

    # ---- porch
    cols = [-3.95, -1.25, 1.25, 3.95]; pyc = yp + 0.19
    zbm0, zbm1 = 3.38, 3.66
    chain = [(-XW, yf), (-XW, yp), (XW, yp), (XW, yf)]
    for i in range(3):
        w = Wall(b, chain[i], chain[i + 1])
        b.planar(w.O, w.U, Z, [(0, 0), (w.L, 0), (w.L, zdk - 0.2), (0, zdk - 0.2)], [], 'lattice', 1.0)
        b.planar(w.O, w.U, Z, [(0, ZMIN), (w.L, ZMIN), (w.L, 0), (0, 0)], [], 'conc', 0.3)
    band(b, chain, zdk - 0.2, zdk, proj=0.03, closed=False)
    b.poly([(-XW, yp, zdk), (XW, yp, zdk), (XW, yf, zdk), (-XW, yf, zdk)], 'deck_y', 1.0, face=Z)
    for cx in cols:
        b.box(cx - 0.22, cx + 0.22, pyc - 0.22, pyc + 0.22, 0, zdk - 0.2, 'brick', 1.5, skip='-z+z')
        b.box(cx - 0.22, cx + 0.22, pyc - 0.22, pyc + 0.22, ZMIN, 0, 'conc', 0.3, skip='-z+z')
        post(b, cx, pyc, zdk, zbm0, s=0.25, base=0.14, cap=0.10, neck=0.16)
    for sx in (-1, 1):       # pilasters against the wall
        b.box(sx * 3.95 - 0.125, sx * 3.95 + 0.125, yf - 0.06, yf, zdk, zbm0, 'trim', 0.6, skip='-z+z+y')
    b.box(-XW, XW, pyc - 0.13, pyc + 0.13, zbm0, zbm1, 'trim', 0.6, skip='+z')
    for sx in (-1, 1):
        b.box(sx * 3.95 - 0.13, sx * 3.95 + 0.13, pyc + 0.13, yf, zbm0, zbm1, 'trim', 0.6, skip='+z-y+y')
    xe = XW + 0.35; ye = yp - 0.35; ze = 3.84; dp = yf - ye; zt = ze + dp * 0.27
    b.poly([(-xe, ye, ze), (xe, ye, ze), (xe - dp, yf, zt), (-xe + dp, yf, zt)], 'roof', 1.0, snap=True, face=Z)
    b.poly([(xe, ye, ze), (xe, yf, ze), (xe - dp, yf, zt)], 'roof', 1.0, snap=True, face=Z)
    b.poly([(-xe, yf, ze), (-xe, ye, ze), (-xe + dp, yf, zt)], 'roof', 1.0, snap=True, face=Z)
    b.strip_begin()
    b.poly([(-xe, ye, ze), (xe, ye, ze), (xe, ye, ze - 0.18), (-xe, ye, ze - 0.18)], 'trim', 0.6, face=-Y)
    b.poly([(xe, ye, ze), (xe, yf, ze), (xe, yf, ze - 0.18), (xe, ye, ze - 0.18)], 'trim', 0.6, face=X)
    b.poly([(-xe, ye, ze), (-xe, yf, ze), (-xe, yf, ze - 0.18), (-xe, ye, ze - 0.18)], 'trim', 0.6, face=-X)
    b.strip_end()
    for sx in (-1, 1):
        ridge_cap(b, (sx * (xe - dp), yf, zt), (sx * xe, ye, ze), slope=0.27 * 0.7071)
    b.poly([(-xe, ye, zbm1), (xe, ye, zbm1), (xe, yf, zbm1), (-xe, yf, zbm1)], 'ceil', 0.6, face=-Z)
    # entry pediment on the porch roof, over the steps
    i0 = b.mark()
    gx = -2.6; gw = 1.3; gp = 0.5; zg = ze + gw * gp; yfr = ye - 0.10
    for sx in (-1, 1):
        roof_plane(b, [(gx + sx * gw, yfr, ze), (gx + sx * gw, yf, ze), (gx, yf, zg), (gx, yfr, zg)], t=0.08,
                   edges=[0, 0, 0, 0], bottom=False)
        rake_board(b, (gx + sx * gw, yfr - 0.02, ze + 0.012), (gx, yfr - 0.02, zg + 0.026), (0, -1, 0), h=0.15, t=0.03)
    ridge_cap(b, (gx, yfr, zg), (gx, yf, zg), slope=gp, w=0.11)
    b.poly([(gx - gw, ye - 0.012, ze - 0.02), (gx + gw, ye - 0.012, ze - 0.02), (gx, ye - 0.012, zg - 0.02)], 'shake', 1.0,
           snap=True, face=-Y)
    b.clip(i0, (0, ye, ze - 0.03), (0, -0.27, 1))
    # steps + rails
    sx0, sx1 = -3.45, -1.75
    yend = steps(b, sx0, sx1, yp, zdk, 6, run=0.28)
    rise = zdk / 6
    for x in (sx0 + 0.06, sx1 - 0.06):
        post(b, x, yp + 0.07, zdk, zdk + 0.98, s=0.12, cap=0.05)
        post(b, x, yend + 0.14, rise, rise + 0.98, s=0.12, cap=0.05)
        handrail(b, (x, yp + 0.07, zdk + 0.88), (x, yend + 0.14, rise + 0.88))
        handrail(b, (x, yp + 0.07, zdk + 0.20), (x, yend + 0.14, rise + 0.20), sec=(0.05, 0.04))
    runs = [((-3.95 + 0.125, pyc), (sx0, pyc)), ((sx1, pyc), (-1.25 - 0.125, pyc)),
            ((-1.25 + 0.125, pyc), (1.25 - 0.125, pyc)), ((1.25 + 0.125, pyc), (3.95 - 0.125, pyc)),
            ((3.95, pyc + 0.125), (3.95, yf)), ((-3.95, yf), (-3.95, pyc + 0.125))]
    for p0, p1 in runs:
        balustrade(b, p0, p1, zdk)
    # gutters, downspouts, back canopy
    ex = XW + ov; ey0 = yf - ov; ey1 = yb + ov
    gutter(b, (-ex, ey1, z_eave), (ex, ey1, z_eave), (0, 1, 0))
    gutter(b, (-ex, ey0, z_eave), (ex, ey0, z_eave), (0, -1, 0))
    gutter(b, (ex, ey0, z_eave), (ex, ey1, z_eave), (1, 0, 0))
    gutter(b, (-ex, ey0, z_eave), (-ex, ey1, z_eave), (-1, 0, 0))
    gutter(b, (-xe, ye, ze), (xe, ye, ze), (0, -1, 0))
    for sx in (-1, 1):
        downspout(b, (sx * (ex + 0.05), yb - 0.3, z_eave - 0.1), (sx * (XW + 0.06), yb - 0.3))
    downspout(b, (xe - 0.25, ye - 0.05, ze - 0.1), (3.95 + 0.17, pyc - 0.17), z0=zdk)
    canopy(b, 2.4, yb, 3.10, w=1.5, d=0.55)
    # back stoop
    sxc = 2.4
    plinth(b, sxc - 0.7, sxc + 0.7, yb, yb + 0.55, zfl - 0.03, 'conc', skip='-y')
    plinth(b, sxc - 0.7 - 0.3, sxc - 0.7, yb, yb + 0.55, (zfl - 0.03) * 2 / 3, 'conc', skip='-y+x')
    plinth(b, sxc - 0.7 - 0.6, sxc - 0.7 - 0.3, yb, yb + 0.55, (zfl - 0.03) / 3, 'conc', skip='-y+x')
    return b


PAL_B = dict(roof=(0.058, 0.060, 0.064), moss=0.10, trim=(0.80, 0.79, 0.74), deck=(0.33, 0.33, 0.32),
             ceil=(0.56, 0.68, 0.70), door=(0.045, 0.10, 0.075), door_w=0.95, door_h=2.10,
             door_panels=[(0.17, 0.20, 0.44, 0.88), (0.51, 0.20, 0.78, 0.88)],
             door_frames=[(0.19, 1.02, 0.76, 1.88)],
             door2=(0.30, 0.31, 0.27), door2_panels=[(0.14, 0.2, 0.40, 0.98), (0.46, 0.2, 0.72, 0.98)],
             lap_e=0.105, shake_e=0.14)


# ---------------------------------------------------------------------------
#  HOUSE C  -  gable-front Victorian farmhouse, cross gable wing, wrap porch
# ---------------------------------------------------------------------------
def house_c():
    b = Builder()
    mx0, mx1, my0, my1 = -1.6, 4.4, -3.2, 5.4
    wx0, wy0 = -3.8, 1.0
    xc = (mx0 + mx1) / 2
    zfl = 0.85; zdk = 0.83; zwt = 0.71
    zpl = 6.35; pitch = 0.9; tr = 0.18; ov = 0.4
    zr = zpl + (mx1 - xc) * pitch
    ztm = lambda x: zr - abs(x - xc) * pitch
    wyr = (wy0 + my1) / 2
    zrw = zpl + (my1 - wyr) * pitch
    ztw = lambda y: zrw - abs(y - wyr) * pitch
    zwu = zpl - tr                       # roof underside at the wall line
    zg0, zg1 = 6.30, 6.46                # gable band
    WIN = dict(cw=0.11, ch=0.13, cap=0.05, capd=0.05)
    W2 = dict(cw=0.11, ch=0.12, cap=0.0)
    by0, by1 = -1.9, 0.7                 # side bay extent on the right wall
    bx = mx1 + 0.55

    # ---- foundation
    fp = [(mx0, my0), (mx1, my0), (mx1, by0), (bx, by0 + 0.55), (bx, by1 - 0.55), (mx1, by1), (mx1, my1),
          (wx0, my1), (wx0, wy0), (mx0, wy0)]
    skirt(b, fp, zwt, windows={5: [(2.6, 0.8)], 6: [(3.8, 0.8)], 7: [(2.2, 0.8)]})
    band(b, fp, zwt - 0.02, zwt + 0.10, proj=0.035)

    # ---- front wall (gable)
    wf = Wall(b, (mx0, my0), (mx1, my0))
    L = mx1 - mx0
    outl = [(0, zwt), (L, zwt), (L, zwu), (L / 2, zwu + L / 2 * pitch), (0, zwu)]
    wf.banded(outl, [('lap', zwt, zg0), ('scale', zg1, 99)])
    door(b, wf, 1.25, zfl, w=0.92, h=2.42, mat='door', lites=[(0.21, 1.02, 0.71, 1.84), (0.07, 2.13, 0.85, 2.36)],
         ch=0.13, cap=0.05)
    window(b, wf, 4.25, 1.40, [0.74, 0.74], 1.87, **WIN)
    lantern(b, wf, 2.22, zfl + 1.62)
    for dx in (-1.15, 1.15):
        window(b, wf, L / 2 + dx, 4.60, 0.80, 1.55, **W2)
    window(b, wf, L / 2, 6.86, 0.56, 0.80, rail=0, upper=(2, 2), apron=0.0, cw=0.09, ch=0.10, cap=0.04)
    wf.build()
    b.box(mx0 + 0.14, mx1 - 0.14, my0 - 0.035, my0, zg0, zg1, 'trim', 0.6, skip='+y')

    # ---- right wall (eave side, canted bay)
    wr = Wall(b, (mx1, my0), (mx1, my1)); wr.rect(zwt, zwu + 0.02, 'lap')
    ur = lambda y: y - my0
    wr.hole(ur(by0) + 0.03, zwt + 0.04, ur(by1) - 0.03, 3.50)
    window(b, wr, ur(3.5), 1.40, 0.80, 1.87, **WIN)
    window(b, wr, ur(-0.6), 4.60, 0.80, 1.50, **W2)
    window(b, wr, ur(3.5), 4.60, 0.80, 1.50, **W2)
    wr.build()
    bp = [(mx1, by0), (bx, by0 + 0.55), (bx, by1 - 0.55), (mx1, by1)]
    zbt = 3.58
    for i in range(3):
        w = Wall(b, bp[i], bp[i + 1])
        w.rect(zwt, zbt - 0.16, 'lap')
        w.rect(zbt - 0.16, zbt, 'trim', dens=0.6)
        if i == 1:
            window(b, w, w.L / 2, 1.40, 0.90, 1.80, **WIN)
        else:
            window(b, w, w.L / 2, 1.40, 0.40, 1.80, cw=0.09, ch=0.13, cap=0.05, capd=0.03)
        w.build()
    # bay roof (three facets) + eave board
    e = 0.12; zt = 4.05
    A = Vector((mx1, by0 - e, zbt)); B_ = Vector((bx + e, by0 + 0.55 - e * 0.4, zbt)); C = Vector((bx + e, by1 - 0.55 + e * 0.4, zbt))
    D = Vector((mx1, by1 + e, zbt)); A2 = Vector((mx1, by0 + 0.40, zt)); D2 = Vector((mx1, by1 - 0.40, zt))
    for p in ([A, B_, A2], [B_, C, D2, A2], [C, D, D2]):
        b.poly(p, 'roof', 1.0, face=Z)
    b.strip_begin()
    for p, q in ((A, B_), (B_, C), (C, D)):
        out = (q - p).cross(Z)
        b.poly([p, q, q - Z * 0.07, p - Z * 0.07], 'trim', 0.6, face=out)
    b.strip_end()
    b.poly([A - Z * 0.07, B_ - Z * 0.07, C - Z * 0.07, D - Z * 0.07], 'trim', 0.5, face=-Z)

    # ---- main left wall (front part, beside the porch)
    wl = Wall(b, (mx0, wy0), (mx0, my0)); wl.rect(zwt, zwu + 0.02, 'lap')
    ul = lambda y: wy0 - y
    window(b, wl, ul(-1.1), 1.40, 0.80, 1.87, **WIN)
    window(b, wl, ul(-1.1), 4.60, 0.80, 1.50, **W2)
    wl.build()
    # ---- wing front wall
    ww = Wall(b, (wx0, wy0), (mx0, wy0)); ww.rect(zwt, zwu + 0.02, 'lap')
    window(b, ww, 1.1, 1.40, 0.80, 1.87, **WIN)
    window(b, ww, 1.1, 4.75, 0.70, 1.30, **W2)
    ww.build()
    # ---- wing gable end (left)
    wg = Wall(b, (wx0, my1), (wx0, wy0))
    Lw = my1 - wy0
    outl = [(0, zwt), (Lw, zwt), (Lw, zwu), (Lw / 2, zwu + Lw / 2 * pitch), (0, zwu)]
    wg.banded(outl, [('lap', zwt, zg0), ('scale', zg1, 99)])
    window(b, wg, Lw / 2, 1.40, [0.74, 0.74], 1.87, **WIN)
    window(b, wg, Lw / 2, 4.60, 0.80, 1.55, **W2)
    vent(b, wg, Lw / 2, 7.15, w=0.36, h=0.55)
    wg.build()
    b.box(wx0 - 0.035, wx0, wy0 + 0.14, my1 - 0.14, zg0, zg1, 'trim', 0.6, skip='+x')
    # ---- back wall (main gable + wing eave wall)
    wb = Wall(b, (mx1, my1), (wx0, my1))
    Lm = mx1 - mx0; Lb = mx1 - wx0
    wb.part([(0, zwt), (Lb, zwt), (Lb, zwu), (Lm, zwu), (Lm / 2, zwu + Lm / 2 * pitch), (0, zwu)], 'lap')
    door(b, wb, 1.5, zfl, w=0.86, h=2.05, mat='door2', lites=[(0.16, 1.15, 0.70, 1.88)])
    window(b, wb, 4.0, 1.90, 1.00, 1.15, **WIN)
    window(b, wb, 7.1, 1.40, 0.80, 1.87, **WIN)
    window(b, wb, 1.6, 4.60, 0.80, 1.50, **W2)
    window(b, wb, 4.4, 4.60, 0.80, 1.50, **W2)
    vent(b, wb, Lm / 2, 7.6, w=0.36, h=0.55)
    wb.build()
    corner_board(b, mx0, my0, -1, -1, zwt + 0.10, zwu, w=0.11)
    corner_board(b, mx1, my0, 1, -1, zwt + 0.10, zwu, w=0.11)
    corner_board(b, mx1, my1, 1, 1, zwt + 0.10, zwu, w=0.11)
    corner_board(b, wx0, my1, -1, 1, zwt + 0.10, zwu, w=0.11)
    corner_board(b, wx0, wy0, -1, -1, zwt + 0.10, zwu, w=0.11)

    # ---- main roof
    x0 = mx0 - ov; x1 = mx1 + ov; y0 = my0 - ov; y1 = my1 + ov
    roof_plane(b, [(x0, y1, ztm(x0)), (x0, y0, ztm(x0)), (xc, y0, zr), (xc, y1, zr)], t=tr, edges=[1, 0, 0, 0])
    roof_plane(b, [(x1, y0, ztm(x1)), (x1, y1, ztm(x1)), (xc, y1, zr), (xc, y0, zr)], t=tr, edges=[1, 0, 0, 0])
    ridge_cap(b, (xc, y0, zr), (xc, y1, zr), slope=pitch)
    for xe in (x0, x1):
        for ye, o in ((y0 - 0.0, (0, -1, 0)), (y1 + 0.0, (0, 1, 0))):
            rake_board(b, (xe, ye, ztm(xe) + 0.012), (xc, ye, zr + 0.026), o, h=0.24, t=0.035)
    # gable ornament (collar + king post) in the front rake plane
    yo = y0 - 0.03
    hs = 0.62
    b.box(xc - hs, xc + hs, yo - 0.05, yo, zr - hs * pitch - 0.31, zr - hs * pitch - 0.22, 'trim', 0.6, skip='')
    b.box(xc - 0.045, xc + 0.045, yo - 0.05, yo, zr - hs * pitch - 0.50, zr - 0.20, 'trim', 0.6, skip='+z')
    # ---- wing roof (cross gable), clipped against the main roof's left plane
    i0 = b.mark()
    xw = wx0 - 0.35; ya = wy0 - ov; yb_ = my1 + ov
    roof_plane(b, [(xw, ya, ztw(ya)), (xc, ya, ztw(ya)), (xc, wyr, zrw), (xw, wyr, zrw)], t=tr, edges=[1, 0, 0, 0])
    roof_plane(b, [(xc, yb_, ztw(yb_)), (xw, yb_, ztw(yb_)), (xw, wyr, zrw), (xc, wyr, zrw)], t=tr, edges=[1, 0, 0, 0])
    ridge_cap(b, (xw, wyr, zrw), (xc, wyr, zrw), slope=pitch)
    b.clip(i0, (x0, 0, ztm(x0)), (-pitch, 0, 1))
    for ye in (ya, yb_):
        rake_board(b, (xw, ye, ztw(ye) + 0.012), (xw, wyr, zrw + 0.026), (-1, 0, 0), h=0.24, t=0.035)

    # ---- chimney
    cx0, cx1, cy0, cy1 = 2.05, 2.65, 1.9, 2.5
    b.box(cx0, cx1, cy0, cy1, ztm(cx1) - 0.1, 9.55, 'brick', 1.5, skip='-z+z')
    b.box(cx0 - 0.04, cx1 + 0.04, cy0 - 0.04, cy1 + 0.04, 9.35, 9.55, 'brick', 1.5, skip='+z')
    b.box(cx0 - 0.07, cx1 + 0.07, cy0 - 0.07, cy1 + 0.07, 9.55, 9.64, 'conc', 0.7)
    chimney_pot(b, (cx0 + cx1) / 2, (cy0 + cy1) / 2, 9.64)

    # ---- wrap porch
    px0 = -3.6; py0 = -5.2
    zbm0, zbm1 = 3.28, 3.50
    chain = [(px0, wy0), (px0, py0), (mx1, py0), (mx1, my0)]
    for i in range(3):
        w = Wall(b, chain[i], chain[i + 1])
        b.planar(w.O, w.U, Z, [(0, 0), (w.L, 0), (w.L, zdk - 0.2), (0, zdk - 0.2)], [], 'lattice', 1.0)
        b.planar(w.O, w.U, Z, [(0, ZMIN), (w.L, ZMIN), (w.L, 0), (0, 0)], [], 'conc', 0.3)
    band(b, chain, zdk - 0.2, zdk, proj=0.03, closed=False)
    b.poly([(px0, py0, zdk), (mx1, py0, zdk), (mx1, my0, zdk), (px0, my0, zdk)], 'deck_y', 1.0, face=Z)
    b.poly([(px0, my0, zdk), (mx0, my0, zdk), (mx0, wy0, zdk), (px0, wy0, zdk)], 'deck_x', 1.0, face=Z)
    pin = 0.10
    front_posts = [px0 + pin, -0.42, 1.42 + 0.0, 2.9, mx1 - pin]
    side_posts = [-3.05, -1.0]
    posts = [(x, py0 + pin) for x in front_posts] + [(px0 + pin, y) for y in side_posts]
    for (x, y) in posts:
        turned_post(b, x, y, zdk, zbm0)
        b.box(x - 0.16, x + 0.16, y - 0.16, y + 0.16, 0.0, zdk - 0.2, 'brick', 1.5, skip='-z+z')
    b.box(px0, mx1, py0, py0 + 0.2, zbm0, zbm1, 'trim', 0.6, skip='+z')
    b.box(px0, px0 + 0.2, py0 + 0.2, wy0, zbm0, zbm1, 'trim', 0.6, skip='+z-y')
    b.box(mx1 - 0.2, mx1, py0 + 0.2, my0, zbm0, zbm1, 'trim', 0.6, skip='+z-y')
    for i, x in enumerate(front_posts):
        if i > 0:
            spandrel(b, (x - 0.065, py0 + pin, zbm0), (-1, 0, 0))
        if i < len(front_posts) - 1:
            spandrel(b, (x + 0.065, py0 + pin, zbm0), (1, 0, 0))
    for y in [py0 + pin] + side_posts:
        spandrel(b, (px0 + pin, y + 0.065, zbm0), (0, 1, 0))
    for y in side_posts:
        spandrel(b, (px0 + pin, y - 0.065, zbm0), (0, -1, 0))
    # roof
    oe = 0.3; ze = zbm1 + 0.16; dp = 2.0 + oe; zt = ze + dp * 0.25
    ex0 = px0 - oe; ey0 = py0 - oe; ex1 = mx1 + oe
    b.poly([(ex0, ey0, ze), (ex1, ey0, ze), (ex1 - dp, my0, zt), (mx0, my0, zt)], 'roof', 1.0, snap=True, face=Z)
    b.poly([(ex1, ey0, ze), (ex1, my0, ze), (ex1 - dp, my0, zt)], 'roof', 1.0, snap=True, face=Z)
    b.poly([(ex0, wy0, ze), (ex0, ey0, ze), (mx0, my0, zt), (mx0, wy0, zt)], 'roof', 1.0, snap=True, face=Z)
    b.strip_begin()
    b.poly([(ex0, ey0, ze), (ex1, ey0, ze), (ex1, ey0, ze - 0.16), (ex0, ey0, ze - 0.16)], 'trim', 0.6, face=-Y)
    b.poly([(ex1, ey0, ze), (ex1, my0, ze), (ex1, my0, ze - 0.16), (ex1, ey0, ze - 0.16)], 'trim', 0.6, face=X)
    b.poly([(ex0, ey0, ze), (ex0, wy0, ze), (ex0, wy0, ze - 0.16), (ex0, ey0, ze - 0.16)], 'trim', 0.6, face=-X)
    b.strip_end()
    ridge_cap(b, (mx0, my0, zt), (ex0, ey0, ze), slope=0.25 * 0.7071)
    ridge_cap(b, (ex1 - dp, my0, zt), (ex1, ey0, ze), slope=0.25 * 0.7071)
    b.poly([(ex0, ey0, zbm1), (ex1, ey0, zbm1), (ex1, my0, zbm1), (ex0, my0, zbm1)], 'ceil', 0.6, face=-Z)
    b.poly([(ex0, my0, zbm1), (mx0, my0, zbm1), (mx0, wy0, zbm1), (ex0, wy0, zbm1)], 'ceil', 0.6, face=-Z)
    # steps (aligned with the door) + balustrades
    sx0, sx1 = front_posts[1] + 0.065, front_posts[2] - 0.065
    yend = steps(b, sx0, sx1, py0, zdk, 5, run=0.28)
    rise = zdk / 5
    for x in (sx0 + 0.06, sx1 - 0.06):
        post(b, x, yend + 0.14, rise, rise + 0.98, s=0.11, cap=0.05)
        handrail(b, (x, py0 + pin, zdk + 0.86), (x, yend + 0.14, rise + 0.88))
    fy = py0 + pin
    runs = [((front_posts[0] + 0.065, fy), (front_posts[1] - 0.065, fy)),
            ((front_posts[2] + 0.065, fy), (front_posts[3] - 0.065, fy)),
            ((front_posts[3] + 0.065, fy), (front_posts[4] - 0.065, fy)),
            ((mx1 - pin, fy + 0.065), (mx1 - pin, my0)),
            ((px0 + pin, side_posts[0] - 0.065), (px0 + pin, fy + 0.065)),
            ((px0 + pin, side_posts[1] - 0.065), (px0 + pin, side_posts[0] + 0.065)),
            ((px0 + pin, wy0), (px0 + pin, side_posts[1] + 0.065))]
    for p0, p1 in runs:
        balustrade(b, p0, p1, zdk, h=0.80, spacing=0.13)
    # gutters, downspouts, canopy
    gutter(b, (x1, y0 + 0.05, ztm(x1)), (x1, y1 - 0.05, ztm(x1)), (1, 0, 0))
    gutter(b, (x0, y0 + 0.05, ztm(x0)), (x0, ya, ztm(x0)), (-1, 0, 0))
    gutter(b, (xw + 0.05, ya, ztw(ya)), (x0, ya, ztw(ya)), (0, -1, 0))
    gutter(b, (xw + 0.05, yb_, ztw(yb_)), (x0, yb_, ztw(yb_)), (0, 1, 0))
    gutter(b, (ex0, ey0, ze), (ex1, ey0, ze), (0, -1, 0))
    gutter(b, (ex0, ey0, ze), (ex0, wy0, ze), (-1, 0, 0))
    downspout(b, (x1 + 0.05, my1 - 0.3, ztm(x1) - 0.1), (mx1 + 0.06, my1 - 0.3))
    downspout(b, (x1 + 0.05, my0 + 0.3, ztm(x1) - 0.1), (mx1 + 0.06, my0 + 0.3))
    downspout(b, (wx0 + 0.3, yb_ + 0.05, ztw(yb_) - 0.1), (wx0 + 0.3, my1 + 0.06))
    downspout(b, (ex0 + 0.3, ey0 - 0.05, ze - 0.1), (px0 + pin - 0.1, py0 + pin - 0.1), z0=zdk)
    canopy(b, mx1 - 1.5, my1, 3.02, w=1.5, d=0.55)
    # back stoop
    sxc = 2.9
    plinth(b, sxc - 0.7, sxc + 0.7, my1, my1 + 0.55, zfl - 0.03, 'conc', skip='-y')
    plinth(b, sxc - 0.7 - 0.3, sxc - 0.7, my1, my1 + 0.55, (zfl - 0.03) * 2 / 3, 'conc', skip='-y+x')
    plinth(b, sxc - 0.7 - 0.6, sxc - 0.7 - 0.3, my1, my1 + 0.55, (zfl - 0.03) / 3, 'conc', skip='-y+x')
    # centre the footprint on the origin
    bx0, bx1, by0_, by1_, _, _ = b.bounds()
    b.translate(-(bx0 + bx1) / 2, 0.0)
    return b


PAL_C = dict(roof=(0.066, 0.068, 0.066), moss=0.16, trim=(0.82, 0.81, 0.78), deck=(0.29, 0.31, 0.33),
             ceil=(0.60, 0.70, 0.72), door=(0.30, 0.035, 0.03), door_w=0.92, door_h=2.42,
             door_panels=[(0.14, 0.18, 0.42, 0.86), (0.50, 0.18, 0.78, 0.86)],
             door_frames=[(0.21, 1.02, 0.71, 1.84), (0.07, 2.13, 0.85, 2.36)],
             door2=(0.30, 0.31, 0.27), door2_panels=[(0.14, 0.2, 0.40, 0.98), (0.46, 0.2, 0.72, 0.98)],
             lap_e=0.10, scale_dens=1.0)


# ---------------------------------------------------------------------------
#  material factory
# ---------------------------------------------------------------------------
def make_mats(keys, ppm, P):
    out = {}
    trim = P.get('trim', (0.80, 0.78, 0.71))
    for k in keys:
        n = 'bk_' + k
        if k == 'lap':
            m = hk.mat_lap(n, ppm, e=P.get('lap_e', 0.115), base=P.get('lap_base', 0.85))
        elif k == 'shake':
            m = hk.mat_shake(n, ppm, e=P.get('shake_e', 0.14), base=P.get('shake_base', 0.85))
        elif k == 'scale':
            m = hk.mat_scale(n, ppm, dens=P.get('scale_dens', 1.0), base=P.get('scale_base', 0.87))
        elif k == 'roof':
            m = hk.mat_roof(n, ppm, color=P.get('roof', (0.075, 0.07, 0.068)), moss=P.get('moss', 0.0))
        elif k == 'ridge':
            c = P.get('roof', (0.075, 0.07, 0.068))
            m = hk.mat_roof(n, ppm, color=(c[0] * 0.85, c[1] * 0.85, c[2] * 0.85), ridge=True)
        elif k == 'brick':
            m = hk.mat_brick(n, ppm, dens=1.5, c1=P.get('brick1', (0.33, 0.115, 0.075)), c2=P.get('brick2', (0.22, 0.075, 0.055)))
        elif k == 'stone':
            m = hk.mat_stone(n, ppm)
        elif k == 'conc':
            m = hk.mat_conc(n, ppm)
        elif k == 'trim':
            m = hk.mat_paint(n, ppm, color=trim)
        elif k == 'sash':
            m = hk.mat_paint(n, ppm, color=P.get('sash', trim))
        elif k == 'clay':
            m = hk.mat_paint(n, ppm, color=(0.42, 0.17, 0.09), var=0.15)
        elif k == 'metal':
            m = hk.mat_paint(n, ppm, color=P.get('metal', (0.035, 0.035, 0.04)), var=0.08)
        elif k == 'lamp':
            m = hk.mat_paint(n, ppm, color=(0.80, 0.70, 0.42), var=0.10)
        elif k == 'deck_y':
            m = hk.mat_boards(n, ppm, along='v', color=P.get('deck', (0.36, 0.35, 0.34)))
        elif k == 'deck_x':
            m = hk.mat_boards(n, ppm, along='u', color=P.get('deck', (0.36, 0.35, 0.34)), bw=0.14)
        elif k == 'ceil':
            c = P.get('ceil', trim)
            m = hk.mat_boards(n, ppm, bw=0.085, along='u', color=c, var=0.04, gap=0.22, gapw=0.12, grain=0.03, bump=0.003)
        elif k == 'soffit':
            m = hk.mat_boards(n, ppm, bw=0.14, along='u', color=P.get('soffit', trim), var=0.05, gap=0.25, gapw=0.10, grain=0.04, bump=0.003)
        elif k == 'lattice':
            m = hk.mat_lattice(n, ppm, color=trim)
        elif k == 'vent':
            m = hk.mat_boards(n, ppm, bw=0.05, along='u', color=(trim[0] * 0.8, trim[1] * 0.8, trim[2] * 0.8), var=0.02, gap=0.85, gapw=0.45, grain=0.0, bump=0.01)
        elif k == 'door':
            m = hk.mat_door(n, ppm, color=P.get('door', (0.2, 0.09, 0.045)), panels=P.get('door_panels', ()),
                            wood=P.get('door_wood', False), w=P.get('door_w', 0.92), h=P.get('door_h', 2.08),
                            frames=P.get('door_frames', ()))
        elif k == 'door2':
            m = hk.mat_door(n, ppm, color=P.get('door2', (0.3, 0.3, 0.28)), panels=P.get('door2_panels', ()),
                            wood=False, w=0.86, h=2.05)
        elif k == 'glass':
            m = hk.mat_glassbake(n, ppm)
        else:
            raise KeyError(k)
        out[k] = m
    return out


# ---------------------------------------------------------------------------
#  pipeline
# ---------------------------------------------------------------------------
HOUSES = {}


def register():
    HOUSES['a'] = (house_a, PAL_A)
    if 'house_b' in globals():
        HOUSES['b'] = (house_b, PAL_B)
    if 'house_c' in globals():
        HOUSES['c'] = (house_c, PAL_C)


def validate(name, b):
    x0, x1, y0, y1, z0, z1 = b.bounds()
    tris = b.tri_count()
    ok = (x0 >= -5.5 - 1e-6 and x1 <= 5.5 + 1e-6 and y0 >= -6.5 - 1e-6 and y1 <= 6.0 + 1e-6 and abs(z0 - ZMIN) < 1e-4)
    print('  %s: %d tris | X [%.2f, %.2f]  Y [%.2f, %.2f]  Z [%.2f, %.2f] | bounds %s | tris %s' %
          (name, tris, x0, x1, y0, y1, z0, z1, 'OK' if ok else 'VIOLATION', 'OK' if tris <= 6000 else 'OVER'))
    return ok and tris <= 6000


def process(key, fast=False, nobake=False, quality=(85, 82), final=False, reexport=False):
    t0 = time.time()
    fn, pal = HOUSES[key]
    name = 'house_' + key
    print('== %s' % name)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    b = fn()
    validate(name, b)
    size = 1024 if fast else hk.ATLAS
    ppm = b.pack(size=size, pad=(2 if fast else hk.PAD))
    keys = sorted(set(f.mat for f in b.F))
    area = {}
    for f in b.F:
        area[f.mat] = area.get(f.mat, 0) + len(f.pts) - 2
    print('  tris by material:', ', '.join('%s %d' % kv for kv in sorted(area.items(), key=lambda kv: -kv[1])))
    if nobake:
        return
    mats = make_mats(keys, ppm, pal)
    ob = b.to_object(name, keys)
    for k in keys:
        ob.data.materials.append(mats[k])
    cpath = os.path.join(WORK, name + '_basecolor.jpg'); npath = os.path.join(WORK, name + '_normal.jpg')
    if reexport and os.path.exists(cpath) and os.path.exists(npath):
        # geometry/UVs are deterministic: reuse the textures of the last bake
        col_img = hk.load_image(cpath); nrm_img = hk.load_image(npath, noncolor=True)
        print('  re-export with existing bake', cpath)
    else:
        if fast:
            res = hk.bake_all(ob, size, s_col=4, s_nrm=4, s_ao=16)
        else:
            res = hk.bake_all(ob, size, s_col=16, s_nrm=16, s_ao=(96 if final else 56))
        # measured neutral albedo of the tintable cladding (contract: ~0.75), area-weighted random samples
        rng = np.random.default_rng(1)
        acc = {}
        for f, uvs in zip(b.F, b.auv):
            if EXPORT_OF.get(f.mat) != 'house_siding':
                continue
            p3 = f.pts
            for i in range(1, len(uvs) - 1):
                area = ((p3[i] - p3[0]).cross(p3[i + 1] - p3[0])).length / 2
                n = max(1, int(area * 40))
                r1 = np.sqrt(rng.random(n)); r2 = rng.random(n)
                w0 = 1 - r1; w1 = r1 * (1 - r2); w2 = r1 * r2
                uu = w0 * uvs[0][0] + w1 * uvs[i][0] + w2 * uvs[i + 1][0]
                vv = w0 * uvs[0][1] + w1 * uvs[i][1] + w2 * uvs[i + 1][1]
                px = res['color'][np.clip((vv * size).astype(int), 0, size - 1), np.clip((uu * size).astype(int), 0, size - 1)]
                acc.setdefault(f.mat, []).append(hk.srgb2lin(px).mean(axis=1))
        for k, v in acc.items():
            v = np.concatenate(v)
            print('  siding albedo %s (linear, baked incl. AO): mean %.3f  median %.3f  p90 %.3f' % (k, v.mean(), np.median(v), np.percentile(v, 90)))
        os.makedirs(WORK, exist_ok=True)
        col_img = hk.save_image(res['color'], os.path.join(WORK, name + '_basecolor.jpg'), quality=quality[0])
        nrm_img = hk.save_image(res['normal'], os.path.join(WORK, name + '_normal.jpg'), noncolor=True, quality=quality[1])
        hk.save_image(res['color'], os.path.join(WORK, name + '_basecolor_preview.png'), fmt='PNG')
        hk.save_image(np.repeat(res['ao'][..., None], 3, axis=2), os.path.join(WORK, name + '_ao_preview.png'), noncolor=True, fmt='PNG')
    # ---- final materials
    ms = hk.export_material('house_siding', col_img, nrm_img, rough=0.62)
    mb = hk.export_material('house_body', col_img, nrm_img, rough=0.80)
    mg = hk.export_material('house_glass', None, None, glass=True)
    order = ['house_siding', 'house_body', 'house_glass']
    remap = [order.index(EXPORT_OF.get(k, 'house_body')) for k in keys]
    me = ob.data
    idx = np.empty(len(me.polygons), dtype=np.int32)
    me.polygons.foreach_get('material_index', idx)
    me.materials.clear()
    for m in (ms, mb, mg):
        me.materials.append(m)
    me.polygons.foreach_set('material_index', np.array(remap, dtype=np.int32)[idx])
    me.uv_layers.remove(me.uv_layers['detail'])
    me.update()
    os.makedirs(ASSETS, exist_ok=True)
    path = os.path.join(ASSETS, name + '.glb')
    hk.export_glb(ob, path)
    js, nbytes = hk.glb_info(path)
    print('  exported %s  %.1f kB  (%.0fs)' % (path, nbytes / 1024, time.time() - t0))
    return path


def check_glb(key):
    """Re-import and validate the exported file against the contract."""
    path = os.path.join(ASSETS, 'house_%s.glb' % key)
    js, nbytes = hk.glb_info(path)
    mats = [m['name'] for m in js['materials']]
    imgs = [(i.get('name'), i.get('mimeType')) for i in js.get('images', [])]
    nodes = [n['name'] for n in js['nodes']]
    acc = js['accessors']
    tris = 0; mn = [1e9] * 3; mx = [-1e9] * 3
    for me in js['meshes']:
        for p in me['primitives']:
            tris += acc[p['indices']]['count'] // 3
            a = acc[p['attributes']['POSITION']]
            mn = [min(mn[i], a['min'][i]) for i in range(3)]; mx = [max(mx[i], a['max'][i]) for i in range(3)]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    obs = [o for o in bpy.data.objects if o.type == 'MESH']
    res = [tuple(i.size) for i in bpy.data.images if i.size[0] > 0]
    print('-- %s: %.1f kB | nodes %s | materials %s' % (os.path.basename(path), nbytes / 1024, nodes, mats))
    print('   triangles %d | glTF bounds min (%.2f, %.2f, %.2f) max (%.2f, %.2f, %.2f)' % (tris, *mn, *mx))
    print('   images %s  resolutions %s | uv sets %s | reimported mesh objects %s' %
          (imgs, res, [len(o.data.uv_layers) for o in obs], [o.name for o in obs]))
    ok = (set(mats) == {'house_siding', 'house_body', 'house_glass'} and tris <= 6000 and nodes == ['house_' + key]
          and mn[0] >= -5.5 and mx[0] <= 5.5 and mn[2] >= -6.0 and mx[2] <= 6.5 and abs(mn[1] + 2.5) < 1e-3)
    print('   contract:', 'OK' if ok else 'FAILED')
    return ok


def main():
    argv = sys.argv[1:]
    register()
    keys = [a for a in argv if a in HOUSES] or sorted(HOUSES)
    fast = '--fast' in argv
    nobake = '--nobake' in argv
    for k in keys:
        process(k, fast=fast, nobake=nobake, final=('--final' in argv), reexport=('--reexport' in argv))
    if not nobake:
        ok = [check_glb(k) for k in keys]
        print('ALL CONTRACT CHECKS', 'OK' if all(ok) else 'FAILED')
    if '--review' in argv:
        import subprocess
        subprocess.run([sys.executable, os.path.join(HERE, 'house_review.py')] + keys + ['--tint'], check=False)


if __name__ == '__main__':
    main()
