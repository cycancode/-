"""Queen Anne (Seattle) house kit: builds, bakes and exports three houses.

    /home/user/.bpy/bin/python houses.py            # everything (a b c), full quality
    /home/user/.bpy/bin/python houses.py a          # just house A
    /home/user/.bpy/bin/python houses.py --fast     # 1024 atlas, low samples (iteration)
    /home/user/.bpy/bin/python houses.py --nobake   # geometry + stats only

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


def post(b, x, y, z0, z1, s=0.14, mat='trim', dens=0.6, base=0.0, cap=0.0):
    b.box(x - s / 2, x + s / 2, y - s / 2, y + s / 2, z0, z1, mat, dens, skip='-z+z')
    if base > 0:
        e = s / 2 + 0.03
        b.box(x - e, x + e, y - e, y + e, z0, z0 + base, mat, dens, skip='-z')
    if cap > 0:
        e = s / 2 + 0.035
        b.box(x - e, x + e, y - e, y + e, z1 - cap, z1, mat, dens, skip='+z')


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
    for i in range(len(fp)):
        a = fp[i]; c = fp[(i + 1) % len(fp)]
        w = Wall(b, a, c)
        b.planar(w.O, w.U, Z, [(0, 0), (w.L, 0), (w.L, ztops[i]), (0, ztops[i])], [], 'conc', 0.6)
        b.planar(w.O, w.U, Z, [(0, ZMIN), (w.L, ZMIN), (w.L, 0), (0, 0)], [], 'conc', 0.3)
    band(b, [(XW, yf), (XW, yb), (-XW, yb), (-XW, yf)], zwt - 0.02, zwt + 0.10, proj=0.035, closed=False)

    # ---- walls ----------------------------------------------------------
    wf = Wall(b, (-XW, yf), (XW, yf))
    wf.rect(zwt, 3.67, 'lap')
    door(b, wf, XW, zfl, w=0.95, h=2.10, mat='door', ears=0.035, ch=0.15,
         lites=[(0.14, 1.56, 0.335, 1.92), (0.3775, 1.56, 0.5725, 1.92), (0.615, 1.56, 0.81, 1.92)])
    for sx in (-1, 1):
        window(b, wf, XW + sx * 2.55, 1.40, [0.55, 1.15, 0.55], 1.50, rail=0.68, upper=(3, 1), **WIN)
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
    window(b, wr, ur(yr) - 0.25, 4.45, [0.72, 0.72], 1.25, upper=(3, 1), **WIN)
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
    yd = -3.0; hw = 1.8; zdp = 6.30; pd = 0.42; td = 0.10
    zdr = zdp + hw * pd
    zdt = lambda x: zdr - abs(x) * pd
    wd = Wall(b, (-hw, yd), (hw, yd))
    wd.part([(0, 5.0), (2 * hw, 5.0), (2 * hw, zdt(hw) - td + 0.02), (hw, zdr - td + 0.02), (0, zdt(hw) - td + 0.02)], 'shake')
    window(b, wd, hw, 5.43, [0.68, 0.68, 0.68], 0.78, rail=0, upper=(2, 2), apron=0.0, cw=0.10, **WIN)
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
    cx0, cx1 = XW - 0.12, XW + 0.46
    b.box(cx0, cx1, ych - 0.66, ych + 0.66, 0.0, 3.25, 'brick', 1.5, skip='-x-z+z')
    b.box(cx0, cx1, ych - 0.66, ych + 0.66, ZMIN, 0.0, 'conc', 0.3, skip='-x-z+z')
    P = [[[Vector((x, ych + sy * (0.66 if k == 0 else 0.39), (3.25, 3.85)[k])) for k in (0, 1)] for sy in (-1, 1)] for x in (cx0, cx1)]
    b.hexa(P, 'brick', 1.5, skip='-x-z+z')
    b.box(cx0, cx1, ych - 0.39, ych + 0.39, 3.85, 8.05, 'brick', 1.5, skip='-z+z')
    b.box(cx0 - 0.05, cx1 + 0.05, ych - 0.44, ych + 0.44, 8.05, 8.17, 'conc', 0.7)
    chimney_pot(b, (cx0 + cx1) / 2, ych - 0.14, 8.17)
    chimney_pot(b, (cx0 + cx1) / 2, ych + 0.16, 8.17)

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


# ---------------------------------------------------------------------------
#  material factory
# ---------------------------------------------------------------------------
def make_mats(keys, ppm, P):
    out = {}
    trim = P.get('trim', (0.80, 0.78, 0.71))
    for k in keys:
        n = 'bk_' + k
        if k == 'lap':
            m = hk.mat_lap(n, ppm, e=P.get('lap_e', 0.115))
        elif k == 'shake':
            m = hk.mat_shake(n, ppm, e=P.get('shake_e', 0.14), base=P.get('shake_base', 0.69))
        elif k == 'scale':
            m = hk.mat_scale(n, ppm, dens=P.get('scale_dens', 1.0))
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
            m = hk.mat_paint(n, ppm, color=P.get('metal', (0.20, 0.21, 0.22)), var=0.08)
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
                            wood=P.get('door_wood', False), w=P.get('door_w', 0.92), h=P.get('door_h', 2.08))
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


def process(key, fast=False, nobake=False, quality=(85, 82)):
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
    if fast:
        res = hk.bake_all(ob, size, s_col=4, s_nrm=4, s_ao=16)
    else:
        res = hk.bake_all(ob, size, s_col=16, s_nrm=16, s_ao=96)
    os.makedirs(WORK, exist_ok=True)
    col_img = hk.save_image(res['color'], os.path.join(WORK, name + '_basecolor.jpg'), quality=quality[0])
    nrm_img = hk.save_image(res['normal'], os.path.join(WORK, name + '_normal.jpg'), noncolor=True, quality=quality[1])
    hk.save_image(res['color'], os.path.join(WORK, name + '_basecolor_preview.png'), fmt='PNG')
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
        process(k, fast=fast, nobake=nobake)
    if not nobake:
        for k in keys:
            check_glb(k)


if __name__ == '__main__':
    main()
