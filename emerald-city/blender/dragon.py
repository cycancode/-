#!/usr/bin/env python
"""Pudding - the chubby baby dragon hero of Emerald City (original design).

Run end to end:   /home/user/.bpy/bin/python dragon.py [--no-ao] [--no-export]

Builds eleven rigid parts (no skeleton; the game rotates them about their origins):
    body head arm_L arm_R leg_L leg_R tail wing_L wing_R lid_L lid_R
bakes a soft per-vertex ambient occlusion into COLOR_0, exports assets/dragon.glb
and parses the file again to validate it.  Review renders: dragon_review.py.

Blender units are metres, Z up, soles at Z=0.  The character faces -Y (glTF +Z),
its own left is +X.  "_L" parts are built at +X and mirrored to make "_R".
Every object keeps identity rotation / unit scale; its location is the joint pivot
(pelvis, neck, shoulders, hips, tail root, wing roots, eye centres).  Limb roots are
balls centred on the pivot and buried in the neighbouring part.

How the surfaces are made (deterministic, numpy only):
  * skin volumes (head, body, arms, legs) are signed distance fields - smooth unions
    of ellipsoids / round cones - wrapped by a relaxed cube-sphere quad mesh; their
    vertex normals are the analytic SDF gradients.
  * tail, horns, wing bones, smile line, fang and lash lines are swept tubes with
    round caps; back spines are ring-built round cones.
  * wing membranes and the tail spade are "pillows": an outline inflated with a
    super-elliptic thickness profile.
  * belly panel and blush are thin raised shells that follow the surface underneath
    (edges buried, so no z-fighting); nostrils are dark plugs in carved dimples.
  * each eye is an exact sphere cap (glossy) sitting on a skin "socket dome" that is
    concentric with it, with two domed white catch-lights.  Each eyelid is a
    spherical lune concentric with its eye, modelled CLOSED, with a dark lash line
    on its lower edge.  Rotating a lid about its own X axis by a negative angle
    lifts it; at the angle stored in the node extras ("open_rotation_x_deg", also
    printed by this script) it is completely under the head skin.
"""
import json
import math
import os
import struct
import sys
import time

import numpy as np

import bpy
from mathutils import Vector
from mathutils.bvhtree import BVHTree

HERE = os.path.dirname(os.path.abspath(__file__))
OUT_GLB = os.path.normpath(os.path.join(HERE, '..', 'assets', 'dragon.glb'))
TAU = 2 * math.pi
HEIGHT = 1.15                     # final standing height (everything is scaled to this)

X = np.array([1.0, 0.0, 0.0])
Y = np.array([0.0, 1.0, 0.0])
Z = np.array([0.0, 0.0, 1.0])
FWD = -Y


def hexlin(h):
    """sRGB hex -> linear RGB tuple (what Principled / glTF baseColorFactor want)."""
    h = h.lstrip('#')
    out = []
    for i in (0, 2, 4):
        c = int(h[i:i + 2], 16) / 255.0
        out.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return tuple(round(c, 4) for c in out)


# name: (sRGB hex, linear base colour, metallic, roughness)
MAT_HEX = {
    'dragon_skin':  ('#F8D472', 0.0, 0.42),     # custard yellow
    'dragon_belly': ('#FFEEC6', 0.0, 0.50),     # cream
    'dragon_horn':  ('#F4E3BC', 0.0, 0.36),
    'dragon_spine': ('#27A999', 0.0, 0.40),     # teal
    'dragon_wing':  ('#58CDBB', 0.0, 0.46),     # lighter teal membrane
    'dragon_eye':   ('#17131A', 0.0, 0.06),
    'dragon_glint': ('#FFFFFF', 0.0, 0.25),
    'dragon_mouth': ('#4A2318', 0.0, 0.60),
    'dragon_blush': ('#F58E84', 0.0, 0.55),
    'dragon_tooth': ('#FBF8EE', 0.0, 0.30),
    'dragon_claw':  ('#F4E3BC', 0.0, 0.36),
}
MATS = list(MAT_HEX.keys())
MAT_DEFS = {k: (hexlin(v[0]), v[1], v[2]) for k, v in MAT_HEX.items()}
SKIN, BELLY, HORN, SPINE, WING, EYE, GLINT, MOUTH, BLUSH, TOOTH, CLAW = MATS

# =============================================================================
# DESIGN SHEET (metres, before the final normalisation to HEIGHT)
# =============================================================================
# --- head -------------------------------------------------------------------
C_H = np.array([0.0, -0.034, 0.858])           # skull centre
R_H = np.array([0.282, 0.250, 0.243])          # skull radii (wide, slightly squashed)
CHEEK_Z, CHEEK_H = -0.078, 0.120               # chubby-cheek band: height below the centre, half-height
CHEEK_X, CHEEK_Y = 0.090, 0.045                # ... and how much it widens the skull sideways / forward
SNOUT_C = np.array([0.0, -0.262, 0.777])
SNOUT_R = np.array([0.086, 0.084, 0.068])
NECK = np.array([0.0, -0.012, 0.632])          # head pivot
EYE_AZ, EYE_EL = 33.0, -1.0                     # where the eye sits, seen from the skull centre (deg)
EYE_R = 0.105                                  # eyeball radius
EYE_PROT = 0.024                               # how far the ball stands out of the skin
EYE_CAP = 34.0                                 # angular radius of the glossy cap (deg): 59 mm disc
EYE_PAD = 0.0035                               # the skin socket dome sits this far under the eyeball surface
EYE_TURN = -0.10                               # eye axis: 0 = along the skin normal, + toward straight ahead, - outward
LID_GAP, LID_TH = 0.0017, 0.0024               # lid inner clearance over the eyeball, lid thickness
GLINT_H = 0.0012                               # catch-light dome height over the eyeball

# --- body -------------------------------------------------------------------
BELLY_C = np.array([0.0, -0.015, 0.365])
BELLY_R = np.array([0.250, 0.236, 0.245])
CHEST_C = np.array([0.0, 0.000, 0.530])
CHEST_R = np.array([0.186, 0.176, 0.190])
PELVIS = np.array([0.0, 0.0, 0.250])           # body pivot
BODY_RAY_C = np.array([0.0, 0.0, 0.400])       # centre used to wrap the body and the belly panel

# --- limbs ------------------------------------------------------------------
HIP = np.array([0.142, 0.0, 0.245])
HIP_R = 0.105
ANKLE = np.array([0.150, 0.0, 0.075])
TOE_OUT = math.radians(9.0)
SHOULDER = np.array([0.178, 0.0, 0.548])
SHOULDER_R = 0.062
ARM_A = math.radians(35.0)                     # A-pose angle from vertical
TAIL_ROOT = np.array([0.0, 0.150, 0.262])
TAIL_R0 = 0.105
WING_X, WING_Z = 0.088, 0.505                  # wing root on the back


# =============================================================================
# SMALL MATHS
# =============================================================================
def unit(v):
    v = np.asarray(v, float)
    n = np.linalg.norm(v, axis=-1, keepdims=True)
    return v / np.maximum(n, 1e-12)


def sph_dir(az_deg, el_deg):
    """Direction seen from the front: az 0 = straight ahead (-Y), +az toward +X, el up."""
    a, e = math.radians(az_deg), math.radians(el_deg)
    return np.array([math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)])


def smoothstep(x):
    x = np.clip(x, 0.0, 1.0)
    return x * x * (3 - 2 * x)


def sd_sphere(P, c, r):
    return np.linalg.norm(P - c, axis=1) - r


def sd_ellipsoid(P, c, r, R=None):
    q = P - c
    if R is not None:
        q = q @ R                         # columns of R are the local axes
    r = np.asarray(r, float)
    k0 = np.linalg.norm(q / r, axis=1)
    k1 = np.linalg.norm(q / (r * r), axis=1)
    return np.where(k1 > 1e-9, k0 * (k0 - 1.0) / np.maximum(k1, 1e-9), -r.min())


def sd_rcone(P, a, b, r1, r2):
    ba = b - a
    h = np.clip(((P - a) @ ba) / (ba @ ba), 0.0, 1.0)
    return np.linalg.norm(P - a - h[:, None] * ba, axis=1) - (r1 + (r2 - r1) * h)


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0.0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def grad(sdf, P, e=2e-4):
    g = np.empty_like(P)
    for k in range(3):
        d = np.zeros(3)
        d[k] = e
        g[:, k] = (sdf(P + d) - sdf(P - d)) / (2 * e)
    return g


def normal(sdf, P):
    return unit(grad(sdf, P))


def ray_hit(sdf, o, D, tmax=1.0, it=46):
    """Distance along rays o + t*D to the (single) inside->outside crossing of the SDF."""
    D = np.atleast_2d(D)
    lo = np.zeros(len(D))
    hi = np.full(len(D), tmax)
    for _ in range(it):
        mid = 0.5 * (lo + hi)
        ins = sdf(o + D * mid[:, None]) < 0
        lo = np.where(ins, mid, lo)
        hi = np.where(ins, hi, mid)
    return 0.5 * (lo + hi)


def surf_point(sdf, o, d, tmax=1.0):
    d = unit(d)
    return (np.asarray(o, float) + d * ray_hit(sdf, np.asarray(o, float), d[None, :], tmax)[0])


def project(sdf, P, it=4, maxstep=0.03):
    for _ in range(it):
        d = sdf(P)
        g = grad(sdf, P)
        step = (d / np.maximum((g * g).sum(1), 1e-9))[:, None] * g
        ln = np.linalg.norm(step, axis=1)
        step *= np.minimum(1.0, maxstep / np.maximum(ln, 1e-12))[:, None]
        P = P - step
    return P


def catmull(ctrl, n):
    """Uniform Catmull-Rom through the control rows, resampled to n points by arc length
    (arc length measured on the first three columns)."""
    C = np.asarray(ctrl, float)
    C = np.vstack([2 * C[0] - C[1], C, 2 * C[-1] - C[-2]])
    out = []
    for i in range(1, len(C) - 2):
        p0, p1, p2, p3 = C[i - 1], C[i], C[i + 1], C[i + 2]
        for t in np.linspace(0, 1, 24, endpoint=False):
            out.append(0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t * t
                              + (-p0 + 3 * p1 - 3 * p2 + p3) * t ** 3))
    out.append(C[-2])
    D = np.array(out)
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(D[:, :3], axis=0), axis=1))])
    si = np.linspace(0, s[-1], n)
    return np.stack([np.interp(si, s, D[:, k]) for k in range(D.shape[1])], 1)


def bezier2(p0, p1, p2, n, endpoint=False):
    t = np.linspace(0, 1, n, endpoint=endpoint)[:, None]
    return (1 - t) ** 2 * np.asarray(p0, float) + 2 * t * (1 - t) * np.asarray(p1, float) + t * t * np.asarray(p2, float)


def round_poly(pts, radii, nseg=10):
    """Closed polygon with each corner replaced by a quadratic arc that starts `radius` away from it."""
    pts = np.asarray(pts, float)
    n = len(pts)
    out = []
    for i in range(n):
        p, a, b = pts[i], pts[(i - 1) % n], pts[(i + 1) % n]
        da, db = a - p, b - p
        la, lb = np.linalg.norm(da), np.linalg.norm(db)
        r = min(radii[i], 0.48 * la, 0.48 * lb)
        out.append(bezier2(p + da / la * r, p, p + db / lb * r, nseg, endpoint=True))
    return np.vstack(out)


def chaikin(poly, it=2):
    P = np.asarray(poly, float)
    for _ in range(it):
        Q = np.roll(P, -1, axis=0)
        P = np.stack([0.75 * P + 0.25 * Q, 0.25 * P + 0.75 * Q], 1).reshape(-1, P.shape[1])
    return P


def resample_closed(poly, n):
    P = np.vstack([poly, poly[:1]])
    s = np.concatenate([[0], np.cumsum(np.linalg.norm(np.diff(P, axis=0), axis=1))])
    si = np.linspace(0, s[-1], n, endpoint=False)
    return np.stack([np.interp(si, s, P[:, k]) for k in range(P.shape[1])], 1)


# =============================================================================
# MESH PIECES
# =============================================================================
class Piece:
    """One shell: vertices, quads, tris, a material, optional analytic normals."""

    def __init__(self, V, Q, T, mat, N=None, occluder=True, closed=True, tag=''):
        self.V = np.asarray(V, float).reshape(-1, 3)
        self.Q = np.asarray(Q, np.int64).reshape(-1, 4)
        self.T = np.asarray(T, np.int64).reshape(-1, 3)
        self.mat = mat
        self.N = None if N is None else unit(np.asarray(N, float).reshape(-1, 3))
        self.occluder = occluder
        self.closed = closed
        self.tag = tag
        self.ao = None
        self.orient()
        if self.N is None:
            self.N = self.mesh_normals()

    def tris(self):
        parts = [self.T]
        if len(self.Q):
            parts += [self.Q[:, [0, 1, 2]], self.Q[:, [0, 2, 3]]]
        return np.vstack(parts)

    def tri_count(self):
        return len(self.T) + 2 * len(self.Q)

    def flip(self):
        self.Q = self.Q[:, ::-1].copy()
        self.T = self.T[:, ::-1].copy()

    def orient(self):
        t = self.tris()
        p0, p1, p2 = self.V[t[:, 0]], self.V[t[:, 1]], self.V[t[:, 2]]
        if self.N is not None:
            s = (np.cross(p1 - p0, p2 - p0) * self.N[t].sum(1)).sum()
        else:
            c = self.V.mean(0)
            s = (np.cross(p0 - c, p1 - c) * (p2 - c)).sum()
        if s < 0:
            self.flip()

    def mesh_normals(self):
        N = np.zeros_like(self.V)
        if len(self.Q):
            p = self.V[self.Q]
            fn = np.cross(p[:, 2] - p[:, 0], p[:, 3] - p[:, 1])
            for k in range(4):
                np.add.at(N, self.Q[:, k], fn)
        if len(self.T):
            p = self.V[self.T]
            fn = np.cross(p[:, 1] - p[:, 0], p[:, 2] - p[:, 0])
            for k in range(3):
                np.add.at(N, self.T[:, k], fn)
        return unit(N)

    def edges(self):
        e = []
        if len(self.Q):
            for k in range(4):
                e.append(self.Q[:, [k, (k + 1) % 4]])
        if len(self.T):
            for k in range(3):
                e.append(self.T[:, [k, (k + 1) % 3]])
        e = np.sort(np.vstack(e), axis=1)
        return np.unique(e, axis=0)

    def mirrored(self):
        m = Piece.__new__(Piece)
        m.V = self.V * np.array([-1.0, 1, 1])
        m.N = self.N * np.array([-1.0, 1, 1])
        m.Q = self.Q[:, ::-1].copy()
        m.T = self.T[:, ::-1].copy()
        m.mat, m.occluder, m.closed, m.tag = self.mat, self.occluder, self.closed, self.tag
        m.ao = None if self.ao is None else self.ao.copy()
        return m


def cube_sphere(n):
    """Equi-angular cube sphere: unit directions and outward-wound quads (6 n^2 of them)."""
    s = np.tan(np.linspace(-1, 1, n + 1) * math.pi / 4)
    faces = [(X, Y, Z), (-X, Z, Y), (Y, Z, X), (-Y, X, Z), (Z, X, Y), (-Z, Y, X)]
    index = {}
    V, Q = [], []

    def vid(p):
        key = tuple(np.round(p, 7))
        if key not in index:
            index[key] = len(V)
            V.append(p / np.linalg.norm(p))
        return index[key]
    for ax, u, v in faces:
        ids = [[vid(ax + s[i] * u + s[j] * v) for j in range(n + 1)] for i in range(n + 1)]
        for i in range(n):
            for j in range(n):
                Q.append((ids[i][j], ids[i + 1][j], ids[i + 1][j + 1], ids[i][j + 1]))
    return np.array(V), np.array(Q)


def relax(sdf, P, E, iters, lam=0.5, dens=None):
    """Even out a mesh that lies on an SDF surface: (density-weighted) Laplacian step, then re-project."""
    n = len(P)
    e0, e1 = E[:, 0], E[:, 1]
    for it in range(iters):
        if dens is None:
            w = np.ones(len(E))
        else:
            dv = dens(P)
            w = 0.5 * (dv[e0] + dv[e1])
        acc = np.zeros_like(P)
        for k in range(3):
            acc[:, k] = np.bincount(e0, w * P[e1, k], n) + np.bincount(e1, w * P[e0, k], n)
        ws = np.bincount(e0, w, n) + np.bincount(e1, w, n)
        P = P + lam * (acc / ws[:, None] - P)
        P = project(sdf, P, 1)
    return project(sdf, P, 4)


def sdf_mesh(sdf, centre, n, mat, iters=250, dens=None, init=None, tag=''):
    """Wrap an SDF solid with a relaxed cube-sphere quad mesh; analytic normals.
    init = (radii, R): start from an ellipsoid about `centre` (columns of R = its axes) and slide
    down the gradient; without it, rays are cast from `centre` (needs a star-shaped solid)."""
    centre = np.asarray(centre, float)
    assert sdf(centre[None, :])[0] < 0, tag + ': wrap centre is outside the solid'
    D, Q = cube_sphere(n)
    if init is None:
        P = centre + D * ray_hit(sdf, centre, D, 0.8)[:, None]
    else:
        radii, R = init
        P = project(sdf, centre + (D * np.asarray(radii, float)) @ np.asarray(R, float).T, 16, maxstep=0.02)
    pc = Piece(P, Q, [], mat, N=D, tag=tag)
    P = relax(sdf, P, pc.edges(), iters, dens=dens)
    pc.V = P
    pc.N = normal(sdf, P)
    pc.orient()
    e = pc.edges()
    L = np.linalg.norm(P[e[:, 0]] - P[e[:, 1]], axis=1)
    k = int(np.argmax(L))
    print(f'[sdf] {tag:8s} n={n:2d} quads {len(Q):5d}  edge mm min {L.min() * 1e3:.1f} mean {L.mean() * 1e3:.1f} '
          f'max {L.max() * 1e3:.1f} at {np.round(P[e[k, 0]], 3)}  |sdf| max {np.abs(sdf(P)).max() * 1e3:.3f} mm')
    return pc


def ring_mesh(rings, pole0=None, pole1=None):
    """Stack of closed rings (R, S, 3), optionally closed by pole vertices."""
    rings = np.asarray(rings, float)
    R, S = rings.shape[:2]
    V = [rings.reshape(-1, 3)]
    Q, T = [], []
    j = np.arange(S)
    j2 = (j + 1) % S
    for i in range(R - 1):
        Q.append(np.stack([i * S + j, i * S + j2, (i + 1) * S + j2, (i + 1) * S + j], 1))
    nv = R * S
    if pole0 is not None:
        V.append(np.asarray(pole0, float)[None, :])
        T.append(np.stack([np.full(S, nv), j2, j], 1))
        nv += 1
    if pole1 is not None:
        V.append(np.asarray(pole1, float)[None, :])
        T.append(np.stack([np.full(S, nv), (R - 1) * S + j, (R - 1) * S + j2], 1))
    return (np.vstack(V), np.vstack(Q) if Q else np.zeros((0, 4), int), np.vstack(T) if T else np.zeros((0, 3), int))


def grid_quads(R, C):
    i, j = np.meshgrid(np.arange(R - 1), np.arange(C - 1), indexing='ij')
    a = (i * C + j).ravel()
    return np.stack([a, a + 1, a + C + 1, a + C], 1)


def tube(path, rad, sides, mat, cap0=True, cap1=True, capk=4, ref=Z, tag=''):
    """Round tube along a polyline with per-point radius and hemispherical end caps
    (`ref` seeds the parallel-transported frame)."""
    path = np.asarray(path, float)
    rad = np.asarray(rad, float) * np.ones(len(path))
    T = unit(np.gradient(path, axis=0))
    u = np.asarray(ref, float)
    U = []
    for i in range(len(path)):
        u = unit(u - T[i] * (u @ T[i]))
        U.append(u)
    U = np.array(U)
    W = np.cross(T, U)
    a = TAU * np.arange(sides) / sides

    def ring(c, r, i):
        return c[None, :] + r * (np.cos(a)[:, None] * U[i][None, :] + np.sin(a)[:, None] * W[i][None, :])
    rings = []
    pole0 = pole1 = None
    if cap0:
        for k in range(capk - 1, 0, -1):
            b = (k / capk) * math.pi / 2
            rings.append(ring(path[0] - T[0] * rad[0] * math.sin(b), rad[0] * math.cos(b), 0))
        pole0 = path[0] - T[0] * rad[0]
    for i in range(len(path)):
        rings.append(ring(path[i], rad[i], i))
    if cap1:
        for k in range(1, capk):
            b = (k / capk) * math.pi / 2
            rings.append(ring(path[-1] + T[-1] * rad[-1] * math.sin(b), rad[-1] * math.cos(b), len(path) - 1))
        pole1 = path[-1] + T[-1] * rad[-1]
    V, Q, Tr = ring_mesh(np.array(rings), pole0, pole1)
    return Piece(V, Q, Tr, mat, tag=tag)


def pillow(outline, centre, frame, h, mat, sectors=48, K=5, p=2.6, hfun=None, tag=''):
    """Inflate a closed 2D outline (star-shaped about `centre`) into a soft cushion.
    frame = (origin, A, B): 2D (a, b) -> origin + a*A + b*B; thickness along A x B."""
    O, A, B = [np.asarray(v, float) for v in frame]
    Nn = unit(np.cross(A, B))
    rim = resample_closed(np.asarray(outline, float), sectors)
    c = np.asarray(centre, float)
    rel = rim - c
    ang = np.unwrap(np.arctan2(rel[:, 1], rel[:, 0]))
    if not (np.all(np.diff(ang) > 0) or np.all(np.diff(ang) < 0)):
        print(f'[warn] pillow {tag}: outline is not star-shaped about its centre')
    rings = []

    def lift(p2, zz):
        hh = h * (np.ones(len(p2)) if hfun is None else hfun(p2))
        return O + p2[:, :1] * A + p2[:, 1:2] * B + (zz * hh)[:, None] * Nn
    aa = (1.0 - (1.0 - np.arange(1, K + 1) / K) ** 1.8) * math.pi / 2      # rings crowd toward the rim
    tt = np.sin(aa) ** (2.0 / p)
    zz = np.cos(aa) ** (2.0 / p)
    zz[-1] = 0.0
    for k in range(K):                              # top side, centre -> rim
        rings.append(lift(c + rel * tt[k], zz[k] * np.ones(len(rim))))
    for k in range(K - 2, -1, -1):                  # bottom side, rim -> centre
        rings.append(lift(c + rel * tt[k], -zz[k] * np.ones(len(rim))))
    c2 = c[None, :]
    pole0 = lift(c2, np.ones(1))[0]
    pole1 = lift(c2, -np.ones(1))[0]
    V, Q, T = ring_mesh(np.array(rings), pole0, pole1)
    return Piece(V, Q, T, mat, tag=tag)


def sphere_cap(c, axis, R, ang, sectors, rings, mat, tag='', occluder=True):
    """Polar patch of a sphere around `axis` (angular radius `ang`), exact normals."""
    axis = unit(axis)
    e1 = unit(np.cross(axis, Z if abs(axis[2]) < 0.9 else X))
    e2 = np.cross(axis, e1)
    a = TAU * np.arange(sectors) / sectors
    rr = []
    for k in range(1, rings + 1):
        t = ang * k / rings
        rr.append(math.cos(t) * axis[None, :] + math.sin(t) * (np.cos(a)[:, None] * e1 + np.sin(a)[:, None] * e2))
    D = np.array(rr)
    V, Q, T = ring_mesh(c + R * D, pole0=c + R * axis)
    N = np.vstack([D.reshape(-1, 3), axis[None, :]])
    return Piece(V, Q, T, mat, N=N, closed=False, tag=tag, occluder=occluder)


def surface_decal(sdf, p0, A, B, ra, rb, hmax, sink, mat, sectors=28, rings=5, tag=''):
    """Thin raised lens that follows an SDF surface: elliptical outline in the tangent frame at p0,
    dome height hmax at the centre, edge buried by `sink`."""
    a = TAU * np.arange(sectors) / sectors
    pts, tt = [p0[None, :]], [np.zeros(1)]
    for k in range(1, rings + 1):
        t = k / rings
        pts.append(p0 + t * ra * np.cos(a)[:, None] * A + t * rb * np.sin(a)[:, None] * B)
        tt.append(np.full(sectors, t))
    P = project(sdf, np.vstack(pts), 6)
    t = np.concatenate(tt)
    Nn = normal(sdf, P)
    P = P + Nn * (-sink + (hmax + sink) * (1 - t * t))[:, None]
    ring = P[1:].reshape(rings, sectors, 3)
    V, Q, T = ring_mesh(ring, pole0=P[0])
    N = np.vstack([Nn[1:], Nn[:1]])
    return Piece(V, Q, T, mat, N=N, occluder=False, closed=False, tag=tag)


def ellipsoid_piece(c, radii, R, mat, n=4, tag=''):
    D, Q = cube_sphere(n)
    r = np.asarray(radii, float)
    V = c + (D * r) @ R.T
    N = (D / r) @ R.T
    return Piece(V, Q, [], mat, N=N, tag=tag)


# =============================================================================
# HEAD
# =============================================================================
MIR = np.array([-1.0, 1.0, 1.0])
NOSTRIL = {}                # filled by build_head: carved dimple centres
EYES = {}                   # filled by build_head: eyeball centres


def head_base(P):
    """Skull: an ellipsoid evaluated in coordinates that are widened in a band at cheek height
    (one smooth pear-ish volume, no seams), plus the small muzzle."""
    q = P - C_H
    bump = np.exp(-((q[:, 2] - CHEEK_Z) / CHEEK_H) ** 2)
    q = np.stack([q[:, 0] / (1 + CHEEK_X * bump), q[:, 1] / (1 + CHEEK_Y * bump), q[:, 2]], 1)
    d = sd_ellipsoid(q, np.zeros(3), R_H)
    return smin(d, sd_ellipsoid(P, SNOUT_C, SNOUT_R), 0.06)


def head_sdf0(P):
    """Skull + the two socket domes: skin spheres concentric with the eyeballs, just under them,
    so every glossy eye cap is framed by an even ring of skin."""
    d = head_base(P)
    for c in EYES.get('c', []):
        d = smin(d, sd_sphere(P, c, EYE_R - EYE_PAD), 0.012)
    return d


def head_sdf(P):
    d = head_sdf0(P)
    for c in NOSTRIL.get('carve', []):
        d = smax(d, -sd_sphere(P, c, NOSTRIL['r']), 0.006)
    return d


def head_dens(P):
    return 1.0 + 1.6 * np.exp(-((P - np.array([0.0, -0.30, 0.78])) ** 2).sum(1) / 0.11 ** 2)


FACE_Q = np.array([0.0, -0.13, 0.78])          # ray origin for features drawn on the snout


def face_point(x, z, sdf=None):
    """Point of the head surface hit by a ray from inside the snout toward (x, -0.42, z)."""
    return surf_point(sdf or head_sdf, FACE_Q, np.array([x, -0.45, z]) - FACE_Q)


def eye_frame():
    """Eye centre and cap axis of the +X eye."""
    d = sph_dir(EYE_AZ, EYE_EL)
    P = surf_point(head_base, C_H, d)
    n = normal(head_base, P[None, :])[0]
    ax = n * (1 - EYE_TURN) + FWD * EYE_TURN
    ax = unit(ax * np.array([1.0, 1.0, 0.5]))
    E = P - ax * (EYE_R - EYE_PROT)
    return E, ax


def eye_cap(E, ax):
    """Glossy eyeball cap: an exact sphere patch out to EYE_CAP, then a small rounded shoulder that
    turns down into the socket dome (so its outline is a clean circle whatever the skin mesh does)."""
    R, rho = EYE_R, 0.0032
    phi_o = math.radians(EYE_CAP)
    rows = [(phi_o * 0.955 * k / 12, R, 0.0) for k in range(1, 13)]
    for b in (25.0, 50.0, 75.0, 90.0):
        br = math.radians(b)
        rows.append((phi_o - (rho / R) * (1 - math.sin(br)) - 0.045 * phi_o * (1 - b / 90.0), R - rho * (1 - math.cos(br)), br))
    rows.append((phi_o, R - EYE_PAD - 0.004, math.pi / 2))
    e1 = unit(np.cross(ax, Z))
    e2 = np.cross(ax, e1)
    a = TAU * np.arange(48) / 48
    ring_dir = np.cos(a)[:, None] * e1 + np.sin(a)[:, None] * e2
    V, N = [], []
    for phi, r, b in rows:
        rad = math.cos(phi) * ax[None, :] + math.sin(phi) * ring_dir
        tan = -math.sin(phi) * ax[None, :] + math.cos(phi) * ring_dir
        V.append(E + r * rad)
        N.append(math.cos(b) * rad + math.sin(b) * tan)
    Vv, Q, T = ring_mesh(np.array(V), pole0=E + R * ax)
    return Piece(Vv, Q, T, EYE, N=np.vstack([np.array(N).reshape(-1, 3), ax[None, :]]), closed=False, tag='eye')


def visible_dirs(E, R, step=1.0):
    """Unit directions (from the eye centre) whose sphere point lies outside the head skin."""
    th = np.radians(np.arange(step / 2, 180, step))
    ph = np.radians(np.arange(0, 360, step))
    TH, PH = np.meshgrid(th, ph, indexing='ij')
    D = np.stack([np.cos(TH), -np.sin(TH) * np.cos(PH), np.sin(TH) * np.sin(PH)], -1).reshape(-1, 3)
    vis = head_sdf(E + R * D) > -0.0004
    return D[vis], TH.ravel()[vis], PH.ravel()[vis]


def build_lid(E, ax):
    """Upper eyelid of the +X eye, CLOSED: a spherical lune about the X axis through the eye centre.
    theta = polar angle from +X, lam = angle about X (0 = straight ahead, + = up).
    Its lower edge (with a dark lash line) passes just under the glossy cap; the other three edges
    are under the head skin in every lid position."""
    Ro = EYE_R + LID_GAP + LID_TH
    Ri = EYE_R + LID_GAP
    e1 = unit(np.cross(ax, Z))
    e2 = np.cross(ax, e1)
    a = TAU * np.arange(360) / 360
    cap = math.radians(EYE_CAP)
    rimd = math.cos(cap) * ax[None, :] + math.sin(cap) * (np.cos(a)[:, None] * e1 + np.sin(a)[:, None] * e2)
    lam_cap = np.arctan2(rimd[:, 2], -rimd[:, 1])
    l0 = lam_cap.min() - math.radians(4.0)
    D, TH, PH = visible_dirs(E, Ro)
    lam = (PH + math.pi) % TAU - math.pi
    keep = lam > l0
    m = math.radians(7.0)
    th0, th1 = max(TH[keep].min() - m, math.radians(5.0)), min(TH[keep].max() + m, math.radians(175.0))
    l1 = lam.max() + m
    nl, nt = 30, 24
    dl = LID_TH / Ro
    lams = np.concatenate([[l0, l0, l0 + 0.35 * dl], np.linspace(l0 + dl, l1, nl)])
    rads = np.concatenate([[Ri, Ro - 0.55 * LID_TH, Ro - 0.12 * LID_TH], np.full(nl, Ro)])
    ths = np.linspace(th0, th1, nt)
    LA, TT = np.meshgrid(lams, ths, indexing='ij')
    RR = np.repeat(rads[:, None], nt, 1)
    Dg = np.stack([np.cos(TT), -np.sin(TT) * np.cos(LA), np.sin(TT) * np.sin(LA)], -1)
    V = E + RR[..., None] * Dg
    N = Dg.copy()
    down = np.stack([np.zeros_like(TT), np.sin(LA), np.cos(LA)], -1) * -1.0      # -d/dlam direction
    N[0] = down[0]
    N[1] = unit(0.75 * down[1] + 0.25 * Dg[1])
    N[2] = unit(0.35 * down[2] + 0.65 * Dg[2])
    shell = Piece(V.reshape(-1, 3), grid_quads(len(lams), nt), [], SKIN, N=N.reshape(-1, 3), closed=False, tag='lid')
    # lash line: a thin dark bead along the lower edge
    tl = np.linspace(th0, th1, 40)
    ll = l0 + 0.9 * dl
    lash_path = E + (Ro - 0.0008) * np.stack([np.cos(tl), -np.sin(tl) * math.cos(ll), np.sin(tl) * math.sin(ll)], 1)
    th_c = np.arccos(rimd[:, 0])
    fade = smoothstep((tl - (th_c.min() - math.radians(13.0))) / math.radians(9.0)) * \
        smoothstep(((th_c.max() + math.radians(13.0)) - tl) / math.radians(9.0))
    lash = tube(lash_path, 0.0027 * (0.12 + 0.88 * fade), 8, MOUTH, capk=2, ref=X, tag='lash')
    # checks: the cap must be fully covered, the lid's side / top edges must be under the skin
    edge = np.vstack([V[-1], V[3:, 0], V[3:, -1]])
    buried = head_sdf(edge).max()
    covered = (lam_cap.min() > l0) and (lam_cap.max() < l1) and (th_c.min() > th0) and (th_c.max() < th1)
    # sweep the lid open: its top / side edges must stay under the skin all the way, and the fully-open
    # angle is the first one at which the whole lid (lash included) is at least 1.5 mm under the skin
    allv = np.vstack([shell.V, lash.V]) - E

    def rotx(deg):
        r = math.radians(-deg)
        return np.array([[1, 0, 0], [0, math.cos(r), -math.sin(r)], [0, math.sin(r), math.cos(r)]])
    open_deg = int(math.ceil(math.degrees(lam.max() - l0)))
    while head_sdf(E + allv @ rotx(open_deg).T).max() > -0.0015 and open_deg < 175:
        open_deg += 1
    worst_edge = max(head_sdf(E + (edge - E) @ rotx(d).T).max() for d in range(0, open_deg + 1, 5))
    print(f'[lid] swept 0..-{open_deg} deg: hidden edges max sdf {worst_edge * 1e3:.2f} mm (must be < 0); '
          f'fully open: whole lid max sdf {head_sdf(E + allv @ rotx(open_deg).T).max() * 1e3:.2f} mm')
    print(f'[lid] theta {math.degrees(th0):.0f}..{math.degrees(th1):.0f}  lam {math.degrees(l0):.0f}..{math.degrees(l1):.0f} deg; '
          f'cap covered: {covered}; hidden edges max sdf {buried * 1e3:.2f} mm (must be < 0); '
          f'fully open at rotation.x = -{open_deg:.0f} deg')
    return [shell, lash], open_deg


def build_head():
    pieces = []
    # nostril dimples are carved where rays through the upper snout leave the un-carved head
    nos = []
    for s in (1, -1):
        p = face_point(0.034 * s, 0.814, head_base)
        n = normal(head_base, p[None, :])[0]
        nos.append((p, n))
    NOSTRIL['r'] = 0.0115
    NOSTRIL['carve'] = [p + n * 0.0066 for p, n in nos]
    E, ax = eye_frame()
    EYES['c'] = [E, E * MIR]
    skin = sdf_mesh(head_sdf, C_H, 40, SKIN, iters=260, dens=head_dens, tag='head')
    pieces.append(skin)

    # ---- eyes, catch-lights -------------------------------------------------
    print(f'[eye] centre {np.round(E, 4)} axis {np.round(ax, 3)} cap disc radius '
          f'{EYE_R * math.sin(math.radians(EYE_CAP)) * 1e3:.0f} mm')
    e_up = unit(Z - ax * (Z @ ax))
    for s in (1, -1):
        m = np.array([s, 1.0, 1.0])
        Es, axs = E * m, ax * m
        ups, sides = e_up * m, np.cross(e_up * m, axs)      # sides: toward the character's left (+X)
        cap = eye_cap(E, ax)
        pieces.append(cap if s == 1 else cap.mirrored())
        for (du, ds, gr) in ((17.0, 13.0, 11.5), (-15.0, -14.0, 6.0)):
            g = unit(axs + math.tan(math.radians(du)) * ups + math.tan(math.radians(ds)) * sides)
            cap = sphere_cap(Es, g, EYE_R, math.radians(gr), 24, 4, GLINT, tag='glint', occluder=False)
            t = np.arccos(np.clip(cap.N @ g, -1, 1)) / math.radians(gr)
            cap.V = Es + cap.N * (EYE_R - 0.0005 + (GLINT_H + 0.0005) * (1 - t ** 2.4))[:, None]
            pieces.append(cap)

    # ---- blush --------------------------------------------------------------
    for s in (1, -1):
        d = sph_dir(47.0 * s, -22.0)
        p = surf_point(head_sdf, C_H, d)
        n = normal(head_sdf, p[None, :])[0]
        A = unit(np.cross(Z, n))
        B = np.cross(n, A)
        pieces.append(surface_decal(head_sdf, p, A, B, 0.043, 0.027, 0.0016, 0.0006, BLUSH, sectors=32, rings=5, tag='blush'))

    # ---- nostrils -----------------------------------------------------------
    for (p, n), s in zip(nos, (1, -1)):
        # a dark plug sitting in the dimple, its top a little below the surrounding skin
        A = unit(np.cross(Z, n))
        B = np.cross(n, A)
        rot = math.radians(26.0) * s
        A2 = math.cos(rot) * A + math.sin(rot) * B
        B2 = np.cross(n, A2)
        pieces.append(ellipsoid_piece(p - n * 0.0068, (0.0108, 0.0084, 0.0060), np.stack([A2, B2, n], 1), MOUTH, n=4,
                                      tag='nostril'))

    # ---- smile line + fang --------------------------------------------------
    ts = np.linspace(-1, 1, 61)
    pts = []
    for t in ts:
        pts.append(face_point(0.150 * t, 0.746 + 0.026 * abs(t) ** 2.3))
    pts = np.array(pts)
    nn = normal(head_sdf, pts)
    rm = 0.0046 * (0.45 + 0.55 * np.sin(math.pi * (ts + 1) / 2) ** 0.6)
    pieces.append(tube(pts - nn * (rm * 0.35)[:, None], rm, 10, MOUTH, capk=3, ref=Z, tag='mouth'))
    k = int(np.argmin(np.abs(ts - 0.40)))
    fp, fn = pts[k], nn[k]
    fax = unit(-Z + 0.25 * fn)
    fu = np.linspace(0, 1, 9)
    fpath = np.array([fp - fn * 0.0075 - fax * 0.002 + fax * 0.020 * t for t in fu])
    frad = 0.0092 * (1 - 0.60 * fu ** 1.6)
    pieces.append(tube(fpath, frad, 14, TOOTH, capk=4, ref=X, tag='fang'))

    # ---- horns --------------------------------------------------------------
    for s in (1, -1):
        d = sph_dir(90.0 * s, 59.0) + np.array([0, 0.10, 0])
        p = surf_point(head_sdf, C_H, d)
        n = normal(head_sdf, p[None, :])[0]
        ax_h = unit(0.65 * n + 0.55 * Z)
        ctrl = np.array([np.append(p - ax_h * 0.035, 0.046),
                         np.append(p + ax_h * 0.030, 0.039),
                         np.append(p + ax_h * 0.072 + np.array([-0.010 * s, 0.006, 0.0]), 0.0235)])
        c = catmull(ctrl, 12)
        pieces.append(tube(c[:, :3], c[:, 3], 22, HORN, capk=5, ref=Y, tag='horn'))

    # ---- head spine ---------------------------------------------------------
    pieces.append(spine_on(head_sdf, C_H, np.array([0.0, math.cos(math.radians(30)), math.sin(math.radians(30))]),
                           L=0.150, H=0.100, tag='spine_h'))
    lid, open_deg = build_lid(E, ax)
    return pieces, lid, E, open_deg


def spine_cone(p, n, t, L, H, sweep=0.16, thick=0.56, sides=28, tag='spine'):
    """Soft back spine: a round cone (a rounded triangle from the side, tip radius about a quarter of
    the base radius) squashed across the mid-line; it stands on surface point p with outward
    normal n, t points tailward along the back.  Built ring by ring, base buried in the skin."""
    r1 = 0.5 * L
    r2 = 0.24 * r1
    a = p - n * (0.42 * r1)
    b = p + n * (H - r2) + t * (sweep * L)
    e = unit(b - a)
    w = np.cross(e, X)
    ln = np.linalg.norm(b - a)
    al = math.asin((r1 - r2) / ln)                 # half-angle of the tangent cone
    ft = math.pi / 2 - al                          # polar angle (from the tip) where the caps meet the cone
    prof = [(ln + r2 * math.cos(f), r2 * math.sin(f)) for f in ft * np.arange(1, 5) / 4]
    p0 = np.array(prof[-1])
    p1 = np.array([r1 * math.cos(ft), r1 * math.sin(ft)])
    prof += [tuple(p0 + (p1 - p0) * k / 7) for k in range(1, 8)]
    prof += [(r1 * math.cos(f), r1 * math.sin(f)) for f in ft + (math.pi - ft) * np.arange(1, 6) / 6]
    ang = TAU * np.arange(sides) / sides
    rings = [a + ax * e + rr * (np.cos(ang)[:, None] * w + thick * np.sin(ang)[:, None] * X) for ax, rr in prof]
    V, Q, T = ring_mesh(np.array(rings), pole0=b + e * r2, pole1=a - e * r1)
    return Piece(V, Q, T, SPINE, tag=tag)


def spine_on(sdf, origin, direction, L, H, tag='spine'):
    """Spine standing on the mid-line (YZ plane) of an SDF surface, where the ray from origin leaves it."""
    p = surf_point(sdf, origin, direction)
    n = normal(sdf, p[None, :])[0]
    n = unit(np.array([0.0, n[1], n[2]]))
    t = np.array([0.0, n[2], -n[1]])              # along the back, pointing down / tailward
    return spine_cone(p, n, t, L, H, tag=tag)


# =============================================================================
# BODY
# =============================================================================
def body_sdf(P):
    return smin(sd_ellipsoid(P, BELLY_C, BELLY_R), sd_ellipsoid(P, CHEST_C, CHEST_R), 0.10)


def belly_plate():
    """Cream panel: a raised, softly segmented plate that follows the front of the body."""
    NU, NT = 26, 100
    edge = np.array([0.90, 0.93, 0.955, 0.975, 0.99, 1.0])

    def graded(n):
        core = np.linspace(-0.86, 0.86, n)
        return np.concatenate([-edge[::-1], core, edge])
    us, ts = graded(NU), graded(NT)
    S, T = np.meshgrid(us, ts, indexing='xy')          # rows = t (height), columns = s (across)
    m = np.maximum(np.abs(S), np.abs(T))
    ms = np.maximum(m, 1e-9)
    pw = 3.6
    f = 1.0 / (np.abs(S / ms) ** pw + np.abs(T / ms) ** pw) ** (1.0 / pw)
    a, b = S * f, T * f
    AW, BC, BW = math.radians(47.0), math.radians(-9.5), math.radians(59.0)
    alpha = a * AW * (1.0 - 0.10 * b)
    beta = BC + b * BW
    D = np.stack([np.sin(alpha) * np.cos(beta), -np.cos(alpha) * np.cos(beta), np.sin(beta)], -1).reshape(-1, 3)
    P = BODY_RAY_C + D * ray_hit(body_sdf, BODY_RAY_C, D)[:, None]
    Nb = normal(body_sdf, P)
    e = (1 - m).ravel()
    lip = smoothstep(e / 0.085)
    # five soft cushions separated by four grooves that sag a little toward the sides
    bb = (b + 0.07 * a * a).ravel()
    frac = (np.clip(bb, -1, 1) + 1) / 2 * 5.0
    v = 0.5 * (1 - np.cos(TAU * frac))
    hgt = -0.0016 + lip * (0.0016 + 0.0030 + 0.0042 * v ** 0.62)
    V = (P + Nb * hgt[:, None]).reshape(len(ts), len(us), 3)
    gu = np.gradient(V, axis=1)
    gt = np.gradient(V, axis=0)
    N = unit(np.cross(gu, gt).reshape(-1, 3))
    N *= np.sign((N * Nb).sum(1))[:, None]
    return Piece(V.reshape(-1, 3), grid_quads(len(ts), len(us)), [], BELLY, N=N, closed=False, tag='belly')


def build_body():
    pieces = [sdf_mesh(body_sdf, BODY_RAY_C, 28, SKIN, iters=120, tag='body'), belly_plate()]
    for zc, L, H in ((0.522, 0.122, 0.082), (0.405, 0.102, 0.068)):
        o = np.array([0.0, 0.0, zc])
        pieces.append(spine_on(body_sdf, o, Y, L=L, H=H, tag='spine_b'))
    return pieces


# =============================================================================
# LEGS, ARMS
# =============================================================================
def rotz(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1.0]])


FOOT_R = rotz(TOE_OUT)                 # columns: foot-local axes in world (+X leg)
FOOT_O = np.array([ANKLE[0], ANKLE[1], 0.0])
TOES = [(-0.052, -0.158, 0.036), (0.0, -0.172, 0.037), (0.052, -0.158, 0.036)]


def leg_sdf(P):
    d = smin(sd_sphere(P, HIP, HIP_R), sd_rcone(P, HIP, ANKLE, 0.098, 0.083), 0.03)
    q = (P - FOOT_O) @ FOOT_R
    foot = sd_ellipsoid(q, np.array([0.0, -0.066, 0.043]), np.array([0.089, 0.126, 0.063]))
    for c in TOES:
        foot = smin(foot, sd_ellipsoid(q, np.array(c), np.array([0.031, 0.041, 0.034])), 0.016)
    d = smin(d, foot, 0.05)
    return smax(d, -P[:, 2], 0.016)


def leg_dens(P):
    c = FOOT_O + FOOT_R @ np.array([0.0, -0.16, 0.04])
    return 1.0 + 1.5 * np.exp(-((P - c) ** 2).sum(1) / 0.08 ** 2)


def build_leg():
    pieces = [sdf_mesh(leg_sdf, np.array([0.147, -0.030, 0.150]), 20, SKIN, iters=500, dens=leg_dens,
                       init=((0.105, 0.150, 0.180), np.eye(3)), tag='leg')]
    for c in TOES:
        cc = FOOT_O + FOOT_R @ (np.array(c) + np.array([0.0, -0.034, -0.004]))
        pieces.append(ellipsoid_piece(cc, (0.0165, 0.0135, 0.0140), FOOT_R, CLAW, n=4, tag='claw'))
    return pieces


ARM_D = unit(np.array([math.sin(ARM_A), -0.10, -math.cos(ARM_A)]))
ARM_FB = unit(FWD - ARM_D * (FWD @ ARM_D))          # across the hand, toward the front
ARM_LN = np.cross(ARM_D, ARM_FB)                    # through the palm
HAND_ROLL = math.radians(68.0)                      # turn the mitten so its three fingers fan out sideways:
ARM_FB, ARM_LN = (math.cos(HAND_ROLL) * ARM_FB + math.sin(HAND_ROLL) * ARM_LN,     # they read from the front
                  math.cos(HAND_ROLL) * ARM_LN - math.sin(HAND_ROLL) * ARM_FB)     # and from behind
ARM_FRAME = np.stack([ARM_LN, ARM_FB, ARM_D], 1)
HAND_C = SHOULDER + 0.190 * ARM_D
FINGERS = [(-0.040, 0.047), (0.0, 0.060), (0.040, 0.047)]


def arm_sdf(P):
    d = smin(sd_sphere(P, SHOULDER, SHOULDER_R), sd_rcone(P, SHOULDER, SHOULDER + 0.15 * ARM_D, 0.056, 0.049), 0.02)
    d = smin(d, sd_ellipsoid(P, HAND_C, np.array([0.046, 0.064, 0.058]), ARM_FRAME), 0.035)
    for off, along in FINGERS:
        d = smin(d, sd_sphere(P, HAND_C + along * ARM_D + off * ARM_FB, 0.0225), 0.009)
    return d


def arm_dens(P):
    return 1.0 + 1.6 * np.exp(-((P - (HAND_C + 0.05 * ARM_D)) ** 2).sum(1) / 0.07 ** 2)


def build_arm():
    return [sdf_mesh(arm_sdf, SHOULDER + 0.105 * ARM_D, 16, SKIN, iters=500, dens=arm_dens,
                     init=((0.062, 0.068, 0.185), ARM_FRAME), tag='arm')]


# =============================================================================
# TAIL, WINGS
# =============================================================================
def build_tail():
    ctrl = np.array([
        [0.0, 0.150, 0.262, TAIL_R0],
        [0.0, 0.262, 0.222, 0.093],
        [0.0, 0.372, 0.214, 0.071],
        [0.0, 0.468, 0.262, 0.050],
        [0.0, 0.522, 0.345, 0.034],
    ])
    c = catmull(ctrl, 30)
    path, rad = c[:, :3], c[:, 3]
    pieces = [tube(path, rad, 32, SKIN, capk=6, ref=Z, tag='tail')]
    T = unit(np.gradient(path, axis=0))
    for u, L, H in ((0.30, 0.080, 0.054), (0.58, 0.062, 0.042)):
        i = int(round(u * (len(path) - 1)))
        t = T[i]
        up = unit(np.array([0.0, -t[2], t[1]]))               # dorsal normal in the YZ plane
        if up[2] < 0:
            up = -up
        pieces.append(spine_cone(path[i] + up * rad[i], up, t, L, H, sides=22, tag='spine_t'))
    # spade / leaf tip: its face is tilted up toward a camera behind and above
    A = T[-1]
    Ls, Ws = 0.178, 0.083
    tt = np.linspace(0.0, 1.0, 60)
    w = Ws * np.sin(math.pi * tt ** 0.58) ** 0.85
    out = np.vstack([np.stack([tt * Ls, w], 1), np.stack([tt[::-1] * Ls, -w[::-1]], 1)[1:-1]])
    out = chaikin(out, 2)
    o = path[-1] - A * 0.020
    pieces.append(pillow(out, (0.40 * Ls, 0.0), (o, A, X), 0.0215, SPINE, sectors=56, K=7, p=2.0, tag='spade'))
    return pieces


def wing_frame():
    p = surf_point(body_sdf, np.array([WING_X, 0.0, WING_Z]), Y)
    n = normal(body_sdf, p[None, :])[0]
    root = p - n * 0.012
    sweep, dih, tilt = math.radians(36.0), math.radians(12.0), math.radians(16.0)
    U = np.array([math.cos(sweep) * math.cos(dih), math.sin(sweep) * math.cos(dih), math.sin(dih)])
    V0 = np.array([0.0, math.sin(tilt), math.cos(tilt)])
    V = unit(V0 - U * (U @ V0))
    return root, U, V


def build_wing():
    root, U, V = wing_frame()
    Wn = np.cross(U, V)

    def to3(p2):
        p2 = np.atleast_2d(p2)
        return root + p2[:, :1] * U + p2[:, 1:2] * V
    k = 1.14
    O = np.array([0.0, 0.0])
    Wp = np.array([0.070, 0.102]) * k       # wrist
    T1 = np.array([0.202, 0.108]) * k       # three finger tips
    T2 = np.array([0.178, 0.012]) * k
    T3 = np.array([0.098, -0.036]) * k
    R1 = np.array([0.016, -0.014])

    def scallop(a, b, n=12, depth=0.30):
        mid = 0.5 * (a + b)
        return bezier2(a, mid + depth * (Wp - mid), b, n)
    lead = bezier2(Wp, 0.5 * (Wp + T1) + np.array([0.0, 0.016]), T1, 14)
    outline = np.vstack([np.linspace(O, Wp, 8, endpoint=False), lead, scallop(T1, T2), scallop(T2, T3),
                         scallop(T3, R1, depth=0.22), np.linspace(R1, O, 3, endpoint=False)])
    pieces = [pillow(outline, (0.110, 0.056), (root, U, V), 0.0068, WING, sectors=72, K=4, p=2.2, tag='membrane')]

    def bone(p2, r0, r1, n, cap0=True):
        p3 = to3(p2)
        return tube(p3, np.linspace(r0, r1, len(p3)), 14, SKIN, cap0=cap0, capk=3, ref=Wn, tag='bone')
    pieces.append(bone(np.linspace(O, Wp, 8), 0.0250, 0.0175, 8))
    pieces.append(bone(np.vstack([lead, T1[None, :]]), 0.0160, 0.0095, 10))
    pieces.append(bone(np.linspace(Wp, T2, 9), 0.0135, 0.0085, 9))
    pieces.append(bone(np.linspace(Wp, T3, 9), 0.0135, 0.0085, 9))
    return pieces, root


# =============================================================================
# AMBIENT OCCLUSION (vertex colours)
# =============================================================================
def sphere_dirs(n):
    i = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * i / n)
    th = math.pi * (1 + 5 ** 0.5) * i
    return np.stack([np.cos(th) * np.sin(phi), np.sin(th) * np.sin(phi), np.cos(phi)], -1)


def bvh_of(piece_list):
    V, F = [], []
    b = 0
    for p in piece_list:
        V.append(p.V)
        F.append(p.tris() + b)
        b += len(p.V)
    V = np.vstack(V)
    F = np.vstack(F)
    verts = [tuple(v) for v in V]
    polys = [tuple(int(i) for i in f) for f in F]
    return BVHTree.FromPolygons(verts, polys, all_triangles=False, epsilon=0.0)


def bake_ao(parts, pivots, ndirs=96, d_self=0.25, d_other=0.40, w_other=0.80):
    """Soft per-vertex AO.  Self occlusion at full weight; other parts at reduced weight, faded out
    near each part's own joint so a rotating limb never shows a baked dark ring, and ignored for
    vertices that are buried inside another part (ball-in-socket roots).  No ground: the feet leave
    it all the time.  Lids only shade themselves and shade nothing else."""
    t0 = time.time()
    D = sphere_dirs(ndirs)
    Dv = [Vector(d) for d in D]
    joint_r = {'head': 0.17, 'arm_L': 0.085, 'arm_R': 0.085, 'leg_L': 0.14, 'leg_R': 0.14, 'tail': 0.14,
               'wing_L': 0.04, 'wing_R': 0.04}
    names = list(parts.keys())
    self_bvh = {n: bvh_of([p for p in parts[n] if p.occluder]) for n in names}
    for name in names:
        lid = name.startswith('lid')
        if not lid:
            others = [p for m in names if m != name and not m.startswith('lid') for p in parts[m] if p.occluder]
            ob = bvh_of(others)
        sb = self_bvh[name]
        for pc in parts[name]:
            cosm = pc.N @ D.T
            org = pc.V + pc.N * 0.0025
            if name in joint_r:
                dist = np.linalg.norm(pc.V - pivots[name], axis=1)
                fade = smoothstep((dist - 0.85 * joint_r[name]) / (0.9 * joint_r[name]))
            else:
                fade = np.ones(len(pc.V))
            ao = np.ones(len(pc.V))
            for i in range(len(pc.V)):
                idx = np.nonzero(cosm[i] > 0.10)[0]
                o = Vector(org[i])
                occ_s = np.zeros(len(idx))
                occ_o = np.zeros(len(idx))
                back = hits = 0
                for j, k in enumerate(idx):
                    loc, nrm, fi, dist = sb.ray_cast(o, Dv[k], d_self)
                    if loc is not None:
                        occ_s[j] = 1.0 - (dist / d_self) ** 2
                    if not lid:
                        loc, nrm, fi, dist = ob.ray_cast(o, Dv[k], d_other)
                        if loc is not None:
                            hits += 1
                            if nrm.dot(Dv[k]) > 0.0:
                                back += 1
                            occ_o[j] = 1.0 - (dist / d_other) ** 2
                w = cosm[i][idx]
                if hits >= 3 and back > 0.5 * hits:
                    occ_o[:] = 0.0                       # buried inside a neighbouring part
                occ = np.maximum(occ_s, occ_o * w_other * fade[i])
                ao[i] = 1.0 - float((occ * w).sum() / max(w.sum(), 1e-9))
            # a little smoothing over the mesh
            E = pc.edges()
            for _ in range(2):
                acc = np.bincount(E[:, 0], ao[E[:, 1]], len(ao)) + np.bincount(E[:, 1], ao[E[:, 0]], len(ao))
                cnt = np.bincount(E[:, 0], None, len(ao)) + np.bincount(E[:, 1], None, len(ao))
                ao = 0.5 * ao + 0.5 * acc / np.maximum(cnt, 1)
            pc.ao = 0.40 + 0.60 * np.clip(ao, 0, 1) ** 1.35
            if pc.mat == GLINT:
                pc.ao[:] = 1.0                           # catch-lights stay pure white
    print(f'[ao] baked {sum(len(p.V) for n in names for p in parts[n])} vertices in {time.time() - t0:.1f}s')


# =============================================================================
# BLENDER OBJECTS, EXPORT, VALIDATION
# =============================================================================
def make_materials():
    out = {}
    for name in MATS:
        col, metal, rough = MAT_DEFS[name]
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        b = m.node_tree.nodes.get('Principled BSDF')
        b.inputs['Base Color'].default_value = (*col, 1.0)
        b.inputs['Metallic'].default_value = metal
        b.inputs['Roughness'].default_value = rough
        m.use_backface_culling = True            # exported as single-sided: every shell is wound outward
        out[name] = m
    return out


def to_object(name, pieces, pivot, mats, with_ao, extras=None):
    V = np.vstack([p.V for p in pieces]) - pivot
    N = np.vstack([p.N for p in pieces])
    faces, mi = [], []
    used = [m for m in MATS if any(p.mat == m for p in pieces)]
    b = 0
    for p in pieces:
        k = used.index(p.mat)
        for q in (p.Q + b):
            faces.append(tuple(int(i) for i in q))
        for t in (p.T + b):
            faces.append(tuple(int(i) for i in t))
        mi += [k] * (len(p.Q) + len(p.T))
        b += len(p.V)
    me = bpy.data.meshes.new(name)
    me.from_pydata(V.tolist(), [], faces)
    for m in used:
        me.materials.append(mats[m])
    me.polygons.foreach_set('material_index', np.array(mi, dtype=np.int32))
    me.polygons.foreach_set('use_smooth', np.ones(len(faces), dtype=bool))
    me.update()
    assert len(me.polygons) == len(faces) and len(me.vertices) == len(V)
    me.normals_split_custom_set_from_vertices(N.tolist())
    if with_ao:
        ao = np.concatenate([p.ao for p in pieces])
        attr = me.color_attributes.new(name='Color', type='BYTE_COLOR', domain='POINT')
        col = np.ones((len(V), 4))
        col[:, 0] = col[:, 1] = col[:, 2] = ao
        attr.data.foreach_set('color', col.reshape(-1))
        me.color_attributes.active_color = attr
        try:
            me.color_attributes.render_color_index = 0
        except Exception:
            pass
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    ob.location = Vector(pivot)
    if extras:
        for k, v in extras.items():
            ob[k] = v
    return ob


def export_glb(objs, path, with_ao):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True,
                              use_selection=True, export_vertex_color='ACTIVE' if with_ao else 'NONE',
                              export_all_vertex_colors=False,
                              export_active_vertex_color_when_no_material=True, export_normals=True,
                              export_tangents=False, export_texcoords=False, export_cameras=False,
                              export_lights=False, export_animations=False, export_skins=False,
                              export_morph=False, export_draco_mesh_compression_enable=False, export_extras=True)


def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    ln, _ = struct.unpack('<II', data[12:20])
    J = json.loads(data[20:20 + ln])
    off = 20 + ln
    bl, _ = struct.unpack('<II', data[off:off + 8])
    return J, data[off + 8:off + 8 + bl]


def validate(path):
    """Parse the GLB (no Blender involved) and print what the game will get."""
    J, B = read_glb(path)
    acc, bvs = J['accessors'], J['bufferViews']
    ok = True
    scene_nodes = J['scenes'][J.get('scene', 0)]['nodes']
    names = [J['nodes'][i]['name'] for i in scene_nodes]
    want = ['body', 'head', 'arm_L', 'arm_R', 'leg_L', 'leg_R', 'tail', 'wing_L', 'wing_R', 'lid_L', 'lid_R']
    print('[glb] root nodes:', names)
    ok &= sorted(names) == sorted(want) and len(J['nodes']) == len(want)
    print('[glb] materials:')
    for m in J['materials']:
        pbr = m.get('pbrMetallicRoughness', {})
        print(f"        {m['name']:13s} baseColorFactor {[round(c, 3) for c in pbr.get('baseColorFactor', [1, 1, 1, 1])]} "
              f"metallic {pbr.get('metallicFactor', 1)} roughness {round(pbr.get('roughnessFactor', 1), 3)}"
              f"{' TEXTURED' if 'baseColorTexture' in pbr else ''}")
    ok &= set(m['name'] for m in J['materials']) <= set(MATS)
    lo, hi = np.full(3, 1e9), np.full(3, -1e9)
    tris = 0
    attrs = set()
    info = {}
    for i in scene_nodes:
        nd = J['nodes'][i]
        tr = np.array(nd.get('translation', [0, 0, 0]), float)
        clean = 'rotation' not in nd and 'scale' not in nd and 'children' not in nd and 'skin' not in nd
        ok &= clean
        mesh = J['meshes'][nd['mesh']]
        ok &= 'weights' not in mesh and all('targets' not in p for p in mesh['primitives'])
        nt = 0
        nlo, nhi = np.full(3, 1e9), np.full(3, -1e9)
        mats = []
        for p in mesh['primitives']:
            attrs |= set(p['attributes'].keys())
            nt += acc[p['indices']]['count'] // 3
            a = acc[p['attributes']['POSITION']]
            nlo = np.minimum(nlo, np.array(a['min']) + tr)
            nhi = np.maximum(nhi, np.array(a['max']) + tr)
            mats.append(J['materials'][p['material']]['name'])
        tris += nt
        lo, hi = np.minimum(lo, nlo), np.maximum(hi, nhi)
        info[nd['name']] = dict(translation=[round(float(x), 4) for x in tr], tris=nt,
                                min=[round(float(x), 3) for x in nlo], max=[round(float(x), 3) for x in nhi])
        print(f"[glb] {nd['name']:7s} translation {info[nd['name']]['translation']}  tris {nt:6d}  "
              f"world min {info[nd['name']]['min']} max {info[nd['name']]['max']}  {'ok' if clean else 'HAS ROT/SCALE/CHILDREN'}")
        print(f"              materials {mats}")
    print(f'[glb] attributes {sorted(attrs)}  animations: {len(J.get("animations", []))}  skins: {len(J.get("skins", []))}'
          f'  draco: {"KHR_draco_mesh_compression" in J.get("extensionsUsed", [])}')
    print(f'[glb] triangles {tris}   bbox (Y up) min {np.round(lo, 4).tolist()} max {np.round(hi, 4).tolist()}'
          f'   height {hi[1] - lo[1]:.4f}')

    # read the binary payload: real positions, unit normals, vertex colour range, index sanity
    def arr(i):
        a = acc[i]
        bv = bvs[a['bufferView']]
        dt = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}[a['componentType']]
        nc = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[a['type']]
        off = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        stride = bv.get('byteStride', 0)
        if stride and stride != np.dtype(dt).itemsize * nc:
            raw = np.frombuffer(B, np.uint8, stride * a['count'], off).reshape(a['count'], stride)
            out = np.frombuffer(raw[:, :np.dtype(dt).itemsize * nc].tobytes(), dt).reshape(a['count'], nc)
        else:
            out = np.frombuffer(B, dt, a['count'] * nc, off).reshape(a['count'], nc)
        if a.get('normalized'):
            out = out.astype(np.float64) / np.iinfo(dt).max
        return out
    nl_min, nl_max, cmin, cmax, csum, cn, grey, nverts = 9.0, 0.0, 9.0, 0.0, 0.0, 0, 0.0, 0
    blo, bhi = np.full(3, 1e9), np.full(3, -1e9)
    for i in scene_nodes:
        nd = J['nodes'][i]
        tr = np.array(nd.get('translation', [0, 0, 0]), float)
        for p in J['meshes'][nd['mesh']]['primitives']:
            P = arr(p['attributes']['POSITION']).astype(np.float64) + tr
            idx = arr(p['indices'])
            ok &= int(idx.max()) < len(P) and p.get('mode', 4) == 4
            nverts += len(P)
            blo, bhi = np.minimum(blo, P.min(0)), np.maximum(bhi, P.max(0))
            ln = np.linalg.norm(arr(p['attributes']['NORMAL']).astype(np.float64), axis=1)
            nl_min, nl_max = min(nl_min, ln.min()), max(nl_max, ln.max())
            if 'COLOR_0' in p['attributes']:
                C = arr(p['attributes']['COLOR_0'])[:, :3].astype(np.float64)
                cmin, cmax = min(cmin, C.min()), max(cmax, C.max())
                csum += C[:, 0].sum()
                cn += len(C)
                grey = max(grey, np.abs(C - C[:, :1]).max())
    print(f'[glb] buffer check: {nverts} vertices, bbox from data min {np.round(blo, 4).tolist()} max {np.round(bhi, 4).tolist()}, '
          f'normal length {nl_min:.3f}..{nl_max:.3f}')
    if cn:
        print(f'[glb] COLOR_0 (baked AO): min {cmin:.3f} max {cmax:.3f} mean {csum / cn:.3f}, max channel spread {grey:.4f} (grey)')
    ok &= abs(nl_min - 1) < 0.02 and abs(nl_max - 1) < 0.02 and np.allclose(blo, lo, atol=1e-4) and np.allclose(bhi, hi, atol=1e-4)
    # orientation: snout toward +Z, left parts at +X, soles at Y=0
    facing = info['head']['max'][2] > -info['head']['min'][2] + 0.03 and info['tail']['min'][2] < -0.25
    left = info['arm_L']['translation'][0] > 0.05 and info['leg_L']['translation'][0] > 0.05 \
        and info['lid_L']['translation'][0] > 0.05 and info['wing_L']['translation'][0] > 0.02
    ok &= facing and left and abs(lo[1]) < 1e-3 and abs(hi[1] - lo[1] - HEIGHT) < 2e-3 and 40000 <= tris <= 90000
    ok &= not J.get('animations') and not J.get('skins')
    print(f'[check] faces +Z: {facing}   _L at +X: {left}   soles at Y=0: {abs(lo[1]) < 1e-3}   '
          f'budget 40k-90k: {40000 <= tris <= 90000}   ALL OK: {bool(ok)}')
    return info, tris, bool(ok)


def build_all():
    """Returns ({object name: [pieces]}, {object name: pivot}, extra info), all in final (scaled) units."""
    t0 = time.time()
    head, lid, eye_c, open_deg = build_head()
    body = build_body()
    leg = build_leg()
    arm = build_arm()
    tail = build_tail()
    wing, wing_root = build_wing()
    parts = {
        'body': body, 'head': head,
        'arm_L': arm, 'arm_R': [p.mirrored() for p in arm],
        'leg_L': leg, 'leg_R': [p.mirrored() for p in leg],
        'tail': tail,
        'wing_L': wing, 'wing_R': [p.mirrored() for p in wing],
        'lid_L': lid, 'lid_R': [p.mirrored() for p in lid],
    }
    pivots = {
        'body': PELVIS, 'head': NECK,
        'arm_L': SHOULDER, 'arm_R': SHOULDER * MIR,
        'leg_L': HIP, 'leg_R': HIP * MIR,
        'tail': TAIL_ROOT,
        'wing_L': wing_root, 'wing_R': wing_root * MIR,
        'lid_L': eye_c, 'lid_R': eye_c * MIR,
    }
    allv = np.vstack([p.V for ps in parts.values() for p in ps])
    zmin, zmax = allv[:, 2].min(), allv[:, 2].max()
    s = HEIGHT / (zmax - zmin)
    print(f'[build] design height {zmax - zmin:.4f} (z {zmin:.4f}..{zmax:.4f}) -> scale {s:.4f}')
    for ps in parts.values():
        for p in ps:
            p.V = (p.V - np.array([0, 0, zmin])) * s
    pivots = {k: (np.asarray(v, float) - np.array([0, 0, zmin])) * s for k, v in pivots.items()}
    tri = {k: sum(p.tri_count() for p in ps) for k, ps in parts.items()}
    print('[build] triangles by part:', tri, ' total', sum(tri.values()), f'({time.time() - t0:.1f}s)')
    return parts, pivots, dict(lid_open_deg=open_deg, scale=s)


def main():
    args = sys.argv[1:]
    t0 = time.time()
    bpy.ops.wm.read_factory_settings(use_empty=True)
    mats = make_materials()
    parts, pivots, extra = build_all()
    with_ao = '--no-ao' not in args
    if with_ao:
        bake_ao(parts, pivots)
    lid_x = {'open_rotation_x_deg': -round(extra['lid_open_deg'], 1)}
    objs = [to_object(name, parts[name], pivots[name], mats, with_ao, lid_x if name.startswith('lid') else None)
            for name in parts]
    if '--no-export' not in args:
        export_glb(objs, OUT_GLB, with_ao)
        print(f'[export] {OUT_GLB}  {os.path.getsize(OUT_GLB) / 1e6:.2f} MB')
        validate(OUT_GLB)
    print(f'[info] lids are modelled closed; fully open at rotation.x = -{extra["lid_open_deg"]:.0f} deg')
    print(f'[done] {time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
