"""House-kit core: polygon-soup builder with automatic atlas unwrap, procedural
bake materials, Cycles baking, GLB export.  Used by houses.py (Blender 5.x, headless).

Conventions: metres, Z up, house front faces -Y.  Every face is flat shaded.
Every face carries two affine UV frames:
  dfr  "detail" UV in metres (u = horizontal in-plane, v = up / up-slope distance)
       -> drives the procedural materials (courses line up around the house)
  ifr  island-local UV in metres -> packed into the 2048 atlas
"""
import bpy, math, os, time
import numpy as np
from mathutils import Vector
from mathutils.geometry import tessellate_polygon

Z = Vector((0, 0, 1))
X = Vector((1, 0, 0))
Y = Vector((0, 1, 0))
ATLAS = 2048
PAD = 3            # px of padding on each side of an island


def V(*a):
    return Vector(a)


def poly_normal(pts):
    n = Vector((0, 0, 0))
    for i in range(len(pts)):
        a = pts[i]; b = pts[(i + 1) % len(pts)]
        n.x += (a.y - b.y) * (a.z + b.z)
        n.y += (a.z - b.z) * (a.x + b.x)
        n.z += (a.x - b.x) * (a.y + b.y)
    return n


def auto_frame(n):
    """Isometric in-plane frame (U, Vv, ou, ov): u horizontal, v up-slope measured from z=0."""
    n = n.normalized()
    if abs(n.z) > 0.9995:
        return (X.copy(), (Y.copy() if n.z > 0 else -Y), 0.0, 0.0)
    U = Z.cross(n).normalized()
    up = n.cross(U)
    return (U, Vector((0, 0, 1.0 / up.z)), 0.0, 0.0)


def fr_uv(fr, p):
    return (p.dot(fr[0]) + fr[2], p.dot(fr[1]) + fr[3])


class Face:
    __slots__ = ('pts', 'mat', 'dens', 'isl', 'dfr', 'ifr')


class Builder:
    def __init__(self):
        self.F = []
        self.nisl = 0
        self.snap = {}      # island -> bool (align v=0 to texel grid, no rotation)
        self._strip = []

    # ---------------------------------------------------------------- faces
    def new_island(self, snap=False):
        self.nisl += 1
        self.snap[self.nisl - 1] = snap
        return self.nisl - 1

    def poly(self, pts, mat, dens=1.0, isl=None, dfr=None, ifr=None, snap=False, face=None):
        pts = [Vector(p) for p in pts]
        # drop consecutive duplicates
        q = []
        for p in pts:
            if not q or (p - q[-1]).length > 1e-6:
                q.append(p)
        if len(q) > 1 and (q[0] - q[-1]).length < 1e-6:
            q.pop()
        pts = q
        if len(pts) < 3:
            return None
        n = poly_normal(pts)
        if n.length < 1e-8:
            return None
        if face is not None and n.dot(Vector(face)) < 0:
            pts.reverse(); n = -n
        fr = auto_frame(n)
        f = Face()
        f.pts = pts; f.mat = mat; f.dens = dens
        f.dfr = dfr or fr
        f.ifr = ifr or fr
        f.isl = self.new_island(snap) if isl is None else isl
        self.F.append(f)
        return f

    def quad(self, a, b, c, d, mat, **kw):
        return self.poly([a, b, c, d], mat, **kw)

    def planar(self, O, U, Vv, outline, holes, mat, dens=1.0, snap=False, dfr=None, flip=False):
        """Planar polygon (2D outline in the O,U,Vv frame) with rectangular holes
        (u0,v0,u1,v1); watertight triangulation, one island.  Normal = U x Vv (or flipped)."""
        loops = [[Vector((p[0], p[1], 0)) for p in outline]]
        for h in holes:
            loops.append([Vector((h[0], h[1], 0)), Vector((h[2], h[1], 0)),
                          Vector((h[2], h[3], 0)), Vector((h[0], h[3], 0))])
        isl = self.new_island(snap)
        nrm = U.cross(Vv)
        if flip:
            nrm = -nrm
        if not holes and len(outline) <= 4:
            self.poly([O + U * p[0] + Vv * p[1] for p in outline], mat, dens, isl=isl, dfr=dfr, face=nrm)
            return isl
        flat = [p for l in loops for p in l]
        for t in tessellate_polygon(loops):
            a, b_, c = (flat[i] for i in t)
            if abs((b_ - a).cross(c - a).z) < 1e-7:
                continue
            self.poly([O + U * p.x + Vv * p.y for p in (a, b_, c)], mat, dens, isl=isl, dfr=dfr, face=nrm)
        return isl

    # --------------------------------------------------------------- strips
    def strip_begin(self):
        self._strip.append(len(self.F))

    def strip_end(self, gap=0.02):
        """Re-lay all faces added since strip_begin into one compact island."""
        i0 = self._strip.pop()
        fs = self.F[i0:]
        if not fs:
            return
        items = []
        for f in fs:
            # frame aligned with the longest edge -> tight rectangle for any orientation
            nrm = poly_normal(f.pts).normalized()
            best = None
            for i in range(len(f.pts)):
                e = f.pts[(i + 1) % len(f.pts)] - f.pts[i]
                if best is None or e.length > best.length:
                    best = e
            Ue = best.normalized()
            fr = (Ue, nrm.cross(Ue), 0.0, 0.0)
            uv = [fr_uv(fr, p) for p in f.pts]
            u0 = min(c[0] for c in uv); u1 = max(c[0] for c in uv)
            v0 = min(c[1] for c in uv); v1 = max(c[1] for c in uv)
            w = (u1 - u0) * f.dens; h = (v1 - v0) * f.dens
            rot = h > w
            items.append((max(w, h), min(w, h), f, fr, (u0, u1, v0, v1), rot))
        items.sort(key=lambda t: -t[0])
        maxw = items[0][0]
        isl = self.new_island(False)
        x = 0.0; y = 0.0; rowh = 0.0
        for (w, h, f, fr, (u0, u1, v0, v1), rot) in items:
            if x > 0 and x + w > maxw + 1e-6:
                x = 0.0; y += rowh + gap; rowh = 0.0
            U_, V_, ou, ov = fr
            d = f.dens
            # island coords are in "density-scaled metres"; packer uses dens=1 for strips
            if rot:
                # new_u = (v - v0)*d + x ; new_v = (u1 - u)*d + y
                f.ifr = (V_ * d, U_ * -d, (ov - v0) * d + x, (u1 - ou) * d + y)
            else:
                f.ifr = (U_ * d, V_ * d, (ou - u0) * d + x, (ov - v0) * d + y)
            f.isl = isl
            f.dens = -1.0     # marker: already scaled
            x += w + gap
            rowh = max(rowh, h)

    # ----------------------------------------------------------- primitives
    def hexa(self, P, mat, dens=1.0, skip='', mats=None, strip=True):
        """P[i][j][k] corner points (local x,y,z). skip e.g. '-z+y'."""
        faces = {
            '-x': [P[0][0][0], P[0][0][1], P[0][1][1], P[0][1][0]],
            '+x': [P[1][0][0], P[1][1][0], P[1][1][1], P[1][0][1]],
            '-y': [P[0][0][0], P[1][0][0], P[1][0][1], P[0][0][1]],
            '+y': [P[0][1][0], P[0][1][1], P[1][1][1], P[1][1][0]],
            '-z': [P[0][0][0], P[0][1][0], P[1][1][0], P[1][0][0]],
            '+z': [P[0][0][1], P[1][0][1], P[1][1][1], P[0][1][1]],
        }
        if strip:
            self.strip_begin()
        for k, pts in faces.items():
            if k in skip:
                continue
            m = mats.get(k, mat) if mats else mat
            self.poly(pts, m, dens)
        if strip:
            self.strip_end()

    def box(self, x0, x1, y0, y1, z0, z1, mat, dens=1.0, skip='', mats=None, strip=True):
        if x1 < x0: x0, x1 = x1, x0
        if y1 < y0: y0, y1 = y1, y0
        if z1 < z0: z0, z1 = z1, z0
        P = [[[Vector((x, y, z)) for z in (z0, z1)] for y in (y0, y1)] for x in (x0, x1)]
        self.hexa(P, mat, dens, skip, mats, strip)

    def obox(self, O, ax, ay, az, rx, ry, rz, mat, dens=1.0, skip='', mats=None):
        """Oriented box: O + ax*x + ay*y + az*z with x in rx=(x0,x1) etc. Axes must be right-handed."""
        ax = Vector(ax).normalized(); ay = Vector(ay).normalized(); az = Vector(az).normalized()
        if ax.cross(ay).dot(az) < 0:
            raise ValueError('obox axes left-handed')
        O = Vector(O)
        P = [[[O + ax * x + ay * y + az * z for z in rz] for y in ry] for x in rx]
        self.hexa(P, mat, dens, skip, mats)

    def frustum(self, cx, cy, z0, z1, a0, b0, a1, b1, mat, dens=1.0, skip='-z+z', mats=None):
        """Tapered rectangular prism, half sizes (a0,b0) at z0 and (a1,b1) at z1."""
        P = [[[Vector((cx + sx * (a0 if k == 0 else a1), cy + sy * (b0 if k == 0 else b1), (z0, z1)[k]))
               for k in (0, 1)] for sy in (-1, 1)] for sx in (-1, 1)]
        self.hexa(P, mat, dens, skip, mats)

    # ---------------------------------------------------------------- tools
    def mark(self):
        return len(self.F)

    def clip(self, i0, pt, n, i1=None):
        """Clip faces [i0:i1] keeping the half-space (p-pt).n >= 0."""
        pt = Vector(pt); n = Vector(n).normalized()
        out = self.F[:i0]
        seg = self.F[i0:i1] if i1 is not None else self.F[i0:]
        tail = self.F[i1:] if i1 is not None else []
        for f in seg:
            pts = f.pts; res = []
            d = [(p - pt).dot(n) for p in pts]
            for i in range(len(pts)):
                a = pts[i]; b = pts[(i + 1) % len(pts)]
                da = d[i]; db = d[(i + 1) % len(pts)]
                if da >= -1e-7:
                    res.append(a)
                if (da > 1e-7 and db < -1e-7) or (da < -1e-7 and db > 1e-7):
                    res.append(a + (b - a) * (da / (da - db)))
            if len(res) >= 3 and poly_normal(res).length > 1e-8:
                f.pts = res
                out.append(f)
        self.F = out + tail

    def translate(self, dx, dy, dz=0.0):
        """Shift every face (used to centre a footprint)."""
        d = Vector((dx, dy, dz))
        for f in self.F:
            f.pts = [p + d for p in f.pts]
            for nm in ('dfr', 'ifr'):
                U_, V_, ou, ov = getattr(f, nm)
                setattr(f, nm, (U_, V_, ou - d.dot(U_), ov - d.dot(V_)))

    def tri_count(self):
        return sum(len(f.pts) - 2 for f in self.F)

    def bounds(self):
        xs = [p.x for f in self.F for p in f.pts]; ys = [p.y for f in self.F for p in f.pts]
        zs = [p.z for f in self.F for p in f.pts]
        return (min(xs), max(xs), min(ys), max(ys), min(zs), max(zs))

    # ----------------------------------------------------------------- pack
    def pack(self, size=ATLAS, pad=PAD, verbose=True):
        isl = {}
        for f in self.F:
            sc = 1.0 if f.dens < 0 else f.dens
            for p in f.pts:
                u, v = fr_uv(f.ifr, p)
                e = isl.setdefault(f.isl, [1e9, -1e9, 1e9, -1e9, sc])
                e[0] = min(e[0], u); e[1] = max(e[1], u); e[2] = min(e[2], v); e[3] = max(e[3], v)
        ids = sorted(isl.keys())

        def rects(ppm):
            out = []
            for i in ids:
                u0, u1, v0, v1, sc = isl[i]
                w = max((u1 - u0) * sc * ppm, 2.0); h = max((v1 - v0) * sc * ppm, 2.0)
                snap = self.snap.get(i, False)
                rot = (h > w) and not snap
                if rot:
                    w, h = h, w
                out.append((int(math.ceil(w)) + 2 * pad, int(math.ceil(h)) + 2 * pad + (1 if snap else 0), i, rot))
            out.sort(key=lambda r: (-r[1], -r[0]))
            return out

        lo, hi = 8, 200          # ppm = 2*k
        best = None
        while hi - lo > 1:
            mid = (lo + hi) // 2
            r = rects(mid * 2)
            pos = skyline_pack([(a[0], a[1]) for a in r], size, size)
            if pos is not None:
                lo = mid; best = (mid * 2, r, pos)
            else:
                hi = mid
        if best is None:
            raise RuntimeError('atlas packing failed')
        ppm, r, pos = best
        place = {}
        used = 0
        for (w, h, i, rot), (x, y) in zip(r, pos):
            place[i] = (x, y, w, h, rot)
            used += w * h
        self.ppm = ppm
        if verbose:
            print('  atlas: %d islands, %d px/m, fill %.1f%%' % (len(ids), ppm, 100.0 * used / (size * size)))
        # final per-face atlas uv
        self.auv = []
        for f in self.F:
            u0, u1, v0, v1, sc = isl[f.isl]
            x, y, w, h, rot = place[f.isl]
            snap = self.snap.get(f.isl, False)
            s = sc * ppm
            du = max((u1 - u0) * s, 2.0); dv = max((v1 - v0) * s, 2.0)
            su = du / max(u1 - u0, 1e-9); sv = dv / max(v1 - v0, 1e-9)
            yoff = 0.0
            if snap:
                py0 = y + pad + (0.0 - v0) * sv
                yoff = math.ceil(py0 - 1e-6) - py0
            uvs = []
            for p in f.pts:
                u, v = fr_uv(f.ifr, p)
                if rot:
                    px = x + pad + (v - v0) * sv
                    py = y + pad + (u1 - u) * su
                else:
                    px = x + pad + (u - u0) * su
                    py = y + pad + (v - v0) * sv + yoff
                uvs.append((px / size, py / size))
            self.auv.append(uvs)
        return ppm

    # ----------------------------------------------------------------- mesh
    def to_object(self, name, mat_order):
        """Create a Blender mesh object.  mat_order: list of bake-material keys."""
        key = {}
        verts = []
        faces = []
        loops_auv = []
        loops_duv = []
        fmat = []
        for fi, f in enumerate(self.F):
            idx = []
            for p in f.pts:
                k = (round(p.x, 4), round(p.y, 4), round(p.z, 4))
                if k not in key:
                    key[k] = len(verts); verts.append(tuple(p))
                idx.append(key[k])
            if len(set(idx)) != len(idx):
                continue
            faces.append(idx)
            fmat.append(mat_order.index(f.mat))
            loops_auv.extend(self.auv[fi])
            loops_duv.extend(fr_uv(f.dfr, p) for p in f.pts)
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        me.update()
        assert len(me.loops) == len(loops_auv), (len(me.loops), len(loops_auv))
        atlas = me.uv_layers.new(name='atlas')
        detail = me.uv_layers.new(name='detail')
        # from_pydata keeps loop order per polygon
        atlas.data.foreach_set('uv', [c for uv in loops_auv for c in uv])
        detail.data.foreach_set('uv', [c for uv in loops_duv for c in uv])
        me.polygons.foreach_set('material_index', fmat)
        me.polygons.foreach_set('use_smooth', [False] * len(me.polygons))
        me.uv_layers.active = atlas
        atlas.active_render = True
        me.update()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def skyline_pack(rects, W, H):
    """Bottom-left skyline packing. rects: [(w,h)] in placement order. Returns [(x,y)] or None."""
    sky = [[0, 0, W]]   # x, y, w
    out = []
    for (w, h) in rects:
        if w > W or h > H:
            return None
        best = None
        for i in range(len(sky)):
            x = sky[i][0]
            if x + w > W:
                break
            y = 0; j = i; left = w
            while left > 0 and j < len(sky):
                if sky[j][1] > y:
                    y = sky[j][1]
                left -= sky[j][2]; j += 1
            if left > 0 or y + h > H:
                continue
            if best is None or y < best[0]:
                best = (y, x, i)
        if best is None:
            return None
        y, x, i = best
        out.append((x, y))
        new = [x, y + h, w]
        # rebuild skyline
        res = sky[:i] + [new]
        end = x + w
        for seg in sky[i:]:
            sx, sy, sw = seg
            if sx + sw <= end:
                continue
            if sx < end:
                res.append([end, sy, sx + sw - end])
            else:
                res.append(seg)
        # merge equal heights
        m = [res[0]]
        for seg in res[1:]:
            if seg[1] == m[-1][1]:
                m[-1][2] += seg[2]
            else:
                m.append(seg)
        sky = m
    return out


# =====================================================================
#  Parametric architectural helpers
# =====================================================================
class Wall:
    """Vertical wall from p0 to p1 (xy). Outside is to the right when walking p0->p1
    (walk the footprint counter-clockwise seen from above)."""

    def __init__(self, b, p0, p1):
        self.b = b
        self.O = Vector((p0[0], p0[1], 0.0))
        d = Vector((p1[0] - p0[0], p1[1] - p0[1], 0.0))
        self.L = d.length
        self.U = d.normalized()
        self.N = self.U.cross(Z)
        self.parts = []
        self.holes = []

    def P(self, u, z, d=0.0):
        return self.O + self.U * u + Z * z + self.N * d

    def rect(self, z0, z1, mat, u0=0.0, u1=None, dens=1.0):
        u1 = self.L if u1 is None else u1
        self.parts.append(([(u0, z0), (u1, z0), (u1, z1), (u0, z1)], mat, dens))

    def part(self, outline, mat, dens=1.0):
        self.parts.append((list(outline), mat, dens))

    def banded(self, outline, bands, dens=1.0):
        """Split an outline into horizontal material bands: bands = [(mat, zlo, zhi)]."""
        for mat, zlo, zhi in bands:
            p = _clip2d(_clip2d(outline, 1, zlo, True), 1, zhi, False)
            if len(p) >= 3:
                self.parts.append((p, mat, dens))

    def hole(self, u0, z0, u1, z1):
        self.holes.append((u0, z0, u1, z1))

    def build(self):
        for outline, mat, dens in self.parts:
            hs = []
            for h in self.holes:
                c = ((h[0] + h[2]) / 2, (h[1] + h[3]) / 2)
                if _pt_in_poly(c, outline):
                    hs.append(h)
            self.b.planar(self.O, self.U, Z, outline, hs, mat, dens, snap=True)

    # quad at depth d (facing outward)
    def q(self, u0, z0, u1, z1, d, mat, dens=1.0, **kw):
        return self.b.poly([self.P(u0, z0, d), self.P(u1, z0, d), self.P(u1, z1, d), self.P(u0, z1, d)],
                           mat, dens, face=self.N, **kw)

    def lbox(self, u0, u1, z0, z1, d0, d1, mat, dens=1.0, skip='', mats=None):
        """Box in wall-local coords (u, d, z). skip uses local axes: x=u, y=-d(out is -y), z."""
        b = self.b
        P = [[[self.P(u, z, d) for z in (z0, z1)] for d in (d1, d0)] for u in (u0, u1)]
        # local y axis = -N so that (U, -N, Z) is right handed:  U x (-N) = -(U x N) = Z ? check below
        b.hexa(P, mat, dens, skip, mats)


def _clip2d(poly, axis, val, keep_greater):
    out = []
    n = len(poly)
    for i in range(n):
        a = poly[i]; b = poly[(i + 1) % n]
        da = (a[axis] - val) * (1 if keep_greater else -1)
        db = (b[axis] - val) * (1 if keep_greater else -1)
        if da >= 0:
            out.append(a)
        if (da > 0 and db < 0) or (da < 0 and db > 0):
            t = da / (da - db)
            out.append((a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t))
    return out


def _pt_in_poly(p, poly):
    x, y = p
    inside = False
    n = len(poly)
    for i in range(n):
        x0, y0 = poly[i]; x1, y1 = poly[(i + 1) % n]
        if (y0 > y) != (y1 > y):
            if x < x0 + (y - y0) / (y1 - y0) * (x1 - x0):
                inside = not inside
    return inside


DEFAULT_WIN = dict(
    cw=0.11,        # jamb casing width
    ch=0.14,        # head casing height
    ears=0.0,       # head casing overhang past jambs
    apron=0.09,     # apron height below sill (0 = none)
    ct=0.028,       # casing thickness proud of wall
    rd=0.10,        # recess depth of sash plane behind wall face
    sw=0.055,       # sash stile width
    cap=0.04,       # drip cap / crown height (0 = none)
    capd=0.05,      # crown projection beyond casing
    rail=0.5,       # meeting rail height as fraction (0 = fixed, no rail)
    upper=(1, 1),   # lites in the upper sash (cols, rows)
    lower=(1, 1),   # lites in lower sash
    trim='trim', sash='trim', sill_d=0.07, dens=0.6,
)


def window(b, W, uc, z0, widths, h, mull=0.10, **kw):
    """Window group on wall W centred at u=uc, sill at z0.  widths: float or list of unit widths
    (mulled together).  Builds: wall holes, recess returns, casing, sill, apron, crown, sash ring,
    meeting rail, muntins and glass panes (glass coplanar with the sash, recessed st['rd'])."""
    st = dict(DEFAULT_WIN); st.update(kw)
    if not isinstance(widths, (list, tuple)):
        widths = [widths]
    cw, ch, ct, rd, sw = st['cw'], st['ch'], st['ct'], st['rd'], st['sw']
    T, S, D = st['trim'], st['sash'], st['dens']
    tot = sum(widths) + mull * (len(widths) - 1)
    u = uc - tot / 2
    units = []
    for w in widths:
        units.append((u, u + w)); u += w + mull
    U0 = units[0][0]; U1 = units[-1][1]
    z1 = z0 + h
    N = W.N; Uv = W.U
    P = W.P
    e = st['ears']
    sill_t = 0.05
    # --- casing fronts (one strip island)
    b.strip_begin()
    W.q(U0 - cw - e, z1, U1 + cw + e, z1 + ch, ct, T, D)                 # head
    W.q(U0 - cw, z0, U0, z1, ct, T, D)                                    # jambs
    W.q(U1, z0, U1 + cw, z1, ct, T, D)
    for i in range(len(units) - 1):
        W.q(units[i][1], z0, units[i + 1][0], z1, ct, T, D)               # mullions
    if st['apron'] > 0:
        W.q(U0 - cw, z0 - sill_t - st['apron'], U1 + cw, z0 - sill_t, ct, T, D)
    # casing outer edges
    zb = z0 - sill_t - st['apron'] if st['apron'] > 0 else z0 - sill_t
    b.poly([P(U0 - cw, zb, 0), P(U0 - cw, zb, ct), P(U0 - cw, z1, ct), P(U0 - cw, z1, 0)], T, D, face=-Uv)
    b.poly([P(U1 + cw, zb, 0), P(U1 + cw, zb, ct), P(U1 + cw, z1, ct), P(U1 + cw, z1, 0)], T, D, face=Uv)
    if st['apron'] > 0:
        b.poly([P(U0 - cw, zb, 0), P(U1 + cw, zb, 0), P(U1 + cw, zb, ct), P(U0 - cw, zb, ct)], T, D, face=-Z)
    if e > 0 or st['cap'] <= 0:
        b.poly([P(U0 - cw - e, z1, 0), P(U0 - cw - e, z1, ct), P(U0 - cw - e, z1 + ch, ct), P(U0 - cw - e, z1 + ch, 0)], T, D, face=-Uv)
        b.poly([P(U1 + cw + e, z1, 0), P(U1 + cw + e, z1, ct), P(U1 + cw + e, z1 + ch, ct), P(U1 + cw + e, z1 + ch, 0)], T, D, face=Uv)
    if st['cap'] <= 0:
        b.poly([P(U0 - cw - e, z1 + ch, 0), P(U1 + cw + e, z1 + ch, 0), P(U1 + cw + e, z1 + ch, ct), P(U0 - cw - e, z1 + ch, ct)], T, D, face=Z)
    b.strip_end()
    # --- crown / drip cap
    if st['cap'] > 0:
        c = st['capd']
        W.lbox(U0 - cw - e - c, U1 + cw + e + c, z1 + ch, z1 + ch + st['cap'], 0, ct + c, T, D, skip='+y')
    # --- sill
    W.lbox(U0 - cw - 0.03, U1 + cw + 0.03, z0 - sill_t, z0, -rd, st['sill_d'], T, D, skip='+y')
    # --- per unit: hole, returns, sash, glass
    for (a, c) in units:
        W.hole(a, z0, c, z1)
        b.strip_begin()
        b.poly([P(a, z0, ct), P(a, z0, -rd), P(a, z1, -rd), P(a, z1, ct)], T, D, face=Uv)
        b.poly([P(c, z0, ct), P(c, z0, -rd), P(c, z1, -rd), P(c, z1, ct)], T, D, face=-Uv)
        b.poly([P(a, z1, ct), P(c, z1, ct), P(c, z1, -rd), P(a, z1, -rd)], T, D, face=-Z)
        b.strip_end()
        _sash(b, W, a, z0, c, z1, -rd, st)


def _lites(b, W, u0, z0, u1, z1, d, cols, rows, S, D, mw=0.025):
    """Fill rect with glass panes divided by muntins (all coplanar)."""
    pw = (u1 - u0 - mw * (cols - 1)) / cols
    ph = (z1 - z0 - mw * (rows - 1)) / rows
    for i in range(cols):
        a = u0 + i * (pw + mw)
        for j in range(rows):
            c = z0 + j * (ph + mw)
            W.q(a, c, a + pw, c + ph, d, 'glass', 0.35)
    for i in range(cols - 1):
        a = u0 + i * (pw + mw) + pw
        W.q(a, z0, a + mw, z1, d, S, D)
    for j in range(rows - 1):
        c = z0 + j * (ph + mw) + ph
        for i in range(cols):
            a = u0 + i * (pw + mw)
            W.q(a, c, a + pw, c + mw, d, S, D)


def _sash(b, W, a, z0, c, z1, d, st):
    sw = st['sw']; S = st['sash']; D = st['dens']
    b.strip_begin()
    W.q(a, z0, c, z0 + sw * 1.3, d, S, D)            # bottom rail
    W.q(a, z1 - sw, c, z1, d, S, D)                  # top rail
    W.q(a, z0 + sw * 1.3, a + sw, z1 - sw, d, S, D)  # stiles
    W.q(c - sw, z0 + sw * 1.3, c, z1 - sw, d, S, D)
    gz0 = z0 + sw * 1.3; gz1 = z1 - sw
    if st['rail'] > 0:
        zm = z0 + (z1 - z0) * st['rail']
        W.q(a + sw, zm - 0.022, c - sw, zm + 0.022, d, S, D)
        _lites(b, W, a + sw, gz0, c - sw, zm - 0.022, d, st['lower'][0], st['lower'][1], S, D)
        _lites(b, W, a + sw, zm + 0.022, c - sw, gz1, d, st['upper'][0], st['upper'][1], S, D)
    else:
        _lites(b, W, a + sw, gz0, c - sw, gz1, d, st['upper'][0], st['upper'][1], S, D)
    b.strip_end()


def door(b, W, uc, z0, w=0.92, h=2.08, mat='door', lites=None, cw=0.12, ch=0.15, ears=0.0, ct=0.028,
         rd=0.09, trim='trim', cap=0.04, capd=0.05, dens=0.6, door_dens=1.5):
    """Door unit: hole, casing, returns, threshold, slab (detail-uv local to the slab, metres from its
    bottom-left corner) with optional glass lites [(u0,v0,u1,v1)] in slab-local metres."""
    P = W.P; Uv = W.U; T = trim; D = dens
    a = uc - w / 2; c = uc + w / 2; z1 = z0 + h
    W.hole(a, z0, c, z1)
    b.strip_begin()
    W.q(a - cw - ears, z1, c + cw + ears, z1 + ch, ct, T, D)
    W.q(a - cw, z0, a, z1, ct, T, D)
    W.q(c, z0, c + cw, z1, ct, T, D)
    b.poly([P(a - cw, z0, 0), P(a - cw, z0, ct), P(a - cw, z1, ct), P(a - cw, z1, 0)], T, D, face=-Uv)
    b.poly([P(c + cw, z0, 0), P(c + cw, z0, ct), P(c + cw, z1, ct), P(c + cw, z1, 0)], T, D, face=Uv)
    b.poly([P(a, z0, ct), P(a, z0, -rd), P(a, z1, -rd), P(a, z1, ct)], T, D, face=Uv)
    b.poly([P(c, z0, ct), P(c, z0, -rd), P(c, z1, -rd), P(c, z1, ct)], T, D, face=-Uv)
    b.poly([P(a, z1, ct), P(c, z1, ct), P(c, z1, -rd), P(a, z1, -rd)], T, D, face=-Z)
    b.poly([P(a, z0, 0.03), P(c, z0, 0.03), P(c, z0, -rd), P(a, z0, -rd)], T, D, face=Z)   # threshold
    b.strip_end()
    if cap > 0:
        W.lbox(a - cw - ears - capd, c + cw + ears + capd, z1 + ch, z1 + ch + cap, 0, ct + capd, T, D, skip='+y')
    # slab
    O = P(a, z0, -rd)
    dfr = (W.U, Z, -O.dot(W.U), -O.dot(Z))
    holes = list(lites or [])
    b.planar(O, W.U, Z, [(0, 0), (w, 0), (w, h), (0, h)], holes, mat, door_dens, dfr=dfr)
    for (u0, v0, u1, v1) in holes:
        W.q(a + u0, z0 + v0, a + u1, z0 + v1, -rd, 'glass', 0.35)


def roof_plane(b, pts, t=0.18, top='roof', edge='trim', under='soffit', edges=None, under_dens=0.4,
               edge_dens=0.6, bottom=True, top_dens=1.0):
    """Sloped roof slab: top polygon pts (CCW seen from above), extruded vertically down by t.
    edges: list of bools per polygon edge (edge i = pts[i]->pts[i+1]) -> emit a vertical edge face."""
    pts = [Vector(p) for p in pts]
    n = len(pts)
    b.poly(pts, top, top_dens, snap=True, face=Z)
    low = [p - Z * t for p in pts]
    if bottom:
        b.poly(list(reversed(low)), under, under_dens, face=-Z)
    if edges is None:
        edges = [True] * n
    cen = sum(pts, Vector()) / n
    for i in range(n):
        if not edges[i]:
            continue
        a = pts[i]; c = pts[(i + 1) % n]
        mid = (a + c) / 2
        d = (c - a); d.z = 0
        out = d.cross(Z)
        if out.dot(mid - cen) < 0:
            out = -out
        b.poly([a, c, c - Z * t, a - Z * t], edge, edge_dens, face=out)


def gable_roof(b, x0, x1, y0, y1, zr, pitch, axis='x', ridge_at=None, **kw):
    """Simple two-plane gable roof over rectangle (incl. overhangs).  axis: ridge direction.
    zr: ridge top height.  Returns (ridge coordinate, z_top function of across-coordinate)."""
    if axis == 'x':
        yr = (y0 + y1) / 2 if ridge_at is None else ridge_at
        zf = zr - (yr - y0) * pitch; zb = zr - (y1 - yr) * pitch
        roof_plane(b, [(x0, y0, zf), (x1, y0, zf), (x1, yr, zr), (x0, yr, zr)], edges=[1, 1, 0, 1], **kw)
        roof_plane(b, [(x1, y1, zb), (x0, y1, zb), (x0, yr, zr), (x1, yr, zr)], edges=[1, 1, 0, 1], **kw)
        return yr
    else:
        xr = (x0 + x1) / 2 if ridge_at is None else ridge_at
        zl = zr - (xr - x0) * pitch; zrr = zr - (x1 - xr) * pitch
        roof_plane(b, [(x0, y1, zl), (x0, y0, zl), (xr, y0, zr), (xr, y1, zr)], edges=[1, 1, 0, 1], **kw)
        roof_plane(b, [(x1, y0, zrr), (x1, y1, zrr), (xr, y1, zr), (xr, y0, zr)], edges=[1, 1, 0, 1], **kw)
        return xr


def hip_roof(b, x0, x1, y0, y1, z_eave, pitch, t=0.2, top='roof', edge='trim', soffit='soffit',
             wall_rect=None, edge_dens=0.6, hipcap='ridge'):
    """Hipped roof over the eave rectangle. Boxed eave: vertical fascia + flat soffit ring back to
    wall_rect=(x0,x1,y0,y1).  Returns ridge height."""
    w = x1 - x0; d = y1 - y0
    xc = (x0 + x1) / 2; yc = (y0 + y1) / 2
    if w <= d:
        r = w / 2; zr = z_eave + r * pitch
        ra = Vector((xc, y0 + r, zr)); rb = Vector((xc, y1 - r, zr))
    else:
        r = d / 2; zr = z_eave + r * pitch
        ra = Vector((x0 + r, yc, zr)); rb = Vector((x1 - r, yc, zr))
    c = [Vector((x0, y0, z_eave)), Vector((x1, y0, z_eave)), Vector((x1, y1, z_eave)), Vector((x0, y1, z_eave))]
    if w <= d:
        polys = [[c[0], c[1], ra], [c[1], c[2], rb, ra], [c[2], c[3], rb], [c[3], c[0], ra, rb]]
    else:
        polys = [[c[0], c[1], rb, ra], [c[1], c[2], rb], [c[2], c[3], ra, rb], [c[3], c[0], ra]]
    for p in polys:
        b.poly(p, top, 1.0, snap=True, face=Z)
    # fascia
    b.strip_begin()
    for i in range(4):
        a = c[i]; e = c[(i + 1) % 4]
        out = (e - a).cross(Z)
        b.poly([a, e, e - Z * t, a - Z * t], edge, edge_dens, face=out)
    b.strip_end()
    # soffit ring
    if wall_rect:
        wx0, wx1, wy0, wy1 = wall_rect
        zs = z_eave - t
        o = [(x0, y0), (x1, y0), (x1, y1), (x0, y1)]
        i_ = [(wx0, wy0), (wx1, wy0), (wx1, wy1), (wx0, wy1)]
        b.strip_begin()
        for k in range(4):
            qa = o[k]; qb = o[(k + 1) % 4]; qc = i_[(k + 1) % 4]; qd = i_[k]
            b.poly([(qa[0], qa[1], zs), (qb[0], qb[1], zs), (qc[0], qc[1], zs), (qd[0], qd[1], zs)], soffit, 0.6, face=-Z)
        b.strip_end()
    else:
        b.poly([c[3] - Z * t, c[2] - Z * t, c[1] - Z * t, c[0] - Z * t], soffit, 0.3, face=-Z)
    # hip / ridge caps
    if hipcap:
        for corner in c:
            end = ra if (corner - ra).length < (corner - rb).length else rb
            ridge_cap(b, end, corner + (end - corner).normalized() * 0.25, slope=pitch * 0.7071, mat=hipcap)
        if (ra - rb).length > 0.05:
            ridge_cap(b, ra, rb, slope=pitch, mat=hipcap)
    return zr


def ridge_cap(b, p0, p1, slope=0.5, w=0.14, lift=0.02, mat='ridge'):
    """Two narrow quads straddling a ridge/hip line p0->p1 (slightly above the roof planes).
    slope = fall of the roof per metre measured perpendicular to the line (in plan)."""
    p0 = Vector(p0); p1 = Vector(p1)
    d = (p1 - p0).normalized()
    side = Vector((d.y, -d.x, 0.0))
    if side.length < 1e-6:
        return
    side.normalize()
    drop = w * slope * 0.8
    up = Z * lift
    b.strip_begin()
    for s in (1, -1):
        o = side * (s * w) - Z * drop
        f = b.poly([p0 + up, p1 + up, p1 + up + o, p0 + up + o], mat, 1.0, face=Z)
        if f:
            perp = (o - d * o.dot(d)).normalized()
            f.dfr = (d, perp, -p0.dot(d), -p0.dot(perp))
    b.strip_end()


def corner_board(b, x, y, sx, sy, z0, z1, w=0.11, t=0.022, mat='trim', dens=0.6):
    """L-shaped corner board at wall corner (x,y); sx,sy = outward signs."""
    xo = x + sx * t; yo = y + sy * t
    xi = x - sx * (w - t); yi = y - sy * (w - t)
    b.strip_begin()
    b.poly([(xo, yo, z0), (xo, yi, z0), (xo, yi, z1), (xo, yo, z1)], mat, dens, face=(sx, 0, 0))
    b.poly([(xo, yo, z0), (xi, yo, z0), (xi, yo, z1), (xo, yo, z1)], mat, dens, face=(0, sy, 0))
    b.poly([(x, yi, z0), (xo, yi, z0), (xo, yi, z1), (x, yi, z1)], mat, dens, face=(0, -sy, 0))
    b.poly([(xi, y, z0), (xi, yo, z0), (xi, yo, z1), (xi, y, z1)], mat, dens, face=(-sx, 0, 0))
    b.strip_end()


def steps(b, x0, x1, y_top, z_top, n, run=0.28, tread='deck_x', riser='trim', side='trim', nose=0.025,
          skirt='conc', zmin=-2.5):
    """Flight of n risers descending toward -Y from the deck edge at y_top (deck at z_top).
    n-1 treads; solid sides.  Below z=0 a plain concrete plinth continues to zmin."""
    rise = z_top / n
    for i in range(1, n):
        zt = z_top - i * rise
        ya = y_top - (i - 1) * run; yb = y_top - i * run
        b.strip_begin()
        b.poly([(x0, yb - nose, zt), (x1, yb - nose, zt), (x1, ya, zt), (x0, ya, zt)], tread, 1.0, face=Z)
        b.poly([(x0, yb - nose, zt), (x1, yb - nose, zt), (x1, yb - nose, zt - 0.035), (x0, yb - nose, zt - 0.035)], tread, 1.0, face=-Y)
        b.strip_end()
        b.strip_begin()
        b.poly([(x0, yb, max(0.0, zt - rise - 0.001)), (x1, yb, max(0.0, zt - rise - 0.001)), (x1, yb, zt - 0.035), (x0, yb, zt - 0.035)], riser, 0.6, face=-Y)
        b.poly([(x0, yb, 0), (x0, ya, 0), (x0, ya, zt), (x0, yb, zt)], side, 0.6, face=-X)
        b.poly([(x1, yb, 0), (x1, ya, 0), (x1, ya, zt), (x1, yb, zt)], side, 0.6, face=X)
        b.strip_end()
    # top riser (under deck nosing)
    yend = y_top - (n - 1) * run
    b.strip_begin()
    b.poly([(x0, yend, zmin), (x1, yend, zmin), (x1, yend, 0), (x0, yend, 0)], skirt, 0.3, face=-Y)
    b.poly([(x0, yend, zmin), (x0, y_top, zmin), (x0, y_top, 0), (x0, yend, 0)], skirt, 0.3, face=-X)
    b.poly([(x1, yend, zmin), (x1, y_top, zmin), (x1, y_top, 0), (x1, yend, 0)], skirt, 0.3, face=X)
    b.strip_end()
    return yend


def skirt(b, pts, z_top, mat='conc', zmin=-2.5, dens_hi=0.6, dens_lo=0.3, windows=None):
    """Foundation walls around a CCW footprint polygon (list of (x,y)): visible band 0..z_top
    and the buried/downhill skirt zmin..0 (lower texel density).
    windows: {edge_index: [(u_centre, width), ...]} small basement windows in the visible band."""
    n = len(pts)
    for i in range(n):
        a = pts[i]; c = pts[(i + 1) % n]
        w = Wall(b, a, c)
        zt = z_top[i] if isinstance(z_top, (list, tuple)) else z_top
        if zt > 0:
            w.rect(0.0, zt, mat, dens=dens_hi)
            for (uc, ww) in (windows or {}).get(i, []):
                hh = min(0.36, zt - 0.34)
                window(b, w, uc, zt - 0.14 - hh, ww, hh, rail=0, apron=0.0, cap=0.0, cw=0.06, ch=0.06, rd=0.07,
                       sw=0.04, sill_d=0.03, upper=(2, 1))
            w.build()
        b.planar(w.O, w.U, Z, [(0, zmin), (w.L, zmin), (w.L, 0), (0, 0)], [], mat, dens_lo)


def band(b, pts, z0, z1, proj=0.025, mat='trim', dens=0.6, closed=True, skip_edges=()):
    """Trim band (water table / belt course) around footprint polygon pts (CCW), projecting proj."""
    n = len(pts)
    rng = range(n) if closed else range(n - 1)
    for i in rng:
        if i in skip_edges:
            continue
        a = Vector((pts[i][0], pts[i][1], 0)); c = Vector((pts[(i + 1) % n][0], pts[(i + 1) % n][1], 0))
        U_ = (c - a).normalized(); N_ = U_.cross(Z)
        a2 = a - U_ * proj; c2 = c + U_ * proj
        b.strip_begin()
        b.poly([a2 + N_ * proj + Z * z0, c2 + N_ * proj + Z * z0, c2 + N_ * proj + Z * z1, a2 + N_ * proj + Z * z1], mat, dens, face=N_)
        b.poly([a2 + Z * z1, a2 + N_ * proj + Z * z1, c2 + N_ * proj + Z * z1, c2 + Z * z1], mat, dens, face=Z)
        b.poly([a2 + Z * z0, a2 + N_ * proj + Z * z0, c2 + N_ * proj + Z * z0, c2 + Z * z0], mat, dens, face=-Z)
        b.strip_end()


def balustrade(b, p0, p1, z0, h=0.82, rail=(0.09, 0.06), bal=0.04, spacing=0.125, mat='trim', dens=0.55,
               bottom=0.09):
    """Railing between two xy points: top rail, bottom rail and square balusters (2 strips of faces)."""
    a = Vector((p0[0], p0[1], 0)); c = Vector((p1[0], p1[1], 0))
    L = (c - a).length
    if L < 0.2:
        return
    U_ = (c - a).normalized(); N_ = U_.cross(Z)
    rw, rh = rail
    b.obox(a + Z * (z0 + h - rh), U_, -N_, Z, (0, L), (-rw / 2, rw / 2), (0, rh), mat, dens, skip='-x+x')
    b.obox(a + Z * (z0 + bottom), U_, -N_, Z, (0, L), (-0.03, 0.03), (0, 0.05), mat, dens, skip='-x+x')
    n = max(1, int(round(L / spacing)) - 1)
    step = L / (n + 1)
    b.strip_begin()
    for i in range(1, n + 1):
        o = a + U_ * (i * step) + Z * (z0 + bottom + 0.05)
        hh = h - rh - bottom - 0.05
        P = [[[o + U_ * x + (-N_) * y + Z * z for z in (0, hh)] for y in (-bal / 2, bal / 2)] for x in (-bal / 2, bal / 2)]
        b.hexa(P, mat, dens, skip='-z+z', strip=False)
    b.strip_end()


# =====================================================================
#  Procedural bake materials
# =====================================================================
class NB:
    """Tiny node-expression builder (all patterns are functions of the 'detail' UV in metres)."""

    def __init__(self, name):
        self.mat = bpy.data.materials.new(name)
        self.mat.use_nodes = True
        nt = self.nt = self.mat.node_tree
        nt.nodes.clear()
        self.out = nt.nodes.new('ShaderNodeOutputMaterial')
        self.bsdf = nt.nodes.new('ShaderNodeBsdfPrincipled')
        nt.links.new(self.bsdf.outputs[0], self.out.inputs[0])
        uvn = nt.nodes.new('ShaderNodeUVMap'); uvn.uv_map = 'detail'
        sep = nt.nodes.new('ShaderNodeSeparateXYZ')
        nt.links.new(uvn.outputs[0], sep.inputs[0])
        self.u = sep.outputs[0]; self.v = sep.outputs[1]

    def _set(self, sock, val):
        if isinstance(val, bpy.types.NodeSocket):
            self.nt.links.new(val, sock)
        else:
            try:
                sock.default_value = val
            except Exception:
                sock.default_value = (val, val, val)

    def math(self, op, *a):
        n = self.nt.nodes.new('ShaderNodeMath'); n.operation = op
        for i, x in enumerate(a):
            self._set(n.inputs[i], x)
        return n.outputs[0]

    def add(self, a, b): return self.math('ADD', a, b)
    def sub(self, a, b): return self.math('SUBTRACT', a, b)
    def mul(self, a, b): return self.math('MULTIPLY', a, b)
    def div(self, a, b): return self.math('DIVIDE', a, b)
    def floor(self, a): return self.math('FLOOR', a)
    def fract(self, a): return self.math('FRACT', a)
    def mn(self, a, b): return self.math('MINIMUM', a, b)
    def mx(self, a, b): return self.math('MAXIMUM', a, b)
    def abs(self, a): return self.math('ABSOLUTE', a)
    def sqrt(self, a): return self.math('SQRT', a)
    def madd(self, a, b, c): return self.math('MULTIPLY_ADD', a, b, c)

    def mapr(self, x, a, b, c=0.0, d=1.0, smooth=False):
        n = self.nt.nodes.new('ShaderNodeMapRange')
        n.clamp = True
        n.interpolation_type = 'SMOOTHSTEP' if smooth else 'LINEAR'
        for i, val in enumerate((x, a, b, c, d)):
            self._set(n.inputs[i], val)
        return n.outputs[0]

    def vec(self, x, y, z=0.0):
        n = self.nt.nodes.new('ShaderNodeCombineXYZ')
        self._set(n.inputs[0], x); self._set(n.inputs[1], y); self._set(n.inputs[2], z)
        return n.outputs[0]

    def rand(self, x, y=0.0, seed=0.0):
        n = self.nt.nodes.new('ShaderNodeTexWhiteNoise'); n.noise_dimensions = '3D'
        self.nt.links.new(self.vec(x, y, seed), n.inputs['Vector'])
        return n.outputs[0]

    def noise(self, x, y, scale=1.0, detail=2.0, rough=0.5, seed=0.0):
        n = self.nt.nodes.new('ShaderNodeTexNoise'); n.noise_dimensions = '3D'
        self.nt.links.new(self.vec(x, y, seed), n.inputs['Vector'])
        n.inputs['Scale'].default_value = scale
        n.inputs['Detail'].default_value = detail
        n.inputs['Roughness'].default_value = rough
        return n.outputs[0]

    def col(self, c):
        n = self.nt.nodes.new('ShaderNodeCombineXYZ')
        for i in range(3):
            self._set(n.inputs[i], c[i])
        return n.outputs[0]

    def cscale(self, c, f):
        n = self.nt.nodes.new('ShaderNodeVectorMath'); n.operation = 'SCALE'
        self._set(n.inputs[0], c); self._set(n.inputs[3], f)
        return n.outputs[0]

    def cmix(self, f, a, b):
        n = self.nt.nodes.new('ShaderNodeMix'); n.data_type = 'VECTOR'
        n.clamp_factor = True
        self._set(n.inputs[0], f); self._set(n.inputs[4], a); self._set(n.inputs[5], b)
        return n.outputs[1]

    def finish(self, color, height=None, rough=0.75, strength=1.0):
        b = self.bsdf
        self._set(b.inputs['Base Color'], color)
        b.inputs['Roughness'].default_value = rough
        b.inputs['Metallic'].default_value = 0.0
        if height is not None:
            bn = self.nt.nodes.new('ShaderNodeBump')
            bn.inputs['Strength'].default_value = strength
            bn.inputs['Distance'].default_value = 1.0
            self._set(bn.inputs['Height'], height)
            self.nt.links.new(bn.outputs[0], b.inputs['Normal'])
        return self.mat


def course(e, ppm, dens=1.0, even=False):
    """Snap a course height to a whole number of texels."""
    n = max(2, round(e * ppm * dens))
    if even and n % 2:
        n += 1
    return n / (ppm * dens), n


def mat_lap(name, ppm, e=0.115, base=0.75, dens=1.0, bump=0.022):
    nb = NB(name)
    e, npx = course(e, ppm, dens)
    q = nb.div(nb.v, e); row = nb.floor(q); t = nb.sub(q, row)
    px = 1.0 / npx
    sh = nb.mapr(t, 1 - px - 0.02, 1 - px + 0.02)
    pen = nb.mapr(t, 1 - 2.2 * px, 1 - px, 0.0, 1.0, smooth=True)
    hi = nb.mapr(t, px * 0.9, px * 1.1, 1.0, 0.0)
    f = nb.sub(1.0, nb.mul(sh, 0.55))
    f = nb.mul(f, nb.sub(1.0, nb.mul(pen, 0.12)))
    f = nb.mul(f, nb.add(1.0, nb.mul(hi, 0.035)))
    f = nb.mul(f, nb.add(0.975, nb.mul(nb.rand(row, 3.0), 0.04)))
    f = nb.mul(f, nb.add(0.97, nb.mul(nb.noise(nb.u, nb.v, 0.9, 3.0), 0.06)))
    # board butt joints: faint vertical hairlines
    L = 3.7
    ju = nb.fract(nb.add(nb.div(nb.u, L), nb.rand(row, 9.0)))
    jt = nb.mapr(ju, 0.0, 0.006, 0.88, 1.0)
    f = nb.mul(f, jt)
    c = nb.col((nb.mul(f, base), nb.mul(f, base), nb.mul(f, base)))
    h = nb.mul(nb.sub(1.0, t), bump)
    return nb.finish(c, h, rough=0.6)


def mat_shake(name, ppm, e=0.14, w=0.13, base=0.70, dens=1.0, tint=(1, 1, 1), var=0.10, bump=0.020):
    """Straight-butt cedar shingles in courses (neutral by default so they take the paint tint)."""
    nb = NB(name)
    e, npx = course(e, ppm, dens)
    q = nb.div(nb.v, e); row = nb.floor(q); t = nb.sub(q, row)
    px = 1.0 / npx
    ux = nb.add(nb.div(nb.u, w), nb.mul(nb.rand(row, 1.0), 7.0))
    colid = nb.floor(ux); x = nb.sub(ux, colid)
    # irregular widths: shift the joint
    jx = nb.add(0.5, nb.mul(nb.sub(nb.rand(colid, row, 2.0), 0.5), 0.5))
    gap = nb.mapr(nb.abs(nb.sub(x, jx)), 0.03, 0.07, 1.0, 0.0)
    side = nb.math('GREATER_THAN', x, jx)
    cid = nb.add(colid, side)
    r = nb.rand(cid, row, 5.0)
    sh = nb.mapr(t, 1 - px - 0.02, 1 - px + 0.02)
    pen = nb.mapr(t, 1 - 2.5 * px, 1 - px, 0.0, 1.0, smooth=True)
    f = nb.sub(1.0, nb.mul(sh, 0.58))
    f = nb.mul(f, nb.sub(1.0, nb.mul(pen, 0.14)))
    f = nb.mul(f, nb.sub(1.0, nb.mul(gap, 0.45)))
    f = nb.mul(f, nb.add(1.0 - var / 2, nb.mul(r, var)))
    f = nb.mul(f, nb.add(0.96, nb.mul(nb.noise(nb.mul(nb.u, 14.0), nb.v, 2.0, 2.0), 0.08)))
    c = nb.col((nb.mul(f, base * tint[0]), nb.mul(f, base * tint[1]), nb.mul(f, base * tint[2])))
    h = nb.add(nb.mul(nb.sub(1.0, t), bump), nb.mul(r, 0.004))
    h = nb.sub(h, nb.mul(gap, 0.008))
    return nb.finish(c, h, rough=0.7)


def mat_scale(name, ppm, e=0.11, w=0.16, base=0.72, dens=1.0):
    """Fish-scale (round butt) decorative shingles."""
    nb = NB(name)
    e, npx = course(e, ppm, dens)
    q = nb.div(nb.v, e); row = nb.floor(q); t = nb.sub(q, row)
    half = nb.mul(nb.math('MODULO', nb.abs(row), 2.0), 0.5)
    ux = nb.add(nb.div(nb.u, w), half)
    cid = nb.floor(ux); x = nb.sub(ux, cid)
    cx = nb.mul(nb.sub(x, 0.5), w)
    cy = nb.sub(nb.mul(t, e), w / 2)            # relative to circle centre
    dist = nb.sqrt(nb.add(nb.mul(cx, cx), nb.mul(cy, cy)))
    d = nb.sub(w / 2, dist)                      # >0 inside the round butt
    below = nb.math('LESS_THAN', cy, 0.0)
    inside = nb.mapr(d, 0.0, 0.012)
    edge_gap = nb.mapr(nb.abs(cx), w / 2 - 0.006, w / 2, 0.0, 1.0)   # vertical joint above the round part
    m = nb.mx(nb.mul(below, nb.sub(1.0, inside)), nb.mul(nb.sub(1.0, below), nb.mul(edge_gap, 0.6)))
    r = nb.rand(cid, row, 4.0)
    f = nb.sub(1.0, nb.mul(m, 0.6))
    f = nb.mul(f, nb.add(0.95, nb.mul(r, 0.10)))
    f = nb.mul(f, nb.sub(1.0, nb.mul(nb.mapr(t, 0.55, 1.0), 0.08)))
    c = nb.col((nb.mul(f, base), nb.mul(f, base), nb.mul(f, base)))
    h = nb.mul(nb.sub(1.0, m), nb.add(0.010, nb.mul(nb.sub(1.0, t), 0.012)))
    return nb.finish(c, h, rough=0.65)


def mat_roof(name, ppm, e=0.143, tab=0.33, color=(0.075, 0.07, 0.068), moss=0.0, dens=1.0, ridge=False):
    """Asphalt composition shingles in courses with tab-to-tab tone variation, weathering, moss."""
    nb = NB(name)
    e, npx = course(e, ppm, dens)
    if ridge:
        # caps lapped along the ridge: courses along u
        q = nb.div(nb.u, 0.25); row = nb.floor(q); t = nb.sub(q, row)
        r = nb.rand(row, 7.0)
        sh = nb.mapr(t, 0.9, 0.94)
        f = nb.mul(nb.sub(1.0, nb.mul(sh, 0.45)), nb.add(0.72, nb.mul(r, 0.4)))
        f = nb.mul(f, nb.add(0.9, nb.mul(nb.noise(nb.u, nb.v, 60.0, 1.0), 0.2)))
        c = nb.cscale(nb.col(color), f)
        return nb.finish(c, nb.mul(nb.sub(1.0, t), 0.006), rough=0.9)
    q = nb.div(nb.v, e); row = nb.floor(q); t = nb.sub(q, row)
    px = 1.0 / npx
    ux = nb.add(nb.div(nb.u, tab), nb.mul(nb.rand(row, 1.0), 5.0))
    cid = nb.floor(ux); x = nb.sub(ux, cid)
    r = nb.rand(cid, row, 2.0)
    # laminated look: some tabs are a doubled (darker shadowed) layer
    r2 = nb.rand(cid, row, 6.0)
    slot = nb.mapr(x, 0.0, 0.035, 1.0, 0.0)
    sh = nb.mapr(t, 1 - px - 0.02, 1 - px + 0.02)
    pen = nb.mapr(t, 1 - 2.5 * px, 1 - px, 0.0, 1.0, smooth=True)
    f = nb.sub(1.0, nb.mul(sh, 0.62))
    f = nb.mul(f, nb.sub(1.0, nb.mul(pen, 0.18)))
    f = nb.mul(f, nb.sub(1.0, nb.mul(slot, 0.40)))
    f = nb.mul(f, nb.add(0.79, nb.mul(r, 0.42)))
    f = nb.mul(f, nb.add(0.85, nb.mul(nb.noise(nb.u, nb.v, 55.0, 1.0), 0.30)))          # granules
    f = nb.mul(f, nb.add(0.85, nb.mul(nb.noise(nb.u, nb.v, 0.6, 3.0, seed=3.0), 0.30)))  # weathering
    f = nb.mul(f, nb.add(0.92, nb.mul(nb.noise(nb.mul(nb.u, 2.5), nb.mul(nb.v, 0.25), 1.0, 2.0, seed=8.0), 0.16)))  # streaks
    c = nb.cscale(nb.col(color), f)
    warm = nb.cscale(nb.col((color[0] * 1.25, color[1] * 1.05, color[2] * 0.85)), f)
    c = nb.cmix(nb.mul(nb.mapr(r2, 0.75, 0.8), 0.45), c, warm)
    if moss > 0:
        mn = nb.noise(nb.u, nb.v, 1.3, 4.0, 0.65, seed=11.0)
        mf = nb.mul(nb.mapr(mn, 0.56, 0.70, 0.0, 1.0, smooth=True), moss)
        mf = nb.mul(mf, nb.add(0.5, nb.mul(sh, 0.5)))
        c = nb.cmix(mf, c, nb.col((0.10, 0.13, 0.05)))
    h = nb.add(nb.mul(nb.sub(1.0, t), 0.013), nb.mul(r, 0.004))
    return nb.finish(c, h, rough=0.9)


def mat_brick(name, ppm, dens=2.0, c1=(0.33, 0.115, 0.075), c2=(0.22, 0.075, 0.055), mortar=(0.50, 0.47, 0.43),
              bw=0.215, bh=0.075):
    nb = NB(name)
    bh, npx = course(bh, ppm, dens)
    n = nb.nt.nodes.new('ShaderNodeTexBrick')
    nb.nt.links.new(nb.vec(nb.u, nb.v, 0.0), n.inputs['Vector'])
    n.offset = 0.5; n.offset_frequency = 2; n.squash = 1.0
    n.inputs['Color1'].default_value = (*c1, 1); n.inputs['Color2'].default_value = (*c2, 1)
    n.inputs['Mortar'].default_value = (*mortar, 1)
    n.inputs['Scale'].default_value = 1.0
    n.inputs['Mortar Size'].default_value = 0.011
    n.inputs['Mortar Smooth'].default_value = 0.1
    n.inputs['Bias'].default_value = 0.0
    n.inputs['Brick Width'].default_value = bw
    n.inputs['Row Height'].default_value = bh
    fac = n.outputs['Fac']
    f = nb.add(0.80, nb.mul(nb.noise(nb.u, nb.v, 9.0, 3.0), 0.40))
    f = nb.mul(f, nb.sub(1.0, nb.mul(nb.mapr(nb.noise(nb.u, nb.v, 0.8, 2.0, seed=4.0), 0.45, 0.75), 0.25)))  # soot/weather
    c = nb.cscale(n.outputs['Color'], f)
    h = nb.add(nb.mul(nb.sub(1.0, fac), 0.011), nb.mul(nb.noise(nb.u, nb.v, 40.0, 1.0), 0.003))
    return nb.finish(c, h, rough=0.85)


def mat_stone(name, ppm, scale=6.5, mortar=(0.42, 0.40, 0.37)):
    """River-rock / cobble masonry."""
    nb = NB(name)
    vec = nb.vec(nb.u, nb.mul(nb.v, 1.25), 0.0)
    v1 = nb.nt.nodes.new('ShaderNodeTexVoronoi'); v1.voronoi_dimensions = '2D'; v1.feature = 'DISTANCE_TO_EDGE'
    v1.inputs['Scale'].default_value = scale
    nb.nt.links.new(vec, v1.inputs['Vector'])
    v2 = nb.nt.nodes.new('ShaderNodeTexVoronoi'); v2.voronoi_dimensions = '2D'; v2.feature = 'F1'
    v2.inputs['Scale'].default_value = scale
    nb.nt.links.new(vec, v2.inputs['Vector'])
    d = v1.outputs['Distance']
    m = nb.mapr(d, 0.035, 0.09, 1.0, 0.0, smooth=True)          # mortar mask
    sep = nb.nt.nodes.new('ShaderNodeSeparateXYZ'); nb.nt.links.new(v2.outputs['Color'], sep.inputs[0])
    r = sep.outputs[0]; g = sep.outputs[1]
    tone = nb.add(0.22, nb.mul(r, 0.30))
    warm = nb.add(0.90, nb.mul(g, 0.2))
    f = nb.add(0.85, nb.mul(nb.noise(nb.u, nb.v, 25.0, 2.0), 0.30))
    stone = nb.col((nb.mul(nb.mul(tone, warm), f), nb.mul(tone, f), nb.mul(nb.mul(tone, nb.sub(1.9, warm)), nb.mul(f, 0.92))))
    c = nb.cmix(m, stone, nb.col(mortar))
    h = nb.mul(nb.mapr(d, 0.03, 0.30, 0.0, 1.0, smooth=True), 0.03)
    return nb.finish(c, h, rough=0.85)


def mat_conc(name, ppm, color=(0.47, 0.46, 0.43)):
    nb = NB(name)
    f = nb.add(0.80, nb.mul(nb.noise(nb.u, nb.v, 1.6, 5.0, 0.65), 0.40))
    f = nb.mul(f, nb.add(0.92, nb.mul(nb.noise(nb.u, nb.v, 30.0, 1.0, seed=2.0), 0.16)))
    # board-form lines and vertical rain streaks
    line = nb.mapr(nb.fract(nb.div(nb.v, 0.30)), 0.0, 0.07, 0.86, 1.0)
    f = nb.mul(f, line)
    st = nb.noise(nb.mul(nb.u, 6.0), nb.mul(nb.v, 0.5), 1.0, 3.0, seed=5.0)
    f = nb.mul(f, nb.sub(1.0, nb.mul(nb.mapr(st, 0.5, 0.75, 0.0, 1.0, smooth=True), 0.22)))
    grime = nb.mul(nb.mapr(nb.v, 0.0, 0.45, 1.0, 0.0, smooth=True), nb.mapr(nb.v, -0.7, 0.0, 0.0, 1.0, smooth=True))
    f = nb.mul(f, nb.sub(1.0, nb.mul(grime, 0.28)))
    c = nb.cscale(nb.col(color), f)
    c = nb.cmix(nb.mul(grime, 0.35), c, nb.col((0.16, 0.19, 0.10)))     # green algae at grade
    h = nb.add(nb.mul(nb.noise(nb.u, nb.v, 18.0, 2.0), 0.004), nb.mul(line, 0.004))
    return nb.finish(c, h, rough=0.9)


def mat_paint(name, ppm, color=(0.80, 0.78, 0.71), var=0.04):
    nb = NB(name)
    f = nb.add(1.0 - var / 2, nb.mul(nb.noise(nb.u, nb.v, 5.0, 2.0), var))
    return nb.finish(nb.cscale(nb.col(color), f), None, rough=0.55)


def mat_boards(name, ppm, bw=0.09, along='v', color=(0.36, 0.35, 0.34), var=0.14, gap=0.35, gapw=0.07,
               grain=0.10, bump=0.004, rough=0.7):
    """Parallel boards (decking, beadboard). along='v': boards run along v, stripes across u."""
    nb = NB(name)
    a, l = (nb.u, nb.v) if along == 'v' else (nb.v, nb.u)
    q = nb.div(a, bw); bi = nb.floor(q); x = nb.sub(q, bi)
    g = nb.mapr(x, 0.0, gapw, 1.0, 0.0)
    r = nb.rand(bi, 1.0)
    f = nb.sub(1.0, nb.mul(g, gap))
    f = nb.mul(f, nb.add(1.0 - var / 2, nb.mul(r, var)))
    gr = nb.noise(nb.mul(a, 30.0), nb.add(nb.mul(l, 1.5), nb.mul(bi, 3.7)), 1.0, 3.0)
    f = nb.mul(f, nb.add(1.0 - grain / 2, nb.mul(gr, grain)))
    c = nb.cscale(nb.col(color), f)
    h = nb.mul(g, -bump)
    return nb.finish(c, h, rough=rough)


def mat_lattice(name, ppm, s=0.11, color=(0.78, 0.76, 0.70)):
    nb = NB(name)
    a = nb.fract(nb.div(nb.add(nb.u, nb.v), s * 1.414))
    b_ = nb.fract(nb.div(nb.sub(nb.u, nb.v), s * 1.414))
    sa = nb.math('LESS_THAN', a, 0.45); sb = nb.math('LESS_THAN', b_, 0.45)
    m = nb.mx(sa, sb)
    # second layer slightly darker (it sits behind)
    f = nb.add(nb.mul(sa, 1.0), nb.mul(nb.mul(nb.sub(1.0, sa), sb), 0.80))
    c = nb.cmix(m, nb.col((0.035, 0.035, 0.04)), nb.cscale(nb.col(color), f))
    h = nb.add(nb.mul(sa, 0.012), nb.mul(nb.mul(nb.sub(1.0, sa), sb), 0.006))
    return nb.finish(c, h, rough=0.6)


def mat_door(name, ppm, color=(0.20, 0.09, 0.045), panels=(), wood=True, w=0.92, h=2.08, frames=()):
    """Door slab; panels = [(u0,v0,u1,v1)] recessed panels; frames = raised mouldings around lites."""
    nb = NB(name)
    u, v = nb.u, nb.v
    groove = None
    height = None
    for (u0, v0, u1, v1) in list(panels) + list(frames):
        is_frame = (u0, v0, u1, v1) in frames
        d = nb.mn(nb.mn(nb.sub(u, u0), nb.sub(u1, u)), nb.mn(nb.sub(v, v0), nb.sub(v1, v)))
        if is_frame:
            d = nb.mul(d, -1.0)        # distance outside the lite
            g = nb.mul(nb.mapr(d, 0.0, 0.004), nb.mapr(d, 0.03, 0.036, 1.0, 0.0))
            hh = nb.mul(g, 0.006)
            gg = nb.mul(nb.mapr(d, 0.028, 0.034), nb.mapr(d, 0.04, 0.05, 1.0, 0.0))
        else:
            gg = nb.mul(nb.mapr(d, 0.0, 0.008), nb.mapr(d, 0.018, 0.03, 1.0, 0.0))
            rim = nb.mapr(d, 0.0, 0.012)
            centre = nb.mapr(d, 0.03, 0.07)
            hh = nb.add(nb.mul(rim, -0.014), nb.mul(centre, 0.008))
        groove = gg if groove is None else nb.mx(groove, gg)
        height = hh if height is None else nb.add(height, hh)
    f = nb.add(0.92, nb.mul(nb.noise(u, v, 3.0, 2.0), 0.16))
    if wood:
        gr = nb.noise(nb.mul(u, 45.0), nb.mul(v, 2.0), 1.0, 3.0)
        f = nb.mul(f, nb.add(0.80, nb.mul(gr, 0.40)))
    if groove is not None:
        f = nb.mul(f, nb.sub(1.0, nb.mul(groove, 0.45)))
    # edge of slab darker (gap to the jamb)
    ed = nb.mn(nb.mn(u, nb.sub(w, u)), nb.mn(v, nb.sub(h, v)))
    f = nb.mul(f, nb.mapr(ed, 0.0, 0.012, 0.45, 1.0))
    # door knob plate (baked)
    kd = nb.sqrt(nb.add(nb.math('POWER', nb.sub(u, w - 0.07), 2.0), nb.math('POWER', nb.mul(nb.sub(v, 0.98), 0.55), 2.0)))
    knob = nb.mapr(kd, 0.022, 0.028, 1.0, 0.0)
    c = nb.cmix(knob, nb.cscale(nb.col(color), f), nb.col((0.55, 0.40, 0.16)))
    return nb.finish(c, height, rough=0.5)


def mat_glassbake(name, ppm):
    nb = NB(name)
    return nb.finish(nb.col((0.035, 0.045, 0.055)), None, rough=0.1)


# =====================================================================
#  Baking
# =====================================================================
def _img(name, size, noncolor=False):
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    im = bpy.data.images.new(name, size, size, alpha=True, float_buffer=False)
    im.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    return im


def _set_target(ob, img):
    for slot in ob.material_slots:
        nt = slot.material.node_tree
        n = nt.nodes.get('BAKE_TARGET')
        if n is None:
            n = nt.nodes.new('ShaderNodeTexImage'); n.name = 'BAKE_TARGET'
        n.image = img
        for m in nt.nodes:
            m.select = False
        n.select = True
        nt.nodes.active = n


def _px(img):
    a = np.empty(img.size[0] * img.size[1] * 4, dtype=np.float32)
    img.pixels.foreach_get(a)
    return a.reshape(img.size[1], img.size[0], 4)


def srgb2lin(c):
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)


def lin2srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def pushpull(rgb, mask, levels=11):
    """Fill pixels where mask==0 by pull-push (mip pyramid) so there are no hard borders."""
    H, W, C = rgb.shape
    cols = [rgb * mask[..., None]]; ws = [mask.astype(np.float32)]
    while cols[-1].shape[0] > 1:
        c = cols[-1]; w = ws[-1]
        h2, w2 = c.shape[0] // 2, c.shape[1] // 2
        c2 = c.reshape(h2, 2, w2, 2, C).sum(axis=(1, 3))
        ww = w.reshape(h2, 2, w2, 2).sum(axis=(1, 3))
        cols.append(c2); ws.append(ww)
    # normalise
    fill = None
    for lvl in range(len(cols) - 1, -1, -1):
        c = cols[lvl]; w = ws[lvl]
        norm = c / np.maximum(w, 1e-6)[..., None]
        if fill is None:
            cur = norm
        else:
            up = np.repeat(np.repeat(fill, 2, axis=0), 2, axis=1)
            have = (w > 1e-6)[..., None]
            cur = np.where(have, norm, up)
        fill = cur
    return np.where(mask[..., None] > 0, rgb, fill)


def dilate(rgb, mask, n=6):
    """Nearest-ish dilation of covered texels by n pixels."""
    rgb = rgb.copy(); mask = mask.copy()
    for _ in range(n):
        acc = np.zeros_like(rgb); cnt = np.zeros(mask.shape, np.float32)
        for dy, dx in ((0, 1), (0, -1), (1, 0), (-1, 0), (1, 1), (1, -1), (-1, 1), (-1, -1)):
            m = np.roll(mask, (dy, dx), axis=(0, 1)); c = np.roll(rgb, (dy, dx), axis=(0, 1))
            acc += c * m[..., None]; cnt += m
        new = (mask == 0) & (cnt > 0)
        rgb[new] = (acc[new] / cnt[new][..., None])
        mask[new] = 1
    return rgb, mask


def masked_blur(a, mask, rad=1):
    k = np.array([1, 2, 1], np.float32) if rad == 1 else np.array([1, 4, 6, 4, 1], np.float32)
    k = k / k.sum()
    def conv(x):
        out = np.zeros_like(x)
        r = len(k) // 2
        for i, wgt in enumerate(k):
            out += wgt * np.roll(x, i - r, axis=0)
        x = out; out = np.zeros_like(x)
        for i, wgt in enumerate(k):
            out += wgt * np.roll(x, i - r, axis=1)
        return out
    num = conv(a * mask); den = conv(mask)
    return np.where(den > 1e-4, num / np.maximum(den, 1e-4), a)


def bake_all(ob, size=ATLAS, s_col=12, s_nrm=12, s_ao=48, ao_dist=1.6, ao_strength=0.45, cav_dist=0.22,
             cav_strength=0.35, log=print):
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.use_denoising = False
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    bpy.context.view_layer.objects.active = ob
    for o in sc.objects:
        o.select_set(o == ob)
    bk = sc.render.bake
    bk.margin = 0
    bk.use_clear = True
    bk.use_selected_to_active = False
    bk.target = 'IMAGE_TEXTURES'
    res = {}
    t0 = time.time()
    # ---- colour
    img = _img('bk_col', size)
    _set_target(ob, img)
    sc.cycles.samples = s_col
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'COLOR'}, margin=0, use_clear=True)
    col = _px(img).copy()
    log('  bake colour %.1fs' % (time.time() - t0)); t0 = time.time()
    # ---- normal
    img = _img('bk_nrm', size, True)
    _set_target(ob, img)
    sc.cycles.samples = s_nrm
    bpy.ops.object.bake(type='NORMAL', normal_space='TANGENT', margin=0, use_clear=True)
    nrm = _px(img).copy()
    log('  bake normal %.1fs' % (time.time() - t0)); t0 = time.time()
    # ---- AO (baked with a plain bump-free material so the result depends on geometry only;
    #      otherwise the bumped shading normals self-occlude and grey out open walls)
    saved = [slot.material for slot in ob.material_slots]
    plain = bpy.data.materials.new('bk_ao_plain'); plain.use_nodes = True
    for slot in ob.material_slots:
        slot.material = plain
    img = _img('bk_ao', size, True)
    _set_target(ob, img)
    sc.cycles.samples = s_ao
    if sc.world is None:
        sc.world = bpy.data.worlds.new('w')
    sc.world.light_settings.distance = ao_dist
    bpy.ops.object.bake(type='AO', margin=0, use_clear=True)
    ao = _px(img).copy()
    log('  bake AO %.1fs' % (time.time() - t0)); t0 = time.time()

    # ---- short-range "cavity" AO: crisp contact shadows under sills, casings, eaves, laps of trim
    img = _img('bk_ao2', size, True)
    _set_target(ob, img)
    sc.cycles.samples = max(8, s_ao // 2)
    sc.world.light_settings.distance = cav_dist
    bpy.ops.object.bake(type='AO', margin=0, use_clear=True)
    ao2 = _px(img).copy()
    for slot, m in zip(ob.material_slots, saved):
        slot.material = m
    log('  bake cavity AO %.1fs' % (time.time() - t0)); t0 = time.time()

    mask = (col[..., 3] > 0.5).astype(np.float32)
    a = ao[..., 0]
    a = masked_blur(a, mask, 1)
    a = 1.0 - ao_strength * (1.0 - a) ** 1.15
    a2 = masked_blur(ao2[..., 0], mask, 1)
    a = a * (1.0 - cav_strength * (1.0 - a2))
    lin = srgb2lin(col[..., :3]) * a[..., None]
    lin, m2 = dilate(lin, mask, 4)
    lin = pushpull(lin, m2)
    out_col = lin2srgb(lin)
    n3 = nrm[..., :3]
    nmask = (nrm[..., 3] > 0.5).astype(np.float32)
    n3 = np.where(nmask[..., None] > 0, n3, np.array([0.5, 0.5, 1.0], np.float32))
    res['color'] = out_col.astype(np.float32)
    res['normal'] = n3.astype(np.float32)
    res['mask'] = mask
    res['ao'] = a
    log('  composite %.1fs  (coverage %.1f%%)' % (time.time() - t0, 100 * mask.mean()))
    return res


def load_image(path, noncolor=False):
    name = os.path.basename(path)
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    return im


def save_image(arr, path, noncolor=False, quality=85, fmt='JPEG'):
    """arr: HxWx3 float (display-encoded for colour).  Writes file and returns a FILE image datablock."""
    H, W, _ = arr.shape
    name = os.path.basename(path)
    if name in bpy.data.images:
        bpy.data.images.remove(bpy.data.images[name])
    im = bpy.data.images.new(name, W, H, alpha=False)
    im.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    rgba = np.ones((H, W, 4), np.float32); rgba[..., :3] = arr
    im.pixels.foreach_set(rgba.ravel())
    im.filepath_raw = path
    im.file_format = fmt
    im.save(quality=quality)
    bpy.data.images.remove(im)
    im = bpy.data.images.load(path)
    im.colorspace_settings.name = 'Non-Color' if noncolor else 'sRGB'
    return im


# =====================================================================
#  Export
# =====================================================================
def export_material(name, col_img, nrm_img, rough=0.8, glass=False):
    if name in bpy.data.materials:
        bpy.data.materials.remove(bpy.data.materials[name])
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    m.use_backface_culling = True          # -> glTF doubleSided:false (the mesh is modelled single sided)
    nt = m.node_tree
    bsdf = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    bsdf.inputs['Metallic'].default_value = 0.0
    if glass:
        bsdf.inputs['Base Color'].default_value = (0.03, 0.04, 0.05, 1)
        bsdf.inputs['Roughness'].default_value = 0.08
        return m
    bsdf.inputs['Roughness'].default_value = rough
    t = nt.nodes.new('ShaderNodeTexImage'); t.image = col_img
    nt.links.new(t.outputs['Color'], bsdf.inputs['Base Color'])
    if nrm_img is not None:
        tn = nt.nodes.new('ShaderNodeTexImage'); tn.image = nrm_img
        nm = nt.nodes.new('ShaderNodeNormalMap')
        nt.links.new(tn.outputs['Color'], nm.inputs['Color'])
        nt.links.new(nm.outputs['Normal'], bsdf.inputs['Normal'])
    return m


def export_glb(ob, path):
    for o in bpy.context.scene.objects:
        o.select_set(o == ob)
    bpy.context.view_layer.objects.active = ob
    bpy.ops.export_scene.gltf(
        filepath=path, export_format='GLB', export_apply=True, export_yup=True,
        export_image_format='AUTO', use_selection=True,
        export_texcoords=True, export_normals=True, export_tangents=False,
        export_materials='EXPORT', export_vertex_color='NONE', export_attributes=False,
        export_animations=False, export_skins=False, export_morph=False,
        export_cameras=False, export_lights=False, export_extras=False)


def glb_info(path):
    import struct, json
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, length = struct.unpack('<III', data[:12])
    clen, ctype = struct.unpack('<II', data[12:20])
    js = json.loads(data[20:20 + clen])
    return js, len(data)
