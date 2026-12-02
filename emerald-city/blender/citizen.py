#!/usr/bin/env python
"""Citizen (pedestrian) mesh for the Emerald City game - stylised adult in Pacific-Northwest clothes.

Run end to end:   /home/user/.bpy/bin/python citizen.py [--no-ao] [--no-export]
(set CITIZEN_GLB=/some/path.glb to export a work-in-progress somewhere else; citizen_review.py follows it)

Everything is generated procedurally (numpy lofts + small signed-distance-field sculpts that are
sampled onto quad grids), deterministic and re-runnable.  One object / mesh / material `citizen`,
exported to assets/citizen.glb with POSITION, NORMAL, COLOR_0 only.  Review renders: citizen_review.py.

MODEL SPACE in this file is GAME space: metres, +Y up, +Z = facing direction, +X = the character's
own LEFT, feet on Y=0, origin on the ground between the feet.  (Blender: (x, -z, y), the glTF
exporter turns that back into game space.)

RIG CONTRACT (rigid per-vertex limbs, the shader rotates each limb about the X axis through a pivot
at height Y and depth Z=0):
    COLOR_0.r = limb / 16      COLOR_0.g = zone / 16      COLOR_0.b = baked AO (1 = open)   a = 1
    (exported as normalised 16-bit; decode with floor(c * 16.0 + 0.5))
    limbs: 0 torso/pelvis/neck/head  1 L upper arm  2 L forearm+hand  3 R upper arm  4 R forearm+hand
           5 L thigh  6 L shin+foot  7 R thigh  8 R shin+foot
    zones: 0 skin  1 jacket  2 trousers  3 near-black  4 short hair (+brows)  5 backpack  6 long hair
           7 beanie  8 coffee cup (limb 4)  9 glasses  10 scarf  11 white (eye whites, soles, cords, cup lid)
    pivots: see SHOULDER_Y, ELBOW_Y, HIP_Y, KNEE_Y, ARM_X, LEG_X below.
Every joint is a ball in a socket: both segments end in a spheroid of revolution about the pivot's
X axis, so rotating the child never opens a gap.  Vertices on the elbow / knee rings carry the same
radial normal on both segments, so the limb shades as one piece when straight.

Notes for the shader:
  * the cup's LID is zone 11 on limb 4 - the only zone-11 vertices on limb 4 - hide it with the cup.
  * the cup is modelled for the carry pose: it stands upright when shoulder + elbow rotation sum to
    -90 deg (the game's -0.25 - 1.25 rad); with the arm hanging it lies level in the hand.  The relaxed curl of
    the fingers IS the grip on the cup (four fingers round it, thumb on the lid), so nothing changes when it hides.
  * all faces are exported as triangles chosen here (see triangulate()), every shell faces outward.
  * the baked AO only contains occlusion that survives animation: each limb by itself, plus half
    strength from other limbs where the vertex is not buried in them; kit pieces see the body, the
    body never sees kit.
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
OUT_GLB = os.environ.get('CITIZEN_GLB') or os.path.normpath(os.path.join(HERE, '..', 'assets', 'citizen.glb'))   # env: work-in-progress exports
PI = math.pi
TAU = 2 * math.pi
RAD = PI / 180.0

# =============================================================================
# RIG / PROPORTION SHEET (game space, metres)
# =============================================================================
HEIGHT = 1.72
SHOULDER_Y = 1.340          # upper-arm pivot height
ELBOW_Y = 1.072             # forearm pivot height
HIP_Y = 0.900               # thigh pivot height
KNEE_Y = 0.490              # shin pivot height
ARM_X = 0.178               # arm axis (vertical line x = +-ARM_X, z = 0)
LEG_X = 0.079               # leg axis (vertical line x = +-LEG_X, z = 0)
WRIST_Y = 0.832
HEAD_C = np.array([0.0, 1.585, 0.010])      # ray centre of the head sculpt (head space)
HEAD_OFF = np.array([0.0, 0.0, 0.016])      # head space -> model space: the head sits forward of the shoulders
TORSO_LEAN = 0.011                          # the chest sits this far forward of the hip / shoulder pivots
CHILD_CAP = 0.94            # the child's hidden joint cap is this much smaller than the parent's, so it never shows through its facets

LIMB_NAMES = ['torso', 'L upper arm', 'L forearm', 'R upper arm', 'R forearm', 'L thigh', 'L shin', 'R thigh', 'R shin']
ZONE_NAMES = ['skin', 'jacket', 'trousers', 'dark', 'hair', 'backpack', 'long hair', 'beanie', 'cup', 'glasses',
              'scarf', 'white']
KIT_ZONES = (5, 6, 7, 8, 9, 10)


# =============================================================================
# small numeric helpers
# =============================================================================
def unit(v):
    v = np.asarray(v, float)
    return v / np.maximum(np.linalg.norm(v, axis=-1, keepdims=True), 1e-12)


def smoothstep(a, b, x):
    t = np.clip((np.asarray(x, float) - a) / (b - a), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def G(x, x0, s):
    return np.exp(-((np.asarray(x, float) - x0) / s) ** 2)


def wrap_pi(a):
    return (np.asarray(a, float) + PI) % TAU - PI


def pchip(xk, yk, x):
    """Monotone cubic interpolation (Fritsch-Carlson), clamped outside the key range."""
    xk = np.asarray(xk, float)
    yk = np.asarray(yk, float)
    x = np.clip(np.asarray(x, float), xk[0], xk[-1])
    h = np.diff(xk)
    d = np.diff(yk) / h
    m = np.zeros_like(yk)
    m[0], m[-1] = d[0], d[-1]
    for k in range(1, len(xk) - 1):
        if d[k - 1] * d[k] > 0:
            w1 = 2 * h[k] + h[k - 1]
            w2 = h[k] + 2 * h[k - 1]
            m[k] = (w1 + w2) / (w1 / d[k - 1] + w2 / d[k])
    i = np.clip(np.searchsorted(xk, x, side='right') - 1, 0, len(xk) - 2)
    t = (x - xk[i]) / h[i]
    t2, t3 = t * t, t * t * t
    return ((2 * t3 - 3 * t2 + 1) * yk[i] + (t3 - 2 * t2 + t) * h[i] * m[i]
            + (-2 * t3 + 3 * t2) * yk[i + 1] + (t3 - t2) * h[i] * m[i + 1])


# ---- signed distance fields (p has shape (..., 3)) --------------------------
def sd_sphere(p, c, r):
    return np.linalg.norm(p - np.asarray(c, float), axis=-1) - r


def sd_ellipsoid(p, c, r):
    r = np.asarray(r, float)
    q = (p - np.asarray(c, float)) / r
    k0 = np.linalg.norm(q, axis=-1)
    k1 = np.linalg.norm(q / r, axis=-1)
    return k0 * (k0 - 1.0) / np.maximum(k1, 1e-9)


def sd_capsule(p, a, b, ra, rb=None):
    a = np.asarray(a, float)
    b = np.asarray(b, float)
    rb = ra if rb is None else rb
    pa = p - a
    ba = b - a
    h = np.clip((pa @ ba) / (ba @ ba), 0.0, 1.0)
    return np.linalg.norm(pa - ba * h[..., None], axis=-1) - (ra + (rb - ra) * h)


def sd_rbox(p, c, half, r):
    q = np.abs(p - np.asarray(c, float)) - (np.asarray(half, float) - r)
    return np.linalg.norm(np.maximum(q, 0.0), axis=-1) + np.minimum(q.max(-1), 0.0) - r


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0.0, 1.0)
    return b * (1 - h) + a * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def cast(sdf, O, D, tmax, n=72, outward=True, iters=22):
    """First surface crossing along O + t D, t in [0, tmax].
    outward=True: O is inside, find the first exit.  outward=False: O is outside, find the first entry.
    Returns (t, hit).  Rays without a crossing return tmax."""
    O = np.asarray(O, float)
    D = np.asarray(D, float)
    shp = np.broadcast_shapes(O.shape, D.shape)[:-1]
    O = np.broadcast_to(O, shp + (3,)).reshape(-1, 3)
    D = np.broadcast_to(D, shp + (3,)).reshape(-1, 3)
    tm = np.broadcast_to(np.asarray(tmax, float), shp).reshape(-1)
    ts = np.linspace(0.0, 1.0, n)
    P = O[:, None, :] + D[:, None, :] * (tm[:, None] * ts[None, :])[..., None]
    ins = sdf(P) < 0
    cross = (ins[:, :-1] & ~ins[:, 1:]) if outward else (~ins[:, :-1] & ins[:, 1:])
    has = cross.any(1)
    i = cross.argmax(1)
    lo = ts[i] * tm
    hi = ts[i + 1] * tm
    for _ in range(iters):
        mid = 0.5 * (lo + hi)
        im = sdf(O + D * mid[:, None]) < 0
        if outward:
            lo = np.where(im, mid, lo)
            hi = np.where(im, hi, mid)
        else:
            lo = np.where(im, lo, mid)
            hi = np.where(im, mid, hi)
    t = np.where(has, 0.5 * (lo + hi), tm)
    return t.reshape(shp), has.reshape(shp)


def sdf_normal(sdf, P, e=4e-4):
    P = np.asarray(P, float)
    g = np.stack([sdf(P + np.array(d) * e) - sdf(P - np.array(d) * e) for d in ((1, 0, 0), (0, 1, 0), (0, 0, 1))], -1)
    return unit(g)


# =============================================================================
# mesh assembly
# =============================================================================
class SB:
    """Shell builder: vertices + polygon faces (quads / triangles)."""

    def __init__(self):
        self.V = []
        self.F = []
        self.n = 0

    def verts(self, P):
        P = np.asarray(P, float).reshape(-1, 3)
        idx = np.arange(self.n, self.n + len(P))
        self.V.append(P)
        self.n += len(P)
        return idx

    def quads(self, idx, wrap=True, wrap_rows=False):
        nr, nc = idx.shape
        for r in range(nr if wrap_rows else nr - 1):
            r2 = (r + 1) % nr
            for c in range(nc if wrap else nc - 1):
                c2 = (c + 1) % nc
                self.F.append((int(idx[r, c]), int(idx[r, c2]), int(idx[r2, c2]), int(idx[r2, c])))

    def grid(self, R, wrap=True, wrap_rows=False):
        R = np.asarray(R, float)
        idx = self.verts(R).reshape(R.shape[0], R.shape[1])
        self.quads(idx, wrap, wrap_rows)
        return idx

    def fan(self, ring, p, wrap=True):
        c = int(self.verts([p])[0])
        n = len(ring)
        for k in range(n if wrap else n - 1):
            self.F.append((c, int(ring[k]), int(ring[(k + 1) % n])))
        return c

    def strip(self, a, b):
        for k in range(len(a) - 1):
            self.F.append((int(a[k]), int(a[k + 1]), int(b[k + 1]), int(b[k])))

    def out(self):
        return np.concatenate(self.V), list(self.F)


def tri_list(F):
    T = []
    for f in F:
        for k in range(1, len(f) - 1):
            T.append((f[0], f[k], f[k + 1]))
    return np.array(T, dtype=np.int64).reshape(-1, 3)


def clean(V, F):
    """Drop degenerate faces and unused vertices."""
    F2 = []
    for f in F:
        g = []
        for i in f:
            if i not in g:
                g.append(i)
        if len(g) < 3:
            continue
        P = V[list(g)]
        if len(g) == 3:
            if np.linalg.norm(np.cross(P[1] - P[0], P[2] - P[0])) < 1e-12:
                continue
        F2.append(tuple(g))
    used = np.zeros(len(V), bool)
    for f in F2:
        used[list(f)] = True
    remap = np.cumsum(used) - 1
    return V[used], [tuple(int(remap[i]) for i in f) for f in F2]


def orient(V, F, hint=None):
    """Make the winding consistent across every connected component (flood fill over shared edges), then
    make each component face outward (signed volume about its centroid, or a hint direction)."""
    F = [tuple(f) for f in F]
    edge = {}
    for fi, f in enumerate(F):
        for k in range(len(f)):
            a, b = f[k], f[(k + 1) % len(f)]
            edge.setdefault((min(a, b), max(a, b)), []).append(fi)

    def has_dir(f, a, b):
        for k in range(len(f)):
            if f[k] == a and f[(k + 1) % len(f)] == b:
                return True
        return False
    seen = [False] * len(F)
    out = list(F)
    for start in range(len(F)):
        if seen[start]:
            continue
        comp = [start]
        seen[start] = True
        stack = [start]
        while stack:
            fi = stack.pop()
            f = out[fi]
            for k in range(len(f)):
                a, b = f[k], f[(k + 1) % len(f)]
                fs = edge[(min(a, b), max(a, b))]
                if len(fs) != 2:
                    continue
                gi = fs[0] if fs[1] == fi else fs[1]
                if seen[gi]:
                    continue
                if has_dir(out[gi], a, b):                 # same direction on the shared edge: flip the neighbour
                    out[gi] = tuple(reversed(out[gi]))
                seen[gi] = True
                comp.append(gi)
                stack.append(gi)
        T = tri_list([out[k] for k in comp])
        P = V[T]
        if hint is not None:
            nsum = np.cross(P[:, 1] - P[:, 0], P[:, 2] - P[:, 0]).sum(0)
            flip = nsum @ np.asarray(hint, float) < 0
        else:
            c = V[np.unique(T)].mean(0)
            Q = P - c
            flip = np.einsum('ij,ij->i', Q[:, 0], np.cross(Q[:, 1], Q[:, 2])).sum() < 0
        if flip:
            for k in comp:
                out[k] = tuple(reversed(out[k]))
    return out


def split_sharp(V, F, angle_deg):
    """Duplicate vertices along edges whose dihedral angle exceeds angle_deg (hard edges)."""
    if angle_deg is None or angle_deg >= 180:
        return V, F
    cosl = math.cos(angle_deg * RAD)
    FN = []
    for f in F:
        P = V[list(f)]
        n = np.zeros(3)
        for k in range(len(f)):
            n += np.cross(P[k], P[(k + 1) % len(f)])
        FN.append(n / max(np.linalg.norm(n), 1e-20))
    edge = {}
    for fi, f in enumerate(F):
        for k in range(len(f)):
            a, b = f[k], f[(k + 1) % len(f)]
            edge.setdefault((min(a, b), max(a, b)), []).append(fi)
    # union-find over face corners around each vertex
    corner = {}
    cid = 0
    for fi, f in enumerate(F):
        for i in f:
            corner[(fi, i)] = cid
            cid += 1
    parent = list(range(cid))

    def find(a):
        while parent[a] != a:
            parent[a] = parent[parent[a]]
            a = parent[a]
        return a

    for (a, b), fs in edge.items():
        if len(fs) == 2 and FN[fs[0]] @ FN[fs[1]] >= cosl:
            for v in (a, b):
                parent[find(corner[(fs[0], v)])] = find(corner[(fs[1], v)])
    newV = []
    remap = {}
    F2 = []
    for fi, f in enumerate(F):
        g = []
        for i in f:
            key = (i, find(corner[(fi, i)]))
            if key not in remap:
                remap[key] = len(newV)
                newV.append(V[i])
            g.append(remap[key])
        F2.append(tuple(g))
    return np.array(newV), F2


PARTS = []


def vertex_normals(V, F):
    """Angle-weighted smooth vertex normals."""
    N = np.zeros_like(V)
    for f in F:
        P = V[list(f)]
        k = len(f)
        n = np.zeros(3)
        for j in range(k):
            n += np.cross(P[j], P[(j + 1) % k])
        ln = np.linalg.norm(n)
        if ln < 1e-20:
            continue
        n /= ln
        for j in range(k):
            a = P[j - 1] - P[j]
            b = P[(j + 1) % k] - P[j]
            la, lb = np.linalg.norm(a), np.linalg.norm(b)
            if la < 1e-12 or lb < 1e-12:
                continue
            N[f[j]] += n * math.acos(max(-1.0, min(1.0, float(a @ b) / (la * lb))))
    return unit(N)


DECALS = ('eye_white', 'iris', 'glint', 'lid', 'brow', 'mouth', 'zip', 'zip_pull', 'pocket_zip', 'drawcord', 'fly',
          'cuff_tab', 'lace', 'sleeve_seam', 'pocket_edge')      # small overlays: they neither cast nor receive baked AO from each other


def add(name, V, F, limb, zone, sharp=None, hint=None, nfix=None, mirror=False, head=False):
    V = np.asarray(V, float) + (HEAD_OFF if head else 0.0)
    V, F = clean(V, F)
    F = orient(V, F, hint)
    V, F = split_sharp(V, F, sharp)
    N = vertex_normals(V, F)
    if nfix is not None:
        nfix(V, N)
    if mirror:
        V = V * np.array([-1.0, 1.0, 1.0])
        N = N * np.array([-1.0, 1.0, 1.0])
        F = [tuple(reversed(f)) for f in F]
    base = name[:-2] if name.endswith(('_L', '_R')) else name
    PARTS.append(dict(name=name, V=V, F=F, N=N, limb=limb, zone=zone, decal=base in DECALS))


def joint_nfix(cx, py, rx, R):
    """Vertices on a joint ring get the purely radial normal of the limb tube, so parent and child shade as one."""
    def f(V, N):
        m = np.abs(V[:, 1] - py) < 1e-7
        if m.any():
            N[m] = unit(np.stack([(V[m, 0] - cx) / rx ** 2, np.zeros(int(m.sum())), V[m, 2] / R ** 2], -1))
    return f


def tube(P, r, sides=6, closed=False, up=(0, 0, 1), section=None, phase=0.0):
    """Sweep a section along the polyline P (parallel-transport frame).  r: scalar or per-point radius.
    section: optional (k, 2) offsets (normal, binormal) scaled by r."""
    P = np.asarray(P, float)
    m = len(P)
    if closed:
        T = unit(np.roll(P, -1, 0) - np.roll(P, 1, 0))
    else:
        T = np.empty_like(P)
        T[1:-1] = P[2:] - P[:-2]
        T[0] = P[1] - P[0]
        T[-1] = P[-1] - P[-2]
        T = unit(T)
    N = np.empty_like(P)
    n0 = np.asarray(up, float)
    n0 = n0 - T[0] * (n0 @ T[0])
    if np.linalg.norm(n0) < 1e-6:
        n0 = np.cross(T[0], (1.0, 0.0, 0.0))
    N[0] = unit(n0)
    for i in range(1, m):
        n = N[i - 1] - T[i] * (N[i - 1] @ T[i])
        N[i] = unit(n)
    B = np.cross(T, N)
    if closed:
        # distribute the holonomy twist
        n_end = N[-1] - T[0] * (N[-1] @ T[0])
        n_end = unit(n_end)
        ang = math.atan2(float(np.cross(n_end, N[0]) @ T[0]), float(n_end @ N[0]))
        for i in range(m):
            a = ang * i / m
            N[i], B[i] = N[i] * math.cos(a) + B[i] * math.sin(a), B[i] * math.cos(a) - N[i] * math.sin(a)
    if section is None:
        a = phase + TAU * np.arange(sides) / sides
        section = np.stack([np.cos(a), np.sin(a)], -1)
    section = np.asarray(section, float)
    rr = np.broadcast_to(np.asarray(r, float), (m,))
    R = (P[:, None, :] + N[:, None, :] * (section[None, :, 0] * rr[:, None])[..., None]
         + B[:, None, :] * (section[None, :, 1] * rr[:, None])[..., None])
    sb = SB()
    idx = sb.grid(R, wrap=True, wrap_rows=closed)
    if not closed:
        sb.fan(idx[0], P[0] - T[0] * rr[0] * 0.3)
        sb.fan(idx[-1], P[-1] + T[-1] * rr[-1] * 0.3)
    return sb.out()


def strip(P, N, half_w, top, bury=0.003, round_top=False, side=None):
    """A raised band that lies on a surface: P (m,3) points on the surface, N (m,3) surface normals.
    half_w / top may be per-point arrays.  The band is a closed tube whose underside is buried."""
    P = np.asarray(P, float)
    N = unit(N)
    m = len(P)
    T = np.empty_like(P)
    T[1:-1] = P[2:] - P[:-2]
    T[0] = P[1] - P[0]
    T[-1] = P[-1] - P[-2]
    T = unit(T)
    S = unit(np.cross(N, T)) if side is None else unit(side)
    w = np.broadcast_to(np.asarray(half_w, float), (m,))[:, None]
    t = np.broadcast_to(np.asarray(top, float), (m,))[:, None]
    rows = [P - S * w - N * bury, P - S * w + N * t * (0.55 if round_top else 1.0)]
    if round_top:
        rows.append(P - S * w * 0.5 + N * t * 0.92)
        rows.append(P + N * t)
        rows.append(P + S * w * 0.5 + N * t * 0.92)
    rows += [P + S * w + N * t * (0.55 if round_top else 1.0), P + S * w - N * bury]
    R = np.stack(rows, 1)                                   # (m, k, 3)
    sb = SB()
    idx = sb.grid(R, wrap=True)
    sb.fan(idx[0], R[0].mean(0) - T[0] * float(w[0, 0]) * 0.4)
    sb.fan(idx[-1], R[-1].mean(0) + T[-1] * float(w[-1, 0]) * 0.4)
    return sb.out()


# =============================================================================
# TORSO (jacket) and PELVIS (trousers): superellipse ring stacks
# =============================================================================
#                 y      a      bf     bb     n     cz
TORSO_KEYS = np.array([
    [0.890, 0.1570, 0.1185, 0.1235, 2.30, 0.000],
    [0.914, 0.1570, 0.1185, 0.1235, 2.30, 0.000],
    [0.920, 0.1545, 0.1160, 0.1210, 2.30, 0.000],
    [0.946, 0.1640, 0.1225, 0.1255, 2.30, 0.000],
    [0.985, 0.1610, 0.1170, 0.1190, 2.30, 0.000],
    [1.030, 0.1515, 0.1100, 0.1100, 2.30, 0.000],
    [1.080, 0.1465, 0.1060, 0.1040, 2.30, 0.000],
    [1.130, 0.1475, 0.1080, 0.1030, 2.30, 0.000],
    [1.180, 0.1505, 0.1115, 0.1045, 2.30, 0.000],
    [1.230, 0.1550, 0.1150, 0.1070, 2.30, 0.000],
    [1.270, 0.1595, 0.1160, 0.1095, 2.30, 0.000],
    [1.305, 0.1670, 0.1130, 0.1105, 2.30, 0.000],
    [1.340, 0.1780, 0.1055, 0.1085, 2.28, 0.000],
    [1.362, 0.1840, 0.0960, 0.1035, 2.24, -0.001],
    [1.378, 0.1830, 0.0875, 0.0980, 2.20, -0.002],
    [1.389, 0.1740, 0.0800, 0.0925, 2.15, -0.003],
    [1.398, 0.1500, 0.0730, 0.0865, 2.10, -0.004],
    [1.407, 0.1220, 0.0670, 0.0805, 2.05, -0.005],
    [1.415, 0.0990, 0.0620, 0.0760, 2.00, -0.006],
    [1.422, 0.0830, 0.0585, 0.0730, 2.00, -0.006],
    [1.426, 0.0740, 0.0570, 0.0720, 2.00, -0.006]])
TORSO_ROWS = [0.890, 0.914, 0.920, 0.946, 0.970, 0.993, 1.016, 1.040, 1.064, 1.092, 1.135, 1.185, 1.235, 1.275,
              1.310, 1.340, 1.362, 1.378, 1.389, 1.398, 1.410, 1.426]
TORSO_N = 32
TORSO_Y0, TORSO_Y1 = 0.890, 1.426

PELVIS_KEYS = np.array([           # the hips themselves are the thigh domes; the pelvis stays just inside them
    [0.790, 0.0100, 0.0100, 0.0100, 2.00, 0.000],
    [0.800, 0.0400, 0.0390, 0.0430, 2.00, 0.000],
    [0.818, 0.0760, 0.0590, 0.0630, 2.20, 0.000],
    [0.842, 0.1100, 0.0700, 0.0740, 2.40, 0.000],
    [0.868, 0.1380, 0.0780, 0.0840, 2.50, 0.000],
    [0.893, 0.1420, 0.0890, 0.0910, 2.50, 0.000],
    [0.920, 0.1420, 0.0940, 0.0980, 2.40, 0.000],
    [0.955, 0.1410, 0.0960, 0.1030, 2.35, 0.000],
    [0.986, 0.1430, 0.0980, 0.1030, 2.30, 0.000],
    [1.015, 0.1400, 0.0970, 0.1000, 2.30, 0.000]])
PELVIS_ROWS = [0.800, 0.818, 0.842, 0.868, 0.893, 0.920, 0.955, 0.986, 1.015]
PELVIS_N = 28


def _ring_pt(keys, theta, y):
    theta, y = np.broadcast_arrays(np.asarray(theta, float), np.asarray(y, float))
    a, bf, bb, n, cz = [pchip(keys[:, 0], keys[:, i], y) for i in range(1, 6)]
    c, s = np.cos(theta), np.sin(theta)
    e = 2.0 / n
    x = a * np.sign(c) * np.abs(c) ** e
    z = np.where(s >= 0, bf, bb) * np.sign(s) * np.abs(s) ** e
    return x, z, cz


def torso_fold(theta, y):
    """Soft cloth folds of the jacket as a radial scale (theta: 0 = +X (left side), pi/2 = front)."""
    def aw(t0, w):
        return np.exp(-(wrap_pi(theta - t0) / w) ** 2)
    s = np.sin(theta)
    f = 0.046 * G(y, 1.004 + 0.014 * s, 0.016) * aw(0.05, 0.80)                    # left waist rolls
    f = f - 0.030 * G(y, 1.030 + 0.010 * s, 0.012) * aw(0.10, 0.70)
    f = f + 0.036 * G(y, 1.058 + 0.006 * s, 0.015) * aw(-0.10, 0.60)
    f = f - 0.018 * G(y, 1.086, 0.012) * aw(0.0, 0.55)
    f = f + 0.042 * G(y, 1.012 - 0.012 * s, 0.017) * aw(PI - 0.05, 0.80)            # right waist rolls
    f = f - 0.030 * G(y, 0.988 - 0.008 * s, 0.011) * aw(PI, 0.70)
    f = f + 0.034 * G(y, 1.066, 0.015) * aw(PI + 0.15, 0.60)
    f = f - 0.018 * G(y, 1.040, 0.011) * aw(PI, 0.60)
    f = f + 0.030 * G(y, 0.996, 0.015) * aw(1.5 * PI, 0.95)                         # lower back
    f = f - 0.020 * G(y, 1.022, 0.012) * aw(1.5 * PI, 0.85)
    f = f + 0.018 * G(y, 1.052, 0.016) * aw(1.5 * PI + 0.2, 0.70)
    drag = G(y, 1.235 - 0.10 * np.abs(np.cos(theta)) ** 1.5, 0.020)                  # armpit drag folds
    f = f + 0.022 * drag * (aw(0.80, 0.34) + aw(PI - 0.80, 0.34)) - 0.012 * G(y, 1.20, 0.02) * (aw(1.0, 0.25) + aw(PI - 1.0, 0.25))
    f = f + 0.014 * G(y, 1.225, 0.022) * (aw(-0.85, 0.36) + aw(PI + 0.85, 0.36))
    return 1.45 * f


def torso_pt(theta, y, fold=True):
    theta, y = np.broadcast_arrays(np.asarray(theta, float), np.asarray(y, float))
    yc = np.clip(y, TORSO_Y0, TORSO_Y1)
    x, z, cz = _ring_pt(TORSO_KEYS, theta, yc)
    cz = cz + TORSO_LEAN * smoothstep(0.90, 1.27, yc)
    if fold:
        k = 1.0 + torso_fold(theta, yc)
        x, z = x * k, z * k
    s = np.sin(theta)
    yy = y - 0.006 * (0.5 - 0.5 * s) ** 2 * (1.0 - smoothstep(TORSO_Y0, TORSO_Y0 + 0.075, yc))   # hem a touch longer at the back
    return np.stack([x, yy, z + cz], -1)


def pelvis_pt(theta, y):
    theta, y = np.broadcast_arrays(np.asarray(theta, float), np.asarray(y, float))
    x, z, cz = _ring_pt(PELVIS_KEYS, theta, y)
    return np.stack([x, y, z + cz], -1)


def param_normal(fn, theta, y, e=1e-3):
    """Outward normal of a (theta, y) ring-stack surface."""
    dt = fn(theta + e, y) - fn(theta - e, y)
    dy = fn(theta, y + e) - fn(theta, y - e)
    return unit(np.cross(dy, dt))


def front_surface(fn, ymin, ymax):
    """(x, y) -> point and normal on the FRONT of a ring-stack surface (theta in (0, pi))."""
    def f(x, y):
        x = np.atleast_1d(np.asarray(x, float))
        y = np.atleast_1d(np.asarray(y, float))
        th = np.linspace(0.02, PI - 0.02, 400)
        P = np.empty((len(x), 3))
        TH = np.empty(len(x))
        for i in range(len(x)):
            R = fn(th, np.full_like(th, np.clip(y[i], ymin, ymax)))
            TH[i] = np.interp(x[i], R[::-1, 0], th[::-1])
        P = fn(TH, np.clip(y, ymin, ymax))
        return P, param_normal(fn, TH, np.clip(y, ymin, ymax)), TH
    return f


def build_torso():
    th = TAU * np.arange(TORSO_N) / TORSO_N
    rows = [torso_pt(th, np.full_like(th, y)) for y in TORSO_ROWS]
    R = np.stack(rows)
    sb = SB()
    # hem: outer bottom -> lip -> recess (so nobody sees into the jacket)
    lip = R[0].copy()
    lip[:, [0, 2]] *= 0.945
    lip[:, 1] -= 0.0015
    rec = R[0].copy()
    rec[:, [0, 2]] *= 0.90
    rec[:, 1] += 0.022
    top = R[-1].copy()
    cz = TORSO_KEYS[-1, 5] + TORSO_LEAN
    top[:, 0] *= 0.70
    top[:, 2] = cz + (top[:, 2] - cz) * 0.70
    top[:, 1] += 0.004
    allr = np.concatenate([rec[None], lip[None], R, top[None]])
    idx = sb.grid(allr)
    sb.fan(idx[0], [0, rec[:, 1].mean(), 0])
    sb.fan(idx[-1], [0, top[:, 1].mean() + 0.001, cz])
    V, F = sb.out()
    add('torso', V, F, 0, 1, sharp=62)

    # collar: a stand-up band, taller at the back, notched where the zip ends
    crx, czf, czb, ccz = 0.0690, 0.0550, 0.0705, -0.006 + TORSO_LEAN
    s = np.sin(th)
    c = np.cos(th)
    ytop = 1.4500 - 0.0125 * s - 0.022 * np.exp(-(wrap_pi(th - PI / 2) / 0.24) ** 2)

    def cring(scale, y):
        return np.stack([crx * scale * c, np.broadcast_to(y, th.shape), ccz + np.where(s >= 0, czf, czb) * scale * s], -1)
    Cc = np.stack([cring(1.00, 1.408), cring(1.085, ytop - 0.003), cring(1.045, ytop), cring(0.955, 1.420)])
    sb = SB()
    sb.grid(Cc)
    V, F = sb.out()
    add('collar', V, F, 0, 1)

    # hood, worn down: a soft crescent that hangs behind the neck and thins out toward the collar bones
    az = np.array([40, 58, 78, 100, 124, 150, 180, 210, 236, 260, 282, 302, 320], float) * RAD
    a = np.abs(wrap_pi(az)) / RAD
    u = (a - 40.0) / 140.0
    rho = pchip([0, 0.3, 0.6, 1.0], [0.0700, 0.0830, 0.0960, 0.1080], u)
    ych = pchip([0, 0.3, 0.6, 0.85, 1.0], [1.4200, 1.4290, 1.4200, 1.3950, 1.3860], u)
    hb = pchip([0, 0.3, 0.6, 0.85, 1.0], [0.0070, 0.0170, 0.0310, 0.0520, 0.0580], u)
    ta = pchip([0, 0.3, 0.6, 1.0], [0.0060, 0.0140, 0.0250, 0.0340], u)
    rs = np.random.RandomState(3)
    ta = ta * (1.0 + 0.10 * (rs.rand(len(az)) - 0.5))
    Ch = np.stack([rho * np.sin(az), ych, ccz + rho * np.cos(az)], -1)
    rad = np.stack([np.sin(az), np.zeros_like(az), np.cos(az)], -1)
    tsec = TAU * np.arange(8) / 8
    rows = []
    for i in range(len(az)):
        ct, st = np.cos(tsec), np.sin(tsec)
        # fuller toward the bottom / outside, with a soft crease where the hood's opening folds over
        rr = ta[i] * ct * (1.0 + 0.25 * np.clip(-st, 0, 1)) - ta[i] * 0.35 * G(tsec, PI / 2 * 0.55, 0.45) * (u[i] > 0.4)
        hh = hb[i] * st
        rows.append(Ch[i] + rad[i] * rr[:, None] + np.array([0, 1.0, 0]) * hh[:, None])
    Rh = np.stack(rows)
    sb = SB()
    idx = sb.grid(Rh)
    sb.fan(idx[0], Rh[0].mean(0) + np.array([0.0, -0.002, 0.008]))
    sb.fan(idx[-1], Rh[-1].mean(0) + np.array([0.0, -0.002, 0.008]))
    V, F = sb.out()
    add('hood', V, F, 0, 1)

    # zip (near-black) from hem to collar notch, with a pull tab
    tf = front_surface(torso_pt, TORSO_Y0, TORSO_Y1)
    ys = np.array([0.893, 0.920, 0.946, 0.990, 1.060, 1.140, 1.230, 1.300, 1.350, 1.385, 1.410, 1.424])
    P, N, _ = tf(np.zeros_like(ys), ys)
    P[:, 0] = 0.0
    N[:, 0] = 0.0
    N = unit(N)
    P[-1] = [0.0, 1.427, ccz + czf * 1.075]
    N[-1] = unit([0.0, 0.25, 1.0])
    V, F = strip(P, N, 0.0036, 0.0022, bury=0.004, side=np.tile([1.0, 0, 0], (len(P), 1)))
    add('zip', V, F, 0, 3, sharp=50)
    Pp, Np, _ = tf(np.zeros(2), np.array([1.408, 1.386]))
    Pp[:, 0] = 0.0
    Pp = Pp + np.array([0, 0, 0.0035])
    V, F = strip(Pp, np.tile([0.0, 0.12, 1.0], (2, 1)), 0.0052, 0.0030, bury=0.002, side=np.tile([1.0, 0, 0], (2, 1)))
    add('zip_pull', V, F, 0, 3, sharp=50)

    # sleeve seam (armscye): piping on the body, a circle about the shoulder pivot's axis so the arm turns inside it
    thd = np.linspace(-PI / 2, PI / 2, 600)
    psi = np.linspace(-58, 238, 15) * RAD
    Ps, Ns = [], []
    for a in psi:
        ysm = SHOULDER_Y + 0.0500 * math.sin(a)
        zsm = 0.0500 * math.cos(a)
        Rr = torso_pt(thd, np.full_like(thd, ysm))
        tsm = float(np.interp(zsm, Rr[:, 2], thd))
        Ps.append(torso_pt(tsm, ysm))
        Ns.append(param_normal(torso_pt, np.array([tsm]), np.array([ysm]))[0])
    Ps, Ns = np.array(Ps), np.array(Ns)
    Vs, Fs = tube(Ps + Ns * 0.0006, 0.0027, sides=3, up=Ns[0], phase=0.0)
    add('sleeve_seam_L', Vs, Fs, 0, 1)
    add('sleeve_seam_R', Vs, Fs, 0, 1, mirror=True)

    # hood drawcords (white), one a little longer than the other
    for sgn, ylo in ((1, 1.318), (-1, 1.334)):
        ys = np.array([1.398, 1.372, 1.345, ylo])
        xs = sgn * np.array([0.0225, 0.0255, 0.0272, 0.0278])
        P, N, _ = tf(xs, ys)
        P = np.concatenate([[[sgn * 0.0190, 1.4150, ccz + czf * 0.985]], P + N * 0.0034])      # starts inside the collar
        V, F = tube(P, np.array([0.0028, 0.0028, 0.0028, 0.0028, 0.0038]), sides=4, up=(1, 0, 0))
        add('drawcord', V, F, 0, 11)

    # slanted zipped hand pockets (near-black)
    for sgn in (1, -1):
        t = np.linspace(0, 1, 4)
        xs = sgn * (0.060 + 0.050 * t)
        ys = 1.058 - 0.090 * t
        P, N, _ = tf(xs, ys)
        V, F = strip(P, N, 0.0034, 0.0022, bury=0.005)
        add('pocket_zip', V, F, 0, 3, sharp=50)


def build_pelvis():
    th = TAU * np.arange(PELVIS_N) / PELVIS_N
    R = np.stack([pelvis_pt(th, np.full_like(th, y)) for y in PELVIS_ROWS])
    sb = SB()
    idx = sb.grid(R)
    sb.fan(idx[0], [0, 0.789, 0.0])
    sb.fan(idx[-1], [0, 1.017, 0.0])
    V, F = sb.out()
    add('pelvis', V, F, 0, 2)
    # fly: a raised J-stitched placket on the wearer's left of the centre seam
    pf = front_surface(pelvis_pt, 0.800, 1.015)
    ys = np.array([0.980, 0.940, 0.900, 0.872, 0.856, 0.848])
    xs = np.array([0.010, 0.010, 0.010, 0.009, 0.006, 0.002])
    P, N, _ = pf(xs, ys)
    w = np.array([0.010, 0.010, 0.010, 0.009, 0.006, 0.003])
    V, F = strip(P, N, w, 0.0016, bury=0.004)
    add('fly', V, F, 0, 2, sharp=55)


# =============================================================================
# LIMBS: tubes with spheroid joint caps
# =============================================================================
def cap_rings(cx, py, rx, R, n, sign, psis, phase=0.0, scale=1.0):
    """Rings of the spheroid of revolution about the X axis through (y=py, z=0); psi in degrees from the equator."""
    th = phase + TAU * np.arange(n) / n
    out = []
    for psi in psis:
        cp, sp = math.cos(psi * RAD), math.sin(psi * RAD)
        out.append(np.stack([cx + rx * scale * np.cos(th) * cp, np.full(n, py + sign * R * scale * sp),
                             R * scale * np.sin(th) * cp], -1))
    return np.stack(out), np.array([cx, py + sign * R * scale, 0.0])


def tube_rows(cx, rows, n, fold=None, phase=0.0):
    th = phase + TAU * np.arange(n) / n
    out = []
    for row in rows:
        y, rx, rz = row[:3]
        dz = row[3] if len(row) > 3 else 0.0
        dy = row[4] if len(row) > 4 else 0.0
        k = 1.0 + (fold(th, y) if fold is not None else 0.0)
        out.append(np.stack([cx + rx * k * np.cos(th), y + dy * np.sin(th) + 0 * th, dz + rz * k * np.sin(th)], -1))
    return np.stack(out)


def limb_shell(cx, rows, n, top=None, bottom=None, fold=None, end_rows=None, end_fan=None):
    """top / bottom: (py, rx, R, psis, scale) spheroid caps.  end_rows: extra raw rings after the tube
    (cuff lips) closed with a fan at end_fan."""
    sb = SB()
    stack = []
    pole_top = pole_bot = None
    if top is not None:
        py, rx, R, psis, sc = top
        Rr, pole_top = cap_rings(cx, py, rx, R, n, +1, sorted(psis, reverse=True), scale=sc)
        stack.append(Rr)
    stack.append(tube_rows(cx, rows, n, fold))
    if bottom is not None:
        py, rx, R, psis, sc = bottom
        Rr, pole_bot = cap_rings(cx, py, rx, R, n, -1, sorted(psis), scale=sc)
        stack.append(Rr)
    if end_rows is not None:
        stack.append(tube_rows(cx, end_rows, n))
    idx = sb.grid(np.concatenate(stack))
    if pole_top is not None:
        sb.fan(idx[0], pole_top)
    if pole_bot is not None:
        sb.fan(idx[-1], pole_bot)
    if end_fan is not None:
        sb.fan(idx[-1], end_fan)
    return sb.out()


ARM_N = 12
LEG_N = 16
SH_RX, SH_R = 0.0450, 0.0490        # shoulder spheroid (x radius, y/z radius)
EL_RX, EL_R = 0.0390, 0.0410        # elbow
HP_RX, HP_R = 0.0710, 0.0850        # hip
KN_RX, KN_R = 0.0580, 0.0620        # knee


def arm_fold_upper(th, y):
    wf = (0.5 + 0.5 * np.sin(th)) ** 2
    win = 1.0 - np.exp(-((y - ELBOW_Y) / 0.012) ** 2)
    return win * (0.075 * G(y, 1.110, 0.011) * wf - 0.035 * G(y, 1.092, 0.007) * wf
                  + 0.040 * G(y, 1.150, 0.016) * (0.5 + 0.5 * np.sin(th - 0.9)) ** 2)


def arm_fold_fore(th, y):
    wf = (0.5 + 0.5 * np.sin(th)) ** 2
    win = 1.0 - np.exp(-((y - ELBOW_Y) / 0.012) ** 2)
    gather = 0.050 * G(y, 0.884, 0.012) * (0.6 + 0.4 * np.sin(3 * th + 1.0))
    return win * (0.075 * G(y, 1.036, 0.011) * wf - 0.035 * G(y, 1.054, 0.007) * wf
                  + 0.035 * G(y, 1.000, 0.015) * (0.5 + 0.5 * np.sin(th + 0.9)) ** 2) + gather


def leg_fold_thigh(th, y):
    wb = (0.5 - 0.5 * np.sin(th)) ** 2
    wf = (0.5 + 0.5 * np.sin(th)) ** 2
    win = 1.0 - np.exp(-((y - KNEE_Y) / 0.014) ** 2)
    winh = 1.0 - np.exp(-((y - HIP_Y) / 0.03) ** 2)
    return win * winh * (0.075 * G(y, 0.536, 0.013) * wb - 0.040 * G(y, 0.513, 0.008) * wb
                         + 0.040 * G(y, 0.556, 0.026) * wf
                         + 0.030 * G(y, 0.800 + 0.03 * np.cos(th), 0.016) * wf
                         - 0.020 * G(y, 0.770 + 0.03 * np.cos(th), 0.012) * wf)


def leg_fold_shin(th, y):
    wb = (0.5 - 0.5 * np.sin(th)) ** 2
    wf = (0.5 + 0.5 * np.sin(th)) ** 2
    win = 1.0 - np.exp(-((y - KNEE_Y) / 0.014) ** 2)
    stack = (0.085 * G(y, 0.152 + 0.006 * np.sin(th + 0.4), 0.011) * (0.70 + 0.30 * np.sin(th + 0.3))
             - 0.040 * G(y, 0.131, 0.007)
             + 0.095 * G(y, 0.110 + 0.005 * np.sin(th - 0.8), 0.010) * (0.70 + 0.30 * np.sin(th - 0.9))
             - 0.035 * G(y, 0.091, 0.006))
    return win * (0.075 * G(y, 0.448, 0.012) * wb - 0.040 * G(y, 0.468, 0.007) * wb
                  + 0.030 * G(y, 0.385, 0.05) * wb + 0.020 * G(y, 0.300, 0.04) * wf) + stack


def build_arms():
    # upper arm: shoulder dome .. elbow cap
    rows = [(SHOULDER_Y, SH_RX, SH_R), (1.270, 0.0442, 0.0478), (1.195, 0.0420, 0.0449),
            (1.135, 0.0403, 0.0427), (1.110, 0.0397, 0.0419), (1.092, 0.0393, 0.0414), (ELBOW_Y, EL_RX, EL_R)]
    Vu, Fu = limb_shell(ARM_X, rows, ARM_N, top=(SHOULDER_Y, SH_RX, SH_R, (20, 40, 60, 78), 1.0),
                        bottom=(ELBOW_Y, EL_RX, EL_R, (30, 60), 1.0), fold=arm_fold_upper)
    # forearm: elbow cap .. cuff with a recessed opening
    rows = [(ELBOW_Y, EL_RX, EL_R), (1.054, 0.0388, 0.0408), (1.036, 0.0386, 0.0406), (1.000, 0.0380, 0.0399),
            (0.930, 0.0368, 0.0384), (0.884, 0.0362, 0.0376), (0.870, 0.0350, 0.0364),
            (0.8615, 0.0330, 0.0344), (0.8585, 0.0325, 0.0340), (0.8340, 0.0325, 0.0340)]
    lips = [(0.8330, 0.0282, 0.0296), (0.8470, 0.0266, 0.0282)]
    Vf, Ff = limb_shell(ARM_X, rows, ARM_N, top=(ELBOW_Y, EL_RX, EL_R, (30, 60), CHILD_CAP), fold=arm_fold_fore,
                        end_rows=lips, end_fan=[ARM_X, 0.847, 0.0])
    # a small cuff tab (adjuster) on the outside of the wrist
    th = np.array([-0.55, -0.15, 0.25])
    Pt = np.stack([ARM_X + 0.0325 * np.cos(th), np.full(3, 0.8465), 0.0340 * np.sin(th)], -1)
    Nt = np.stack([np.cos(th), np.zeros(3), np.sin(th)], -1)
    Vt, Ft = strip(Pt, Nt, 0.0085, 0.0022, bury=0.002)
    nf = joint_nfix(ARM_X, ELBOW_Y, EL_RX, EL_R)
    for sgn, lu, lf in ((1, 1, 2), (-1, 3, 4)):
        sfx = '_L' if sgn > 0 else '_R'
        add('upper_arm' + sfx, Vu, Fu, lu, 1, nfix=nf, mirror=sgn < 0)
        add('forearm' + sfx, Vf, Ff, lf, 1, sharp=58, nfix=nf, mirror=sgn < 0)
        add('cuff_tab' + sfx, Vt, Ft, lf, 1, sharp=50, mirror=sgn < 0)


def build_legs():
    rows = [(HIP_Y, HP_RX, HP_R), (0.800, 0.0700, 0.0822, 0.003), (0.730, 0.0678, 0.0782, 0.006),
            (0.660, 0.0650, 0.0738, 0.006), (0.595, 0.0620, 0.0694, 0.004), (0.556, 0.0603, 0.0662), (0.535, 0.0594, 0.0646),
            (0.513, 0.0586, 0.0632), (KNEE_Y, KN_RX, KN_R)]
    Vt, Ft = limb_shell(LEG_X, rows, LEG_N, top=(HIP_Y, HP_RX, HP_R, (22.5, 45, 67.5), 1.0),
                        bottom=(KNEE_Y, KN_RX, KN_R, (30, 60), 1.0), fold=leg_fold_thigh)
    rows = [(KNEE_Y, KN_RX, KN_R), (0.468, 0.0577, 0.0619, -0.001), (0.448, 0.0573, 0.0619, -0.002),
            (0.385, 0.0562, 0.0622, -0.008), (0.270, 0.0545, 0.0594, -0.005),
            (0.152, 0.0534, 0.0584, 0.001), (0.131, 0.0532, 0.0586, 0.002), (0.110, 0.0534, 0.0592, 0.003),
            (0.091, 0.0536, 0.0598, 0.004), (0.070, 0.0542, 0.0610, 0.004, 0.008)]
    lips = [(0.0695, 0.0482, 0.0550, 0.004, 0.008), (0.088, 0.0452, 0.0520, 0.004, 0.006)]
    Vs, Fs = limb_shell(LEG_X, rows, LEG_N, top=(KNEE_Y, KN_RX, KN_R, (30, 60), CHILD_CAP), fold=leg_fold_shin,
                        end_rows=lips, end_fan=[LEG_X, 0.090, 0.004])
    # front-pocket edge: a stitched curve from under the jacket hem round to the side seam, riding on the thigh
    tp = np.linspace(0, 1, 5)
    thp = (64 - 60 * tp ** 1.3) * RAD
    yp = 0.898 - 0.050 * tp ** 0.8
    rxp = np.interp(yp, [0.800, 0.855, HIP_Y], [0.0700, 0.0728, HP_RX])
    rzp = np.interp(yp, [0.800, 0.855, HIP_Y], [0.0822, 0.0845, HP_R])
    Pp = np.stack([LEG_X + rxp * np.cos(thp), yp, 0.003 * (HIP_Y - yp) / 0.1 + rzp * np.sin(thp)], -1)
    Np = unit(np.stack([np.cos(thp) / rxp, np.zeros(5), np.sin(thp) / rzp], -1))
    Vp, Fp = strip(Pp, Np, 0.0030, 0.0020, bury=0.003)
    nf = joint_nfix(LEG_X, KNEE_Y, KN_RX, KN_R)
    for sgn, lt, ls in ((1, 5, 6), (-1, 7, 8)):
        sfx = '_L' if sgn > 0 else '_R'
        add('thigh' + sfx, Vt, Ft, lt, 2, nfix=nf, mirror=sgn < 0)
        add('pocket_edge' + sfx, Vp, Fp, lt, 2, sharp=55, mirror=sgn < 0)
        add('shin' + sfx, Vs, Fs, ls, 2, sharp=58, nfix=nf, mirror=sgn < 0)


# =============================================================================
# SHOES
# =============================================================================
SHOE_Z0, SHOE_LEN = -0.088, 0.290
SHOE_S = [0.006, 0.030, 0.075, 0.140, 0.200, 0.212, 0.320, 0.340, 0.460, 0.560, 0.660, 0.748, 0.760, 0.830, 0.890,
          0.940, 0.975, 0.994]
TOE_OUT = 6.0 * RAD


def build_shoes():
    s = np.array(SHOE_S)
    z = SHOE_Z0 + SHOE_LEN * s
    w = pchip([0, 0.12, 0.30, 0.45, 0.68, 0.85, 1.0], [0.0320, 0.0365, 0.0360, 0.0400, 0.0510, 0.0485, 0.0410], s)
    w = w * np.where(s < 0.14, np.sqrt(np.clip(1 - (1 - s / 0.14) ** 2, 0, 1)), 1.0)
    w = w * np.where(s > 0.80, np.sqrt(np.clip(1 - ((s - 0.80) / 0.20) ** 2, 0, 1)), 1.0)
    cx = -0.006 * smoothstep(0.50, 1.0, s)                    # the toe swings toward the big-toe side
    spring = 0.011 * np.clip((s - 0.72) / 0.28, 0, 1) ** 2
    y_s = pchip([0, 0.30, 0.60, 1.0], [0.027, 0.026, 0.019, 0.019], s) + spring
    y_b = pchip([0, 0.32, 0.34, 0.46, 0.56, 0.72, 1.0], [0, 0, 0.007, 0.007, 0, 0, 0], s) + spring
    y_w = y_s + 0.003 + 0.009 * smoothstep(0.80, 0.94, s)     # foxing + toe bumper
    h = pchip([0, 0.05, 0.20, 0.34, 0.50, 0.66, 0.80, 0.92, 1.0],
              [0.058, 0.070, 0.080, 0.078, 0.060, 0.046, 0.040, 0.033, 0.014], s)
    extra = np.where(s >= 0.755, 0.0026, 0.0) + np.where(s <= 0.205, 0.0022, 0.0)   # toe cap / heel counter overlays
    na = 2.6 - 0.4 * smoothstep(0.55, 0.95, s)
    NA = 8
    t = PI * np.arange(NA) / (NA - 1)
    ct, st = np.cos(t), np.sin(t)
    sb = SB()
    rows = []
    for i in range(len(s)):
        e = 2.0 / na[i]
        wu = max(w[i] - 0.0032, 0.003) + extra[i]
        hh = h[i] + extra[i]
        x = cx[i] + wu * np.sign(ct) * np.abs(ct) ** e
        y = y_s[i] + hh * np.abs(st) ** e
        y[0] = y[-1] = y_s[i] - 0.004
        rows.append(np.stack([x, y, np.full(NA, z[i])], -1))
    R = np.stack(rows)
    idx = sb.grid(R, wrap=False)
    sb.fan(idx[0], [cx[0], y_s[0] + 0.5 * h[0], SHOE_Z0 - 0.001])
    sb.fan(idx[-1], [cx[-1], y_s[-1] + 0.005, SHOE_Z0 + SHOE_LEN - 0.0005])
    Vu, Fu = sb.out()

    # lace bars (relief only, same near-black)
    lace = []
    tl = np.array([56, 90, 124]) * RAD
    for sl in (0.455, 0.515, 0.575):
        zl = SHOE_Z0 + SHOE_LEN * sl
        e = 2.0 / float(pchip(s, na, sl))
        wl = float(pchip(s, w, sl)) - 0.0032
        hl = float(pchip(s, h, sl))
        ysl = float(pchip(s, y_s, sl))
        cxl = float(pchip(s, cx, sl))
        Pl = np.stack([cxl + wl * np.sign(np.cos(tl)) * np.abs(np.cos(tl)) ** e, ysl + hl * np.abs(np.sin(tl)) ** e + 0.0006,
                       np.full(len(tl), zl)], -1)
        lace.append(tube(Pl, 0.0032, sides=3, up=(0, 0, 1), phase=PI / 6))

    # sole: outline loop (outer side heel->toe, toe tip, inner side toe->heel, heel tip)
    def loop(inset, yv):
        ww = np.maximum(w + 0.0006 - inset, 0.0022)
        right = np.stack([cx + ww, yv, z], -1)
        left = np.stack([cx - ww, yv, z], -1)[::-1]
        toe = np.array([[cx[-1], yv[-1], SHOE_Z0 + SHOE_LEN + 0.0012 - inset]])
        heel = np.array([[cx[0], yv[0], SHOE_Z0 - 0.0012 + inset]])
        return np.concatenate([right, toe, left, heel])
    sb = SB()
    ns = len(s)
    idx = sb.grid(np.stack([loop(0.0008, y_b), loop(0.0, y_w), loop(0.0085, y_w + 0.0004)]))
    b = idx[0]
    for i in range(ns - 1):
        sb.F.append((int(b[i]), int(b[i + 1]), int(b[2 * ns - 1 - i]), int(b[2 * ns - i])))
    sb.F.append((int(b[ns - 1]), int(b[ns]), int(b[ns + 1])))
    sb.F.append((int(b[2 * ns]), int(b[2 * ns + 1]), int(b[0])))
    Vs, Fs = sb.out()

    # sock / ankle column that disappears up the trouser leg
    th = TAU * np.arange(8) / 8
    ring = lambda y: np.stack([0.0360 * np.cos(th), np.full(8, y), -0.004 + 0.0410 * np.sin(th)], -1)
    sb = SB()
    idx = sb.grid(np.stack([ring(0.050), ring(0.150)]))
    sb.fan(idx[-1], [0, 0.152, -0.004])
    Vk, Fk = sb.out()

    ca, sa = math.cos(TOE_OUT), math.sin(TOE_OUT)

    def place(V):
        V = np.asarray(V, float)
        x = V[:, 0] * ca + V[:, 2] * sa
        zz = -V[:, 0] * sa + V[:, 2] * ca
        return np.stack([x + LEG_X, V[:, 1], zz], -1)
    for sgn, limb in ((1, 6), (-1, 8)):
        sfx = '_L' if sgn > 0 else '_R'
        items = [('shoe_upper', Vu, Fu, 3, None), ('shoe_sole', Vs, Fs, 11, 40), ('sock', Vk, Fk, 3, None)]
        items += [('lace', Vl, Fl, 3, None) for Vl, Fl in lace]
        for name, V, F, zone, sharp in items:
            add(name + sfx, place(V), F, limb, zone, sharp=sharp, mirror=sgn < 0)


# =============================================================================
# HEAD (skin sculpt as an SDF, sampled on a face-weighted grid), neck, ears, face details
# =============================================================================
def sdf_skull(p):
    """Cranium + face mass + jaw; symmetric in x.  No nose, neck, ears."""
    q = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
    d = sd_ellipsoid(q, (0, 1.612, -0.008), (0.0900, 0.0930, 0.1020))
    d = smin(d, sd_ellipsoid(q, (0, 1.553, 0.021), (0.0715, 0.0880, 0.0735)), 0.030)
    d = smin(d, sd_ellipsoid(q, (0, 1.488, 0.0560), (0.0300, 0.0330, 0.0330)), 0.030)
    d = smin(d, sd_sphere(q, (0.046, 1.520, 0.006), 0.0215), 0.028)
    return d


EYE_X, EYE_Y = 0.0385, 1.5800
MOUTH_EL = -43.0 * RAD      # the lip crease lies near this cone of elevation around HEAD_C ...
MOUTH_SMILE = 2.4 * RAD     # ... and its corners turn up by this much
MOUTH_W = 0.0250
MOUTH_AZW = math.atan2(MOUTH_W, 0.0765)


def mouth_el(az):
    a = np.abs(np.asarray(az, float)) / MOUTH_AZW
    up = np.where(a < 1.15, a ** 2, 1.3225 * (1.0 - smoothstep(1.15, 2.6, a)))
    return MOUTH_EL + MOUTH_SMILE * up


def mouth_y(x, z):
    az = np.arctan2(np.abs(x), z - HEAD_C[2])
    return HEAD_C[1] + np.tan(mouth_el(az)) * np.sqrt(x ** 2 + (z - HEAD_C[2]) ** 2)


def sdf_nose(q):
    nose = sd_capsule(q, np.array([0, 1.5770, 0.0860]), np.array([0, 1.5450, 0.1030]), 0.0058, 0.0110)
    return smin(nose, sd_ellipsoid(q, (0.0095, 1.5410, 0.0945), (0.0076, 0.0060, 0.0085)), 0.006)       # alae


def sdf_face(p):
    """The whole head and neck except the nose (which is its own, denser shell)."""
    q = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
    d = sdf_skull(p)
    d = smin(d, sd_capsule(q, np.array([0, 1.570, -0.030]), np.array([0, 1.350, -0.011]), 0.0430), 0.013)   # neck
    d = smin(d, sd_sphere(q, (0.042, 1.545, 0.060), 0.0220), 0.036)                                         # cheeks
    d = smin(d, sd_ellipsoid(q, (0.039, EYE_Y + 0.0300, 0.0765), (0.0340, 0.0100, 0.0140)), 0.022)          # brow ridge
    d = smax(d, -sd_sphere(q, (EYE_X, EYE_Y + 0.0005, 0.1105), 0.0290), 0.016)                              # eye sockets
    y0 = float(mouth_y(0.0, 0.0875))
    d = smin(d, sd_ellipsoid(q, (0, y0 + 0.0063, 0.0855), (0.0240, 0.0060, 0.0085)), 0.008)                 # upper lip
    d = smin(d, sd_ellipsoid(q, (0, y0 - 0.0064, 0.0842), (0.0200, 0.0066, 0.0085)), 0.008)                 # lower lip
    yc = mouth_y(q[..., 0], q[..., 2])
    crease = np.maximum(np.maximum(np.abs(q[..., 1] - yc) - 0.0013, q[..., 0] - MOUTH_W - 0.002), 0.0880 - q[..., 2])
    d = smax(d, -crease, 0.0035)
    return d


def sdf_head(p):
    q = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
    return smin(sdf_face(p), sdf_nose(q), 0.018)


def sdf_nose_shell(p):
    q = np.stack([np.abs(p[..., 0]), p[..., 1], p[..., 2]], -1)
    return smin(sdf_face(p) + 0.0015, sdf_nose(q), 0.018)


HEAD_AZ = [0, 5, 10, 15, 20, 26, 32, 39, 47, 56, 67, 80, 95, 115, 145]
HEAD_EL = [60, 46, 36, 28.5, 22, 16.5, 11.5, 6.5, 1.5, -3.5, -8.5, -13.5, -18.5, -23.5, -28.5, -33.5, None, None, None,
           -50.5, -55, -60, -65, -71, -77]
NECK_Y = [1.434, 1.398]


def head_dirs(az, el_front):
    """Ray direction for the head grid.  Below -40 deg the cone flattens toward the nape."""
    el_back = np.where(el_front < -40.0, -40.0 + (el_front + 40.0) * 0.42, el_front)
    k = 0.5 + 0.5 * np.cos(az)
    el = (el_back + (el_front - el_back) * k) * RAD
    return np.stack([np.cos(el) * np.sin(az), np.sin(el), np.cos(el) * np.cos(az)], -1)


def neck_axis_z(y):
    return -0.030 + (1.570 - y) / (1.570 - 1.350) * 0.019


HEAD = {}


def build_head():
    az = np.array([-a for a in HEAD_AZ[:0:-1]] + HEAD_AZ + [180], float) * RAD
    # three rows hug the lip crease so the mouth is really modelled
    el_m = MOUTH_EL / RAD
    el = list(HEAD_EL)
    i0 = el.index(None)
    el[i0:i0 + 3] = [el_m + 3.6, el_m, el_m - 3.4]
    el = np.array(el, float)
    assert (np.diff(el) < 0).all(), el
    A, E = np.meshgrid(az, el)
    smile = (mouth_el(az) - MOUTH_EL) / RAD
    E[i0:i0 + 3] += smile[None, :] * np.array([0.75, 1.0, 0.75])[:, None]
    Dr = head_dirs(A, E)
    t, hit = cast(sdf_face, HEAD_C, Dr, 0.20, n=96)
    assert hit.all(), 'head rays missed'
    R = HEAD_C + Dr * t[..., None]
    rows = [R]
    for y in NECK_Y:
        O = np.stack([np.zeros_like(az), np.full_like(az, y), np.full_like(az, neck_axis_z(y))], -1)
        Dn = np.stack([np.sin(az), np.zeros_like(az), np.cos(az)], -1)
        tn, hn = cast(sdf_face, O, Dn, 0.12, n=64)
        assert hn.all()
        rows.append((O + Dn * tn[:, None])[None])
    R = np.concatenate(rows)
    dy = np.diff(R[:, :, 1], axis=0)
    if (dy > 4e-3).any():
        print('[head] WARNING: non-monotone rows', np.argwhere(dy > 1e-5)[:6].tolist())
    sb = SB()
    idx = sb.grid(R)
    tt, _ = cast(sdf_face, HEAD_C, np.array([0, 1.0, 0]), 0.2)
    sb.fan(idx[0], HEAD_C + np.array([0, 1.0, 0]) * tt)
    sb.fan(idx[-1], [0, NECK_Y[-1] - 0.002, neck_axis_z(NECK_Y[-1])])
    V, F = sb.out()
    add('head', V, F, 0, 0, head=True)
    # nose: its own denser shell that fillets into the face
    On = np.array([0.0, 1.5610, 0.0820])
    ax = unit(np.array([0.0, 1.5450, 0.1130]) - On)
    e1 = np.array([1.0, 0.0, 0.0])
    e2 = np.cross(ax, e1)
    nn = 12
    al = TAU * (np.arange(nn) + 0.5) / nn
    rows = []
    for beta in (15, 31, 48, 65, 82, 99):
        b = beta * RAD
        Dn = math.cos(b) * ax + math.sin(b) * (np.cos(al)[:, None] * e1 + np.sin(al)[:, None] * e2)
        tn, _ = cast(sdf_nose_shell, On, Dn, 0.060 if beta < 55 else 0.027, n=96)
        rows.append(On + Dn * tn[:, None])
    sbn = SB()
    idn = sbn.grid(np.stack(rows))
    tn, _ = cast(sdf_nose_shell, On, ax, 0.06)
    sbn.fan(idn[0], On + ax * tn)
    Vn, Fn = sbn.out()
    add('nose', Vn, Fn, 0, 0, hint=(0, 0, 1), head=True)
    T = tri_list(F)
    Tn = tri_list(Fn) + len(V)
    HEAD['bvh'] = BVHTree.FromPolygons([tuple(v) for v in np.concatenate([V, Vn])],
                                       [tuple(int(i) for i in t3) for t3 in np.concatenate([T, Tn])])
    HEAD['top'] = float(V[:, 1].max())
    front = V[(np.abs(V[:, 0]) < 0.02) & (V[:, 2] > 0.055)]
    HEAD['chin'] = float(front[:, 1].min())


def face_pt(x, y):
    """Point on the built head mesh in front of (x, y), and the sculpt's normal there."""
    x = np.atleast_1d(np.asarray(x, float))
    y = np.atleast_1d(np.asarray(y, float))
    P = np.empty((len(x), 3))
    for i in range(len(x)):
        loc, nrm, fi, dist = HEAD['bvh'].ray_cast(Vector((x[i], y[i], 0.30)), Vector((0, 0, -1)), 0.4)
        if loc is None:
            raise RuntimeError('face_pt miss %r %r' % (x[i], y[i]))
        P[i] = loc
    return P, sdf_normal(sdf_head, P, e=1.5e-3)


EYE_A, EYE_B, EYE_N, EYE_TILT = 0.0188, 0.0130, 2.40, 3.0 * RAD


def eye_uv(rho, phi):
    c, s = np.cos(phi), np.sin(phi)
    e = 2.0 / EYE_N
    u = rho * EYE_A * np.sign(c) * np.abs(c) ** e
    v = rho * EYE_B * np.sign(s) * np.abs(s) ** e
    ct, st = math.cos(EYE_TILT), math.sin(EYE_TILT)
    return u * ct - v * st, u * st + v * ct


def eye_rho(u, v):
    ct, st = math.cos(EYE_TILT), math.sin(EYE_TILT)
    uu, vv = u * ct + v * st, -u * st + v * ct
    return ((np.abs(uu) / EYE_A) ** EYE_N + (np.abs(vv) / EYE_B) ** EYE_N) ** (1.0 / EYE_N)


def eye_h(rho):
    return 0.0028 * np.clip(1 - rho ** 2, 0, 1) ** 0.7 + 0.0006


def eye_surface(u, v, lift=0.0):
    P, N = face_pt(EYE_X + u, EYE_Y + v)
    return P + N * (eye_h(eye_rho(u, v)) + lift)[:, None], N


def disc_patch(center_uv, radius, rings, n, lift, skirt, surf):
    """Small domed disc lying on `surf` (a function (u, v, lift) -> P, N)."""
    sb = SB()
    phi = TAU * np.arange(n) / n
    rows = []
    for k, rho in enumerate([1.0] + list(rings)):
        u = center_uv[0] + radius * rho * np.cos(phi)
        v = center_uv[1] + radius * rho * np.sin(phi)
        P, N = surf(u, v, lift if k > 0 else -skirt)
        rows.append(P)
    idx = sb.grid(np.stack(rows))
    Pc, _ = surf(np.array([center_uv[0]]), np.array([center_uv[1]]), lift)
    sb.fan(idx[-1], Pc[0])
    return sb.out()


def build_face():
    parts = []
    # eye white: a domed almond lying in the socket
    sb = SB()
    n = 12
    phi = TAU * np.arange(n) / n
    rows = []
    for k, rho in enumerate([1.0, 1.0, 0.62]):
        u, v = eye_uv(rho, phi)
        P, N = face_pt(EYE_X + u, EYE_Y + v)
        hh = eye_h(np.full(n, rho)) if k > 0 else np.full(n, -0.0022)
        rows.append(P + N * hh[:, None])
    idx = sb.grid(np.stack(rows))
    Pc, Nc = face_pt([EYE_X], [EYE_Y])
    sb.fan(idx[-1], Pc[0] + Nc[0] * eye_h(0.0))
    parts.append(('eye_white', sb.out(), 11, None))
    # iris + pupil (near-black), tucked under the upper lid
    ic = (-0.0010, 0.0018)
    parts.append(('iris', disc_patch(ic, 0.0100, [1.0, 0.55], 10, 0.0007, 0.0012, eye_surface), 3, None))
    # catch-light
    parts.append(('glint', disc_patch((ic[0] + 0.0032, ic[1] + 0.0036), 0.0023, [1.0], 6, 0.0013, 0.0004, eye_surface), 11, None))
    # upper lid line / lashes
    ph = np.linspace(174, -4, 7) * RAD
    u, v = eye_uv(1.0, ph)
    u[-1] += 0.0026
    v[-1] += 0.0016
    P, N = face_pt(EYE_X + u, EYE_Y + v)
    P = P + N * 0.0004
    wl = 0.0017 * np.sin(np.linspace(0.25, PI - 0.35, 7)) ** 0.6 + 0.0003
    parts.append(('lid', strip(P, N, wl, 0.0021, bury=0.0025), 3, None))
    # brow (hair zone)
    tb = np.linspace(0, 1, 6)
    xb = 0.0140 + 0.0480 * tb
    yb = EYE_Y + 0.0265 + 0.0050 * np.sin(PI * tb ** 0.75) - 0.0020 * tb
    P, N = face_pt(xb, yb)
    wb = 0.0036 - 0.0020 * tb ** 1.3
    parts.append(('brow', strip(P, N, wb, 0.0022, bury=0.0025), 4, None))
    for name, (V, F), zone, sharp in parts:
        hint = (0, 0, 1) if name in ('eye_white', 'iris', 'glint') else None
        add(name + '_L', V, F, 0, zone, sharp=sharp, hint=hint, head=True)
        if name == 'glint':        # catch-lights sit on the same side of both eyes
            Vg, Fg = disc_patch((-ic[0] + 0.0032 - 0.0014, ic[1] + 0.0036), 0.0023, [1.0], 6, 0.0013, 0.0004,
                                _eye_surface_R)
            add(name + '_R', Vg, Fg, 0, zone, hint=(0, 0, 1), head=True)
            continue
        add(name + '_R', V, F, 0, zone, sharp=sharp, hint=hint, mirror=True, head=True)
    # mouth line (near-black) lying in the lip crease
    azm = np.linspace(-1, 1, 9) * MOUTH_AZW
    elm = mouth_el(azm)
    Dm = np.stack([np.cos(elm) * np.sin(azm), np.sin(elm), np.cos(elm) * np.cos(azm)], -1)
    tm, _ = cast(sdf_face, HEAD_C, Dm, 0.2, n=96)
    P = HEAD_C + Dm * tm[:, None]
    wm = 0.0012 * (1 - np.linspace(-1, 1, 9) ** 4) + 0.0005
    V, F = strip(P, Dm, wm, 0.0010, bury=0.003)
    add('mouth', V, F, 0, 3, head=True)


def _eye_surface_R(u, v, lift):
    P, N = face_pt(-EYE_X + u, EYE_Y + v)
    return P + N * (eye_h(eye_rho(-u, v)) + lift)[:, None], N


def build_ears():
    """Ear as a relief over an egg-shaped plate: rolled helix round the top and back, antihelix ridge, deep concha
    opening forward to a small tragus, soft lobe.  phi: 0 = forward, 90 = up, 180 = back, 270 = down."""
    c24, s24 = math.cos(26 * RAD), math.sin(26 * RAD)
    l = np.array([c24, 0.0, s24])                  # out of the ear: sideways and a little forward
    tb = 9 * RAD
    uv = np.array([0.0, math.cos(tb), -math.sin(tb)])     # up, raked back
    wv = unit(np.cross(l, uv))                     # forward along the ear
    uv = np.cross(wv, l)
    E = np.array([0.0862, 1.5745, -0.0185])
    n = 16
    ph = TAU * np.arange(n) / n
    cph, sph = np.cos(ph), np.sin(ph)
    rw = np.where(cph >= 0, 0.0125, 0.0185)        # short to the front (where it joins the head), long to the back
    ru = np.where(sph >= 0, 0.0320, 0.0275)

    def ang(c, wdt):                               # weight of the sector centred on angle c (deg)
        return np.exp(-(wrap_pi(ph - c * RAD) / (wdt * RAD)) ** 2)
    rear = np.clip(1.25 * (ang(95, 60) + ang(180, 55) + ang(240, 40)), 0, 1)      # where the rolled rim runs
    lobe = ang(275, 34)
    front = ang(0, 42)
    #  ring radius, height of the relief above the plate
    rings = [(0.24, 0.0002 + 0.0006 * front),                                                   # concha floor
             (0.46, 0.0010 + 0.0036 * np.clip(ang(125, 45) + ang(200, 45), 0, 1) + 0.0030 * lobe),   # antihelix
             (0.74, 0.0020 + 0.0004 * rear + 0.0040 * lobe + 0.0034 * ang(-8, 15)),              # foot of the rim / tragus
             (0.87, 0.0030 + 0.0068 * rear + 0.0030 * lobe - 0.0010 * front),                    # helix crest
             (1.00, 0.0028 + 0.0044 * rear + 0.0016 * lobe - 0.0012 * front),                    # rim
             (0.97, -0.0022 + 0.0006 * rear),                                                    # back of the rim
             (0.62, -0.0058)]                                                                    # back, into the head
    R = []
    for rho, h in rings:
        R.append(E + wv * (rho * rw * cph)[:, None] + uv * (rho * ru * sph)[:, None] + l * np.broadcast_to(h, (n,))[:, None])
    sb = SB()
    idx = sb.grid(np.stack(R))
    sb.fan(idx[0], E + wv * 0.0015 - uv * 0.002 + l * 0.0004)
    sb.fan(idx[-1], E - l * 0.0085)
    V, F = sb.out()
    add('ear_L', V, F, 0, 0, sharp=38, head=True)                 # crisp inner edge of the rolled rim
    add('ear_R', V, F, 0, 0, sharp=38, mirror=True, head=True)


# =============================================================================
# HAIR, BEANIE, LONG HAIR (all ride on the skull)
# =============================================================================
def skull_r(D):
    t, hit = cast(sdf_skull, HEAD_C, D, 0.20, n=64)
    return t


_HL_AZ = np.array([0, 22, 42, 58, 68, 76, 82, 88, 93, 97, 103, 110, 117, 124, 132, 142, 155, 180], float)
_HL_EL = np.array([41, 42, 45, 44, 33, 12, -6, -10, -7, 10, 21, 23, 19, 4, -14, -27, -34, -37], float)


def hairline_el(az):
    """Elevation (rad) of the hairline seen from HEAD_C, az in rad (0 = front, + = left)."""
    a = np.abs(wrap_pi(az)) / RAD
    el = pchip(_HL_AZ, _HL_EL, a)
    el = el + 5.0 * np.sin(wrap_pi(az)) * np.exp(-(a / 60.0) ** 2)        # a side-swept fringe: lower on the right
    return el * RAD


def hair_T(az, el):
    """Hair thickness over the scalp (m)."""
    a = np.abs(wrap_pi(az)) / RAD
    e = el / RAD
    t = 0.0110 + 0.0050 * smoothstep(10, 55, e)
    t = t + 0.0062 * np.exp(-(a / 55.0) ** 2) * G(e, 48.0, 20.0)
    t = t + 0.0015 * np.sin(wrap_pi(az)) * np.exp(-(a / 80.0) ** 2) * smoothstep(20, 50, e)   # more volume on the left
    return t


HAIR_N = 36                 # columns of the main mass
HAIR_PART = 36.0            # azimuth of the parting at the front hairline (deg, on the character's left)
HAIR_S = [0.16, 0.36, 0.56, 0.74, 0.89, 0.975]
# The haircut is one smooth mass (parting on the left, a little more volume on the swept side) with locks growing
# out of it wherever the hair ends or changes direction: a fringe swept to the right, flat layers across the top,
# short locks to the left of the parting, pointed ends at the temples, in front of and behind the ears, a shelf of
# longer locks down the back and a row of short ones along the nape.
# (root az, el) -> (tip az, el) in degrees seen from HEAD_C (az 0 = front, + = the character's left), half width,
# lift over the mass at root / tip, sideways bow, outward flick of the tip, style (s = shingle, h = hanging).
HAIR_LOCKS = [
    # fringe, swept to the right across the forehead (first = lowest)
    ((30, 52), (9, 38), 0.0125, 0.0004, 0.0018, -0.05, 0.0020, 's'),
    ((27, 56), (-13, 36), 0.0150, 0.0008, 0.0026, -0.07, 0.0030, 's'),
    ((31, 60), (-35, 34), 0.0165, 0.0012, 0.0032, -0.09, 0.0035, 's'),
    ((41, 63), (-56, 35), 0.0170, 0.0012, 0.0028, -0.08, 0.0030, 's'),
    # upper layer on the swept (right) side
    ((-38, 60), (-58, 37), 0.0150, -0.0015, 0.0022, -0.06, 0.0028, 'h'),
    ((-66, 63), (-84, 38), 0.0160, -0.0015, 0.0022, -0.03, 0.0025, 'h'),
    ((-97, 63), (-111, 37), 0.0160, -0.0015, 0.0022, 0.02, 0.0025, 'h'),
    ((-126, 59), (-138, 33), 0.0155, -0.0015, 0.0022, 0.04, 0.0025, 'h'),
    # left of the parting
    ((42, 47), (62, 38), 0.0120, -0.0015, 0.0020, 0.10, 0.0030, 'h'),
    ((52, 55), (80, 35), 0.0140, -0.0015, 0.0020, 0.08, 0.0025, 'h'),
    ((77, 60), (100, 36), 0.0150, -0.0015, 0.0020, 0.05, 0.0025, 'h'),
    ((105, 61), (122, 33), 0.0150, -0.0015, 0.0020, 0.02, 0.0025, 'h'),
    ((134, 57), (145, 30), 0.0150, -0.0015, 0.0020, 0.00, 0.0025, 'h'),
    # right side: temple, in front of the ear, over the ear, behind the ear
    ((-50, 42), (-63, 27), 0.0120, -0.0020, 0.0015, -0.10, 0.0030, 'h'),
    ((-70, 42), (-84, -7), 0.0090, -0.0020, 0.0010, 0.05, 0.0020, 'h'),
    ((-91, 42), (-104, 21), 0.0125, -0.0020, 0.0015, 0.00, 0.0035, 'h'),
    ((-113, 40), (-124, 5), 0.0125, -0.0020, 0.0015, -0.06, 0.0035, 'h'),
    # left side
    ((72, 40), (84, -7), 0.0090, -0.0020, 0.0010, -0.05, 0.0020, 'h'),
    ((93, 39), (104, 21), 0.0120, -0.0020, 0.0015, 0.00, 0.0035, 'h'),
    ((115, 37), (125, 5), 0.0125, -0.0020, 0.0015, 0.06, 0.0035, 'h'),
    # back: a shelf of longer locks
    ((150, 43), (141, 5), 0.0180, -0.0020, 0.0030, 0.05, 0.0040, 'h'),
    ((165, 46), (161, 1), 0.0190, -0.0020, 0.0032, 0.03, 0.0040, 'h'),
    ((181, 47), (181, -1), 0.0190, -0.0020, 0.0034, -0.02, 0.0045, 'h'),
    ((-164, 45), (-159, 1), 0.0190, -0.0020, 0.0032, -0.03, 0.0040, 'h'),
    ((-149, 42), (-141, 5), 0.0180, -0.0020, 0.0030, -0.05, 0.0040, 'h'),
    # nape: short pointed locks along the neckline
    ((133, 12), (130, -17), 0.0115, -0.0015, 0.0010, 0.05, 0.0030, 'h'),
    ((148, 11), (147, -31), 0.0125, -0.0015, 0.0010, 0.03, 0.0040, 'h'),
    ((164, 10), (166, -36), 0.0130, -0.0015, 0.0010, 0.04, 0.0045, 'h'),
    ((180, 10), (179, -40), 0.0130, -0.0015, 0.0010, -0.03, 0.0050, 'h'),
    ((-164, 10), (-165, -35), 0.0130, -0.0015, 0.0010, -0.04, 0.0045, 'h'),
    ((-148, 11), (-146, -32), 0.0125, -0.0015, 0.0010, -0.03, 0.0040, 'h'),
    ((-133, 12), (-130, -17), 0.0115, -0.0015, 0.0010, -0.05, 0.0030, 'h')]


def dir_azel(az, el):
    a, e = np.asarray(az, float) * RAD, np.asarray(el, float) * RAD
    return np.stack([np.cos(e) * np.sin(a), np.sin(e), np.cos(e) * np.cos(a)], -1)


def azel_of(D):
    return np.arctan2(D[..., 0], D[..., 2]), np.arcsin(np.clip(D[..., 1], -1, 1))


def cap_T(D):
    """Thickness of the main hair mass that the locks grow out of."""
    az, el = azel_of(D)
    return 0.86 * hair_T(az, el)


def hair_lock(root, tip, half_w, lift0, lift1, bow=0.0, flick=0.0, style='h', n=None):
    """A leaf-shaped lock lying on the hair: root sunk into the mass, widest a third of the way along, pointed tip.
    'h' (hanging) is a shallow tent; 's' (shingle) shows its leading edge and tucks the trailing one under."""
    D0, D1 = dir_azel(*root), dir_azel(*tip)
    om = math.acos(float(np.clip(D0 @ D1, -1, 1)))
    side0 = unit(np.cross(D0, D1))
    n = n or (6 if om > 0.80 else 5)                              # long locks get one more station
    t = np.linspace(0.0, 1.0, n) ** 0.9
    Dp = unit((np.sin((1 - t) * om)[:, None] * D0 + np.sin(t * om)[:, None] * D1) / math.sin(om)
              + side0 * (bow * np.sin(PI * t))[:, None])
    past = smoothstep(-0.03, 0.05, hairline_el(azel_of(Dp)[0]) - azel_of(Dp)[1])       # 1 where the lock is past the hairline
    under = cap_T(Dp) * (1.0 - 0.55 * past)                                           # there it hangs closer to the skin
    r = skull_r(Dp) + under + lift0 + (lift1 - lift0) * smoothstep(0.0, 0.45, t) + 0.0012 * np.sin(PI * t) + flick * t ** 3
    P = HEAD_C + Dp * r[:, None]
    T = np.empty_like(P)
    T[1:-1] = P[2:] - P[:-2]
    T[0] = P[1] - P[0]
    T[-1] = P[-1] - P[-2]
    T = unit(T)
    S = unit(np.cross(Dp, T))
    w = 1.25 * half_w * (0.40 + 0.60 * smoothstep(0.0, 0.40, t)) * (1.0 - 0.90 * t ** 2.3)
    fade = (1.0 - 0.6 * t ** 2) * (0.12 + 0.88 * smoothstep(0.0, 0.34, t))       # the root grows out of the mass
    if style == 's':
        th, ridge, dl, dr = 0.0022, 0.55, 0.0042, 0.0012
    else:
        th, ridge, dl, dr = 0.0026, 0.0, 0.0034, 0.0034
    rows = np.stack([P - S * w[:, None] - Dp * (dl * fade)[:, None], P + Dp * (th * fade)[:, None] + S * (ridge * w)[:, None],
                     P + S * w[:, None] - Dp * (dr * fade)[:, None], P - Dp * (0.0055 * fade)[:, None]], 1)
    sb = SB()
    idx = sb.grid(rows)
    sb.fan(idx[0], P[0] - T[0] * 0.006 - Dp[0] * 0.004)
    sb.fan(idx[-1], P[-1] + T[-1] * max(2.2 * float(w[-1]), 0.004) + Dp[-1] * 0.4 * flick)
    return sb.out()


def build_hair():
    # ---- the main mass: a cap that stops a little short of the hairline (the locks finish it), with the parting
    tilt = 22 * RAD
    a_ax = np.array([0.0, math.cos(tilt), -math.sin(tilt)])
    f_ax = np.array([0.0, math.sin(tilt), math.cos(tilt)])
    l_ax = np.array([1.0, 0.0, 0.0])
    alpha = TAU * (np.arange(HAIR_N) + 0.5) / HAIR_N

    def dirs(al, be):
        return (a_ax * np.cos(be)[..., None]
                + np.sin(be)[..., None] * (np.cos(al)[..., None] * f_ax + np.sin(al)[..., None] * l_ax))
    lo = np.full(HAIR_N, 0.15)
    hi = np.full(HAIR_N, 2.6)
    for _ in range(40):
        mid = 0.5 * (lo + hi)
        az, el = azel_of(dirs(alpha, mid))
        inside = el > hairline_el(az)
        lo = np.where(inside, mid, lo)
        hi = np.where(inside, hi, mid)
    b_edge = 0.5 * (lo + hi)
    az_e, _ = azel_of(dirs(alpha, b_edge))
    dpart = wrap_pi(az_e - HAIR_PART * RAD) / RAD                 # < 0: the side the hair is swept to
    part = int(np.argmin(np.abs(dpart)))
    lift = 1.0 + 0.16 * np.exp(-((dpart + 22.0) / 26.0) ** 2) - 0.10 * np.exp(-((dpart - 13.0) / 13.0) ** 2)
    rows = []
    for s in HAIR_S:
        D = dirs(alpha, b_edge * s)
        tt = cap_T(D) * (1.0 + (lift - 1.0) * smoothstep(0.12, 0.45, s))
        tt = tt + (0.0045 - tt) * smoothstep(0.62, 1.0, s)
        groove = np.zeros(HAIR_N)
        groove[part] = 0.50
        tt = tt * (1.0 - groove * smoothstep(0.10, 0.40, s))
        rows.append(HEAD_C + D * (skull_r(D) + tt)[:, None])
    D = dirs(alpha, b_edge * 0.96)
    rows.append(HEAD_C + D * (skull_r(D) + 0.0005)[:, None])
    D = dirs(alpha, b_edge * 0.92)
    rows.append(HEAD_C + D * (skull_r(D) - 0.006)[:, None])
    sb = SB()
    idx = sb.grid(np.stack(rows))
    sb.fan(idx[0], HEAD_C + a_ax * (float(skull_r(a_ax)) + float(cap_T(a_ax))))
    V, F = sb.out()
    add('hair_cap', V, F, 0, 4, head=True)
    allV, allF = [V], [F]
    # ---- the locks
    for root, tip, hw, l0, l1, bow, flick, style in HAIR_LOCKS:
        V, F = hair_lock(root, tip, hw, l0, l1, bow, flick, style)
        add('hair_lock', V, F, 0, 4, head=True)
        allV.append(V)
        allF.append(F)
    # envelope of the whole haircut, for anything that has to sit over it (the beanie)
    off = 0
    tris = []
    for V, F in zip(allV, allF):
        tris += [tuple(int(i) + off for i in t3) for t3 in tri_list(F)]
        off += len(V)
    HEAD['hair_bvh'] = BVHTree.FromPolygons([tuple(v) for v in np.concatenate(allV)], tris)
    HEAD['hair_mesh'] = (np.concatenate(allV), tris)
    HEAD['hair_top'] = float(max(V[:, 1].max() for V in allV))


def hair_envelope(D, spread=0.12):
    """Largest distance from HEAD_C at which the haircut is met in a cone around each direction D (n, 3)."""
    D = np.asarray(D, float).reshape(-1, 3)
    out = np.zeros(len(D))
    g = np.linspace(-1.0, 1.0, 5)
    for i, d in enumerate(D):
        a = unit(np.cross(d, (0.3, 0.2, 0.93)))
        b = np.cross(d, a)
        for da in g:
            for db in g:
                dd = unit(d + spread * (da * a + db * b))
                loc, nrm, fi, dist = HEAD.get('all_hair_bvh', HEAD['hair_bvh']).ray_cast(Vector(HEAD_C + dd * 0.30), Vector(-dd), 0.30)
                if loc is not None:
                    out[i] = max(out[i], 0.30 - dist)
    return out


BEANIE_N = 28


def build_beanie():
    az = TAU * np.arange(BEANIE_N) / BEANIE_N
    e_b = (9.0 + 20.5 * np.cos(az)) * RAD                # bottom of the cuff
    e_c = e_b + 21.0 * RAD                               # top of the cuff
    rib = 0.0013 * np.where(np.arange(BEANIE_N) % 2 == 0, 1.0, -1.0)

    def D_of(el):
        return np.stack([np.cos(el) * np.sin(az), np.sin(el), np.cos(el) * np.cos(az)], -1)

    def Rb(el):
        D = D_of(el)
        return D, np.maximum(skull_r(D) + hair_T(az, el) * 1.06, hair_envelope(D) + 0.0015) + 0.0045
    rows = []
    for u in (0.26, 0.52, 0.77, 1.0):
        el = PI / 2 - (PI / 2 - e_c) * u
        D, r = Rb(el)
        slouch = 0.016 * (1 - u) ** 1.5
        P = HEAD_C + D * (r + slouch + rib * min(1.0, u * 2.2))[:, None]
        P[:, 2] -= 0.020 * (1 - u) ** 2                  # the crown slumps backwards
        rows.append(P)
    D, r = Rb(e_c)
    rows.append(HEAD_C + D * (r + 0.0050 + rib)[:, None])
    D, r = Rb(0.5 * (e_c + e_b))
    rows.append(HEAD_C + D * (r + 0.0068 + rib)[:, None])
    D, r = Rb(e_b + 0.02)
    rows.append(HEAD_C + D * (r + 0.0052 + rib)[:, None])
    D, r = Rb(e_b)
    rows.append(HEAD_C + D * (r + 0.0015)[:, None])
    D = D_of(e_b)
    rows.append(HEAD_C + D * (skull_r(D) + 0.0008)[:, None])
    D = D_of(e_b + 0.06)
    rows.append(HEAD_C + D * (skull_r(D) - 0.006)[:, None])
    sb = SB()
    idx = sb.grid(np.stack(rows))
    up = np.array([0.0, 1.0, 0.0])
    top_r = max(float(skull_r(up)) + 0.0150 * 1.06, float(hair_envelope(up)[0]), float(hair_envelope(unit([0, 1.0, -0.2]))[0]))
    sb.fan(idx[0], HEAD_C + up * (top_r + 0.0045 + 0.019) + np.array([0, 0, -0.022]))
    sb.fan(idx[-1], HEAD_C + np.array([0.0, 0.035, -0.005]))        # closes the shell inside the skull
    V, F = sb.out()
    add('beanie', V, F, 0, 7, head=True)
    HEAD['beanie_top'] = float(V[:, 1].max())


LONG_N = 11                 # columns of the long hair's inner curtain
LONG_Z0 = -0.012            # the long hair hangs around this vertical axis (head space)
_LK_Y = [1.396, 1.418, 1.455, 1.505, 1.565, 1.625, 1.668]
_LK_A = [0.1100, 0.1170, 0.1180, 0.1140, 0.1100, 0.1045, 0.0820]
_LK_B = [0.1150, 0.1230, 0.1240, 0.1190, 0.1150, 0.1130, 0.0880]
# Long locks: azimuth at root -> tip (deg, 0 = front, 180 = back), tip height, half width, layer (0 under, 1 over).
# Shorter locks lie over longer ones, so the hem is a row of pointed ends at different heights.
LONG_LOCKS = [(86, 80, 1.432, 0.0160, 1), (101, 99, 1.398, 0.0190, 0), (117, 119, 1.452, 0.0185, 1),
              (133, 133, 1.392, 0.0195, 0), (149, 151, 1.438, 0.0190, 1), (165, 164, 1.388, 0.0200, 0),
              (181, 182, 1.462, 0.0195, 1), (197, 198, 1.390, 0.0200, 0), (213, 211, 1.441, 0.0190, 1),
              (229, 229, 1.394, 0.0195, 0), (245, 243, 1.455, 0.0185, 1), (260, 262, 1.400, 0.0190, 0),
              (275, 281, 1.428, 0.0160, 1)]


def long_rho(az, y):
    """Outer radius of the long hair about its axis: an A-line bob that always clears the short haircut."""
    az = np.asarray(az, float)
    y = np.asarray(y, float)
    a = pchip(_LK_Y, _LK_A, y)
    b = pchip(_LK_Y, _LK_B, y)
    rho = 1.0 / np.sqrt((np.sin(az) / a) ** 2 + (np.cos(az) / b) ** 2)
    out = np.array(np.broadcast_to(rho, np.broadcast(az, y).shape), float)
    azf, yf = np.broadcast_arrays(az, y)
    flat = out.reshape(-1)
    for i, (aa, yy) in enumerate(zip(azf.reshape(-1), yf.reshape(-1))):
        if yy < 1.47:
            continue
        best = 0.0
        for da in (-0.09, 0.0, 0.09):
            for dy in (-0.012, 0.0, 0.012):
                d = np.array([math.sin(aa + da), 0.0, math.cos(aa + da)])
                o = np.array([0.0, yy + dy, LONG_Z0]) + d * 0.25
                loc, nrm, fi, dist = HEAD['hair_bvh'].ray_cast(Vector(o), Vector(-d), 0.25)
                if loc is not None:
                    best = max(best, 0.25 - dist)
        flat[i] = max(flat[i], best + 0.0035)
    return flat.reshape(out.shape)


def long_pt(az, y, rho):
    return np.stack([rho * np.sin(az), np.broadcast_to(y, np.shape(rho)), LONG_Z0 + rho * np.cos(az)], -1)


def build_long_hair():
    # ---- inner curtain: gives the hair its body and closes the gaps between the locks
    ys = np.array([1.655, 1.600, 1.535, 1.470, 1.425])
    az = np.linspace(82, 278, LONG_N) * RAD
    a_fold = np.abs(wrap_pi(az)) / RAD
    th = 0.0045 + 0.0200 * smoothstep(82, 114, a_fold)
    outer, inner = [], []
    for k, y in enumerate(ys):
        rho = long_rho(az, y) - 0.0030
        if k == 0:
            rho = rho - 0.016                               # the top hides inside the short hair
        outer.append(long_pt(az, y, rho))
        inner.append(long_pt(az, y + (0.008 if k == len(ys) - 1 else 0.0), rho - th * (0.6 if k == len(ys) - 1 else 1.0)))
    loop = np.concatenate([np.stack(outer), np.stack(inner)[:, ::-1]], 1)
    sb = SB()
    idx = sb.grid(loop)
    for row in (idx[0], idx[-1]):
        sb.strip(row[:LONG_N], row[LONG_N:][::-1])
    V, F = sb.out()
    add('long_hair', V, F, 0, 6, head=True)
    hv, ht = HEAD['hair_mesh']
    allV, tris = [hv, V], list(ht) + [tuple(int(i) + len(hv) for i in t3) for t3 in tri_list(F)]
    off = len(hv) + len(V)
    # ---- the locks
    for az0, az1, ytip, hw, layer in LONG_LOCKS:
        n = 6
        t = np.linspace(0.0, 1.0, n)
        y = 1.662 + (ytip - 1.662) * t ** 0.92
        a = (az0 + (az1 - az0) * t ** 1.5) * RAD
        lift = (0.0060 if layer else 0.0012) * smoothstep(0.0, 0.25, t) - 0.014 * (1.0 - smoothstep(0.0, 0.16, t))
        rho = long_rho(a, y) + lift - 0.010 * t ** 4 * (1.0 if layer == 0 else -0.4)       # under locks curl in, over locks flick out
        P = long_pt(a, y, rho)
        N = np.stack([np.sin(a), np.zeros(n), np.cos(a)], -1)
        T = np.empty_like(P)
        T[1:-1] = P[2:] - P[:-2]
        T[0] = P[1] - P[0]
        T[-1] = P[-1] - P[-2]
        T = unit(T)
        S = unit(np.cross(N, T))
        w = hw * (0.55 + 0.45 * smoothstep(0.0, 0.30, t)) * (1.0 - 0.92 * t ** 2.6)
        fade = 1.0 - 0.5 * t ** 2
        rows = np.stack([P - S * w[:, None] - N * (0.0040 * fade)[:, None], P + N * (0.0034 * fade)[:, None] + S * (0.15 * w)[:, None],
                         P + S * w[:, None] - N * (0.0040 * fade)[:, None], P - N * (0.0075 * fade)[:, None]], 1)
        sb = SB()
        idx = sb.grid(rows)
        sb.fan(idx[0], P[0] - T[0] * 0.006 - N[0] * 0.004)
        sb.fan(idx[-1], P[-1] + T[-1] * max(2.4 * float(w[-1]), 0.006))
        V, F = sb.out()
        add('long_lock', V, F, 0, 6, head=True)
        allV.append(V)
        tris += [tuple(int(i) + off for i in t3) for t3 in tri_list(F)]
        off += len(V)
    # short and long hair together: what a hat has to clear
    HEAD['all_hair_bvh'] = BVHTree.FromPolygons([tuple(v) for v in np.concatenate(allV)], tris)


# =============================================================================
# HANDS
# =============================================================================
HAND_TILT = 9.0 * RAD            # the wrist is cocked back a little, so curled fingers hang clear of the thigh
HAND_W = np.array([ARM_X + 0.007, WRIST_Y, 0.0])
#          z       splay  Lk     l1     l2     l3     r_base  r_tip
FINGERS = [(0.0285, 3.0, 0.090, 0.038, 0.023, 0.019, 0.0088, 0.0073),     # index
           (0.0098, 0.5, 0.093, 0.042, 0.026, 0.020, 0.0092, 0.0076),     # middle
           (-0.0088, -2.0, 0.088, 0.039, 0.024, 0.019, 0.0086, 0.0071),   # ring
           (-0.0262, -5.0, 0.080, 0.031, 0.018, 0.017, 0.0077, 0.0064)]   # little
#        hand-local (L along the hand, n toward the palm side, z toward the thumb side)
THUMB = [(0.020, 0.003, 0.020), (0.050, 0.013, 0.042), (0.072, 0.024, 0.054), (0.087, 0.033, 0.060)]   # CMC, MCP, IP, tip centre
THUMB_R = (0.0150, 0.0118, 0.0102, 0.0090)
# The relaxed curl of the fingers is the curl that rests them on the take-away cup, so the same hand reads as
# "hanging loose" without the cup and "holding" with it.  Cup axis in the hand's (L, n) plane, cup along +Z:
CUP_AXIS = (0.105, 0.0455)
CUP_Z0 = -0.0695                 # cup base; the lid's top sits right under the pad of the thumb


def cup_radius(sz):
    """Outer radius of the cup (with sleeve / lid band) at height sz above its base."""
    r = 0.0265 + (0.0372 - 0.0265) * min(max(sz, 0.0), 0.110) / 0.110
    return r + (0.0024 if 0.0305 <= sz <= 0.080 else 0.0) + (0.0024 if sz >= 0.1065 else 0.0)


def finger_curl(f):
    """Cumulative curl (rad) of the three phalanges: each joint and the tip rest on the cup wall."""
    z, splay, Lk, l1, l2, l3, rb, rt = FINGERS[f]
    A = np.array(CUP_AXIS)
    Rc = cup_radius(z - CUP_Z0)
    P = np.array([Lk, -0.0005])
    out = []
    lo = 0.0
    for l, rho in ((l1, Rc + rb + 0.0020), (l2, Rc + 0.5 * (rb + rt) + 0.0020), (l3, Rc + rt + 0.0005)):
        a = np.linspace(lo, lo + 1.9, 2000)
        Q = P + l * np.stack([np.cos(a), np.sin(a)], -1)
        dist = np.hypot(Q[:, 0] - A[0], Q[:, 1] - A[1]) - rho
        k = int(np.argmax(dist <= 0)) if (dist <= 0).any() else int(np.argmin(dist))    # first touch while curling in
        lo = float(a[k])
        P = Q[k]
        out.append(lo)
    return out


def hand_axes():
    """Left hand frame: d0 along the hand (down), n0 out of the palm (toward the thigh), ez toward the thumb (front)."""
    c, sn = math.cos(HAND_TILT), math.sin(HAND_TILT)
    return np.array([sn, -c, 0.0]), np.array([-c, -sn, 0.0]), np.array([0.0, 0.0, 1.0])


def hand_pt(L, n, z):
    d0, n0, ez = hand_axes()
    return HAND_W + np.asarray(L)[..., None] * d0 + np.asarray(n)[..., None] * n0 + np.asarray(z)[..., None] * ez


def finger_chain(f):
    """Knuckle, joints and tip centre of finger f, with the direction and palm-normal of each phalanx."""
    z, splay, Lk, l1, l2, l3, rb, rt = FINGERS[f]
    curl = finger_curl(f)
    d0, n0, ez = hand_axes()
    sp = splay * RAD
    df = math.cos(sp) * d0 + math.sin(sp) * ez
    side = math.cos(sp) * ez - math.sin(sp) * d0
    dirs = [math.cos(a) * df + math.sin(a) * n0 for a in curl]
    K = hand_pt(Lk, -0.0005, z)
    J1 = K + l1 * dirs[0]
    J2 = J1 + l2 * dirs[1]
    T = J2 + l3 * dirs[2]
    return dict(K=K, J1=J1, J2=J2, T=T, df=df, side=side, n0=n0, curl=curl, rb=rb, rt=rt, L=(l1, l2, l3))


def finger_tube(f, n=8):
    c = finger_chain(f)
    df, side, n0 = c['df'], c['side'], c['n0']
    a1, a2, a3 = c['curl']
    l1, l2, l3 = c['L']
    rb, rt = c['rb'], c['rt']
    tot = l1 + l2 + l3

    def dr(a):
        return math.cos(a) * df + math.sin(a) * n0

    def rad(dist):
        return rb + (rt - rb) * min(1.0, max(0.0, dist / tot)) ** 0.9
    #          centre                          facing angle        radius            pad (palmar fullness)
    rings = [(c['K'] - 0.012 * dr(0.5 * a1), 0.5 * a1, rb * 1.02, 1.0),
             (c['K'] + 0.50 * l1 * dr(a1), a1, rad(0.50 * l1) * 0.97, 1.0),
             (c['J1'], 0.5 * (a1 + a2), rad(l1) * 1.06, 1.0),
             (c['J1'] + 0.52 * l2 * dr(a2), a2, rad(l1 + 0.5 * l2) * 0.97, 1.0),
             (c['J2'], 0.5 * (a2 + a3), rad(l1 + l2) * 1.05, 1.0),
             (c['T'], a3, rt, 1.10),
             (c['T'] + 0.66 * rt * dr(a3), a3, rt * 0.76, 1.05)]
    ph = TAU * (np.arange(n) + 0.5) / n
    R = []
    for C, a, r, pad in rings:
        u = -math.sin(a) * df + math.cos(a) * n0                    # out of the finger pad
        sy = np.sin(ph)
        depth = r * 0.90 * np.where(sy > 0, pad, 0.92) * sy         # a little flatter on the nail side
        R.append(C + (r * np.cos(ph))[:, None] * side + depth[:, None] * u)
    sb = SB()
    idx = sb.grid(np.stack(R))
    sb.fan(idx[0], rings[0][0] - 0.004 * dr(0.5 * a1))
    sb.fan(idx[-1], c['T'] + 0.98 * rt * dr(a3) + 0.0008 * (-math.sin(a3) * df + math.cos(a3) * n0))
    return sb.out()


def build_hands():
    d0, n0, ez = hand_axes()
    W = HAND_W

    def loc(p):                                                     # world -> hand-local (L, n, z)
        q = p - W
        return np.stack([q @ d0, q @ n0, q @ ez], -1)
    zf = np.array([f[0] for f in FINGERS])[::-1]                    # little .. index
    Lkf = np.array([f[2] for f in FINGERS])[::-1]
    rbf = np.array([f[6] for f in FINGERS])[::-1]
    chains = [finger_chain(f) for f in range(4)]
    a1f = np.array([c['curl'][0] for c in chains])[::-1]
    T0, T1, T2, T3 = [np.array(t) for t in THUMB]

    def palm_sdf(p):
        q = loc(p)
        d = sd_rbox(q, (0.042, 0.0020, 0.0010), (0.0400, 0.0100, 0.0372), 0.0098)
        w = np.stack([q[..., 0], q[..., 1] * (0.0250 / 0.0180), q[..., 2]], -1)
        d = smin(d, sd_capsule(w, np.array([-0.040, 0.0, 0.0]), np.array([0.012, 0.0, 0.0]), 0.0250) * 0.72, 0.014)   # wrist
        d = smin(d, sd_capsule(q, T0, T0 + 0.6 * (T1 - T0), 0.0105, 0.0085), 0.010)                # root of the thumb
        d = smin(d, sd_ellipsoid(q, (0.038, 0.0100, 0.0260), (0.0250, 0.0095, 0.0150)), 0.008)     # thenar pad
        d = smin(d, sd_ellipsoid(q, (0.046, 0.0065, -0.0270), (0.0300, 0.0085, 0.0120)), 0.009)    # heel of the hand
        heads = [loc(c['K']) + np.array([0.002, 0.0, 0.0]) for c in chains]                           # index .. little
        lob = None
        for k in range(3):                     # one rounded bar along the knuckle arc: the fingers grow out of it
            cap = sd_capsule(q, heads[k], heads[k + 1], chains[k]['rb'] * 1.07, chains[k + 1]['rb'] * 1.07)
            lob = cap if lob is None else smin(lob, cap, 0.003)
        for c in chains:                       # metacarpals and knuckles on the back of the hand
            kn = loc(c['K'])
            lob = smin(lob, sd_capsule(q, kn + np.array([-0.034, 0.0, 0.0]), kn, c['rb'] * 1.02, c['rb'] * 1.05), 0.004)
            lob = smin(lob, sd_sphere(q, kn + np.array([-0.0010, -0.0030, 0.0]), c['rb'] * 0.98), 0.004)
        d = smin(d, lob, 0.008)
        d = smin(d, sd_ellipsoid(q, (0.080, 0.0085, 0.0000), (0.0090, 0.0045, 0.0320)), 0.006)     # pads under the fingers
        return d

    # palm grid: back of the hand little->index, thumb edge, palm index->little, little-finger edge
    zweb = 0.5 * (zf[:-1] + zf[1:])
    zd = np.array([zf[0], zweb[0], zf[1], zweb[1], zf[2], zweb[2], zf[3]])
    ne_t, ne_l = 5, 3
    col_z = np.concatenate([zd, [zf[3]] * ne_t, zd[::-1], [zf[0]] * ne_l])
    wb = np.array([0, 1, 0, 1, 0, 1, 0], float)
    col_web = np.concatenate([wb, np.zeros(ne_t), wb[::-1], np.zeros(ne_l)])
    col_w = np.concatenate([np.zeros(7), np.linspace(30, 150, ne_t), np.full(7, 180.0), [225, 270, 315]]) * RAD
    Lk = np.interp(col_z, zf, Lkf)
    a1 = np.interp(col_z, zf, a1f)
    zero = np.zeros_like(col_z)
    rows = [  # (L, z scale, n offset, curl, tilt toward the fingers)
        (zero - 0.014, 0.55, 0.0, zero, 0.0),
        (zero + 0.010, 0.66, 0.0, zero, 0.0),
        (zero + 0.036, 0.86, 0.0, zero, 0.0),
        (zero + 0.062, 0.96, 0.0, zero, 0.0),
        (Lk - 0.011, 1.00, 0.0, zero, 0.0),
        (Lk + 0.002, 1.00, 0.0, zero, 36 * RAD),
        (Lk + 0.002, 1.00, 0.0, zero, 76 * RAD)]
    R = []
    for L, zs, noff, phi, tilt in rows:
        O = hand_pt(L, zero + noff, col_z * zs)
        dd = np.cos(phi)[:, None] * d0 + np.sin(phi)[:, None] * n0
        nn = np.cos(phi)[:, None] * n0 - np.sin(phi)[:, None] * d0
        Dh = -np.cos(col_w)[:, None] * nn + np.sin(col_w)[:, None] * ez
        Dh = unit(math.cos(tilt) * Dh + math.sin(tilt) * dd)
        f0 = palm_sdf(O)
        if (f0 >= 0).any():
            print('[hand] WARNING: palm origin outside', int((f0 >= 0).sum()))
        t, hit = cast(palm_sdf, O, Dh, 0.05, n=96)
        if not hit.all():
            print('[hand] WARNING: palm rays missed', int((~hit).sum()))
        R.append(O + Dh * t[:, None])
    R = np.stack(R)
    sb = SB()
    idx = sb.grid(R)
    sb.fan(idx[0], R[0].mean(0) - 0.004 * d0)
    last = idx[-1]
    Dk = last[0:7]
    Ek = last[7:7 + ne_t]
    Pk = last[7 + ne_t:14 + ne_t][::-1]            # palm side, little .. index
    Fk = last[14 + ne_t:]
    for k in range(6):
        sb.F.append((int(Dk[k]), int(Dk[k + 1]), int(Pk[k + 1]), int(Pk[k])))
    edge = [int(Dk[6])] + [int(e) for e in Ek] + [int(Pk[6])]
    for k in range(1, len(edge) - 1):
        sb.F.append((edge[0], edge[k], edge[k + 1]))
    edge = [int(Pk[0])] + [int(e) for e in Fk] + [int(Dk[0])]
    for k in range(1, len(edge) - 1):
        sb.F.append((edge[0], edge[k], edge[k + 1]))
    Vp, Fp = sb.out()

    # thumb: metacarpal + two phalanges, one tube from the heel of the hand
    P0, P1, P2, P3 = hand_pt(*T0), hand_pt(*T1), hand_pt(*T2), hand_pt(*T3)
    e0, e1, e2 = unit(P1 - P0), unit(P2 - P1), unit(P3 - P2)
    nt = 8
    ph = TAU * (np.arange(nt) + 0.5) / nt

    def tring(C, tan, r, flat=0.92):
        s1 = unit(np.cross(tan, n0))
        s2 = np.cross(tan, s1)
        return C + (r * np.cos(ph))[:, None] * s1 + (r * flat * np.sin(ph))[:, None] * s2
    Rt = np.stack([tring(P0, e0, 0.0110), tring(P0 + 0.55 * (P1 - P0), e0, 0.0134),
                   tring(P1, unit(e0 + e1), THUMB_R[1] * 1.04), tring(P1 + 0.50 * (P2 - P1), e1, 0.0107),
                   tring(P2, unit(e1 + e2), THUMB_R[2] * 1.05), tring(P3, e2, THUMB_R[3]),
                   tring(P3 + 0.66 * THUMB_R[3] * e2, e2, THUMB_R[3] * 0.76)])
    sb = SB()
    idx = sb.grid(Rt)
    sb.fan(idx[0], P0 - 0.004 * e0)
    sb.fan(idx[-1], P3 + 0.98 * THUMB_R[3] * e2)
    Vt, Ft = sb.out()

    items = [('palm', Vp, Fp), ('thumb', Vt, Ft)] + [('finger%d' % f,) + finger_tube(f) for f in range(4)]
    for sgn, limb in ((1, 2), (-1, 4)):
        for name, V, F in items:
            add(name + ('_L' if sgn > 0 else '_R'), V, F, limb, 0, mirror=sgn < 0)
    print('[hand] finger curl (deg):', '; '.join('%d: %.0f %.0f %.0f' % ((f,) + tuple(np.degrees(c['curl']))) for f, c in enumerate(chains)))
    # clearance of the hanging hand from the trouser leg (the thigh is an ellipse about the leg axis)
    rows = np.array([(HIP_Y, HP_RX, HP_R), (0.800, 0.0700, 0.0822), (0.730, 0.0678, 0.0782), (0.660, 0.0650, 0.0738)])
    worst = 1.0
    for V in [Vt] + [finger_tube(f)[0] for f in range(4)]:
        rx = np.interp(V[:, 1], rows[::-1, 0], rows[::-1, 1])
        rz = np.interp(V[:, 1], rows[::-1, 0], rows[::-1, 2])
        e = ((V[:, 0] - LEG_X) / rx) ** 2 + (V[:, 2] / rz) ** 2
        worst = min(worst, float(((np.sqrt(e) - 1.0) * rx).min()))
    print('[hand] closest approach of fingers / thumb to the thigh at rest: %.1f mm' % (worst * 1e3))


# =============================================================================
# OPTIONAL KIT
# =============================================================================
def build_backpack():
    zf = -0.094
    yk = [0.985, 1.020, 1.080, 1.160, 1.240, 1.310, 1.355, 1.382]
    wk = [0.088, 0.116, 0.123, 0.124, 0.120, 0.112, 0.098, 0.074]
    dk = [0.058, 0.100, 0.118, 0.122, 0.116, 0.102, 0.078, 0.046]
    ys = np.array(yk)
    wd = pchip(yk, wk, ys)
    dp = pchip(yk, dk, ys)
    n = 16
    th = TAU * np.arange(n) / n
    c, s = np.cos(th), np.sin(th)
    e = 2.0 / 3.6

    def ring(y, w, d, k=1.0):
        return np.stack([w * k * np.sign(c) * np.abs(c) ** e, np.full(n, y), zf - d / 2 + (d / 2) * k * np.sign(s) * np.abs(s) ** e], -1)
    rows = [ring(ys[0] - 0.010, wd[0], dp[0], 0.55)]
    for i in range(len(ys)):
        rows.append(ring(ys[i], wd[i], dp[i]))
    rows.append(ring(ys[-1] + 0.008, wd[-1], dp[-1], 0.55))
    sb = SB()
    idx = sb.grid(np.stack(rows))
    sb.fan(idx[0], [0, ys[0] - 0.012, zf - dp[0] / 2])
    sb.fan(idx[-1], [0, ys[-1] + 0.010, zf - dp[-1] / 2])
    V, F = sb.out()
    add('pack_body', V, F, 0, 5)
    # front pocket: a soft pillow on the rear face
    m = 12
    ph = TAU * np.arange(m) / m
    cp, sp = np.cos(ph), np.sin(ph)
    ep = 2.0 / 3.4
    yc, pw, phh = 1.105, 0.088, 0.080
    zr = zf - float(pchip(yk, dk, yc))
    rows = []
    for k, zoff in ((1.00, 0.008), (0.99, -0.014), (0.86, -0.024), (0.52, -0.028)):
        rows.append(np.stack([pw * k * np.sign(cp) * np.abs(cp) ** ep, yc + phh * k * np.sign(sp) * np.abs(sp) ** ep,
                              np.full(m, zr + zoff)], -1))
    sb = SB()
    idx = sb.grid(np.stack(rows))
    sb.fan(idx[-1], [0, yc, zr - 0.029])
    V, F = sb.out()
    add('pack_pocket', V, F, 0, 5, hint=(0, 0, -1))
    # zip seam arching over the upper pack: a raised piping tube
    tz = np.linspace(-1, 1, 9)
    yz = 1.330 - 0.085 * tz ** 2
    xz = 0.108 * np.sin(tz * 1.25) / math.sin(1.25)
    dz = pchip(yk, dk, yz)
    wz = pchip(yk, wk, yz)
    zz = zf - dz / 2 - (dz / 2) * np.clip(1 - np.abs(xz / wz) ** 3.6, 0, 1) ** (1 / 3.6)
    V, F = tube(np.stack([xz, yz, zz - 0.0005], -1), 0.0045, sides=4, up=(0, 0, -1))
    add('pack_zip', V, F, 0, 5)
    # grab handle
    a = np.linspace(0, PI, 6)
    V, F = tube(np.stack([0.030 * np.cos(a), 1.382 + 0.022 * np.sin(a), np.full(6, zf - 0.020)], -1), 0.0050, sides=4,
                up=(0, 0, 1))
    add('pack_handle', V, F, 0, 5)
    # shoulder straps follow the jacket: over the shoulder, down the chest, round the ribs to the pack
    kth = np.array([-62, -55, -40, -20, 0, 20, 42, 56, 62, 63.5, 63, 59, 47, 24, -10, -42, -62], float) * RAD
    ky = np.array([1.335, 1.375, 1.398, 1.4065, 1.4080, 1.4065, 1.397, 1.372, 1.330, 1.275, 1.220, 1.172, 1.140, 1.120, 1.108,
                   1.102, 1.098])
    P = torso_pt(kth, ky)
    N = param_normal(torso_pt, kth, ky)
    wst = np.where(np.arange(len(kth)) < 11, 0.0175, 0.0125)
    V, F = strip(P + N * 0.0015, N, wst, 0.0075, bury=0.004)
    add('pack_strap_L', V, F, 0, 5, sharp=55)
    add('pack_strap_R', V, F, 0, 5, sharp=55, mirror=True)


def build_cup():
    # the cup's axis is +Z exactly (upright once the forearm is level); it rests in the curl of the right hand
    axis = hand_pt(CUP_AXIS[0], CUP_AXIS[1], 0.0)
    xc, yc = -float(axis[0]), float(axis[1])
    z0 = CUP_Z0
    n = 10
    th = TAU * np.arange(n) / n

    def rr(s):
        return 0.0265 + (0.0372 - 0.0265) * s / 0.110

    def ring(s, r):
        return np.stack([xc + r * np.cos(th), yc + r * np.sin(th), np.full(n, z0 + s)], -1)
    prof = [(0.004, rr(0) - 0.004), (0.0, rr(0) - 0.001), (0.002, rr(0.002)), (0.0300, rr(0.030)),
            (0.0305, rr(0.030) + 0.0024), (0.0800, rr(0.080) + 0.0024), (0.0805, rr(0.080)), (0.110, rr(0.110)),
            (0.110, rr(0.110) - 0.006)]
    sb = SB()
    idx = sb.grid(np.stack([ring(s, r) for s, r in prof]))
    sb.fan(idx[0], [xc, yc, z0 + 0.004])
    sb.fan(idx[-1], [xc, yc, z0 + 0.110])
    V, F = sb.out()
    add('cup', V, F, 4, 8, sharp=40)
    prof = [(0.1065, 0.0372), (0.1065, 0.0396), (0.1135, 0.0396), (0.1170, 0.0372), (0.1205, 0.0350),
            (0.1205, 0.0318), (0.1175, 0.0300)]
    sb = SB()
    idx = sb.grid(np.stack([ring(s, r) for s, r in prof]))
    sb.fan(idx[0], [xc, yc, z0 + 0.1065])
    sb.fan(idx[-1], [xc, yc, z0 + 0.1175])
    V, F = sb.out()
    add('cup_lid', V, F, 4, 11, sharp=40)


def head_side_x(y, z):
    """x of the head's left side at (y, z)."""
    t, hit = cast(sdf_head, np.array([0.25, y, z]), np.array([-1.0, 0, 0]), 0.25, outward=False)
    return 0.25 - float(t)


def build_glasses():
    n = 14
    ph = TAU * np.arange(n) / n
    c, s = np.cos(ph), np.sin(ph)
    e = 2.0 / 3.0
    a, b = 0.0238, 0.0190
    sq = np.array([[1, 1], [-1, 1], [-1, -1], [1, -1]], float) * 0.75
    Pb, _ = face_pt([0.0, EYE_X, EYE_X + 0.012], [EYE_Y + 0.006, EYE_Y + 0.0315, EYE_Y + 0.0315])
    zr = float(Pb[:, 2].max()) + 0.0052

    def zf(x):
        return zr - 2.4 * np.clip(np.abs(x) - 0.020, 0, None) ** 2
    xo = EYE_X + 0.0005 + a
    for sgn in (1, -1):
        x = sgn * (EYE_X + 0.0005) + a * np.sign(c) * np.abs(c) ** e
        y = EYE_Y + 0.0005 + b * np.sign(s) * np.abs(s) ** e - 0.0015 * np.abs(c)
        V, F = tube(np.stack([x, y, zf(x)], -1), 0.0020, closed=True, section=sq, up=(0, 0, 1))
        add('glasses_rim', V, F, 0, 9, sharp=50, head=True)
    yz = [(1.5910, 0.070), (1.5970, 0.036), (1.6030, 0.004), (1.6040, -0.022), (1.5950, -0.038), (1.5820, -0.043)]
    P = [[xo, EYE_Y + 0.008, float(zf(xo)) - 0.001]] + [[head_side_x(y, z) + 0.0032, y, z] for y, z in yz]
    P = np.array(P)
    P[-2:, 0] -= 0.004
    V, F = tube(P, 0.0018, section=sq, up=(0, 1, 0))
    add('glasses_temple_L', V, F, 0, 9, sharp=50, head=True)
    add('glasses_temple_R', V, F, 0, 9, sharp=50, mirror=True, head=True)
    t = np.linspace(-1, 1, 5)
    xb = EYE_X + 0.0005 - a
    P = np.stack([xb * t, EYE_Y + 0.006 + 0.0024 * (1 - t ** 2), np.full(5, zr - 0.0003)], -1)
    V, F = tube(P, 0.0018, section=sq, up=(0, 0, 1))
    add('glasses_bridge', V, F, 0, 9, sharp=50, head=True)


def build_scarf():
    m = 20
    az = TAU * np.arange(m) / m
    cz = -0.006 + TORSO_LEAN
    rx, rzf, rzb = 0.0840, 0.0800, 0.0900
    ca, sa = np.cos(az), np.sin(az)
    yc = 1.4420 - 0.0065 * ca + 0.003 * np.sin(2 * az + 0.6)
    Cs = np.stack([rx * sa, yc, cz + np.where(ca >= 0, rzf, rzb) * ca], -1)
    radial = unit(np.stack([sa / rx, np.zeros(m), ca / np.where(ca >= 0, rzf, rzb)], -1))
    up = np.array([0.0, 1.0, 0.0])
    sect = np.array([[0.0215, 0.000], [0.0285, 0.0180], [0.0140, 0.0365], [-0.0120, 0.0320], [-0.0220, 0.000],
                     [-0.0120, -0.0320], [0.0140, -0.0365], [0.0285, -0.0180]])
    rows = []
    for i in range(m):
        sc = sect.copy()
        sc[0, 1] += 0.007 * math.sin(2 * az[i] + 1.0)          # the wrap line wanders
        sc[:, 0] *= 1.0 + 0.10 * math.sin(3 * az[i] + 0.5)
        rows.append(Cs[i] + radial[i] * sc[:, 0:1] + up * sc[:, 1:2])
    sb = SB()
    sb.grid(np.stack(rows), wrap=True, wrap_rows=True)
    V, F = sb.out()
    add('scarf_loop', V, F, 0, 10)
    # hanging end
    tf = front_surface(torso_pt, TORSO_Y0, TORSO_Y1)
    ys = np.array([1.415, 1.385, 1.340, 1.290, 1.240, 1.195, 1.165])
    xs = 0.032 + 0.018 * (1.415 - ys) / 0.25
    P, N, _ = tf(xs, ys)
    P[:2] += N[:2] * np.array([[0.010], [0.004]])
    side = np.tile(unit([1.0, 0.10, 0.0]), (len(ys), 1))
    V, F = strip(P + N * 0.002, N, 0.033, 0.0125, bury=0.002, round_top=True, side=side)
    add('scarf_end', V, F, 0, 10)


# =============================================================================
# build everything
# =============================================================================
def build_all():
    PARTS.clear()
    HEAD.clear()
    build_torso()
    build_pelvis()
    build_arms()
    build_legs()
    build_shoes()
    build_head()
    build_face()
    build_ears()
    build_hair()
    build_hands()
    build_backpack()
    build_long_hair()
    build_beanie()
    build_cup()
    build_glasses()
    build_scarf()
    V = np.concatenate([p['V'] for p in PARTS])
    N = np.concatenate([p['N'] for p in PARTS])
    F = []
    limb = []
    zone = []
    dec = []
    off = 0
    for k, p in enumerate(PARTS):
        F += [tuple(i + off for i in f) for f in p['F']]
        n = len(p['V'])
        limb += [p['limb']] * n
        zone += [p['zone']] * n
        # a decal is lit as one flat patch: its vertices share the patch's mean facing direction for the AO bake
        dn = decal_dir(p) if p['decal'] else np.full(3, np.nan)
        dec.append(np.tile(dn, (n, 1)))
        off += n
    F = triangulate(V, F)
    return V, F, N, np.array(limb), np.array(zone), np.concatenate(dec)


def triangulate(V, F):
    """Split every quad along the diagonal whose two triangles agree best with the quad's own facing, so a warped
    quad never turns one triangle inside out (the exporter would otherwise pick a diagonal blindly)."""
    out = []
    for f in F:
        if len(f) == 3:
            out.append(tuple(f))
            continue
        if len(f) != 4:
            out += [(f[0], f[k], f[k + 1]) for k in range(1, len(f) - 1)]
            continue
        a, b, c, d = f
        P = V[[a, b, c, d]]
        nq = np.cross(P[2] - P[0], P[3] - P[1])                    # the quad's mean facing
        best = None
        for t1, t2, (i, j, k), (l, m, o) in (((a, b, c), (a, c, d), (0, 1, 2), (0, 2, 3)),
                                              ((a, b, d), (b, c, d), (0, 1, 3), (1, 2, 3))):
            n1 = np.cross(P[j] - P[i], P[k] - P[i])
            n2 = np.cross(P[m] - P[l], P[o] - P[l])
            score = min(float(unit(n1) @ unit(nq)), float(unit(n2) @ unit(nq))) if (np.linalg.norm(n1) > 1e-14 and np.linalg.norm(n2) > 1e-14) else -2.0
            if best is None or score > best[0]:
                best = (score, t1, t2)
        out += [best[1], best[2]]
    return out


def decal_dir(p):
    """The direction a small overlay faces: the mean normal of its vertices that look away from the body."""
    V, N, L = p['V'], p['N'], p['limb']
    c = V.mean(0)
    if L == 0:
        ax = (HEAD_C + HEAD_OFF) if c[1] > 1.45 else np.array([0.0, c[1], 0.0])
    elif L <= 4:
        ax = np.array([math.copysign(ARM_X, c[0]), c[1], 0.0])
    else:
        ax = np.array([math.copysign(LEG_X, c[0]), c[1] if c[1] > 0.12 else 0.03, 0.0 if c[1] > 0.12 else c[2]])
    r = unit(c - ax)
    w = np.clip(N @ r, 0.0, None)
    return unit((N * w[:, None]).sum(0) + r * 1e-6)


def stats(V, F, limb, zone):
    T = tri_list(F)
    print('[parts]')
    agg = {}
    for p in PARTS:
        nt = sum(len(f) - 2 for f in p['F'])
        base = p['name'].replace('_L', '').replace('_R', '')
        agg[base] = agg.get(base, 0) + nt
    for k, v in agg.items():
        print(f'   {k:16s} {v:6d}')
    zt = zone[T[:, 0]]
    lt = limb[T[:, 0]]
    print('[tris] total', len(T), ' base', int((~np.isin(zt, KIT_ZONES) & ~((zt == 11) & (lt == 4))).sum()))
    print('[tris] by zone', {ZONE_NAMES[z]: int((zt == z).sum()) for z in range(12)})
    print('[tris] by limb', {LIMB_NAMES[l]: int((lt == l).sum()) for l in range(9)})
    print('[bounds] min', V.min(0).round(4).tolist(), 'max', V.max(0).round(4).tolist())


# =============================================================================
# ambient occlusion (per vertex, into COLOR_0.b)
# =============================================================================
def sphere_dirs(n):
    i = np.arange(n) + 0.5
    phi = np.arccos(1 - 2 * i / n)
    th = PI * (1 + 5 ** 0.5) * i
    return np.stack([np.cos(th) * np.sin(phi), np.sin(th) * np.sin(phi), np.cos(phi)], -1)


def bake_ao(V, F, N, limb, zone, decal, ndirs=56, maxdist=0.30):
    """AO that stays valid when limbs move and kit is hidden:
       base vertices see their own limb (full weight) and the other limbs (half weight, and not at all
       when the vertex is buried inside another limb, e.g. a joint cap); kit vertices see their piece
       plus the body."""
    t0 = time.time()
    T = tri_list(F)
    tz, tl = zone[T[:, 0]], limb[T[:, 0]]
    is_kit_v = np.isin(zone, KIT_ZONES) | ((zone == 11) & (limb == 4))
    is_kit_t = np.isin(tz, KIT_ZONES) | ((tz == 11) & (tl == 4))
    is_dec = ~np.isnan(decal[:, 0])
    is_dec_t = is_dec[T[:, 0]]
    N = np.where(is_dec[:, None], np.nan_to_num(decal), N)
    vt = [tuple(v) for v in V]

    def bvh(mask):
        return BVHTree.FromPolygons(vt, [tuple(int(i) for i in t) for t in T[mask]], epsilon=0.0)
    D = sphere_dirs(ndirs)
    Dv = [Vector(d) for d in D]
    cosm = N @ D.T
    org = V + N * np.where(is_dec, 0.006, 0.0025)[:, None]

    def occl(tree, vi, maxd, count_back=False):
        c = cosm[vi]
        idx = np.nonzero(c > 0.10)[0]
        o = Vector(org[vi])
        occ = wsum = 0.0
        back = hits = 0
        for k in idx:
            w = c[k]
            wsum += w
            loc, nrm, fi, dist = tree.ray_cast(o, Dv[k], maxd)
            if loc is not None:
                hits += 1
                if nrm.dot(Dv[k]) > 0.0:
                    back += 1
                occ += w * (1.0 - dist / maxd) ** 0.7
        a = 1.0 - occ / wsum if wsum > 0 else 1.0
        return a, (back > 0.45 * max(len(idx), 1))
    ao = np.ones(len(V))
    for L in range(9):
        self_t = (~is_kit_t) & (~is_dec_t) & (tl == L)
        other_t = (~is_kit_t) & (~is_dec_t) & (tl != L)
        if not self_t.any():
            continue
        ts = bvh(self_t)
        to = bvh(other_t)
        for vi in np.nonzero((limb == L) & ~is_kit_v)[0]:
            a, _ = occl(ts, vi, maxdist)
            b, buried = occl(to, vi, 0.16)
            if buried:
                b = 1.0
            ao[vi] = a * (0.5 + 0.5 * b)
    # ground contact for the soles' side walls is pose dependent: skip.  Kit pieces:
    for z in KIT_ZONES:
        vsel = (zone == z) | ((z == 8) & (zone == 11) & (limb == 4))
        if not vsel.any():
            continue
        L = 4 if z == 8 else 0
        tsel = ((tz == z) | ((z == 8) & (tz == 11) & (tl == 4))) | ((~is_kit_t) & (~is_dec_t) & (tl == L))
        tk = bvh(tsel)
        for vi in np.nonzero(vsel)[0]:
            ao[vi], _ = occl(tk, vi, maxdist)
    ao = np.clip(ao, 0.0, 1.0)
    print(f'[ao] {len(V)} verts, mean {ao.mean():.3f}, min {ao.min():.3f}, {time.time() - t0:.1f}s')
    return ao


# =============================================================================
# Blender object, export, validation
# =============================================================================
def to_object(V, F, N, limb, zone, ao):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    Vb = np.stack([V[:, 0], -V[:, 2], V[:, 1]], -1)          # game (x, y, z) -> Blender (x, -z, y)
    me = bpy.data.meshes.new('citizen')
    me.from_pydata(Vb.tolist(), [], F)
    me.polygons.foreach_set('use_smooth', np.ones(len(F), dtype=bool))
    me.update()
    if me.validate():
        print('[mesh] validate() changed the mesh')
    assert len(me.vertices) == len(V)
    Nb = np.stack([N[:, 0], -N[:, 2], N[:, 1]], -1)
    me.normals_split_custom_set_from_vertices(Nb.tolist())
    mat = bpy.data.materials.new('citizen')
    mat.use_nodes = True
    b = mat.node_tree.nodes.get('Principled BSDF')
    b.inputs['Base Color'].default_value = (1, 1, 1, 1)
    b.inputs['Roughness'].default_value = 0.8
    mat.use_backface_culling = True            # single-sided in the glTF: every shell faces outward
    me.materials.append(mat)
    attr = me.color_attributes.new(name='Color', type='FLOAT_COLOR', domain='POINT')
    col = np.ones((len(V), 4), dtype=np.float32)
    col[:, 0] = limb / 16.0
    col[:, 1] = zone / 16.0
    col[:, 2] = ao
    attr.data.foreach_set('color', col.reshape(-1))
    me.color_attributes.active_color = attr
    try:
        me.color_attributes.render_color_index = 0
    except Exception:
        pass
    ob = bpy.data.objects.new('citizen', me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def export_glb(ob, path):
    for o in bpy.context.scene.objects:
        o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob
    os.makedirs(os.path.dirname(path), exist_ok=True)
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True,
                              use_selection=True, export_vertex_color='ACTIVE', export_all_vertex_colors=False,
                              export_active_vertex_color_when_no_material=True, export_normals=True,
                              export_tangents=False, export_texcoords=False, export_cameras=False,
                              export_lights=False, export_animations=False, export_skins=False,
                              export_morph=False, export_draco_mesh_compression_enable=False)


def read_glb(path):
    """Parse the GLB without Blender: returns (json, dict of numpy arrays for the single primitive)."""
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, total = struct.unpack('<III', data[:12])
    assert magic == 0x46546C67
    ln, typ = struct.unpack('<II', data[12:20])
    J = json.loads(data[20:20 + ln])
    off = 20 + ln
    ln2, typ2 = struct.unpack('<II', data[off:off + 8])
    binb = data[off + 8:off + 8 + ln2]
    CT = {5120: np.int8, 5121: np.uint8, 5122: np.int16, 5123: np.uint16, 5125: np.uint32, 5126: np.float32}
    NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}

    def acc(i):
        a = J['accessors'][i]
        bv = J['bufferViews'][a['bufferView']]
        dt = np.dtype(CT[a['componentType']])
        nc = NC[a['type']]
        start = bv.get('byteOffset', 0) + a.get('byteOffset', 0)
        stride = bv.get('byteStride', 0)
        if stride and stride != dt.itemsize * nc:
            raw = np.frombuffer(binb, np.uint8, count=stride * a['count'], offset=start).reshape(a['count'], stride)
            arr = raw[:, :dt.itemsize * nc].copy().view(dt).reshape(a['count'], nc)
        else:
            arr = np.frombuffer(binb, dt, count=a['count'] * nc, offset=start).reshape(a['count'], nc)
        if a.get('normalized'):
            arr = arr.astype(np.float64) / float(np.iinfo(dt).max)
        return arr, a
    prims = [p for m in J['meshes'] for p in m['primitives']]
    out = {'nprims': len(prims)}
    p = prims[0]
    for k, i in p['attributes'].items():
        out[k], out[k + '_acc'] = acc(i)
    out['indices'], _ = acc(p['indices'])
    out['attributes'] = sorted(p['attributes'].keys())
    return J, out


def validate(path):
    J, A = read_glb(path)
    size = os.path.getsize(path)
    print(f'[glb] {path}  {size} bytes ({size / 1024:.1f} KiB)')
    print('[glb] nodes', [n.get('name') for n in J['nodes']], ' meshes', [m.get('name') for m in J['meshes']],
          ' materials', [m.get('name') for m in J.get('materials', [])], ' primitives', A['nprims'])
    node = J['nodes'][0]
    print('[glb] node transform keys', [k for k in node if k in ('translation', 'rotation', 'scale', 'matrix')],
          ' animations', len(J.get('animations', [])), ' skins', len(J.get('skins', [])),
          ' textures', len(J.get('textures', [])), ' extensions', J.get('extensionsUsed', []))
    print('[glb] attributes', A['attributes'], ' COLOR_0 componentType', A['COLOR_0_acc']['componentType'],
          A['COLOR_0_acc']['type'], 'normalized', A['COLOR_0_acc'].get('normalized', False))
    P = A['POSITION'].astype(np.float64)
    C = np.asarray(A['COLOR_0'], np.float64)
    I = A['indices'].reshape(-1, 3).astype(np.int64)
    limb_f = C[:, 0] * 16.0
    zone_f = C[:, 1] * 16.0
    limb = np.rint(limb_f).astype(int)
    zone = np.rint(zone_f).astype(int)
    err = max(np.abs(limb_f - limb).max(), np.abs(zone_f - zone).max())
    print(f'[glb] verts {len(P)}  tris {len(I)}  max |decode - integer| = {err:.2e}')
    ok = err < 0.02
    same = (limb[I] == limb[I[:, :1]]).all() and (zone[I] == zone[I[:, :1]]).all()
    print('[glb] every triangle has one limb and one zone:', bool(same))
    print('[glb] limbs present', sorted(set(limb.tolist())), ' zones present', sorted(set(zone.tolist())))
    kit = np.isin(zone, KIT_ZONES) | ((zone == 11) & (limb == 4))
    print('[glb] bounds all   min', P.min(0).round(4).tolist(), 'max', P.max(0).round(4).tolist())
    print('[glb] bounds bare  min', P[~kit].min(0).round(4).tolist(), 'max', P[~kit].max(0).round(4).tolist())
    head = (limb == 0) & np.isin(zone, (0, 4)) & (P[:, 1] > 1.44)
    print('[glb] head (skin+hair above the collar) Y range', round(float(P[(zone == 0) & (limb == 0)][:, 1].min()), 4),
          '..', round(float(P[head][:, 1].max()), 4), ' beanie top', round(float(P[zone == 7][:, 1].max()), 4))
    # facing: the nose (skin, limb 0) is the most forward skin point of the head; toes forward of heels
    skin0 = (zone == 0) & (limb == 0)
    print('[glb] facing: head skin z range', P[skin0][:, 2].min().round(4), P[skin0][:, 2].max().round(4),
          ' shoe z range', P[zone == 11][:, 2].min().round(4), P[(zone == 11) & (limb != 4)][:, 2].max().round(4))
    for L in (1, 2, 5, 6):
        print(f'[glb] limb {L} ({LIMB_NAMES[L]}) mean x = {P[limb == L][:, 0].mean():+.4f}', end='; ')
    print()
    print('[glb] cup (zone 8) mean x', P[zone == 8][:, 0].mean().round(4), ' AO range', C[:, 2].min().round(3),
          C[:, 2].max().round(3), ' alpha min', C[:, 3].min() if C.shape[1] > 3 else 'n/a')
    tz = zone[I[:, 0]]
    tl = limb[I[:, 0]]
    print('[glb] tris by zone', {ZONE_NAMES[z]: int((tz == z).sum()) for z in range(12)})
    print('[glb] tris by limb', {LIMB_NAMES[l]: int((tl == l).sum()) for l in range(9)})
    Nn = np.linalg.norm(A['NORMAL'].astype(np.float64), axis=1)
    print('[glb] normals length range', Nn.min().round(4), Nn.max().round(4))
    return ok and bool(same)


def rig_report():
    return dict(shoulder_y=SHOULDER_Y, elbow_y=ELBOW_Y, hip_y=HIP_Y, knee_y=KNEE_Y, arm_x=ARM_X, leg_x=LEG_X,
                wrist_y=WRIST_Y, head_top_skin=HEAD.get('top'), hair_top=HEAD.get('hair_top'),
                beanie_top=HEAD.get('beanie_top'), chin=HEAD.get('chin'))


def main():
    args = sys.argv[1:]
    t0 = time.time()
    V, F, N, limb, zone, decal = build_all()
    print(f'[build] {len(PARTS)} parts, {len(V)} verts, {sum(len(f) - 2 for f in F)} tris, {time.time() - t0:.1f}s')
    stats(V, F, limb, zone)
    print('[rig]', json.dumps(rig_report()))
    ao = np.ones(len(V)) if '--no-ao' in args else bake_ao(V, F, N, limb, zone, decal)
    ob = to_object(V, F, N, limb, zone, ao)
    if '--no-export' not in args:
        export_glb(ob, OUT_GLB)
        ok = validate(OUT_GLB)
        print('[done] ok' if ok else '[done] VALIDATION FAILED', f'{time.time() - t0:.1f}s')


if __name__ == '__main__':
    main()
