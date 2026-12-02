#!/usr/bin/env python
"""Space Needle (Seattle) - parametric hard-surface model for the Emerald City game.

Run end to end:   /home/user/.bpy/bin/python needle.py [--no-ao] [--no-export]

Builds two objects, `needle` (everything static) and `elevator` (one cab at the
origin, back toward -X), bakes vertex AO into COLOR_0, exports assets/needle.glb
and re-imports it to validate.  Review renders: needle_review.py.

Blender units are metres, Z up, plaza at Z=0, tower axis X=Y=0.
Leg pairs at Blender azimuth -90, 30, 150 deg (one pair faces -Y, i.e. glTF +Z).
Elevator rails at Blender azimuth 90, 210, 330 deg.
"""
import json
import math
import os
import sys
import time

import numpy as np

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_GLB = os.path.normpath(os.path.join(HERE, '..', 'assets', 'needle.glb'))
FT = 0.3048
TAU = 2 * math.pi

# =============================================================================
# PROPORTION SHEET  (metres above plaza; radii from the tower axis)
# =============================================================================
H_TIP = 605 * FT            # 184.40  tip of the beacon / lightning rod
Z_OBS = 520 * FT            # 158.50  observation deck floor
Z_REST = 500 * FT           # 152.40  restaurant / "Loupe" floor
Z_SKY = 100 * FT            # 30.48   SkyLine level floor
Z_WAIST = 373 * FT          # 113.69  narrowest point of the hourglass
R_HALO = 138 * FT / 2       # 21.03   outer edge of the halo

# --- legs (three pairs = six members) ---------------------------------------
A_LEGS = [math.radians(a) for a in (-90.0, 30.0, 150.0)]
A_ELEV = [math.radians(a) for a in (90.0, 210.0, 330.0)]
LEG_RB = 15.9               # pair centreline radius at the plaza (102-104 ft base circle)
LEG_RW = 4.55               # pair centreline radius at the waist
LEG_RT = 10.9               # pair centreline radius where it meets the bowl of the top house
LEG_ZT = 150.1              # height where the leg centreline meets the bowl
LEG_P_LO = 2.45             # profile exponent below the waist (r ~ t^p)
LEG_P_HI = 3.0              # profile exponent above the waist
LEG_SPACING = [(0.0, 1.80), (Z_WAIST, 0.98), (LEG_ZT, 1.60)]   # half distance between the two members
LEG_L = 1.50                # side of the triangular leg tube at the base (three 36 in WF beams)
LEG_BF = 0.34               # flange width of those beams
LEG_TF = 0.07               # flange thickness as modelled
LEG_SCALE = [(0.0, 1.0), (Z_WAIST, 0.87), (LEG_ZT, 0.78)]      # gentle taper of the member section

# --- core ---------------------------------------------------------------------
# A triangular truss tower with truncated corners (irregular hexagon): long faces carry the elevators.
CORE_AE = 2.30              # apothem of the three long (elevator) faces
CORE_AL = 3.55              # apothem of the three short faces that look at the leg pairs
CORE_POST = 1.18            # half spacing of the hoistway posts on a long face
CORE_DZ = Z_SKY / 7.0       # 4.354 m bay height: level 7 = SkyLine, level 35 = restaurant floor
CORE_LEVELS = 35
RAIL_R = CORE_AE + 0.30     # radius of the elevator guide plane = cab back plane (cab origin)

# --- SkyLine level ------------------------------------------------------------
SKY_R = 10.6                # radius of the three lobes between the legs
SKY_NOTCH = 0.19            # fractional pull-in behind each leg pair
SKY_H = 3.9                 # floor to roof

# --- top house ----------------------------------------------------------------
WELL_R = 5.0                # open well around the core where the elevators enter
BOWL_Z0 = 146.7             # underside of the bowl at the well
BOWL_R1 = 11.6              # slope break: white cone inside, glazed soffit outside
BOWL_Z1 = 150.55
BOWL_Z2 = 151.75            # underside at the rim beam
REST_R0 = 14.5              # restaurant glazing radius at the floor (94.5 ft turntable)
REST_R1 = 15.1              # ... at the head (leans out)
REST_ZH = 155.85            # glazing head
HALO_RI = 19.6              # inner edge of the halo ring
DECK_R = 16.25              # observation deck glass line at the floor
DECK_GLASS_H = 3.35         # 11 ft panels
DECK_GLASS_W = 2.06         # 7 ft panels, 48 of them
DECK_LEAN = math.radians(14.0)
OBS_R = 12.4                # enclosed observation level glazing
OBS_ZH = 162.2
ROOF_RIM_R = 15.6
ROOF_RIM_Z = 162.6
ROOF_TOP_Z = 165.8
NEST_R = 5.2                # mechanical drum ("crow's nest")
NEST_Z1 = 168.7
NEST2_R = 3.0
NEST2_Z1 = 171.3
SPIRE_Z0 = 171.5
BEACON_Z = 183.75

N48 = 48
SEG = 144

MATS = ['needle_white', 'needle_core', 'needle_roof', 'needle_glass', 'needle_dark',
        'needle_gold', 'needle_concrete', 'needle_light']
W, CORE, ROOF, GLASS, DARK, GOLD, CONC, LIGHT = MATS

# name: (base colour, metallic, roughness, emission strength)
MAT_DEFS = {
    'needle_white':    ((0.86, 0.86, 0.84), 0.0, 0.42, 0.0),
    'needle_core':     ((0.70, 0.72, 0.72), 0.0, 0.55, 0.0),
    'needle_roof':     ((0.82, 0.81, 0.77), 0.0, 0.55, 0.0),
    'needle_glass':    ((0.045, 0.07, 0.085), 0.9, 0.07, 0.0),
    'needle_dark':     ((0.035, 0.04, 0.045), 0.3, 0.6, 0.0),
    'needle_gold':     ((0.80, 0.58, 0.16), 0.9, 0.3, 0.0),
    'needle_concrete': ((0.42, 0.41, 0.39), 0.0, 0.88, 0.0),
    'needle_light':    ((1.0, 0.92, 0.75), 0.0, 0.4, 6.0),
}


def rhat(a):
    return np.array([math.cos(a), math.sin(a), 0.0])


def that(a):
    return np.array([-math.sin(a), math.cos(a), 0.0])


ZH = np.array([0.0, 0.0, 1.0])


def ease(z, keys):
    """Smooth (C1) interpolation through (z, value) keys."""
    zs = np.array([k[0] for k in keys], float)
    vs = np.array([k[1] for k in keys], float)
    z = np.asarray(z, float)
    i = np.clip(np.searchsorted(zs, z) - 1, 0, len(zs) - 2)
    t = np.clip((z - zs[i]) / (zs[i + 1] - zs[i]), 0, 1)
    t = t * t * (3 - 2 * t)
    return vs[i] * (1 - t) + vs[i + 1] * t


def leg_r(z):
    """Radius of a leg pair centreline at height z (the hourglass)."""
    z = np.asarray(z, float)
    lo = LEG_RW + (LEG_RB - LEG_RW) * np.clip(1 - z / Z_WAIST, 0, 1) ** LEG_P_LO
    hi = LEG_RW + (LEG_RT - LEG_RW) * np.clip((z - Z_WAIST) / (LEG_ZT - Z_WAIST), 0, None) ** LEG_P_HI
    return np.where(z <= Z_WAIST, lo, hi)


# =============================================================================
# MESH BUILDER
# Every hard edge is built with split vertices and every face is marked smooth,
# so vertex normals are exactly what the exporter writes (no auto-smooth needed).
# =============================================================================
class MB:
    def __init__(self):
        self.V = []
        self.F = []
        self.M = []
        self.piece = []      # piece id per vertex (for AO repair)
        self.alpha = []      # opacity hint per vertex (COLOR_0 alpha): 1 = normal, <1 = clear glass
        self.cur_alpha = 1.0
        self.n = 0
        self.np = 0

    def add(self, V, F, mat):
        V = np.asarray(V, dtype=np.float64).reshape(-1, 3)
        b = self.n
        self.V.append(V)
        self.n += len(V)
        self.piece.append(np.full(len(V), self.np, dtype=np.int32))
        self.alpha.append(np.full(len(V), self.cur_alpha))
        self.np += 1
        mi = MATS.index(mat)
        for f in F:
            self.F.append(tuple(int(i) + b for i in f))
            self.M.append(mi)

    def add_convex(self, V, F, mat):
        """Add faces of a convex solid, fixing winding so normals point away from its centroid."""
        V = np.asarray(V, dtype=np.float64).reshape(-1, 3)
        c = V.mean(0)
        G = []
        for f in F:
            p = V[list(f)]
            n = np.cross(p[1] - p[0], p[2] - p[0])
            if np.dot(n, n) < 1e-18 and len(f) > 3:
                n = np.cross(p[2] - p[1], p[3] - p[1])
            G.append(tuple(f) if np.dot(n, p.mean(0) - c) >= 0 else tuple(f[::-1]))
        self.add(V, G, mat)

    def tri_count(self):
        return sum(len(f) - 2 for f in self.F)


def hexa(mb, c, mat, nseg=1, caps=(True, True)):
    """Flat shaded hexahedron: c[0:4] is one end loop, c[4:8] the matching other end."""
    c = np.asarray(c, float)
    V, F = [], []
    for k in range(4):
        a0, a1, b0, b1 = c[k], c[(k + 1) % 4], c[4 + k], c[4 + (k + 1) % 4]
        base = len(V)
        for i in range(nseg + 1):
            t = i / nseg
            V.append(a0 + (b0 - a0) * t)
            V.append(a1 + (b1 - a1) * t)
        for i in range(nseg):
            j = base + 2 * i
            F.append((j, j + 1, j + 3, j + 2))
    for e, on in ((0, caps[0]), (4, caps[1])):
        if on:
            base = len(V)
            V += [c[e], c[e + 1], c[e + 2], c[e + 3]]
            F.append((base, base + 1, base + 2, base + 3))
    mb.add_convex(V, F, mat)


def beam(mb, p0, p1, w, h, mat, up=(0, 0, 1), w1=None, h1=None, nseg=1, caps=(True, True)):
    """Rectangular member from p0 to p1; h is measured along `up`, w across it."""
    p0 = np.array(p0, float)
    p1 = np.array(p1, float)
    d = p1 - p0
    d /= np.linalg.norm(d)
    up = np.array(up, float)
    s = np.cross(d, up)
    if np.linalg.norm(s) < 1e-6:
        s = np.cross(d, (1.0, 0, 0))
    s /= np.linalg.norm(s)
    u = np.cross(s, d)
    w1 = w if w1 is None else w1
    h1 = h if h1 is None else h1

    def loop(p, w_, h_):
        return [p - s * w_ / 2 - u * h_ / 2, p + s * w_ / 2 - u * h_ / 2,
                p + s * w_ / 2 + u * h_ / 2, p - s * w_ / 2 + u * h_ / 2]
    hexa(mb, loop(p0, w, h) + loop(p1, w1, h1), mat, nseg, caps)


def box(mb, c, size, mat, a=0.0):
    """Box centred at c; size = (radial, tangential, z) in a frame rotated by azimuth a."""
    c = np.array(c, float)
    r, t = rhat(a), that(a)
    sx, sy, sz = size[0] / 2, size[1] / 2, size[2] / 2
    lo = [c - r * sx - t * sy - ZH * sz, c + r * sx - t * sy - ZH * sz,
          c + r * sx + t * sy - ZH * sz, c - r * sx + t * sy - ZH * sz]
    hi = [p + ZH * size[2] for p in lo]
    hexa(mb, lo + hi, mat)


def lathe(mb, prof, mat, seg=SEG, crease=35.0, a0=0.0, a1=None, rmod=None, flip=False,
          closed=False):
    """Revolve an (r, z) polyline about Z.

    With r to the right and z up, the surface normal points to the RIGHT of the
    direction of travel along the profile (so a solid is traced counter-clockwise).
    Corners sharper than `crease` degrees become hard edges.
    rmod(theta, r, z) -> r may modulate the radius (tri-lobed SkyLine, spiral pavilion).
    """
    P = [tuple(map(float, p)) for p in prof]
    n = len(P)
    if closed and P[0] == P[-1]:
        P = P[:-1]
        n -= 1

    def turn(i0, i1, i2):
        a = np.subtract(P[i1], P[i0])
        b = np.subtract(P[i2], P[i1])
        la, lb = np.linalg.norm(a), np.linalg.norm(b)
        if la < 1e-9 or lb < 1e-9:
            return 0.0
        return math.degrees(math.acos(max(-1, min(1, float(np.dot(a, b) / (la * lb))))))

    wrap = False
    if closed:
        cr = [turn((i - 1) % n, i, (i + 1) % n) > crease for i in range(n)]
        if any(cr):
            k = cr.index(True)
            P = P[k:] + P[:k] + [P[k]]
            cr = cr[k:] + cr[:k] + [True]
        else:
            wrap = True
    else:
        cr = [False] + [turn(i - 1, i, i + 1) > crease for i in range(1, n - 1)] + [False]
    runs = []
    if wrap:
        runs.append(list(range(n)))
    else:
        cur = [0]
        for i in range(1, len(P)):
            cur.append(i)
            if cr[i] and i < len(P) - 1:
                runs.append(cur)
                cur = [i]
        runs.append(cur)
    full = a1 is None
    na = seg if full else seg + 1
    span = TAU if full else (a1 - a0)
    ang = a0 + span * np.arange(na) / seg
    ca, sa = np.cos(ang), np.sin(ang)
    for run in runs:
        R = np.array([P[i][0] for i in run])[:, None]
        Z = np.array([P[i][1] for i in run])[:, None]
        rr = R * np.ones((1, na))
        zz = Z * np.ones((1, na))
        if rmod is not None:
            rr = rmod(ang[None, :], rr, zz)
        V = np.stack([rr * ca[None, :], rr * sa[None, :], zz], -1).reshape(-1, 3)
        F = []
        m = len(run)
        rows = m if wrap else m - 1
        for i in range(rows):
            i2 = (i + 1) % m
            for j in range(seg):
                j2 = (j + 1) % na
                q = (i * na + j, i * na + j2, i2 * na + j2, i2 * na + j)
                F.append(q[::-1] if flip else q)
        mb.add(V, F, mat)


def circle_prof(r, z, rad, n=8):
    """Closed CCW circle profile for a torus (pipe ring)."""
    return [(r + rad * math.cos(TAU * i / n), z + rad * math.sin(TAU * i / n)) for i in range(n)]


def ring_pipe(mb, r, z, rad, mat, seg=SEG, n=6, rmod=None):
    lathe(mb, circle_prof(r, z, rad, n), mat, seg=seg, crease=200, closed=True, rmod=rmod)


def tube(mb, pts, rad, mat, sides=8, caps=True):
    """Smooth round tube along a polyline (parallel-transport frames)."""
    pts = np.asarray(pts, float)
    n = len(pts)
    rad = np.ones(n) * rad
    T = np.gradient(pts, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    ref = np.array([0, 0, 1.0]) if abs(T[0][2]) < 0.9 else np.array([1.0, 0, 0])
    u = np.cross(T[0], ref)
    u /= np.linalg.norm(u)
    V, F = [], []
    for i in range(n):
        u = u - T[i] * np.dot(u, T[i])
        u /= np.linalg.norm(u)
        v = np.cross(T[i], u)
        for k in range(sides):
            a = TAU * k / sides
            V.append(pts[i] + rad[i] * (math.cos(a) * u + math.sin(a) * v))
    for i in range(n - 1):
        for k in range(sides):
            k2 = (k + 1) % sides
            F.append((i * sides + k, i * sides + k2, (i + 1) * sides + k2, (i + 1) * sides + k))
    mb.add(V, F, mat)
    if caps:
        mb.add([V[k] for k in range(sides)][::-1], [tuple(range(sides))], mat)
        mb.add([V[(n - 1) * sides + k] for k in range(sides)], [tuple(range(sides))], mat)


def fin(mb, a, rs, zb, zt, t, mat, t1=None, bottom=True, top=True, ends=(True, True), off=0.0):
    """Radial fin at azimuth a: stations rs with bottom/top heights, thickness t (t1 at outer end).
    `off` shifts the fin sideways (tangentially)."""
    r_, t_ = rhat(a), that(a)
    n = len(rs)
    t1 = t if t1 is None else t1
    th = [t + (t1 - t) * (rs[i] - rs[0]) / (rs[-1] - rs[0]) for i in range(n)]
    Lb = [r_ * rs[i] + t_ * (off - th[i] / 2) + ZH * zb[i] for i in range(n)]
    Lt = [r_ * rs[i] + t_ * (off - th[i] / 2) + ZH * zt[i] for i in range(n)]
    Rb = [r_ * rs[i] + t_ * (off + th[i] / 2) + ZH * zb[i] for i in range(n)]
    Rt = [r_ * rs[i] + t_ * (off + th[i] / 2) + ZH * zt[i] for i in range(n)]

    def strip(A, B, rev):
        V, F = [], []
        for i in range(n):
            V += [A[i], B[i]]
        for i in range(n - 1):
            q = (2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2)
            F.append(q[::-1] if rev else q)
        mb.add(V, F, mat)
    strip(Rb, Rt, False)       # +theta side
    strip(Lb, Lt, True)        # -theta side
    if top:
        strip(Lt, Rt, True)
    if bottom:
        strip(Lb, Rb, False)
    if ends[0]:
        mb.add([Lb[0], Lt[0], Rt[0], Rb[0]], [(0, 1, 2, 3)], mat)
    if ends[1]:
        mb.add([Lb[-1], Rb[-1], Rt[-1], Lt[-1]], [(0, 1, 2, 3)], mat)


def railing(mb, r, z, h, nposts, mat=DARK, seg=96, a_off=0.0):
    ring_pipe(mb, r, z + h, 0.032, mat, seg=seg)
    ring_pipe(mb, r, z + h * 0.5, 0.02, mat, seg=seg)
    for i in range(nposts):
        a = a_off + TAU * i / nposts
        p = rhat(a) * r
        beam(mb, p + ZH * z, p + ZH * (z + h), 0.045, 0.045, mat, up=rhat(a))


# =============================================================================
# PARTS
# =============================================================================
def leg_stations():
    z = [0.75]
    while z[-1] < LEG_ZT + 1.3:
        zz = z[-1]
        step = 1.6 if zz < 80 else (1.2 if zz < 122 else 0.75)
        z.append(zz + step)
    return np.array(z)


def leg_frames(a, side, zs):
    """Centreline points and section frames of one member (side = -1 / +1)."""
    r_, t_ = rhat(a), that(a)
    s = ease(zs, LEG_SPACING)
    C = leg_r(zs)[:, None] * r_[None, :] + (side * s)[:, None] * t_[None, :] + zs[:, None] * ZH[None, :]
    T = np.gradient(C, zs, axis=0)
    T /= np.linalg.norm(T, axis=1)[:, None]
    U = t_[None, :] - (T @ t_)[:, None] * T
    U /= np.linalg.norm(U, axis=1)[:, None]
    Vd = np.cross(U, T)          # outward (radial-ish) depth axis
    return C, T, U, Vd


def leg_section(k):
    """Outline (u, v) of one leg member, scale k (array): a three-sided tube made of three 36 in
    wide-flange beams welded flange tip to flange tip.  Flat face outward (+v), apex toward the core.
    Each web face is flanked by the protruding flange lips; each corner is a shallow V groove."""
    k = np.asarray(k, float)
    L, bf, tf = LEG_L * k, LEG_BF * k, LEG_TF * k
    h = L * math.sqrt(3) / 2
    P = [(-L / 2, h / 3), (0 * L, -2 * h / 3), (L / 2, h / 3)]          # CCW: outer-left, apex, outer-right
    x = bf * math.sqrt(3) / 2
    out = []
    for i in range(3):
        p0, p1 = P[i], P[(i + 1) % 3]
        ex, ey = (p1[0] - p0[0]) / L, (p1[1] - p0[1]) / L
        nx, ny = ey, -ex                                                 # outward normal of a CCW polygon
        cx, cy = -p0[0], -p0[1]                                          # toward the centroid (origin)
        cl = np.sqrt(cx * cx + cy * cy)
        g = (x - tf / 2) / (math.sqrt(3) / 2)
        out.append((p0[0] + cx / cl * g, p0[1] + cy / cl * g))                                  # groove bottom
        out.append((p0[0] + ex * (x - tf / 2) + nx * bf / 2, p0[1] + ey * (x - tf / 2) + ny * bf / 2))
        out.append((p0[0] + ex * (x + tf / 2) + nx * bf / 2, p0[1] + ey * (x + tf / 2) + ny * bf / 2))
        out.append((p0[0] + ex * (x + tf / 2), p0[1] + ey * (x + tf / 2)))
        out.append((p1[0] - ex * (x + tf / 2), p1[1] - ey * (x + tf / 2)))
        out.append((p1[0] - ex * (x + tf / 2) + nx * bf / 2, p1[1] - ey * (x + tf / 2) + ny * bf / 2))
        out.append((p1[0] - ex * (x - tf / 2) + nx * bf / 2, p1[1] - ey * (x - tf / 2) + ny * bf / 2))
    return out


def build_legs(mb):
    zs = leg_stations()
    kk = ease(zs, LEG_SCALE)
    one = np.ones(len(zs))
    for a in A_LEGS:
        for side in (-1, 1):
            C, T, U, Vd = leg_frames(a, side, zs)
            poly = leg_section(kk)
            m = len(poly)
            for j in range(m):
                u0, v0 = poly[j]
                u1, v1 = poly[(j + 1) % m]
                P0 = C + U * (u0 * one)[:, None] + Vd * (v0 * one)[:, None]
                P1 = C + U * (u1 * one)[:, None] + Vd * (v1 * one)[:, None]
                Vv = np.empty((2 * len(zs), 3))
                Vv[0::2] = P0
                Vv[1::2] = P1
                F = [(2 * i, 2 * i + 1, 2 * i + 3, 2 * i + 2) for i in range(len(zs) - 1)]
                du, dv = float(np.mean(u1 - u0)), float(np.mean(v1 - v0))
                n2 = dv * U[1] - du * Vd[1]            # 2D outward normal of this polygon edge, in 3D
                p = Vv[[0, 1, 3]]
                if np.dot(np.cross(p[1] - p[0], p[2] - p[0]), n2) < 0:
                    F = [f[::-1] for f in F]
                mb.add(Vv, F, W)
        # bolted field-splice plates on the outer web every third core bay
        zsp = np.arange(2, CORE_LEVELS, 3) * CORE_DZ + 1.3
        zsp = zsp[zsp < LEG_ZT - 4.0]
        for side in (-1, 1):
            C, T, U, Vd = leg_frames(a, side, zsp)
            ksp = ease(zsp, LEG_SCALE)
            for i in range(len(zsp)):
                L = LEG_L * ksp[i]
                h = L * math.sqrt(3) / 2
                c0 = C[i] + Vd[i] * (h / 3 + 0.015)
                hw, hl = L / 2 - LEG_BF * ksp[i] * 0.866 - 0.12, 0.6
                lo = [c0 - U[i] * hw - T[i] * hl - Vd[i] * 0.03, c0 + U[i] * hw - T[i] * hl - Vd[i] * 0.03,
                      c0 + U[i] * hw + T[i] * hl - Vd[i] * 0.03, c0 - U[i] * hw + T[i] * hl - Vd[i] * 0.03]
                hexa(mb, lo + [q + Vd[i] * 0.05 for q in lo], W)
        # horizontal struts tying the two members of a pair, one per core bay (the "ladder")
        zd = np.arange(2, CORE_LEVELS) * CORE_DZ
        zd = zd[zd < LEG_ZT - 1.5]
        C, T, U, Vd = leg_frames(a, 0, zd)
        s = ease(zd, LEG_SPACING)
        kd = ease(zd, LEG_SCALE)
        for i in range(len(zd)):
            hw = s[i]                                   # member centre to member centre
            dep = 0.36 * kd[i]
            th = 0.11 * kd[i]
            c0 = C[i] + Vd[i] * 0.02
            lo = [c0 - U[i] * hw - Vd[i] * dep - T[i] * th, c0 + U[i] * hw - Vd[i] * dep - T[i] * th,
                  c0 + U[i] * hw + Vd[i] * dep - T[i] * th, c0 - U[i] * hw + Vd[i] * dep - T[i] * th]
            hexa(mb, lo + [p + T[i] * 2 * th for p in lo], W)


def core_vertices():
    """The core is a triangle with truncated corners (an irregular hexagon): three long faces carry the
    elevators, three short faces look at the leg pairs.  Returns the 6 corners (CCW) and face normals."""
    faces = []
    for k in range(6):
        az = math.radians(30.0 + 60.0 * k)              # 30 leg, 90 elev, 150 leg, 210 elev, 270 leg, 330 elev
        faces.append((az, CORE_AL if k % 2 == 0 else CORE_AE))
    V = []
    for k in range(6):
        (a1, d1), (a2, d2) = faces[k], faces[(k + 1) % 6]
        A = np.array([[math.cos(a1), math.sin(a1)], [math.cos(a2), math.sin(a2)]])
        x, y = np.linalg.solve(A, np.array([d1, d2]))
        V.append(np.array([x, y, 0.0]))
    return V, faces


def build_core(mb):
    ztop = CORE_LEVELS * CORE_DZ + 0.2
    V, faces = core_vertices()
    col = 0.4
    for k in range(6):
        p = V[k]
        beam(mb, p, p + ZH * ztop, col, col, CORE, up=p / np.linalg.norm(p), nseg=CORE_LEVELS)
    for k in range(6):
        p0, p1 = V[(k - 1) % 6], V[k]                   # face k runs from vertex k-1 to vertex k
        az = faces[k][0]
        n_ = rhat(az)
        long_face = k % 2 == 1
        e = (p1 - p0)
        Lf = np.linalg.norm(e)
        e = e / Lf
        if long_face:
            # two intermediate posts split the face into braced side panels and the open hoistway
            q0, q1 = p0 + e * (Lf / 2 - CORE_POST), p0 + e * (Lf / 2 + CORE_POST)
            for q in (q0, q1):
                beam(mb, q, q + ZH * ztop, 0.24, 0.24, CORE, up=n_, nseg=CORE_LEVELS)
        for lv in range(0, CORE_LEVELS + 1):
            z = lv * CORE_DZ
            if lv > 0:
                beam(mb, p0 + ZH * z, p1 + ZH * z, 0.24, 0.32, CORE, nseg=3 if long_face else 1)
            if lv == CORE_LEVELS:
                continue
            zb, zt = z + 0.12, z + CORE_DZ - 0.12
            if long_face:
                for (s0, s1) in ((p0, q0), (q1, p1)):   # X bracing in the two side panels
                    beam(mb, s0 + ZH * zb, s1 + ZH * zt, 0.14, 0.14, CORE, up=n_, nseg=2)
                    beam(mb, s1 + ZH * zb, s0 + ZH * zt, 0.14, 0.14, CORE, up=n_, nseg=2)
                # mid-bay strut behind the hoistway
                beam(mb, q0 + ZH * (z + CORE_DZ / 2), q1 + ZH * (z + CORE_DZ / 2), 0.14, 0.18, CORE)
            else:
                s0, s1 = (p0, p1) if lv % 2 == 0 else (p1, p0)
                beam(mb, s0 + ZH * zb, s1 + ZH * zt, 0.13, 0.13, CORE, up=n_, nseg=2)
    # the two stairways (848 steps): switchback flights and landings in every bay
    for lv in range(CORE_LEVELS):
        z = lv * CORE_DZ
        hz = CORE_DZ / 2
        for (yy, sgn) in ((-0.95, 1), (0.6, -1)):
            x0, x1 = -1.25 * sgn, 1.25 * sgn
            beam(mb, (x0, yy - 0.3, z + 0.14), (x1, yy - 0.3, z + hz), 0.55, 0.12, CORE)
            beam(mb, (x1, yy + 0.3, z + hz), (x0, yy + 0.3, z + 2 * hz), 0.55, 0.12, CORE)
            box(mb, (x1 + 0.3 * sgn, yy, z + hz - 0.06), (0.6, 1.2, 0.1), CORE)
            box(mb, (x0 - 0.3 * sgn, yy, z + 2 * hz - 0.06), (0.6, 1.2, 0.1), CORE)
    # utility risers
    for (x, y, r) in ((0.0, 1.55, 0.17), (0.5, 1.6, 0.1), (-0.5, 1.6, 0.1), (0.0, -1.9, 0.12)):
        tube(mb, [(x, y, zz) for zz in np.linspace(0.0, ztop, 18)], r, CORE, sides=8, caps=False)


def build_rails(mb):
    """Elevator guide rails, brackets and cable troughs on the three long faces of the core."""
    ztop = CORE_LEVELS * CORE_DZ
    for a in A_ELEV:
        r_, t_ = rhat(a), that(a)
        for s in (-0.82, 0.82):
            p = r_ * (CORE_AE + 0.2) + t_ * s
            beam(mb, p, p + ZH * ztop, 0.12, 0.2, CORE, up=r_, nseg=CORE_LEVELS)
        p = r_ * (CORE_AE + 0.02)
        beam(mb, p, p + ZH * ztop, 0.3, 0.05, DARK, up=r_, nseg=CORE_LEVELS)
        for lv in range(1, 2 * CORE_LEVELS + 1):        # rail brackets twice per bay
            z = lv * CORE_DZ / 2
            for s in (-0.82, 0.82):
                box(mb, r_ * (CORE_AE + 0.06) + t_ * s + ZH * z, (0.2, 0.34, 0.1), CORE, a)


def build_ties(mb):
    """Horizontal struts tying each leg member back to the nearest corner of the core."""
    V, faces = core_vertices()
    for lv in (10, 13, 16, 19, 21, 23, 25, 26, 27, 29, 31):
        z = lv * CORE_DZ
        zz = np.array([z - 0.5, z, z + 0.5])
        for a in A_LEGS:
            k = [i for i in range(6) if abs(((faces[i][0] - a + math.pi) % TAU) - math.pi) < 1e-6][0]
            cv = {-1: V[(k - 1) % 6], 1: V[k]}
            for side in (-1, 1):
                C, T, U, Vd = leg_frames(a, side, zz)
                kk = float(ease(z, LEG_SCALE))
                h = LEG_L * kk * math.sqrt(3) / 2
                p1 = C[1] - Vd[1] * (2 * h / 3 - 0.25)      # just inside the apex
                p1 = np.array([p1[0], p1[1], z])
                beam(mb, cv[side] + ZH * z, p1, 0.2, 0.3, W, nseg=3)


def sky_k(theta):
    k = np.ones_like(theta, dtype=float)
    for a in A_LEGS:
        d = np.abs((theta - a + np.pi) % TAU - np.pi)
        t = np.clip((d - math.radians(15.5)) / math.radians(15), 0, 1)
        t = t * t * (3 - 2 * t)
        k = np.minimum(k, 1 - SKY_NOTCH * (1 - t))
    return k


def build_skyline(mb):
    z0 = Z_SKY
    z1 = Z_SKY + SKY_H

    def rmod(th, r, z):
        return np.where(r > 6.0, r * sky_k(th), r)
    R = SKY_R
    # soffit (underside), slightly dished toward the core
    lathe(mb, [(WELL_R - 0.1, z0 - 1.25), (R - 0.7, z0 - 0.45), (R, z0 - 0.4)], W, rmod=rmod, crease=60)
    # floor edge fascia
    lathe(mb, [(R, z0 - 0.4), (R + 0.06, z0 - 0.4), (R + 0.06, z0 + 0.12), (R - 0.14, z0 + 0.12)], W, rmod=rmod)
    # glazing
    lathe(mb, [(R - 0.14, z0 + 0.12), (R - 0.14, z1 - 0.75)], GLASS, rmod=rmod)
    # roof fascia + roof
    lathe(mb, [(R - 0.14, z1 - 0.75), (R + 0.1, z1 - 0.75), (R + 0.1, z1 - 0.05), (R - 0.05, z1 + 0.05),
               (R - 0.5, z1 + 0.05)], W, rmod=rmod)
    lathe(mb, [(R - 0.5, z1 + 0.05), (R - 0.5, z1 - 0.1), (WELL_R - 0.1, z1 - 0.1)], ROOF, rmod=rmod, crease=60)
    # elevator / core well (faces inward)
    lathe(mb, [(WELL_R - 0.1, z1 - 0.1), (WELL_R - 0.1, z0 - 1.25)], DARK)
    # interior backing so the glazing reads dark
    lathe(mb, [(WELL_R + 0.3, z0 + 0.1), (WELL_R + 0.3, z1 - 0.7)], DARK)
    lathe(mb, [(R - 0.2, z0 + 0.1), (WELL_R + 0.3, z0 + 0.1)], DARK, rmod=rmod)
    # mullions (every 5 deg) and a mid transom
    for i in range(72):
        a = TAU * (i + 0.5) / 72
        r = (R - 0.14) * float(sky_k(np.array([a]))[0]) + 0.03
        p = rhat(a) * r
        w = 0.09 if i % 3 else 0.14
        beam(mb, p + ZH * (z0 + 0.12), p + ZH * (z1 - 0.75), w, 0.14, W, up=rhat(a))
    # shallow radial ribs under the soffit (a small sunburst) and six brackets back to the core columns
    for i in range(36):
        a = TAU * (i + 0.5) / 36
        k = float(sky_k(np.array([a]))[0])
        r0, r1 = WELL_R - 0.1, (R - 0.75) * k
        zso = lambda r: z0 - 1.25 + (r - r0) * (0.8 / ((R - 0.7) * k - r0))
        fin(mb, a, [r0, r1], [zso(r0) - 0.34, zso(r1) - 0.14], [zso(r0) + 0.02, zso(r1) + 0.02], 0.14, W, t1=0.1,
            top=False)
    for p in core_vertices()[0]:
        a = math.atan2(p[1], p[0])
        rv = float(np.linalg.norm(p))
        fin(mb, a, [rv - 0.1, WELL_R + 0.5], [z0 - 2.6, z0 - 1.55], [z0 - 1.25, z0 - 1.12], 0.22, W)
    # small roof-edge downlights
    for i in range(36):
        a = TAU * (i + 0.5) / 36
        k = float(sky_k(np.array([a]))[0])
        box(mb, rhat(a) * ((R + 0.0) * k) + ZH * (z1 - 0.78), (0.1, 0.22, 0.05), LIGHT, a)


def bowl_z(r):
    """Underside of the top house: a two-slope bowl (white sunburst cone, then glazed soffit)."""
    r = np.asarray(r, float)
    a = BOWL_Z0 + (r - WELL_R) * (BOWL_Z1 - BOWL_Z0) / (BOWL_R1 - WELL_R)
    b = BOWL_Z1 + (r - BOWL_R1) * (BOWL_Z2 - BOWL_Z1) / (REST_R0 - 0.15 - BOWL_R1)
    return np.where(r <= BOWL_R1, a, b)


def build_tophouse(mb):
    r_rim = REST_R0 - 0.15      # 14.35 inner face of the rim beam
    bz = lambda r: float(bowl_z(r))
    # ---- underside: the bowl ---------------------------------------------------
    lathe(mb, [(1.2, Z_REST - 0.1), (WELL_R, Z_REST - 0.1)], DARK)                 # well ceiling
    lathe(mb, [(WELL_R, Z_REST - 0.1), (WELL_R, BOWL_Z0 + 0.05)], DARK)                      # well wall
    lathe(mb, [(WELL_R, BOWL_Z0 + 0.05), (WELL_R + 0.05, BOWL_Z0 - 0.22), (WELL_R + 0.3, BOWL_Z0 - 0.2),
               (WELL_R + 0.42, bz(WELL_R + 0.42))], W)                                       # lip ring at the well
    lathe(mb, [(WELL_R + 0.42, bz(WELL_R + 0.42)), (BOWL_R1 - 0.2, bz(BOWL_R1 - 0.2))], W)   # white sunburst cone
    lathe(mb, [(BOWL_R1 - 0.2, bz(BOWL_R1 - 0.2)), (BOWL_R1 - 0.2, bz(BOWL_R1) - 0.42), (BOWL_R1 + 0.16, bz(BOWL_R1) - 0.4),
               (BOWL_R1 + 0.16, bz(BOWL_R1 + 0.16))], W)                                     # ring beam at the break
    lathe(mb, [(BOWL_R1 + 0.16, bz(BOWL_R1 + 0.16)), (r_rim, BOWL_Z2)], GLASS)               # glazed soffit
    lathe(mb, [(r_rim, BOWL_Z2), (r_rim, BOWL_Z2 - 0.3), (REST_R0 + 0.12, BOWL_Z2 - 0.24), (REST_R0 + 0.12, Z_REST + 0.05),
               (REST_R0, Z_REST + 0.05)], W)                                                 # rim beam
    # sunburst ribs: 48 tapered fins from the well to the rim, alternate ones slimmer
    for i in range(N48):
        a = TAU * i / N48
        major = i % 2 == 0
        t = 0.2 if major else 0.13
        rs = [WELL_R + 0.3, BOWL_R1 - 0.2]
        dep = (0.62, 0.42) if major else (0.42, 0.3)
        fin(mb, a, rs, [bz(r) - d for r, d in zip(rs, dep)], [bz(r) + 0.03 for r in rs], t, W, t1=t * 0.8, top=False,
            ends=(True, False))
        rs = [BOWL_R1 + 0.16, r_rim + 0.02]
        dep = (0.36, 0.26) if major else (0.26, 0.18)
        fin(mb, a, rs, [bz(r) - d for r, d in zip(rs, dep)], [bz(r) + 0.03 for r in rs], t * 0.8, W, t1=t * 0.6,
            top=False, ends=(False, False))
    # ---- halo: struts + brim ring ------------------------------------------------
    hz_i, hz_o = 152.30, 151.85          # brim centreline heights at inner and outer edge
    for i in range(N48):
        a = TAU * i / N48
        major = i % 2 == 0
        d0, d1 = (0.46, 0.2) if major else (0.3, 0.14)
        fin(mb, a, [REST_R0 + 0.1, HALO_RI + 0.06], [152.32 - d0, hz_i + 0.08 - d1], [152.32, hz_i + 0.08],
            0.12 if major else 0.08, W, t1=0.08 if major else 0.06, ends=(False, False))
    halo = [(HALO_RI, hz_i - 0.2), (HALO_RI + 0.5, hz_i - 0.27), (R_HALO - 0.1, hz_o - 0.03), (R_HALO, hz_o),
            (R_HALO - 0.1, hz_o + 0.04), (HALO_RI + 0.12, hz_i + 0.2), (HALO_RI, hz_i + 0.14)]
    lathe(mb, halo, W, closed=True, crease=25)
    # rim lights on the brim (small fixtures; the game adds the glow)
    for i in range(N48):
        a = TAU * (i + 0.5) / N48
        box(mb, rhat(a) * (R_HALO - 0.5) + ZH * (hz_o + 0.275), (0.12, 0.16, 0.07), LIGHT, a)
    # ---- restaurant level ----------------------------------------------------
    lathe(mb, [(REST_R0, Z_REST + 0.05), (REST_R1, REST_ZH)], GLASS)
    for i in range(2 * N48):
        a = TAU * i / (2 * N48)
        major = i % 2 == 0
        p0 = rhat(a) * (REST_R0 + 0.02) + ZH * (Z_REST + 0.05)
        p1 = rhat(a) * (REST_R1 + 0.02) + ZH * REST_ZH
        beam(mb, p0, p1, 0.075 if major else 0.04, 0.12 if major else 0.06, W if major else DARK, up=rhat(a),
             caps=(False, False))
    # fascia between restaurant head and deck edge, with a dark louvre band
    f0 = (REST_R1 + 0.14, REST_ZH + 0.18)
    f1 = (15.62, 156.85)
    f2 = (15.92, 157.45)
    f3 = (DECK_R + 0.12, 158.25)
    lathe(mb, [(REST_R1, REST_ZH), (REST_R1 + 0.14, REST_ZH - 0.04), f0, f1, (f1[0] - 0.1, f1[1])], W)
    lathe(mb, [(f1[0] - 0.1, f1[1]), (f2[0] - 0.1, f2[1])], DARK)
    lathe(mb, [(f2[0] - 0.1, f2[1]), f2, f3, (DECK_R + 0.2, 158.33), (DECK_R + 0.2, Z_OBS + 0.06),
               (DECK_R - 0.15, Z_OBS + 0.06)], W)
    for i in range(N48 * 2):                      # louvre blades
        a = TAU * (i + 0.5) / (2 * N48)
        beam(mb, rhat(a) * (f1[0] - 0.03) + ZH * f1[1], rhat(a) * (f2[0] - 0.03) + ZH * f2[1], 0.07, 0.1, W,
             up=rhat(a), caps=(False, False))
    # interior backing (dark): floor, core wall, ceiling
    lathe(mb, [(REST_R0, Z_REST + 0.04), (WELL_R, Z_REST + 0.04)], DARK)
    lathe(mb, [(WELL_R + 2.0, Z_REST), (WELL_R + 2.0, REST_ZH)], DARK)
    lathe(mb, [(WELL_R + 2.0, REST_ZH - 0.02), (REST_R1, REST_ZH - 0.02)], DARK)
    # ---- observation deck (open air) ---------------------------------------
    lathe(mb, [(DECK_R - 0.15, Z_OBS + 0.06), (DECK_R - 0.15, Z_OBS), (OBS_R, Z_OBS)], ROOF)
    for i in range(N48):
        a = TAU * (i + 0.5) / N48
        r_, t_ = rhat(a), that(a)
        L = math.cos(DECK_LEAN) * ZH + math.sin(DECK_LEAN) * r_
        Nn = math.cos(DECK_LEAN) * r_ - math.sin(DECK_LEAN) * ZH
        b = r_ * DECK_R + ZH * (Z_OBS + 0.1)
        hw = DECK_GLASS_W / 2
        th = 0.045
        lo = [b - t_ * hw - Nn * th / 2, b + t_ * hw - Nn * th / 2, b + t_ * hw + Nn * th / 2, b - t_ * hw + Nn * th / 2]
        hi = [p + L * DECK_GLASS_H for p in lo]
        mb.cur_alpha = 0.3
        hexa(mb, lo + hi, GLASS)
        mb.cur_alpha = 1.0
        # slim stainless base shoe under each panel
        beam(mb, b - t_ * (hw - 0.02) + ZH * -0.02, b + t_ * (hw - 0.02) + ZH * -0.02, 0.1, 0.16, CORE, up=ZH)
        # glass bench ("Skyriser") on every other panel
        mb.cur_alpha = 0.3
        if i % 2 == 0:
            sb = b - r_ * 0.33 + ZH * 0.42
            beam(mb, sb - t_ * 0.85, sb + t_ * 0.85, 0.5, 0.05, GLASS, up=ZH + 0.12 * r_)
            for s in (-0.8, 0.8):
                beam(mb, b + t_ * s - r_ * 0.5 + ZH * -0.04, b + t_ * s - r_ * 0.5 + ZH * 0.4, 0.04, 0.3, GLASS,
                     up=r_)
        mb.cur_alpha = 1.0
    # ---- enclosed observation level -------------------------------------------
    lathe(mb, [(OBS_R, Z_OBS), (OBS_R, Z_OBS + 0.12)], W)
    lathe(mb, [(OBS_R, Z_OBS + 0.12), (OBS_R, OBS_ZH)], GLASS)
    for i in range(2 * N48):
        a = TAU * i / (2 * N48)
        major = i % 2 == 0
        p = rhat(a) * (OBS_R + 0.03)
        beam(mb, p + ZH * (Z_OBS + 0.12), p + ZH * OBS_ZH, 0.1 if major else 0.05, 0.14 if major else 0.08, W,
             up=rhat(a), caps=(False, False))
    lathe(mb, [(WELL_R + 1.0, Z_OBS), (WELL_R + 1.0, OBS_ZH)], DARK)
    lathe(mb, [(OBS_R, Z_OBS + 0.02), (WELL_R + 1.0, Z_OBS + 0.02)], DARK)
    # ---- roof saucer -----------------------------------------------------------
    def roof_z(r):
        u = (r - NEST_R) / (ROOF_RIM_R - 0.15 - NEST_R)
        return ROOF_RIM_Z + 0.08 + (ROOF_TOP_Z - ROOF_RIM_Z - 0.08) * (1 - np.clip(u, 0, 1) ** 1.35)
    soff = [(OBS_R - 0.3, OBS_ZH + 0.02), (OBS_R + 0.6, OBS_ZH), (ROOF_RIM_R - 0.15, ROOF_RIM_Z - 0.08)]
    lathe(mb, soff, W, crease=60)
    lathe(mb, [(ROOF_RIM_R - 0.15, ROOF_RIM_Z - 0.08), (ROOF_RIM_R, ROOF_RIM_Z), (ROOF_RIM_R - 0.15, ROOF_RIM_Z + 0.08)],
          W, crease=20)
    rr = np.linspace(ROOF_RIM_R - 0.15, NEST_R - 0.1, 15)
    lathe(mb, [(float(r), float(roof_z(r))) for r in rr], ROOF, crease=60)
    for i in range(N48):                          # the sunburst fins on the roof
        a = TAU * i / N48
        rs = list(np.linspace(NEST_R, ROOF_RIM_R - 0.35, 7))
        hh = [0.34 - 0.24 * k / 6 for k in range(7)]
        fin(mb, a, rs, [float(roof_z(r)) - 0.03 for r in rs], [float(roof_z(r)) + h for r, h in zip(rs, hh)],
            0.14, W, t1=0.08, bottom=False)
    for rr_ in (NEST_R + 0.55, 10.2, ROOF_RIM_R - 0.55):      # standing seams / gutter rings
        ring_pipe(mb, rr_, float(roof_z(rr_)) + 0.03, 0.05, W, n=6)
    # roof-rim downlights over the deck
    for i in range(24):
        a = TAU * (i + 0.5) / 24
        box(mb, rhat(a) * (ROOF_RIM_R - 1.1) + ZH * (ROOF_RIM_Z - 0.16), (0.22, 0.22, 0.06), LIGHT, a)
    # ---- crow's nest -----------------------------------------------------------
    z0 = ROOF_TOP_Z - 0.25
    lathe(mb, [(NEST_R, z0), (NEST_R, z0 + 0.7)], W)
    lathe(mb, [(NEST_R, z0 + 0.7), (NEST_R - 0.12, z0 + 0.7), (NEST_R - 0.12, NEST_Z1 - 0.5), (NEST_R, NEST_Z1 - 0.5)],
          DARK)
    lathe(mb, [(NEST_R, NEST_Z1 - 0.5), (NEST_R, NEST_Z1), (NEST_R + 0.45, NEST_Z1), (NEST_R + 0.45, NEST_Z1 + 0.2),
               (NEST2_R, NEST_Z1 + 0.2)], W)
    for i in range(N48):
        a = TAU * (i + 0.5) / N48
        p = rhat(a) * (NEST_R - 0.03)
        beam(mb, p + ZH * (z0 + 0.7), p + ZH * (NEST_Z1 - 0.5), 0.12, 0.16, W, up=rhat(a), caps=(False, False))
    railing(mb, NEST_R + 0.35, NEST_Z1 + 0.2, 1.1, 36)
    z2 = NEST_Z1 + 0.2
    lathe(mb, [(NEST2_R, z2), (NEST2_R, z2 + 0.45)], W)
    lathe(mb, [(NEST2_R, z2 + 0.45), (NEST2_R - 0.1, z2 + 0.45), (NEST2_R - 0.1, NEST2_Z1 - 0.4), (NEST2_R, NEST2_Z1 - 0.4)],
          DARK)
    lathe(mb, [(NEST2_R, NEST2_Z1 - 0.4), (NEST2_R, NEST2_Z1), (NEST2_R + 0.7, NEST2_Z1), (NEST2_R + 0.7, SPIRE_Z0),
               (1.3, SPIRE_Z0)], W)
    for i in range(24):
        a = TAU * (i + 0.5) / 24
        p = rhat(a) * (NEST2_R - 0.03)
        beam(mb, p + ZH * (z2 + 0.45), p + ZH * (NEST2_Z1 - 0.4), 0.1, 0.13, W, up=rhat(a), caps=(False, False))
    railing(mb, NEST2_R + 0.58, SPIRE_Z0, 1.1, 24)
    for i in range(8):                             # ring of marker lights on the upper platform
        a = TAU * (i + 0.5) / 8
        box(mb, rhat(a) * (NEST2_R + 0.5) + ZH * (SPIRE_Z0 + 0.08), (0.14, 0.14, 0.14), LIGHT, a)
    # ---- spire -----------------------------------------------------------------
    sp = [(1.3, SPIRE_Z0), (1.18, SPIRE_Z0 + 0.5), (0.46, 177.6), (0.46, 177.75), (0.62, 177.75), (0.62, 177.9),
          (0.42, 177.9), (0.3, 180.6), (0.38, 180.6), (0.38, 180.72), (0.27, 180.72), (0.13, BEACON_Z - 0.3),
          (0.24, BEACON_Z - 0.3), (0.24, BEACON_Z)]
    lathe(mb, sp, W, seg=32)
    railing(mb, 0.6, 177.9, 0.9, 8, seg=24)
    # 6 slim guy fins at the spire foot
    for i in range(6):
        a = TAU * i / 6
        fin(mb, a, [1.15, 2.4], [SPIRE_Z0 - 0.02, SPIRE_Z0 - 0.02], [SPIRE_Z0 + 1.7, SPIRE_Z0 + 0.05], 0.06, W)
    for zz in (173.2, 174.9, 176.4):               # plate seams on the spire cone
        rr_ = 1.18 + (zz - (SPIRE_Z0 + 0.5)) * (0.46 - 1.18) / (177.6 - SPIRE_Z0 - 0.5)
        ring_pipe(mb, rr_ + 0.005, zz, 0.028, W, seg=32, n=6)
    # access ladder up the spire cone (az 60 deg)
    al = math.radians(60.0)
    rl, tl = rhat(al), that(al)
    lad = lambda zz: (1.18 + (zz - (SPIRE_Z0 + 0.5)) * (0.46 - 1.18) / (177.6 - SPIRE_Z0 - 0.5)) + 0.1
    za, zb_ = SPIRE_Z0 + 0.5, 177.7
    for sgn in (-1, 1):
        tube(mb, [rl * lad(za) + tl * sgn * 0.2 + ZH * za, rl * lad(zb_) + tl * sgn * 0.2 + ZH * zb_], 0.02, DARK,
             sides=5)
    for zz in np.arange(za + 0.3, zb_, 0.32):
        beam(mb, rl * lad(zz) - tl * 0.2 + ZH * zz, rl * lad(zz) + tl * 0.2 + ZH * zz, 0.025, 0.025, DARK)
    for i in range(6):                             # whip antennas / lightning rods on the upper platform
        a = TAU * (i + 0.25) / 6
        p = rhat(a) * (NEST2_R + 0.45)
        tube(mb, [p + ZH * SPIRE_Z0, p + ZH * (SPIRE_Z0 + 2.6 + 0.5 * (i % 2))], 0.022, DARK, sides=5)
    # beacon
    lathe(mb, [(0.24, BEACON_Z), (0.17, BEACON_Z), (0.19, BEACON_Z + 0.2), (0.17, BEACON_Z + 0.42), (0.1, BEACON_Z + 0.5),
               (0.03, BEACON_Z + 0.5)], LIGHT, seg=20, crease=50)
    lathe(mb, [(0.03, BEACON_Z + 0.5), (0.012, H_TIP - 0.01), (0.004, H_TIP)], DARK, seg=6, crease=200)
    mb.add([(0.004 * math.cos(TAU * k / 6), 0.004 * math.sin(TAU * k / 6), H_TIP) for k in range(6)],
           [tuple(range(6))], DARK)


def pav_r(th):
    """Spiral ('nautilus') plan of the base pavilion: radius grows around the turn, step at az 90 deg."""
    f = ((th - math.radians(90.0)) / TAU) % 1.0
    return 11.3 + 1.8 * f


def build_base(mb):
    # plaza disc with a kerb
    lathe(mb, [(21.5, 0.0), (21.5, 0.07), (21.3, 0.07)], CONC)
    lathe(mb, [(21.3, 0.07), (19.0, 0.07), (16.5, 0.07), (14.2, 0.07), (11.0, 0.07), (2.0, 0.07)], CONC, seg=96)
    # footings: one massive block per leg pair
    for a in A_LEGS:
        r_, t_ = rhat(a), that(a)
        c = r_ * (LEG_RB + 0.1)
        hr, ht = 2.5, 4.3
        lo = [c - r_ * hr - t_ * ht, c + r_ * hr - t_ * ht, c + r_ * hr + t_ * ht, c - r_ * hr + t_ * ht]
        mid = [p + ZH * 0.8 for p in lo]
        hi = [c - r_ * (hr - 0.45) - t_ * (ht - 0.45) + ZH * 1.2, c + r_ * (hr - 0.45) - t_ * (ht - 0.45) + ZH * 1.2,
              c + r_ * (hr - 0.45) + t_ * (ht - 0.45) + ZH * 1.2, c - r_ * (hr - 0.45) + t_ * (ht - 0.45) + ZH * 1.2]
        hexa(mb, lo + mid, CONC, caps=(False, False))
        hexa(mb, mid + hi, CONC, caps=(False, True))
        for side in (-1, 1):                       # steel base plates and anchor bolts
            pc = r_ * float(leg_r(1.25)) + t_ * side * float(ease(1.25, LEG_SPACING)) + ZH * 1.25
            box(mb, pc, (2.2, 2.2, 0.12), W, a)
            for (dr, dt) in ((-0.95, -0.95), (-0.95, 0.95), (0.95, -0.95), (0.95, 0.95), (0, -0.95), (0, 0.95),
                             (-0.95, 0), (0.95, 0)):
                box(mb, pc + r_ * dr + t_ * dt + ZH * 0.1, (0.1, 0.1, 0.16), DARK, a)
        # flood lights washing the legs
        for s in (-3.4, 0.0, 3.4):
            box(mb, c + t_ * s + r_ * 1.7 + ZH * 1.27, (0.3, 0.3, 0.14), LIGHT, a)

    def rmod(th, r, z):
        return np.where(r > 8.0, r * pav_r(th) / 12.0, r)
    zc, zh, zr = 0.45, 5.5, 5.95           # plinth top, glazing head, roof top
    Rg = 12.0                              # nominal radius (scaled by the spiral)
    lathe(mb, [(Rg + 0.12, 0.07), (Rg + 0.12, zc), (Rg, zc)], CONC, rmod=rmod)
    lathe(mb, [(Rg, zc), (Rg, zh)], GLASS, rmod=rmod)
    lathe(mb, [(Rg, zh), (Rg + 0.55, zh), (Rg + 0.62, zh + 0.1), (Rg + 0.62, zr - 0.05), (Rg + 0.5, zr),
               (Rg - 0.3, zr)], W, rmod=rmod)
    lathe(mb, [(Rg - 0.3, zr), (Rg - 0.3, zr - 0.08), (WELL_R + 0.3, zr - 0.08)], ROOF, rmod=rmod, crease=60)
    # oculus kerb around the core / elevator well
    lathe(mb, [(WELL_R + 0.3, zr - 0.08), (WELL_R + 0.3, zr + 0.25), (WELL_R, zr + 0.25), (WELL_R, 0.07)], W)
    lathe(mb, [(WELL_R + 0.25, 0.07), (WELL_R + 0.25, zh)], DARK)
    lathe(mb, [(Rg - 0.05, 0.1), (WELL_R + 0.25, 0.1)], CONC, rmod=rmod)
    lathe(mb, [(WELL_R + 0.25, zh - 0.02), (Rg, zh - 0.02)], DARK, rmod=rmod)
    # the step of the spiral: a glazed entrance wall at az 90 deg
    a = math.radians(90.0)
    r0, r1 = float(pav_r(np.array([a + 1e-6]))[()] if False else 11.3), 13.1
    r_, t_ = rhat(a), that(a)
    for (zz0, zz1, mat, off) in ((0.07, zc, CONC, 0.0), (zc, zh, GLASS, 0.0)):
        P = [r_ * r0 + ZH * zz0, r_ * (r1 + 0.02) + ZH * zz0, r_ * (r1 + 0.02) + ZH * zz1, r_ * r0 + ZH * zz1]
        mb.add(P, [(0, 1, 2, 3)], mat)          # faces +theta... orientation fixed below
        mb.add(P[::-1], [(0, 1, 2, 3)], mat)
    for rr_ in np.linspace(r0, r1, 4):
        p = r_ * rr_
        beam(mb, p + ZH * zc, p + ZH * zh, 0.12, 0.2, W, up=t_)
    beam(mb, r_ * r0 + ZH * 2.6, r_ * r1 + ZH * 2.6, 0.2, 0.1, W, up=ZH)
    P = [r_ * r0 + ZH * zh, r_ * (r1 + 0.6) + ZH * zh, r_ * (r1 + 0.6) + ZH * zr, r_ * r0 + ZH * zr]
    mb.add(P, [(0, 1, 2, 3)], W)
    mb.add(P[::-1], [(0, 1, 2, 3)], W)
    # mullions every 5 deg, heavier every third, plus a transom
    for i in range(72):
        a = TAU * (i + 0.5) / 72
        r = float(pav_r(a)) + 0.04
        p = rhat(a) * r
        w = 0.14 if i % 3 == 0 else 0.07
        beam(mb, p + ZH * zc, p + ZH * zh, w, 0.2 if i % 3 == 0 else 0.12, W, up=rhat(a), caps=(False, False))
    ring_pipe(mb, Rg + 0.06, 2.9, 0.05, W, rmod=rmod)
    # entrance canopies between the legs (az 90 already has the spiral step): two more at 210 and 330
    for a in (math.radians(210.0), math.radians(330.0)):
        r = float(pav_r(a))
        r_, t_ = rhat(a), that(a)
        c = r_ * (r + 1.2) + ZH * 3.05
        box(mb, c, (2.6, 5.0, 0.16), W, a)
        for s in (-2.2, 2.2):
            p = r_ * (r + 2.2) + t_ * s
            beam(mb, p + ZH * 0.07, p + ZH * 3.0, 0.14, 0.14, W, up=r_)
        box(mb, r_ * (r + 0.1) + ZH * 1.75, (0.12, 3.6, 2.5), DARK, a)   # door set


def build_static():
    mb = MB()
    parts = {}
    for name, fn in (('legs', build_legs), ('core', build_core), ('rails', build_rails), ('ties', build_ties),
                     ('skyline', build_skyline), ('tophouse', build_tophouse), ('base', build_base)):
        t0 = mb.tri_count()
        fn(mb)
        parts[name] = mb.tri_count() - t0
    return mb, parts


# =============================================================================
# ELEVATOR CAB  (local frame: back plane at x=0 facing -X toward the core, nose toward +X,
#                cab floor at z=0; the game places the origin on the rail plane, radius RAIL_R)
# =============================================================================
CAB_W = 1.05      # half width
CAB_SIDE = 0.55   # straight side length before the nose
CAB_NOSE = 1.30   # nose length (semi-ellipse)
CAB_H = 2.75      # floor to ceiling
CAB_BOT = 0.75    # bottom fairing depth
CAB_TOP = 0.70    # top fairing height


def build_cab():
    mb = MB()
    NA = 20
    out = [(0.0, -CAB_W), (CAB_SIDE * 0.5, -CAB_W)]
    for i in range(NA + 1):
        t = -math.pi / 2 + math.pi * i / NA
        out.append((CAB_SIDE + CAB_NOSE * math.cos(t), CAB_W * math.sin(t)))
    out += [(CAB_SIDE * 0.5, CAB_W), (0.0, CAB_W)]
    out = np.array(out)
    m = len(out)

    def ring(z, s, sx=None):
        sx = s if sx is None else sx
        return np.stack([out[:, 0] * sx, out[:, 1] * s, np.full(m, z)], -1)
    # vertical profile: (z, scale) with elliptical fairings top and bottom
    prof = []
    NF = 7
    for i in range(NF):
        ph = math.pi / 2 * (1 - i / NF)
        prof.append((-CAB_BOT * math.sin(ph), 0.40 + 0.60 * math.cos(ph)))
    zwin0, zwin1 = 0.5, 2.38
    prof += [(0.0, 1.0), (zwin0, 1.0), (zwin1, 1.0), (CAB_H, 1.0)]
    for i in range(1, NF + 1):
        ph = math.pi / 2 * i / NF
        prof.append((CAB_H + CAB_TOP * math.sin(ph), 0.36 + 0.64 * math.cos(ph)))
    rings = [ring(z, s) for z, s in prof]
    nr = len(rings)
    V = np.concatenate(rings)
    Fg, Fw = [], []
    for i in range(nr - 1):
        win = abs(prof[i][0] - zwin0) < 1e-6
        for j in range(m - 1):
            q = (i * m + j, i * m + j + 1, (i + 1) * m + j + 1, (i + 1) * m + j)
            (Fw if (win and 1 <= j <= m - 3) else Fg).append(q)
    # shell: gold and glass share vertices (smooth), built as two pieces with identical verts
    mb.add(V, Fg, GOLD)
    mb.add(V, Fw, GLASS)
    # caps top & bottom
    for rg, rev in ((rings[0], True), (rings[-1], False)):
        idx = list(range(m))
        mb.add(rg, [tuple(idx[::-1] if rev else idx)], GOLD)
    # back panel (faces -X): frame + dark door recess
    zb0, zb1 = prof[0][0], prof[-1][0]
    back = []
    for i in range(nr):
        back.append(rings[i][0])
    for i in range(nr - 1, -1, -1):
        back.append(rings[i][-1])
    mb.add(back, [tuple(range(len(back)))], GOLD)
    box(mb, (-0.02, 0.0, 1.2), (0.05, 1.3, 2.2), DARK)
    # window mullions + belt lines, proud of the skin
    for j in range(1, m - 1, 4):
        p = out[j]
        nrm = np.array([p[0] - CAB_SIDE if p[0] > CAB_SIDE else 0.0, p[1], 0.0])
        nrm[0] *= (CAB_W / CAB_NOSE) ** 2
        nrm /= np.linalg.norm(nrm)
        b = np.array([p[0], p[1], 0.0]) + nrm * 0.012
        beam(mb, b + ZH * zwin0, b + ZH * zwin1, 0.07, 0.05, GOLD, up=nrm)
    for z in (zwin0 - 0.035, zwin1 + 0.035):
        pts = [(p[0] * 1.012 + 0.0, p[1] * 1.012, z) for p in out]
        tube(mb, pts, 0.04, GOLD, sides=6)
    # guide shoes and crosshead at the back
    for z in (-0.35, CAB_H + 0.3):
        for s in (-0.82, 0.82):
            box(mb, (0.0, s, z), (0.3, 0.26, 0.3), DARK)
        box(mb, (0.02, 0.0, z), (0.12, 1.7, 0.16), DARK)
    # running lights under the nose
    box(mb, (CAB_SIDE + 0.5, 0.0, -0.52), (0.5, 0.5, 0.05), LIGHT)
    return mb


# =============================================================================
# BLENDER OBJECTS, AO, EXPORT
# =============================================================================
def make_materials():
    out = {}
    for name in MATS:
        col, metal, rough, emit = MAT_DEFS[name]
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes.get('Principled BSDF')
        b.inputs['Base Color'].default_value = (*col, 1.0)
        b.inputs['Metallic'].default_value = metal
        b.inputs['Roughness'].default_value = rough
        if emit > 0:
            b.inputs['Emission Color'].default_value = (*col, 1.0)
            b.inputs['Emission Strength'].default_value = emit
        out[name] = m
    return out


def to_object(mb, name, mats):
    V = np.concatenate(mb.V)
    me = bpy.data.meshes.new(name)
    me.from_pydata(V.tolist(), [], mb.F)
    for n in MATS:
        me.materials.append(mats[n])
    me.polygons.foreach_set('material_index', np.array(mb.M, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(mb.F), dtype=bool))
    me.update()
    me.validate()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def sphere_dirs(n):
    i = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * i / n)
    th = math.pi * (1 + 5 ** 0.5) * i
    return np.stack([np.cos(th) * np.sin(phi), np.sin(th) * np.sin(phi), np.cos(phi)], -1)


def bake_ao(ob, mb, ndirs=64, maxdist=6.0, ground=True):
    """Per-vertex ambient occlusion (white = open) into the colour attribute 'Color' (COLOR_0)."""
    t0 = time.time()
    me = ob.data
    nv = len(me.vertices)
    co = np.empty(nv * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    no = np.empty(nv * 3)
    me.vertex_normals.foreach_get('vector', no)
    no = no.reshape(-1, 3)
    glass_i = MATS.index(GLASS)
    polys = [tuple(p.vertices) for p in me.polygons if p.material_index != glass_i]
    if ground:
        b = len(co)
        gv = [(-400, -400, -0.02), (400, -400, -0.02), (400, 400, -0.02), (-400, 400, -0.02)]
        verts = [tuple(v) for v in co] + gv
        polys = polys + [(b, b + 1, b + 2, b + 3)]
    else:
        verts = [tuple(v) for v in co]
    bvh = BVHTree.FromPolygons(verts, polys, all_triangles=False, epsilon=0.0)
    D = sphere_dirs(ndirs)
    Dv = [Vector(d) for d in D]
    cosm = no @ D.T                      # (nv, ndirs)
    ao = np.ones(nv)
    inside = np.zeros(nv, dtype=bool)
    org = co + no * 0.04
    ray = bvh.ray_cast
    for i in range(nv):
        c = cosm[i]
        idx = np.nonzero(c > 0.12)[0]
        o = Vector(org[i])
        occ = 0.0
        wsum = 0.0
        back = 0
        hits = 0
        for k in idx:
            w = c[k]
            wsum += w
            loc, nrm, fi, dist = ray(o, Dv[k], maxdist)
            if loc is not None:
                hits += 1
                if nrm.dot(Dv[k]) > 0.0:
                    back += 1
                f = 1.0 - dist / maxdist
                occ += w * f
        if wsum > 0:
            ao[i] = 1.0 - occ / wsum
        if hits >= 3 and back > 0.5 * len(idx):
            inside[i] = True
    # repair vertices buried inside other solids: use the open part of the same piece
    piece = np.concatenate(mb.piece)
    if len(piece) == nv:
        order = np.argsort(piece, kind='stable')
        bounds = np.nonzero(np.diff(piece[order]))[0] + 1
        for grp in np.split(order, bounds):
            bad = inside[grp]
            if not bad.any():
                continue
            good = grp[~bad]
            val = ao[good].mean() if len(good) >= max(1, len(grp) // 4) else max(0.45, ao[good].mean() if len(good) else 0.45)
            ao[grp[bad]] = val
    ao = 0.2 + 0.8 * np.clip(ao, 0.0, 1.0)
    attr = me.color_attributes.new(name='Color', type='BYTE_COLOR', domain='POINT')
    col = np.ones((nv, 4))
    col[:, 0] = col[:, 1] = col[:, 2] = ao
    col[:, 3] = np.concatenate(mb.alpha)
    attr.data.foreach_set('color', col.reshape(-1))
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = 0
    except Exception:
        pass
    vm = np.zeros(nv, dtype=np.int32)
    for pl in me.polygons:
        for vi in pl.vertices:
            vm[vi] = pl.material_index
    print('[ao] median by material:', {MATS[k]: round(float(np.median(ao[vm == k])), 2) for k in range(len(MATS)) if (vm == k).any()})
    print(f'[ao] {ob.name}: {nv} verts, {int(inside.sum())} buried repaired, mean {ao.mean():.3f}, '
          f'{time.time() - t0:.1f}s')


def export_glb(objs, path):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True,
                              use_selection=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                              export_active_vertex_color_when_no_material=True, export_normals=True,
                              export_tangents=False, export_texcoords=False, export_cameras=False,
                              export_lights=False, export_animations=False, export_skins=False,
                              export_morph=False)


def glb_json(path):
    import struct
    with open(path, 'rb') as f:
        f.read(12)
        ln, _ = struct.unpack('<II', f.read(8))
        return json.loads(f.read(ln))


def validate(path):
    """Re-import the GLB into an empty scene and print what the game will get."""
    J = glb_json(path)
    print('[glb] nodes:', [n['name'] for n in J['nodes']])
    print('[glb] materials:', [m['name'] for m in J['materials']])
    attrs = set()
    for m in J['meshes']:
        for p in m['primitives']:
            attrs |= set(p['attributes'].keys())
    print('[glb] attributes:', sorted(attrs), ' COLOR_0 present:', 'COLOR_0' in attrs)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    res = {}
    for o in bpy.context.scene.objects:
        if o.type != 'MESH':
            continue
        me = o.data
        me.calc_loop_triangles()
        co = np.array([o.matrix_world @ v.co for v in me.vertices])
        res[o.name] = dict(tris=len(me.loop_triangles), verts=len(me.vertices),
                           min=[round(float(x), 3) for x in co.min(0)], max=[round(float(x), 3) for x in co.max(0)],
                           mats=[m.name for m in me.materials])
        print(f'[glb] {o.name}: tris {res[o.name]["tris"]}, verts {res[o.name]["verts"]}, '
              f'bounds(Blender Z-up) min {res[o.name]["min"]} max {res[o.name]["max"]}')
        print(f'       materials {res[o.name]["mats"]}')
    return res


def dims():
    """As-built key dimensions, glTF convention (Y up, metres). Azimuths: atan2(z, x) in glTF."""
    def gaz(a):                                   # Blender azimuth -> glTF azimuth (x, z plane)
        return round((-math.degrees(a)) % 360.0, 1)
    d = {
        'leg_base_radius_centreline_y0': round(float(leg_r(0.0)), 2),
        'leg_base_radius_outer_face_y0': round(float(leg_r(0.0)) + LEG_L * 0.2887, 2),
        'waist_y': round(Z_WAIST, 2),
        'waist_radius_centreline': LEG_RW,
        'waist_radius_outer_face': round(LEG_RW + LEG_L * LEG_SCALE[1][1] * 0.2887, 2),
        'leg_member_section': 'triangular tube, side %.2f m at base, x%.2f at waist, x%.2f at top; flat face outward' % (LEG_L, LEG_SCALE[1][1], LEG_SCALE[2][1]),
        'leg_pair_half_spacing': LEG_SPACING,
        'leg_top_y': LEG_ZT, 'leg_top_radius': LEG_RT,
        'core_apothem_elevator_faces': CORE_AE, 'core_apothem_leg_faces': CORE_AL, 'core_bay_height': round(CORE_DZ, 3),
        'skyline_floor_y': round(Z_SKY, 2), 'skyline_roof_y': round(Z_SKY + SKY_H + 0.05, 2),
        'skyline_radius_lobes': SKY_R + 0.1, 'skyline_radius_at_legs': round((SKY_R + 0.1) * (1 - SKY_NOTCH), 2),
        'skyline_glazing_y': [round(Z_SKY + 0.12, 2), round(Z_SKY + SKY_H - 0.75, 2)], 'well_radius': WELL_R,
        'halo_outer_edge_y': 151.85, 'halo_inner_edge_y': 152.30, 'halo_outer_radius': round(R_HALO, 3),
        'halo_inner_radius': HALO_RI,
        'halo_section': 'brim (blade) 1.43 m wide, tilted down-outward 17.5 deg, 0.40 m thick at the inner edge '
                        'tapering to a 0.07 m knife edge; 48 radial struts from r 14.6 to 19.66',
        'rim_light_ring_y': 152.12, 'rim_light_ring_radius': round(R_HALO - 0.5, 2), 'rim_light_count': 48,
        'restaurant_glazing_y': [round(Z_REST + 0.05, 2), REST_ZH], 'restaurant_glazing_radius': [REST_R0, REST_R1],
        'deck_floor_y': round(Z_OBS, 2), 'deck_glass_radius_base': DECK_R,
        'deck_glass_radius_top': round(DECK_R + DECK_GLASS_H * math.sin(DECK_LEAN), 2),
        'deck_glass_top_y': round(Z_OBS + 0.1 + DECK_GLASS_H * math.cos(DECK_LEAN), 2),
        'obs_glazing_radius': OBS_R, 'obs_glazing_y': [round(Z_OBS + 0.12, 2), OBS_ZH],
        'roof_rim_y': ROOF_RIM_Z, 'roof_rim_radius': ROOF_RIM_R, 'roof_top_y': ROOF_TOP_Z,
        'crows_nest_lower_drum': dict(radius=NEST_R, top_y=NEST_Z1, platform_y=round(NEST_Z1 + 0.2, 2)),
        'crows_nest_upper_drum': dict(radius=NEST2_R, top_y=NEST2_Z1, platform_y=round(SPIRE_Z0, 2), platform_radius=NEST2_R + 0.7),
        'crows_nest_top_y': round(SPIRE_Z0, 2), 'crows_nest_railing_top_y': round(SPIRE_Z0 + 1.1, 2),
        'spire_tip_y': round(H_TIP, 2), 'beacon_centre': [0.0, round(BEACON_Z + 0.25, 2), 0.0],
        'leg_pair_azimuth_gltf_deg': [gaz(a) for a in A_LEGS],
        'elevator_rail_azimuth_gltf_deg': [gaz(a) for a in A_ELEV],
        'leg_pair_azimuth_blender_deg': [round(math.degrees(a) % 360, 1) for a in A_LEGS],
        'elevator_rail_azimuth_blender_deg': [round(math.degrees(a) % 360, 1) for a in A_ELEV],
        'rail_radius': round(RAIL_R, 3),
        'cab_local': 'origin on rail plane at cab floor; back at x=0 facing -X (core), nose +X, up +Y(glTF)',
        'cab_extent_gltf': dict(x=[-0.15, round(CAB_SIDE + CAB_NOSE + 0.06, 2)], y=[-CAB_BOT, round(CAB_H + CAB_TOP, 2)],
                                z=[-CAB_W, CAB_W]),
        'cab_travel_floor_y': [1.0, 147.5],
    }
    return d


def main():
    args = sys.argv[1:]
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = make_materials()
    mb, parts = build_static()
    cab = build_cab()
    print('[build] triangles by part:', parts, ' total', mb.tri_count(), ' cab', cab.tri_count(),
          f' ({time.time() - t0:.1f}s)')
    needle = to_object(mb, 'needle', mats)
    elev = to_object(cab, 'elevator', mats)
    if '--no-ao' not in args:
        bake_ao(needle, mb)
        bake_ao(elev, cab, ground=False, maxdist=2.5)
    else:
        for ob in (needle, elev):
            attr = ob.data.color_attributes.new(name='Color', type='BYTE_COLOR', domain='POINT')
            col = np.ones((len(ob.data.vertices), 4))
            col[:, 3] = np.concatenate((mb if ob is needle else cab).alpha)
            attr.data.foreach_set('color', col.reshape(-1))
            ob.data.color_attributes.active_color = attr
    # only keep materials that are used, in a fixed order
    if '--no-export' not in args:
        export_glb([needle, elev], OUT_GLB)
        print(f'[export] {OUT_GLB}  {os.path.getsize(OUT_GLB) / 1e6:.2f} MB')
        res = validate(OUT_GLB)
        ok = res['needle']['tris'] <= 300000 and res['elevator']['tris'] <= 6000
        print('[check] budget ok:', ok, ' height:', res['needle']['max'][2])
    print('[dims]', json.dumps(dims(), indent=1))
    print(f'[done] {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
