"""Street-level "base bay" kit for the downtown towers: six modules in one GLB.

    /home/user/.bpy/bin/python base_kit.py            # build, bake, export assets/base_kit.glb
    /home/user/.bpy/bin/python base_kit.py --nobake   # geometry + stats only
    /home/user/.bpy/bin/python base_kit.py --review   # also run base_review.py

Nodes: base_lobby, base_retail, base_glass, base_stone, base_garage (bays: X -3..3, Y -1.2..5.4,
Z -0.25..0.5, canopy/awning to +2.2 above 2.6 m) and base_corner (0.9 x 0.9 m pier centred on its
origin).  Street side = glTF +Z (Blender -Y), Y up, tower wall plane at Z = 0.
Materials: base_tint (neutral stone cladding of piers, plinth, entablature, portal, solid walls),
base_body (everything else opaque), base_glass.  One shared 1024 base-colour + normal JPEG.

Same file structure as block_*.glb (see blocks.py): own GLB writer, 16-bit normalised positions
de-quantised by each node's translation/scale, 16-bit UVs, no NORMAL attribute.
Every bay carries the same instanced "frame" (half piers, plinth, entablature with a blank sign
band, dentilled cornice) so any two bays tile into one 0.6 m pier.
"""
import bpy, sys, os, math, time, json, struct, tempfile
import numpy as np
from mathutils import Vector, Matrix

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import hk_core as hk
import blocks as bk
from blocks import BB, W, Mod, rect, pi_shape, fill, ribbon, reveal, recess, glaze, grid_panes, bar, X, Y, Z, poly_normal

ASSETS = os.path.join(os.path.dirname(HERE), 'assets')
WORK = os.environ.get('BASE_WORK', os.path.join(tempfile.gettempdir(), 'emerald_base_bake'))
SIZE = 1024
LIMIT = 420 * 1000
NAMES = ['base_lobby', 'base_retail', 'base_glass', 'base_stone', 'base_garage', 'base_corner']
TINT = ('clad', 'cladp')

BW = 6.0            # bay width
H = 5.4             # bay height
ZL = 4.5            # underside of the entablature (lintel)
PB = -1.2           # bottom of the buried plinth
PF = 0.40           # face of the pier shafts
DF = 0.50           # furthest projection (bases, capitals, cornice)
DB = -0.25          # back of the module (inside the tower wall)
PW = 0.30           # half pier width at each edge
BASE_STEPS = [(0.0, 0.34, 0.50), (0.34, 0.44, 0.47), (0.44, 0.50, 0.44)]
CAP_STEPS = [(4.20, 4.28, 0.43), (4.28, 4.40, 0.47), (4.40, 4.50, 0.50)]
JOINTS = 6          # rusticated blocks per pier shaft


def cyl(b, cx, cy, r, z0, z1, n, mat, dens=0.6, r1=None, cap=None, cap_mat=None):
    """n-gon cylinder / cone frustum as one strip; neighbouring facets share vertices (smooth in game)."""
    r1 = r if r1 is None else r1
    A = [Vector((cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z0)) for i in range(n)]
    B_ = [Vector((cx + r1 * math.cos(2 * math.pi * i / n), cy + r1 * math.sin(2 * math.pi * i / n), z1)) for i in range(n)]
    ribbon(b, A + [A[0]], B_ + [B_[0]], mat, dens, smooth=True, crease=0.92, face=lambda q: Vector((q.x - cx, q.y - cy, 0.0)))
    if cap in ('top', 'both') and r1 > 1e-4:
        b.poly(B_, cap_mat or mat, dens, face=Z)
    if cap in ('bottom', 'both'):
        b.poly(A, cap_mat or mat, dens, face=-Z)


def wall(b, ox):
    """Module frame: wall coords u = x + 3 (0..6), z = height, d = out of the tower wall (glTF +Z)."""
    return W(b, (ox - BW / 2, 0.0), (ox + BW / 2, 0.0))


# =====================================================================
#  the shared frame
# =====================================================================
def shaft_blocks(b, w, u0, u1, d, z0=0.50, z1=4.20, n=JOINTS, mat='clad', dens=1.0):
    """Rusticated shaft face: n blocks with V joints."""
    hgt = (z1 - z0) / n; g = 0.022; dp = 0.028
    for i in range(n):
        za = z0 + i * hgt; zb = za + hgt
        w.q(u0, za + (g if i else 0.0), u1, zb - (g if i < n - 1 else 0.0), d, mat, dens)
        if i < n - 1:
            b.strip_begin()
            b.poly([w.P(u0, zb - g, d), w.P(u1, zb - g, d), w.P(u1, zb, d - dp), w.P(u0, zb, d - dp)], 'cladp', dens, face=w.N + Z)
            b.poly([w.P(u0, zb, d - dp), w.P(u1, zb, d - dp), w.P(u1, zb + g, d), w.P(u0, zb + g, d)], 'cladp', dens, face=w.N - Z)
            b.strip_end()


def frame(b, w):
    """Half piers, buried plinth, entablature with blank sign band and dentilled cornice."""
    w.face(rect(0.0, PB, BW, 0.0), 'clad', dens=0.6, d=DF, snap=False)
    for side in (0, 1):
        u0, u1 = (0.0, PW) if side == 0 else (BW - PW, BW)
        outer = '-x' if side == 0 else '+x'
        for za, zb, dd in BASE_STEPS:
            w.lbox(u0, u1, za, zb, DB, dd, 'cladp', 0.8, skip='+y-z' + outer)
        shaft_blocks(b, w, u0, u1, PF)
        ui = u1 if side == 0 else u0
        b.poly([w.P(ui, 0.50, PF), w.P(ui, 0.50, DB), w.P(ui, 4.20, DB), w.P(ui, 4.20, PF)], 'clad', 0.7, face=w.U * (1 if side == 0 else -1))
        for za, zb, dd in CAP_STEPS:
            w.lbox(u0, u1, za, zb, DB, dd, 'cladp', 0.8, skip='+y+z' + outer)
    w.lbox(0.0, BW, ZL, 4.72, DB, 0.42, 'cladp', 0.8, skip='+y+z-x+x')                 # architrave + soffit
    pn = (0.45, 4.80, BW - 0.45, 5.07)
    w.face(rect(0.0, 4.72, BW, 5.12), 'clad', holes=[rect(*pn)], dens=1.0, d=PF, snap=False)
    recess(b, w, *pn, 0.03, 'clad', d0=PF, dens=0.8, bevel=0.02)                        # blank sign band
    w.q(0.0, 5.12, BW, 5.20, PF, 'cladp', 0.8)
    w.lbox(0.0, BW, 5.20, 5.27, 0.0, 0.47, 'cladp', 0.8, skip='+y-x+x+z')               # cornice: bed mould,
    w.lbox(0.0, BW, 5.27, 5.36, 0.0, DF, 'cladp', 0.8, skip='+y-x+x+z')                 # corona,
    w.lbox(0.0, BW, 5.36, H, 0.0, 0.48, 'cladp', 0.8, skip='+y-x+x-z')                  # fillet + top
    b.poly([w.P(0.0, 5.36, 0.48), w.P(BW, 5.36, 0.48), w.P(BW, 5.36, DF), w.P(0.0, 5.36, DF)], 'cladp', 0.6, face=Z)
    for u0_, u1_ in ((0.0, 0.17), (BW - 0.17, BW)):                                     # half paterae over the piers
        w.lbox(u0_, u1_, 4.83, 5.04, PF, PF + 0.035, 'cladp', 0.8, skip='+y' + ('-x' if u0_ == 0.0 else '+x'))
    m = Mod(b, w, 0.10, width=0.10)
    w.lbox(0.10, 0.20, 5.12, 5.20, PF, 0.46, 'cladp', 0.8, skip='+y+z')
    dm = m.end()
    for i in range(1, 20):
        dm.put(w, 0.10 + 0.30 * i)


# =====================================================================
#  small furniture shared by several bays
# =====================================================================
def shrub(b, cx, cy, z, r, h, n=8):
    """Clipped shrub: four stacked rings."""
    prof = [(0.55, 0.0), (0.95, 0.22), (1.0, 0.50), (0.78, 0.80), (0.20, 1.0)]
    for (r0, t0), (r1, t1) in zip(prof[:-1], prof[1:]):
        cyl(b, cx, cy, r * r0, z + h * t0, z + h * t1, n, 'plant', 0.6, r1=r * r1, cap='top' if t1 >= 1.0 else None)


def planter(b, w, uc, dc, r=0.22, h=0.62):
    c = w.P(uc, 0, dc)
    cyl(b, c.x, c.y, r * 0.78, 0.0, h, 10, 'pot', 0.6, r1=r)
    cyl(b, c.x, c.y, r, h, h + 0.05, 10, 'pot', 0.6, cap='top', cap_mat='soil')
    shrub(b, c.x, c.y, h + 0.03, r * 1.05, 0.85)


def mullion(b, w, u, z0, z1, d, hw=0.035, dep=0.10, fin=0.0, mat='metal'):
    w.lbox(u - hw, u + hw, z0, z1, d - 0.02, d + dep, mat, 0.6, skip='+y-z+z')
    if fin > 0:
        w.lbox(u - 0.012, u + 0.012, z0, z1, d + dep, d + dep + fin, 'steel', 0.5, skip='+y-z+z')


def rail(b, w, u0, u1, z, d, hh=0.03, dep=0.08, mat='metal', skip='+y-x+x'):
    w.lbox(u0, u1, z - hh, z + hh, d - 0.02, d + dep, mat, 0.6, skip=skip)


def pane(b, w, u0, z0, u1, z1, d):
    w.q(u0, z0, u1, z1, d, 'glass', 0.25)


def glass_door(b, w, u0, u1, z0, zt, d, pull_side='right'):
    """Framed glass door leaf: stiles/rails as a planar frame, glass, long pull handle."""
    fw = 0.07
    w.face(rect(u0, z0, u1, zt), 'metal', holes=[rect(u0 + fw, z0 + 0.22, u1 - fw, zt - fw)], dens=0.7, d=d, snap=False)
    pane(b, w, u0 + fw, z0 + 0.22, u1 - fw, zt - fw, d)
    hu = (u1 - 0.12) if pull_side == 'right' else (u0 + 0.12)
    w.lbox(hu - 0.014, hu + 0.014, z0 + 0.75, z0 + 1.55, d + 0.05, d + 0.078, 'steel', 0.5)
    for zz in (z0 + 0.82, z0 + 1.46):
        w.lbox(hu - 0.012, hu + 0.012, zz, zz + 0.024, d, d + 0.055, 'steel', 0.4, skip='+y-y')


# =====================================================================
#  the six modules
# =====================================================================
def m_glass(b, w):
    G = 0.12
    a, c = PW, BW - PW
    pn = [rect(a + 0.12 + i * 1.35, 0.07, a + 1.23 + i * 1.35, 0.31) for i in range(4)]
    w.face(rect(a, 0.0, c, 0.38), 'granite', holes=pn, dens=0.8, d=0.30, snap=False)
    for q in pn:
        recess(b, w, q[0][0], q[0][1], q[2][0], q[2][1], 0.03, 'granite', d0=0.30, dens=0.6, bevel=0.02)
    b.poly([w.P(a, 0.38, G), w.P(c, 0.38, G), w.P(c, 0.38, 0.30), w.P(a, 0.38, 0.30)], 'granite', 0.6, face=Z)
    rail(b, w, a, c, 0.415, G, hh=0.035, skip='+y-x+x-z')
    rail(b, w, a, c, ZL - 0.04, G, hh=0.04, skip='+y-x+x+z')
    for uu, sk in ((a, '-x'), (c - 0.06, '+x')):
        w.lbox(uu, uu + 0.06, 0.45, ZL - 0.08, G - 0.02, G + 0.08, 'metal', 0.6, skip='+y-z+z' + sk)
    us = [a + 1.35 * i for i in range(5)]
    for u in us[1:-1]:
        mullion(b, w, u, 0.45, ZL - 0.08, G, fin=0.12)
    zs = [0.45, 1.25, 3.30, 3.92]
    for i in range(4):
        u0 = us[i] + (0.06 if i == 0 else 0.035); u1 = us[i + 1] - (0.06 if i == 3 else 0.035)
        for z in zs[1:]:
            rail(b, w, u0, u1, z, G)
        for j in range(3):
            pane(b, w, u0, zs[j] + (0.03 if j else 0.0), u1, zs[j + 1] - 0.03, G)
        sp = (u0 + 0.10, 4.03, u1 - 0.10, ZL - 0.16)                                    # metal spandrel panel
        w.face(rect(u0, 3.95, u1, ZL - 0.08), 'metal', holes=[rect(*sp)], dens=0.7, d=G, snap=False)
        recess(b, w, *sp, 0.025, 'metal', d0=G, dens=0.6, bevel=0.02)
    # sun-shade blade with brackets, and two up-lights on the plinth ledge
    w.lbox(a + 0.05, c - 0.05, 3.38, 3.42, G + 0.10, G + 0.38, 'steel', 0.6, skip='+y-x+x')
    w.lbox(a + 0.05, c - 0.05, 1.31, 1.34, G + 0.10, G + 0.24, 'steel', 0.6, skip='+y-x+x')
    for u in us[1:-1]:
        P = [[[w.P(u + sx * 0.012, (3.26, 3.38)[k], (G + 0.10 if jd else (G + 0.14 if k == 0 else G + 0.36))) for k in (0, 1)] for jd in (0, 1)] for sx in (-1, 1)]
        b.hexa(P, 'steel', 0.5, skip='+y+z')
    for u in (a + 0.675, c - 0.675):
        w.lbox(u - 0.10, u + 0.10, 0.38, 0.44, G + 0.03, 0.27, 'metal', 0.5, skip='-z', mats={'+z': 'lamp'})


def m_stone(b, w):
    S = 0.06
    a, c = PW, BW - PW
    zs = [0.0, 0.75, 1.5, 2.25, 3.0, 3.75, ZL]
    g = 0.025; dp = 0.03
    lv = (2.0, 3.12, 4.0, 3.63)                 # louvre opening
    for i in range(6):
        za = zs[i] + (g if i else 0.0); zb = zs[i + 1] - (g if i < 5 else 0.0)
        holes = [rect(*lv)] if i == 4 else []
        w.face(rect(a, za, c, zb), 'clad', holes=holes, dens=1.0, d=S, snap=False)
        if i < 5:
            zj = zs[i + 1]
            b.strip_begin()
            b.poly([w.P(a, zj - g, S), w.P(c, zj - g, S), w.P(c, zj, S - dp), w.P(a, zj, S - dp)], 'cladp', 0.8, face=w.N + Z)
            b.poly([w.P(a, zj, S - dp), w.P(c, zj, S - dp), w.P(c, zj + g, S), w.P(a, zj + g, S)], 'cladp', 0.8, face=w.N - Z)
            b.strip_end()
    w.lbox(a, c, 0.0, 0.14, S, S + 0.035, 'granite', 0.6, skip='+y-x+x-z')
    # louvre: frame, angled blades, dark back
    recess(b, w, *lv, 0.12, 'metal', d0=S, dens=0.6, back='dark')
    w.face(rect(lv[0] - 0.05, lv[1] - 0.05, lv[2] + 0.05, lv[3] + 0.05), 'metal', holes=[rect(*lv)], dens=0.7, d=S + 0.015, snap=False)
    nbl = 6
    for i in range(nbl):
        z0 = lv[1] + (lv[3] - lv[1]) * i / nbl; z1 = lv[1] + (lv[3] - lv[1]) * (i + 1) / nbl
        b.poly([w.P(lv[0], z0 + 0.01, S), w.P(lv[2], z0 + 0.01, S), w.P(lv[2], z1, S - 0.08), w.P(lv[0], z1, S - 0.08)], 'steel', 0.6, face=w.N + Z)
    # two wall lights (up/down cylinders on a back plate)
    for u in (1.15, BW - 1.15):
        w.lbox(u - 0.07, u + 0.07, 2.42, 2.78, S, S + 0.03, 'metal', 0.5, skip='+y')
        cc = w.P(u, 0, S + 0.10)
        cyl(b, cc.x, cc.y, 0.065, 2.36, 2.84, 8, 'metal', 0.5, cap='both', cap_mat='lamp')
        w.lbox(u - 0.02, u + 0.02, 2.56, 2.64, S + 0.03, S + 0.06, 'metal', 0.4, skip='+y-y')
    # bench: timber slats on two stone supports
    for u in (2.0, 3.86):
        w.lbox(u, u + 0.14, 0.0, 0.40, S, DF - 0.03, 'granite', 0.6, skip='+y-z')
    for i in range(4):
        d0 = S + 0.03 + i * 0.105
        w.lbox(1.85, 4.15, 0.40, 0.45, d0, d0 + 0.085, 'wood', 0.7, skip='')
    # planter box with shrubs
    w.lbox(4.55, 5.55, 0.0, 0.48, S, DF - 0.02, 'pot', 0.6, skip='+y-z+z')
    b.poly([w.P(4.59, 0.44, S + 0.02), w.P(5.51, 0.44, S + 0.02), w.P(5.51, 0.44, DF - 0.06), w.P(4.59, 0.44, DF - 0.06)], 'soil', 0.4, face=Z)
    for u, hh in ((4.78, 0.42), (5.05, 0.56), (5.32, 0.40)):
        cc = w.P(u, 0, S + 0.21)
        shrub(b, cc.x, cc.y, 0.44, 0.18, hh)
    for u in (1.85, 4.09):                                                              # bench arms
        w.lbox(u, u + 0.06, 0.45, 0.62, S + 0.03, DF - 0.04, 'metal', 0.5, skip='-z')
    # fire-department standpipe: plate with two capped inlets
    w.lbox(0.58, 1.06, 0.72, 0.98, S, S + 0.03, 'steel', 0.5, skip='+y')
    for u in (0.70, 0.94):
        cc = w.P(u, 0.85, S + 0.03)
        A = [cc + w.U * (0.055 * math.cos(2 * math.pi * i / 6)) + Z * (0.055 * math.sin(2 * math.pi * i / 6)) for i in range(7)]
        ribbon(b, A, [p + w.N * 0.10 for p in A], 'steel', 0.5, face=lambda q, cc=cc: q - cc - w.N * (q - cc).dot(w.N))
        b.poly([p + w.N * 0.10 for p in A[:6]], 'steel', 0.4, face=w.N)
    # small bronze plaque (blank) by the left pier
    w.lbox(0.62, 1.02, 1.35, 1.65, S, S + 0.02, 'metal', 0.5, skip='+y')


def m_retail(b, w):
    S = 0.06; G = 0.03
    a, c = PW, BW - PW
    d0, d1 = 4.42, 5.62                          # door bay (door on the +X side)
    ZT = 3.05
    # bulkhead with recessed panels
    pn = [rect(a + 0.12 + i * 1.36, 0.10, a + 1.24 + i * 1.36, 0.50) for i in range(3)]
    w.face(rect(a, 0.0, d0 - 0.10, 0.62), 'metal', holes=pn, dens=0.8, d=S, snap=False)
    for q in pn:
        recess(b, w, q[0][0], q[0][1], q[2][0], q[2][1], 0.03, 'metal', d0=S, dens=0.6, bevel=0.025)
    w.lbox(a, d0 - 0.10, 0.62, 0.69, G - 0.02, S + 0.06, 'metal', 0.6, skip='+y-x+x-z')
    # display window
    us = [a, a + 1.36, a + 2.72, d0 - 0.10]
    for u in us[1:-1]:
        mullion(b, w, u, 0.69, ZT - 0.05, G, hw=0.03, dep=0.08)
    w.lbox(a, a + 0.05, 0.69, ZL - 0.06, G - 0.02, G + 0.08, 'metal', 0.6, skip='+y-z+z-x')
    for i in range(3):
        pane(b, w, us[i] + (0.05 if i == 0 else 0.03), 0.69, us[i + 1] - 0.03, ZT - 0.05, G)
    # post between display and door, door frame, door
    w.lbox(d0 - 0.10, d0, 0.0, ZT - 0.05, G - 0.04, S + 0.07, 'metal', 0.7, skip='+y-z+z')
    w.lbox(d1, c, 0.0, ZT - 0.05, G - 0.04, S + 0.07, 'metal', 0.7, skip='+y-z+z+x')
    w.lbox(d0, d1, 2.38, 2.46, G - 0.04, S + 0.05, 'metal', 0.6, skip='+y-x+x')
    pane(b, w, d0, 2.46, d1, ZT - 0.05, G)
    glass_door(b, w, d0 + 0.02, d1 - 0.02, 0.02, 2.37, G - 0.02, pull_side='left')
    w.lbox(d0, d1, 0.0, 0.025, G - 0.06, S + 0.10, 'steel', 0.4, skip='+y-z-x+x')
    b.poly([w.P(d0 - 0.2, 0.004, S + 0.10), w.P(d1 + 0.05, 0.004, S + 0.10), w.P(d1 + 0.05, 0.004, PF), w.P(d0 - 0.2, 0.004, PF)], 'mat', 0.6, face=Z)
    # transom bar and transom lights
    w.lbox(a, c, ZT - 0.05, ZT + 0.07, G - 0.02, S + 0.07, 'metal', 0.7, skip='+y-x+x')
    tu = [a + 0.05 + (c - a - 0.10) * i / 5.0 for i in range(6)]
    for i in range(5):
        pane(b, w, tu[i] + 0.025, ZT + 0.07, tu[i + 1] - 0.025, ZL - 0.07, G)
        if i:
            mullion(b, w, tu[i], ZT + 0.07, ZL - 0.07, G, hw=0.025, dep=0.07)
    w.lbox(c - 0.05, c, ZT + 0.07, ZL - 0.07, G - 0.02, G + 0.08, 'metal', 0.6, skip='+y-z+z+x')
    rail(b, w, a, c, ZL - 0.035, G, hh=0.035, skip='+y-x+x+z')
    # shop light strip under the transom bar and a small blank hanging sign bracket
    w.lbox(a + 0.3, d0 - 0.4, ZT - 0.09, ZT - 0.05, G + 0.01, G + 0.07, 'metal', 0.4, skip='+y+z', mats={'-z': 'lamp'})
    # window box with planting under the display window
    w.lbox(a + 0.25, d0 - 0.45, 0.50, 0.70, S + 0.06, S + 0.30, 'pot', 0.6, skip='+y')
    b.poly([w.P(a + 0.28, 0.68, S + 0.08), w.P(d0 - 0.48, 0.68, S + 0.08), w.P(d0 - 0.48, 0.68, S + 0.27), w.P(a + 0.28, 0.68, S + 0.27)], 'soil', 0.4, face=Z)
    for i in range(9):
        cc = w.P(a + 0.48 + i * 0.40, 0, S + 0.18)
        shrub(b, cc.x, cc.y, 0.66, 0.13 if i % 2 else 0.115, 0.30 if i % 2 else 0.24, n=6)
    w.lbox(d0 + 0.10, d1 - 0.10, 0.06, 0.22, G - 0.02, G - 0.005, 'steel', 0.4, skip='+y')         # kick plate
    # blank projecting sign on the door post
    us_ = d0 - 0.05; zb = 3.75
    bar(b, w.P(us_, zb, G + 0.09), w.P(us_, zb, 0.46), s=0.03, mat='metal')
    sg = [w.P(us_, zb - 0.50, 0.16), w.P(us_, zb - 0.50, 0.46), w.P(us_, zb - 0.06, 0.46), w.P(us_, zb - 0.06, 0.16)]
    f = b.poly([p + w.U * 0.02 for p in sg], 'signbox', 0.8, face=w.U, dfr=(w.N, Z, -w.P(us_, 0, 0.16).dot(w.N) + 0.9, -(zb - 0.50)))
    b.poly([p - w.U * 0.02 for p in sg], 'signbox', 0.8, isl=f.isl, face=-w.U, ifr=f.ifr, dfr=f.dfr)
    ribbon(b, [p + w.U * 0.02 for p in sg], [p - w.U * 0.02 for p in sg], 'metal', 0.4, smooth=False, closed=True, face=lambda q: q - (sg[0] + sg[2]) / 2)
    # fabric awning
    bk.awning(b, w, a + 0.12, c - 0.12, 4.30, 3.08, 2.0, drop=0.32, d0=0.13, scallops=10)
    # dark shop interior behind the glass


def m_lobby(b, w):
    LG = 0.03                                   # glazing plane, just in front of the tower wall
    a, c = PW, BW - PW
    DH = 2.40                                   # door height
    # portal surround lining the opening (tint)
    for uu, sk in ((a, '-x'), (c - 0.20, '+x')):
        w.lbox(uu, uu + 0.20, 0.0, ZL - 0.25, LG, 0.34, 'cladp', 0.8, skip='+y-z+z' + sk)
    w.lbox(a, c, ZL - 0.25, ZL, LG, 0.34, 'cladp', 0.8, skip='+y+z-x+x')
    pa, pc = a + 0.20, c - 0.20                 # clear opening 5.0 m
    for uu in (pa, pc):                          # bronze wall lights on the portal jambs
        fu = 1 if uu < 3 else -1
        p0 = w.P(uu, 0, 0.30); p1 = w.P(uu, 0, LG)
        wj = W(b, (p0.x, p0.y), (p1.x, p1.y)) if fu > 0 else W(b, (p1.x, p1.y), (p0.x, p0.y))
        wj.lbox(0.06, 0.20, 1.75, 2.25, 0.0, 0.03, 'metal', 0.5, skip='+y')
        wj.lbox(0.08, 0.18, 1.80, 2.20, 0.03, 0.10, 'lamp', 0.5, skip='+y-z+z')
        wj.lbox(0.07, 0.19, 2.20, 2.24, 0.03, 0.11, 'metal', 0.4, skip='+y')
        wj.lbox(0.07, 0.19, 1.76, 1.80, 0.03, 0.11, 'metal', 0.4, skip='+y')
    # floor + mat
    b.poly([w.P(pa, 0.005, DF), w.P(pc, 0.005, DF), w.P(pc, 0.005, LG), w.P(pa, 0.005, LG)], 'granite', 0.5, face=Z)
    b.poly([w.P(2.05, 0.012, DF - 0.01), w.P(3.95, 0.012, DF - 0.01), w.P(3.95, 0.012, LG + 0.02), w.P(2.05, 0.012, LG + 0.02)], 'mat', 0.8, face=Z)
    # sign band over the doors (blank) and the upper glazing
    w.lbox(pa, pc, DH + 0.06, DH + 0.46, LG - 0.02, LG + 0.07, 'metal', 0.8, skip='+y-x+x')
    pq = (pa + 1.3, DH + 0.13, pc - 1.3, DH + 0.39)
    w.lbox(pq[0], pq[2], pq[1], pq[3], LG + 0.07, LG + 0.085, 'steel', 0.8, skip='+y')
    uu = [pa + (pc - pa) * i / 5.0 for i in range(6)]
    zt = ZL - 0.25
    for i in range(5):
        pane(b, w, uu[i] + 0.03, DH + 0.46, uu[i + 1] - 0.03, 3.42, LG)
        pane(b, w, uu[i] + 0.03, 3.48, uu[i + 1] - 0.03, zt, LG)
        rail(b, w, uu[i] + 0.03, uu[i + 1] - 0.03, 3.45, LG, hh=0.03, dep=0.07)
        if i:
            mullion(b, w, uu[i], DH + 0.46, zt, LG, hw=0.03, dep=0.09, fin=0.06)
    # side doors at u 1.10-2.10 and 3.90-4.90, fixed glass outside them
    for (d0, d1, side) in ((1.10, 2.10, 'right'), (3.90, 4.90, 'left')):
        w.lbox(d0 - 0.06, d0, 0.0, DH + 0.06, LG - 0.02, LG + 0.08, 'metal', 0.7, skip='+y-z+z')
        w.lbox(d1, d1 + 0.06, 0.0, DH + 0.06, LG - 0.02, LG + 0.08, 'metal', 0.7, skip='+y-z+z')
        glass_door(b, w, d0 + 0.01, d1 - 0.01, 0.02, DH + 0.04, LG, pull_side=side)
        w.lbox(d0, d1, 0.0, 0.022, LG - 0.02, LG + 0.10, 'steel', 0.4, skip='+y-z-x+x')
    for (g0, g1) in ((pa, 1.04), (4.96, pc)):
        pane(b, w, g0, 0.10, g1, DH + 0.06, LG)
        w.lbox(g0, g1, 0.0, 0.10, LG - 0.02, LG + 0.06, 'metal', 0.6, skip='+y-x+x-z')
    # revolving door: the bowed front of a drum whose axis is 0.30 m inside the wall
    cu = 3.0; R = 0.76; CD = -0.30
    cen = w.P(cu, 0, CD)
    t0 = math.asin((LG - CD) / R)
    rad = lambda q: Vector((q.x - cen.x, q.y - cen.y, 0.0))
    def arc(a0, a1, n, r, z):
        return [cen + w.U * (r * math.cos(a0 + (a1 - a0) * i / n)) + w.N * (r * math.sin(a0 + (a1 - a0) * i / n)) + Z * z for i in range(n + 1)]
    g0 = math.radians(64); g1 = math.radians(116)
    for (a0, a1) in ((t0, g0), (g1, math.pi - t0)):
        ribbon(b, arc(a0, a1, 4, R, 0.10), arc(a0, a1, 4, R, DH - 0.10), 'glass', 0.25, face=rad)
        ribbon(b, arc(a0, a1, 4, R + 0.01, 0.0), arc(a0, a1, 4, R + 0.01, 0.10), 'metal', 0.6, face=rad)
    for ang in (g0, g1):
        p = arc(ang, ang, 1, R, 0.0)[0]
        bar(b, p, p + Z * (DH - 0.08), s=0.05, mat='metal')
    for (u_, sk) in ((cu - R * math.cos(t0) - 0.03, ''), (cu + R * math.cos(t0) - 0.03, '')):
        w.lbox(u_, u_ + 0.06, 0.0, DH + 0.06, LG - 0.02, LG + 0.08, 'metal', 0.7, skip='+y-z+z')
    ribbon(b, arc(t0, math.pi - t0, 10, R + 0.03, DH - 0.10), arc(t0, math.pi - t0, 10, R + 0.03, DH + 0.10), 'metal', 0.7, face=rad)
    b.poly(arc(t0, math.pi - t0, 10, R + 0.03, DH - 0.10), 'metal', 0.5, face=-Z)
    b.poly(arc(t0, math.pi - t0, 10, R + 0.03, DH + 0.10), 'metal', 0.5, face=Z)
    for ang in (math.radians(38), math.radians(90), math.radians(142)):
        dv = w.U * math.cos(ang) + w.N * math.sin(ang)
        r0 = (LG - CD + 0.02) / math.sin(ang)
        p0 = cen + dv * r0; p1 = cen + dv * (R - 0.04)
        q = [p0 + Z * 0.12, p1 + Z * 0.12, p1 + Z * (DH - 0.22), p0 + Z * (DH - 0.22)]
        nrm = dv.cross(Z)
        f = b.poly([x_ + nrm * 0.004 for x_ in q], 'glass', 0.25, face=nrm)
        b.poly([x_ - nrm * 0.004 for x_ in q], 'glass', 0.25, isl=f.isl, face=-nrm, ifr=f.ifr, dfr=f.dfr)
        bar(b, p0 + Z * 0.08, p1 + Z * 0.08, s=0.045, mat='metal')
        bar(b, p0 + Z * (DH - 0.20), p1 + Z * (DH - 0.20), s=0.045, mat='metal')
        bar(b, p1 + Z * 0.08, p1 + Z * (DH - 0.20), s=0.04, mat='metal')
        if abs(ang - math.pi / 2) < 0.1:
            hp = cen + dv * (r0 + 0.20) + Z * 1.05
            for sg in (1, -1):
                bar(b, hp - dv * 0.15 + nrm * (0.03 * sg), hp + dv * 0.15 + nrm * (0.03 * sg), s=0.022, mat='steel')
    # planters flanking the doors
    planter(b, w, pa + 0.27, 0.26)
    planter(b, w, pc - 0.27, 0.26)
    # cantilevered glass-and-steel canopy (clearance 2.9 m, projects to +2.2)
    zc = 3.16; C0, C1 = 0.9, BW - 0.9
    beams = [1.5, 2.5, 3.5, 4.5]                 # on the glazing mullions
    for u in beams:
        P = [[[w.P(u + sx * 0.04, zc - (0.26 if (jd and k == 0) else (0.06 if k == 0 else 0.0)), (LG + 0.07 if jd else 2.16)) for k in (0, 1)] for jd in (0, 1)] for sx in (-1, 1)]
        b.hexa(P, 'steel', 0.6, skip='+y')
        w.lbox(u - 0.05, u + 0.05, zc - 0.115, zc - 0.07, 1.05, 1.25, 'metal', 0.4, skip='+z', mats={'-z': 'lamp'})
    for u in (1.5, 4.5):
        bar(b, w.P(u, zc + 0.02, 1.55), w.P(u, 4.36, 0.36), s=0.03, mat='steel')
        w.lbox(u - 0.06, u + 0.06, 4.29, 4.43, 0.34, 0.375, 'steel', 0.5, skip='+y')
    w.lbox(C0, C1, zc - 0.07, zc + 0.01, 2.12, 2.20, 'steel', 0.6, skip='')
    for dd in (0.80, 1.45):
        bar(b, w.P(C0, zc - 0.03, dd), w.P(C1, zc - 0.03, dd), s=0.045, mat='steel')
    for sidebar in (C0, C1):
        bar(b, w.P(sidebar, zc - 0.03, LG + 0.10), w.P(sidebar, zc - 0.03, 2.14), s=0.045, mat='steel')
    edges = [C0 + 0.02] + [u_ for u_ in beams] + [C1 - 0.02]
    for i in range(len(edges) - 1):
        e0 = edges[i] + (0.05 if i else 0.0); e1 = edges[i + 1] - (0.05 if i < len(edges) - 2 else 0.0)
        gl = [w.P(e0, zc + 0.012, LG + 0.10), w.P(e1, zc + 0.012, LG + 0.10), w.P(e1, zc + 0.012, 2.12), w.P(e0, zc + 0.012, 2.12)]
        f = b.poly(gl, 'glass', 0.25, face=Z)
        b.poly([p - Z * 0.008 for p in gl], 'glass', 0.25, isl=f.isl, face=-Z, ifr=f.ifr, dfr=f.dfr)


def m_garage(b, w):
    S = 0.30
    a, c = PW, BW - PW
    o0, o1 = 0.62, BW - 0.62                     # opening 4.76 m wide
    ZO = 3.30                                    # opening height
    w.face(pi_shape(a, 0.0, c, ZL, o0, o1, ZO), 'clad', dens=1.0, d=S, snap=False)
    # reveals: jambs + soffit (painted dark inside), ramp, back
    GB = 0.012                                   # back of the opening, just in front of the tower wall
    for uu, fu in ((o0, 1), (o1, -1)):
        b.poly([w.P(uu, -0.22, S), w.P(uu, -0.22, GB), w.P(uu, ZO, GB), w.P(uu, ZO, S)], 'gwall', 0.6, face=w.U * fu)
    b.poly([w.P(o0, ZO, S), w.P(o1, ZO, S), w.P(o1, ZO, GB), w.P(o0, ZO, GB)], 'gwall', 0.5, face=-Z)
    rp = [w.P(o0, 0.0, DF), w.P(o1, 0.0, DF), w.P(o1, -0.20, GB), w.P(o0, -0.20, GB)]
    Or = w.P(o0, 0, DF)
    b.poly(rp, 'ramp', 0.8, face=Z, dfr=(w.U, -w.N, -Or.dot(w.U), Or.dot(w.N)))
    Ob = w.P(o0, -0.20, GB)
    b.poly([w.P(o0, -0.20, GB), w.P(o1, -0.20, GB), w.P(o1, ZO, GB), w.P(o0, ZO, GB)], 'gback', 0.9, face=w.N,
           dfr=(w.U, Z, -Ob.dot(w.U), 0.20))
    # hazard-striped edge protectors on the jambs
    for uu, sk in ((o0 - 0.02, '-x'), (o1 - 0.06, '+x')):
        w.lbox(uu, uu + 0.08, 0.0, 1.25, S - 0.06, S + 0.02, 'hazard', 0.8, skip='+y-z')
    # roller shutter, half up: hood, curtain, bottom bar, guides
    SD = 0.09
    w.lbox(o0, o1, ZO - 0.34, ZO, GB, SD + 0.12, 'metal', 0.6, skip='+y+z-x+x')
    Os = w.P(o0, 0, SD)
    ns = 9; sh = (ZO - 0.34 - 2.02) / ns
    i0 = b.mark()
    b.strip_begin()
    b.poly([w.P(o0 + 0.07, 2.02, SD - 0.012), w.P(o1 - 0.07, 2.02, SD - 0.012), w.P(o1 - 0.07, 2.02 + sh * 0.6, SD + 0.012), w.P(o0 + 0.07, 2.02 + sh * 0.6, SD + 0.012)], 'shutter', 0.8, face=w.N)
    b.poly([w.P(o0 + 0.07, 2.02 + sh * 0.6, SD + 0.012), w.P(o1 - 0.07, 2.02 + sh * 0.6, SD + 0.012), w.P(o1 - 0.07, 2.02 + sh, SD - 0.012), w.P(o0 + 0.07, 2.02 + sh, SD - 0.012)], 'shutter', 0.8, face=w.N + Z)
    b.strip_end()
    i1 = b.mark()
    for k in range(1, ns):
        b.inst(i0, i1, (0, 0, sh * k))
    w.lbox(o0 + 0.07, o1 - 0.07, 1.94, 2.02, SD - 0.03, SD + 0.05, 'steel', 0.6, skip='+y-x+x')
    for uu in (o0, o1 - 0.08):
        w.lbox(uu, uu + 0.08, 0.0, ZO - 0.34, SD - 0.05, SD + 0.08, 'metal', 0.6, skip='+y-z+z')
    # height-limit bar on two hangers
    zb = 2.28; db = S + 0.10
    c0 = w.P(o0 + 0.25, zb, db); c1 = w.P(o1 - 0.25, zb, db)
    n = 8
    A = [c0 + Z * (0.055 * math.sin(2 * math.pi * i / n)) + w.N * (0.055 * math.cos(2 * math.pi * i / n)) for i in range(n + 1)]
    B_ = [p + (c1 - c0) for p in A]
    isl = b.new_island()
    Lb = (c1 - c0).length
    for i in range(n):
        e = A[i + 1] - A[i]
        f = b.poly([A[i], A[i + 1], B_[i + 1], B_[i]], 'hazard', 0.8, isl=isl, face=(A[i] + A[i + 1]) / 2 - c0,
                   ifr=(w.U, e.normalized(), -c0.dot(w.U), i * e.length - A[i].dot(e.normalized())))
        if f:
            f.dfr = f.ifr
    for uu in (o0 + 0.9, o1 - 0.9):
        bar(b, w.P(uu, zb + 0.05, db), w.P(uu, ZO + 0.22, db), s=0.02, mat='steel')
        w.lbox(uu - 0.05, uu + 0.05, ZO + 0.18, ZO + 0.28, S, db + 0.03, 'steel', 0.4, skip='+y')
    # bollards
    for uu in (o0 + 0.02, o1 - 0.02):
        cc = w.P(uu, 0, S + 0.11)
        cyl(b, cc.x, cc.y, 0.075, 0.0, 0.95, 10, 'bollard', 0.8)
        cyl(b, cc.x, cc.y, 0.075, 0.95, 1.0, 10, 'steel', 0.4, r1=0.03, cap='top')
    # signal box with two lamps on the left jamb, convex mirror on the right, intercom post
    w.lbox(a + 0.06, a + 0.24, 2.30, 2.76, S, S + 0.10, 'metal', 0.5, skip='+y')
    for zz, mt in ((2.64, 'sigred'), (2.42, 'siggreen')):
        cc = w.P(a + 0.15, zz, S + 0.10)
        A = [cc + w.U * (0.06 * math.cos(2 * math.pi * i / 6)) + Z * (0.06 * math.sin(2 * math.pi * i / 6)) for i in range(6)]
        b.poly([p + w.N * 0.004 for p in A], mt, 0.5, face=w.N)
    cm = w.P(c - 0.16, 2.75, S + 0.14)
    A = [cm + w.U * (0.16 * math.cos(2 * math.pi * i / 8)) + Z * (0.16 * math.sin(2 * math.pi * i / 8)) for i in range(8)]
    b.poly(A, 'steel', 0.5, face=w.N)
    ribbon(b, A + [A[0]], [p - w.N * 0.03 for p in A] + [A[0] - w.N * 0.03], 'metal', 0.4, face=lambda q: q - cm)
    bar(b, w.P(c - 0.16, 2.75, S), w.P(c - 0.16, 2.75, S + 0.11), s=0.03, mat='metal')
    w.lbox(c - 0.26, c - 0.06, 0.0, 1.18, S + 0.02, S + 0.18, 'metal', 0.6, skip='+y-z', mats={'+z': 'steel'})
    w.lbox(c - 0.23, c - 0.09, 0.86, 1.08, S + 0.18, S + 0.19, 'steel', 0.5, skip='+y')
    for uu in (1.7, BW - 1.7):                   # soffit lights inside the opening
        w.lbox(uu - 0.35, uu + 0.35, ZO - 0.05, ZO, S - 0.07, S - 0.01, 'metal', 0.4, skip='+z', mats={'-z': 'lamp'})
    w.lbox(o0 + 0.10, o1 - 0.10, 0.0, 0.035, DF - 0.14, DF - 0.02, 'hazard', 0.6, skip='+y-z-x+x')   # threshold strip
    # blank sign box above the opening + two lamps
    w.lbox(1.9, 4.1, 3.58, 4.16, S, S + 0.12, 'metal', 0.6, skip='+y-y')
    Og = w.P(1.9, 3.58, 0)
    w.q(1.9, 3.58, 4.1, 4.16, S + 0.12, 'signbox', 1.0, dfr=(w.U, Z, -Og.dot(w.U), -3.58))
    for uu in (1.25, BW - 1.25):
        w.lbox(uu - 0.14, uu + 0.14, 3.72, 3.80, S, S + 0.14, 'metal', 0.5, skip='+y', mats={'-z': 'lamp'})
    w.lbox(a, o0 - 0.02, 0.0, 0.14, S, S + 0.035, 'granite', 0.6, skip='+y-x-z')
    w.lbox(o1 + 0.02, c, 0.0, 0.14, S, S + 0.035, 'granite', 0.6, skip='+y+x-z')


def m_corner(b, ox):
    """0.9 x 0.9 m corner pier: one modelled side instanced four times around the origin."""
    R = 0.35                                    # shaft half width; mouldings project to 0.45
    off = lambda dd: dd - PF                    # same projections as the bay frame
    ws = [W(b, (ox - R, -R), (ox + R, -R)), W(b, (ox + R, -R), (ox + R, R)), W(b, (ox + R, R), (ox - R, R)), W(b, (ox - R, R), (ox - R, -R))]
    w = ws[0]
    L = 2 * R
    m = Mod(b, w, 0.0, width=L)
    e = off(DF)
    w.q(-e, PB, L + e, 0.0, e, 'clad', 0.6)
    for za, zb, dd in BASE_STEPS:
        o = off(dd)
        w.lbox(-o, L + o, za, zb, 0.0, o, 'cladp', 0.8, skip='+y-z-x+x')
    for za, zb, dd in CAP_STEPS:
        o = off(dd)
        w.lbox(-o, L + o, za, zb, 0.0, o, 'cladp', 0.8, skip='+y+z-x+x')
    # panelled rusticated blocks: one block modelled, five instanced above it
    hgt = (4.20 - 0.50) / JOINTS; g = 0.022; dp = 0.028
    i0 = b.mark()
    pn = (0.12, 0.50 + 0.12, L - 0.12, 0.50 + hgt - 0.12)
    w.face(rect(0.0, 0.50 + g, L, 0.50 + hgt - g), 'clad', holes=[rect(*pn)], dens=1.0, snap=False)
    recess(b, w, *pn, 0.025, 'clad', dens=0.8, bevel=0.03)
    b.strip_begin()
    b.poly([w.P(0, 0.50 + hgt - g, 0), w.P(L, 0.50 + hgt - g, 0), w.P(L, 0.50 + hgt, -dp), w.P(0, 0.50 + hgt, -dp)], 'cladp', 0.8, face=w.N + Z)
    b.poly([w.P(0, 0.50, -dp), w.P(L, 0.50, -dp), w.P(L, 0.50 + g, 0), w.P(0, 0.50 + g, 0)], 'cladp', 0.8, face=w.N - Z)
    b.strip_end()
    i1 = b.mark()
    for k in range(1, JOINTS):
        b.inst(i0, i1, (0, 0, hgt * k))
    o = off(0.42)
    w.lbox(-o, L + o, ZL, 4.72, 0.0, o, 'cladp', 0.8, skip='+y+z-z-x+x')
    pq = (0.10, 4.80, L - 0.10, 5.07)
    w.face(rect(0.0, 4.72, L, 5.12), 'clad', holes=[rect(*pq)], dens=1.0, snap=False)
    recess(b, w, *pq, 0.03, 'clad', dens=0.8, bevel=0.02)
    w.q(0.0, 5.12, L, 5.20, 0.0, 'cladp', 0.8)
    w.lbox(-e, L + e, 5.20, H, 0.0, e, 'cladp', 0.8, skip='+y-x+x+z')
    for uu in (0.05, 0.30, 0.55):
        w.lbox(uu, uu + 0.10, 5.12, 5.20, 0.0, 0.06, 'cladp', 0.8, skip='+y+z')
    side = m.end()
    for k in (1, 2, 3):
        side.put(ws[k], 0.0)
    b.poly([(ox - 0.45, -0.45, H), (ox + 0.45, -0.45, H), (ox + 0.45, 0.45, H), (ox - 0.45, 0.45, H)], 'cladp', 0.4, face=Z)


# =====================================================================
#  bake materials
# =====================================================================
def m_garage_back(name, w, h):
    """Fake depth for the garage: darkness with a receding floor, ceiling lights and side lines."""
    nb = hk.NB(name)
    u, v = nb.u, nb.v
    x = nb.sub(nb.div(u, w), 0.5); y = nb.div(v, h)
    vy = 0.42                                   # vanishing height
    dy = nb.sub(y, vy)
    floor = nb.mapr(dy, -0.42, 0.0, 0.22, 0.02)
    k = nb.div(nb.abs(dy), 0.42)
    lane = nb.mapr(nb.abs(nb.sub(nb.abs(x), nb.mul(k, 0.47))), 0.0, 0.012, 1.0, 0.0)
    lights = None
    for i, (yy, ww) in enumerate(((0.90, 0.22), (0.74, 0.13), (0.63, 0.08))):
        m = nb.mul(nb.math('LESS_THAN', nb.abs(nb.sub(y, yy)), 0.008 + 0.004 * (2 - i)), nb.math('LESS_THAN', nb.abs(x), ww))
        lights = m if lights is None else nb.mx(lights, m)
    below = nb.math('LESS_THAN', dy, 0.0)
    fade = nb.math('POWER', nb.mapr(k, 0.25, 1.0), 1.6)
    lane = nb.mul(lane, fade)
    f = nb.add(0.012, nb.mul(below, nb.mul(floor, nb.add(0.25, nb.mul(fade, 0.75)))))
    f = nb.add(f, nb.mul(nb.mul(lane, below), 0.10))
    c = nb.col((nb.mul(f, 1.0), nb.mul(f, 0.98), nb.mul(f, 0.92)))
    c = nb.cmix(nb.mul(lights, 0.85), c, nb.col((0.85, 0.80, 0.62)))
    c = nb.cmix(nb.mul(nb.mul(lane, below), 0.5), c, nb.col((0.55, 0.45, 0.08)))
    return nb.finish(c, None, rough=0.8)


def m_ramp(name, w, d):
    nb = hk.NB(name)
    u, v = nb.u, nb.v
    edge = nb.mapr(nb.mn(u, nb.sub(w, u)), 0.10, 0.20, 1.0, 0.0)
    edge = nb.mul(edge, nb.mapr(nb.mn(u, nb.sub(w, u)), 0.04, 0.08))
    grooves = nb.mapr(nb.fract(nb.div(v, 0.09)), 0.0, 0.25, 0.72, 1.0)
    f = nb.mul(nb.add(0.80, nb.mul(nb.noise(u, v, 4.0, 3.0), 0.40)), grooves)
    f = nb.mul(f, nb.mapr(v, 0.0, d, 1.0, 0.35))
    c = nb.cscale(nb.col((0.16, 0.16, 0.165)), f)
    c = nb.cmix(nb.mul(edge, 0.8), c, nb.col((0.62, 0.50, 0.08)))
    return nb.finish(c, nb.mul(grooves, 0.004), rough=0.9)


def m_bands(name, c1, c2, bw=0.16, along='u', diag=False):
    nb = hk.NB(name)
    a = nb.add(nb.u, nb.v) if diag else (nb.u if along == 'u' else nb.v)
    k = nb.math('FLOORED_MODULO', nb.floor(nb.div(a, bw)), 2.0)
    f = nb.add(0.92, nb.mul(nb.noise(nb.u, nb.v, 8.0, 2.0), 0.16))
    return nb.finish(nb.cscale(nb.cmix(k, nb.col(c1), nb.col(c2)), f), None, rough=0.6)


def m_signbox(name, w, h):
    nb = hk.NB(name)
    ed = nb.mn(nb.mn(nb.u, nb.sub(w, nb.u)), nb.mn(nb.v, nb.sub(h, nb.v)))
    border = nb.mapr(ed, 0.03, 0.045)
    f = nb.add(0.9, nb.mul(nb.noise(nb.u, nb.v, 3.0, 2.0), 0.2))
    c = nb.cmix(border, nb.col((0.05, 0.05, 0.055)), nb.cscale(nb.col((0.50, 0.52, 0.50)), f))
    return nb.finish(c, nb.mul(border, -0.004), rough=0.5)


def make_mats(keys, ppm):
    out = {}
    for k in keys:
        n = 'bk_' + k
        if k == 'clad':            # jointed stone cladding, neutral (tinted by the game)
            m = bk.m_brick(n, bw=1.2, bh=0.6, nu=40, nv=40, base=0.80, mortar=0.56, var=0.06, jt=0.03, jx=0.014, bump=0.008, dark=0.0)
        elif k == 'cladp':
            m = hk.mat_paint(n, ppm, color=(0.80, 0.80, 0.80), var=0.05)
        elif k == 'granite':
            m = hk.mat_paint(n, ppm, color=(0.075, 0.075, 0.08), var=0.35)
        elif k == 'metal':
            m = hk.mat_paint(n, ppm, color=(0.055, 0.050, 0.045), var=0.12)
        elif k in ('steel', 'brass'):
            m = hk.mat_paint(n, ppm, color=(0.52, 0.53, 0.54), var=0.10)
        elif k == 'iron':
            m = hk.mat_paint(n, ppm, color=(0.07, 0.07, 0.075), var=0.10)
        elif k == 'dark':
            m = hk.mat_paint(n, ppm, color=(0.012, 0.012, 0.014), var=0.0)
        elif k == 'gwall':
            m = hk.mat_paint(n, ppm, color=(0.10, 0.10, 0.10), var=0.25)
        elif k == 'lamp':
            m = hk.mat_paint(n, ppm, color=(0.90, 0.84, 0.62), var=0.04)
        elif k == 'mat':
            m = hk.mat_boards(n, ppm, bw=0.05, along='u', color=(0.035, 0.035, 0.04), var=0.1, gap=0.5, gapw=0.3, grain=0.0, bump=0.003)
        elif k == 'wood':
            m = hk.mat_boards(n, ppm, bw=0.3, along='u', color=(0.30, 0.17, 0.08), var=0.2, gap=0.0, gapw=0.01, grain=0.35, bump=0.0)
        elif k == 'pot':
            m = hk.mat_paint(n, ppm, color=(0.30, 0.30, 0.29), var=0.15)
        elif k == 'soil':
            m = hk.mat_paint(n, ppm, color=(0.05, 0.035, 0.025), var=0.4)
        elif k == 'plant':
            m = hk.mat_paint(n, ppm, color=(0.05, 0.15, 0.04), var=0.7)
        elif k == 'awning':
            m = bk.m_stripes(n, (0.05, 0.09, 0.16), (0.07, 0.12, 0.20), bw=0.30)
        elif k == 'shutter':
            m = hk.mat_boards(n, ppm, bw=0.075, along='u', color=(0.42, 0.44, 0.45), var=0.05, gap=0.45, gapw=0.30, grain=0.05, bump=0.012)
        elif k == 'hazard':
            m = m_bands(n, (0.72, 0.55, 0.04), (0.03, 0.03, 0.03), bw=0.16, diag=True)
        elif k == 'bollard':
            m = m_bands(n, (0.72, 0.55, 0.04), (0.03, 0.03, 0.03), bw=0.19, along='v')
        elif k == 'ramp':
            m = m_ramp(n, 4.76, 0.53)
        elif k == 'gback':
            m = m_garage_back(n, 4.76, 3.50)
        elif k == 'signbox':
            m = m_signbox(n, 2.2, 0.58)
        elif k == 'sigred':
            m = hk.mat_paint(n, ppm, color=(0.55, 0.03, 0.02), var=0.1)
        elif k == 'siggreen':
            m = hk.mat_paint(n, ppm, color=(0.03, 0.40, 0.10), var=0.1)
        elif k == 'glass':
            m = hk.mat_glassbake(n, ppm)
        else:
            raise KeyError(k)
        out[k] = m
    return out


# =====================================================================
#  build, bake, write
# =====================================================================
def build():
    b = BB()
    node_of = {}
    offs = {}
    spacing = 14.0
    wsrc = wall(b, -spacing)
    fr = Mod(b, wsrc, 0.0, width=BW)
    frame(b, wsrc)
    fr.end()
    mods = [('base_lobby', m_lobby), ('base_retail', m_retail), ('base_glass', m_glass), ('base_stone', m_stone), ('base_garage', m_garage)]
    for i, (name, fn) in enumerate(mods):
        ox = spacing * i
        w = wall(b, ox)
        i0 = b.mark()
        fr.put(w, 0.0)
        fn(b, w)
        for f in b.F[i0:]:
            node_of[id(f)] = name
        offs[name] = ox
    ox = spacing * len(mods)
    i0 = b.mark()
    m_corner(b, ox)
    for f in b.F[i0:]:
        node_of[id(f)] = 'base_corner'
    offs['base_corner'] = ox
    return b, node_of, offs


def write_kit(path, b, node_of, offs, col_path, nrm_path):
    order = ['base_tint', 'base_body', 'base_glass']
    mats = [dict(name='base_tint', doubleSided=False, normalTexture=dict(index=1), pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=0.8)),
            dict(name='base_body', doubleSided=False, normalTexture=dict(index=1), pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=0.8)),
            dict(name='base_glass', doubleSided=False, pbrMetallicRoughness=dict(baseColorFactor=[0.03, 0.04, 0.05, 1], metallicFactor=0, roughnessFactor=0.08))]
    binb = bytearray(); views = []; acc = []; nodes = []; meshes = []; stats = {}
    def view(data, **kw):
        while len(binb) % 4:
            binb.append(0)
        views.append(dict(buffer=0, byteOffset=len(binb), byteLength=len(data), **kw)); binb.extend(data)
        return len(views) - 1
    for name in NAMES:
        ox = offs[name]
        conv = lambda p: (p.x - ox, p.z, -p.y)
        faces = [(f, uv) for f, uv in zip(b.F, b.auv) if node_of.get(id(f)) == name]
        P = [conv(p) for f, _ in faces for p in f.pts]
        mn = [min(p[i] for p in P) for i in range(3)]; mx = [max(p[i] for p in P) for i in range(3)]
        size = [mx[i] - mn[i] for i in range(3)]
        prims = {k: dict(vmap={}, pos=[], uv=[], idx=[]) for k in order}
        for f, uvs in faces:
            k = 'base_tint' if f.mat in TINT else ('base_glass' if f.mat == 'glass' else 'base_body')
            pr = prims[k]
            n = poly_normal(f.pts).normalized()
            nk = b.sg.get(id(f)) or (round(n.x, 2), round(n.y, 2), round(n.z, 2))
            ids = []
            for p, (u, v) in zip(f.pts, uvs):
                g = conv(p)
                q = tuple(int(round((g[i] - mn[i]) / size[i] * 65535)) for i in range(3))
                uq = (int(round(min(max(u, 0.0), 1.0) * 65535)), int(round(min(max(1.0 - v, 0.0), 1.0) * 65535)))
                key = (q, uq, nk)
                i = pr['vmap'].get(key)
                if i is None:
                    i = len(pr['pos']); pr['vmap'][key] = i; pr['pos'].append(q); pr['uv'].append(uq)
                ids.append(i)
            for j in range(1, len(ids) - 1):
                t = (ids[0], ids[j], ids[j + 1])
                if len(set(t)) == 3:
                    pr['idx'].extend(t)
        primitives = []; st = {}
        for mi, k in enumerate(order):
            pr = prims[k]
            if not pr['idx']:
                continue
            nv = len(pr['pos'])
            pa = np.zeros((nv, 4), np.uint16); pa[:, :3] = np.array(pr['pos'], np.uint16)
            ua = np.array(pr['uv'], np.uint16); ia = np.array(pr['idx'], np.uint16)
            vp = view(pa.tobytes(), byteStride=8, target=34962); vu = view(ua.tobytes(), byteStride=4, target=34962); vi = view(ia.tobytes(), target=34963)
            a0 = len(acc)
            acc.append(dict(bufferView=vp, componentType=5123, normalized=True, type='VEC3', count=nv,
                            min=[int(pa[:, i].min()) for i in range(3)], max=[int(pa[:, i].max()) for i in range(3)]))
            acc.append(dict(bufferView=vu, componentType=5123, normalized=True, type='VEC2', count=nv))
            acc.append(dict(bufferView=vi, componentType=5123, type='SCALAR', count=len(ia)))
            primitives.append(dict(attributes=dict(POSITION=a0, TEXCOORD_0=a0 + 1), indices=a0 + 2, material=mi, mode=4))
            st[k] = (len(ia) // 3, nv)
        meshes.append(dict(name=name, primitives=primitives))
        nodes.append(dict(name=name, mesh=len(meshes) - 1, translation=[float(v) for v in mn], scale=[float(v) for v in size]))
        stats[name] = (st, mn, mx)
    images = []
    for nm, p in (('basecolor', col_path), ('normal', nrm_path)):
        with open(p, 'rb') as fh:
            images.append(dict(name='base_kit_' + nm, mimeType='image/jpeg', bufferView=view(fh.read())))
    while len(binb) % 4:
        binb.append(0)
    js = dict(asset=dict(version='2.0', generator='emerald-city base_kit.py'),
              extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
              scene=0, scenes=[dict(name='Scene', nodes=list(range(len(nodes))))], nodes=nodes, meshes=meshes, materials=mats,
              textures=[dict(sampler=0, source=0), dict(sampler=0, source=1)],
              samplers=[dict(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)],
              images=images, accessors=acc, bufferViews=views, buffers=[dict(byteLength=len(binb))])
    jb = json.dumps(js, separators=(',', ':')).encode()
    while len(jb) % 4:
        jb += b' '
    with open(path, 'wb') as fh:
        fh.write(struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(jb) + 8 + len(binb)))
        fh.write(struct.pack('<II', len(jb), 0x4E4F534A)); fh.write(jb)
        fh.write(struct.pack('<II', len(binb), 0x004E4942)); fh.write(bytes(binb))
    return stats


def check(path):
    with open(path, 'rb') as fh:
        data = fh.read()
    clen = struct.unpack('<I', data[12:16])[0]
    js = json.loads(data[20:20 + clen])
    binb = data[20 + clen + 8:]
    ok = True; total = 0
    print('-- %s: %d bytes (%.1f kB) | materials %s | images %s' % (os.path.basename(path), len(data), len(data) / 1000.0, [m['name'] for m in js['materials']],
          [(i['name'], i['mimeType'], js['bufferViews'][i['bufferView']]['byteLength']) for i in js['images']]))
    for node in js['nodes']:
        T = np.array(node['translation']); Sc = np.array(node['scale'])
        tris = 0; verts = 0; mn = np.full(3, 1e9); mx = np.full(3, -1e9); soft = 0; corners = 0
        for pr in js['meshes'][node['mesh']]['primitives']:
            a = js['accessors'][pr['attributes']['POSITION']]; bv = js['bufferViews'][a['bufferView']]
            raw = np.frombuffer(binb, np.uint16, count=a['count'] * 4, offset=bv['byteOffset']).reshape(-1, 4)[:, :3]
            P = raw.astype(np.float64) / 65535.0 * Sc + T
            ai = js['accessors'][pr['indices']]; bi = js['bufferViews'][ai['bufferView']]
            I = np.frombuffer(binb, np.uint16, count=ai['count'], offset=bi['byteOffset']).reshape(-1, 3).astype(np.int64)
            tris += len(I); verts += len(P); mn = np.minimum(mn, P.min(axis=0)); mx = np.maximum(mx, P.max(axis=0))
            fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
            vn = np.zeros_like(P)
            for c in range(3):
                np.add.at(vn, I[:, c], fn)
            vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12); fu = fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
            for c in range(3):
                ang = np.degrees(np.arccos(np.clip((vn[I[:, c]] * fu).sum(axis=1), -1, 1))); soft += int((ang > 3).sum()); corners += len(ang)
        total += tris
        name = node['name']
        if name == 'base_corner':
            good = np.allclose(mn, [-0.45, PB, -0.45], atol=2e-3) and np.allclose(mx, [0.45, H, 0.45], atol=2e-3)
        else:
            good = (np.allclose(mn, [-3.0, PB, DB], atol=2e-3) and abs(mx[0] - 3.0) < 2e-3 and abs(mx[1] - H) < 2e-3 and 0.5 - 2e-3 <= mx[2] <= 2.2 + 2e-3)
        good = good and 600 <= tris <= 1600
        ok = ok and good
        print('   %-12s %4d tris %5d verts | X [%.3f, %.3f] Y [%.3f, %.3f] Z [%.3f, %.3f] | smoothed corners %.1f%% | %s' %
              (name, tris, verts, mn[0], mx[0], mn[1], mx[1], mn[2], mx[2], 100.0 * soft / max(corners, 1), 'OK' if good else 'CHECK'))
    names = [n['name'] for n in js['nodes']]
    ok = ok and names == NAMES and [m['name'] for m in js['materials']] == ['base_tint', 'base_body', 'base_glass'] and len(data) <= LIMIT and len(js['images']) == 2
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    res = sorted(set(tuple(i.size) for i in bpy.data.images if i.size[0] > 0))
    print('   total %d triangles | nodes %s | re-import: %d mesh objects, image sizes %s | extensions %s' %
          (total, names, len([o for o in bpy.data.objects if o.type == 'MESH']), res, js.get('extensionsRequired')))
    print('   contract:', 'OK' if ok and res == [(SIZE, SIZE)] else 'FAILED')
    return ok


def main():
    argv = sys.argv[1:]
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    b, node_of, offs = build()
    by = {}
    for f in b.F:
        nm = node_of.get(id(f))
        if nm:
            by[nm] = by.get(nm, 0) + len(f.pts) - 2
    print('triangles: ' + ', '.join('%s %d' % (k, by[k]) for k in NAMES) + ' | total %d' % sum(by.values()))
    b.pack_fixed(size=SIZE, pad=2, ppms=(112.0, 104.0, 96.0, 88.0, 80.0, 72.0, 64.0, 56.0, 48.0, 40.0), trims=(1.0,))
    os.makedirs(WORK, exist_ok=True)
    cpath = os.path.join(WORK, 'base_kit_basecolor.jpg'); npath = os.path.join(WORK, 'base_kit_normal.jpg')
    if '--nobake' in argv:
        for p in (cpath, npath):
            if not os.path.exists(p):
                open(p, 'wb').close()
        gp = os.path.join(WORK, 'base_kit_geom.glb')
        write_kit(gp, b, node_of, offs, cpath, npath)
        print('geometry only: %.1f kB' % ((os.path.getsize(gp) - os.path.getsize(cpath) - os.path.getsize(npath)) / 1000.0))
        return
    keys = sorted(set(f.mat for f in b.F))
    mats = make_mats(keys, b.ppm)
    ob = b.make_object('base_kit', keys, dup=False)
    b.make_object('base_kit_occluder', keys, dup=True)
    for k in keys:
        ob.data.materials.append(mats[k])
    fast = '--fast' in argv
    res = hk.bake_all(ob, SIZE, s_col=(6 if fast else 24), s_nrm=(6 if fast else 24), s_ao=(16 if fast else 96))
    hk.save_image(res['color'], os.path.join(WORK, 'base_kit_basecolor_preview.png'), fmt='PNG')
    os.makedirs(ASSETS, exist_ok=True)
    path = os.path.join(ASSETS, 'base_kit.glb')
    for qc, qn in ((92, 88), (90, 86), (86, 82), (82, 78), (78, 74), (72, 68), (64, 60)):
        hk.save_image(res['color'], cpath, quality=qc)
        hk.save_image(res['normal'], npath, noncolor=True, quality=qn)
        write_kit(path, b, node_of, offs, cpath, npath)
        if os.path.getsize(path) <= LIMIT - 2000:
            break
    print('jpeg quality %d/%d: base %.1f kB, normal %.1f kB -> %s %.1f kB (%.0fs)' %
          (qc, qn, os.path.getsize(cpath) / 1000.0, os.path.getsize(npath) / 1000.0, path, os.path.getsize(path) / 1000.0, time.time() - t0))
    check(path)
    if '--review' in argv:
        import subprocess
        subprocess.run([sys.executable, os.path.join(HERE, 'base_review.py')], check=False)


if __name__ == '__main__':
    main()
