"""Downtown low-rise street blocks (Belltown / Pioneer Square character) for the on-foot mode.

    /home/user/.bpy/bin/python blocks.py            # build, bake, export block_a/b/c
    /home/user/.bpy/bin/python blocks.py a          # just one
    /home/user/.bpy/bin/python blocks.py --nobake   # geometry + stats only
    /home/user/.bpy/bin/python blocks.py --review   # also run block_review.py afterwards

Output: ../assets/block_{a,b,c}.glb.  Footprint 24 x 20 m centred on the origin, ground at 0, street
facade = Blender -Y = glTF +Z (same axis handling as the houses).  Materials: block_tint (neutral
brick field, multiply a colour over it), block_body (everything else), block_glass.

Differences from houses.py (forced by the 480 kB / 1024px budget):
  * repeated bays are *instanced modules*: copies share the atlas UVs of one baked source bay,
    so the 1024 atlas reaches ~67 px/m on the facades (UVs overlap between copies by design);
  * the GLB is written by this script (not Blender's exporter): positions are 16-bit normalised
    (KHR_mesh_quantization, de-quantised by the node's translation/scale), UVs 16-bit normalised,
    no NORMAL attribute (faces are flat; the loader's computeVertexNormals reproduces them).
Reuses hk_core.py (builder, packer, node helper, bake).
"""
import bpy, sys, os, math, time, json, struct, tempfile
import numpy as np
from mathutils import Vector, Matrix
from mathutils.geometry import tessellate_polygon

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import hk_core as hk
from hk_core import X, Y, Z, poly_normal

ASSETS = os.path.join(os.path.dirname(HERE), 'assets')
WORK = os.environ.get('BLOCK_WORK', os.path.join(tempfile.gettempdir(), 'emerald_block_bake'))
SIZE = 1024
PAD = 2
BW, BH = 0.25, 0.075            # brick module (length incl. joint, course height)
PER_U, PER_V = 12, 44           # brick hash period: 3.0 m x 3.3 m (= bay x storey), so modules tile
WD = 1.0                        # texel density of brick walls relative to the atlas ppm
TINT = ('brick', 'archbrick', 'ghost')


# =====================================================================
#  builder with instancing, smooth groups, fixed-density packing
# =====================================================================
class BFace(hk.Face):
    __slots__ = ('dup',)


class BB(hk.Builder):
    def __init__(self):
        super().__init__()
        self.sg = {}            # id(face) -> smooth group

    def inst(self, i0, i1=None, t=(0, 0, 0), M=None):
        """Instance faces [i0:i1]: p' = M p + t.  Copies keep the island + UV frames of the source
        (same atlas texels) and are flagged dup (not baked, but they occlude)."""
        t = Vector(t)
        M = Matrix.Identity(3) if M is None else M
        flip = M.determinant() < 0
        src = list(self.F[i0:i1])
        for f in src:
            g = BFace()
            pts = [M @ p + t for p in f.pts]
            if flip:
                pts.reverse()
            g.pts = pts; g.mat = f.mat; g.dens = f.dens; g.isl = f.isl; g.dup = True
            for nm in ('dfr', 'ifr'):
                U_, V_, ou, ov = getattr(f, nm)
                U2 = M @ U_; V2 = M @ V_
                setattr(g, nm, (U2, V2, ou - t.dot(U2), ov - t.dot(V2)))
            if id(f) in self.sg:
                self.sg[id(g)] = self.sg[id(f)]
            self.F.append(g)

    def smooth(self, i0, i1=None):
        k = len(self.sg) + 1
        for f in self.F[i0:i1]:
            self.sg[id(f)] = k

    def pack_fixed(self, size=SIZE, pad=PAD, ppms=(200 / 3.0, 160 / 3.0, 40.0, 30.0), trims=(1.0, 0.92, 0.85, 0.78, 0.72, 0.66, 0.6)):
        """Pack at a fixed wall density (so brick courses are whole texels); if the atlas is too full,
        first shrink the non-wall (non-snapped) islands by a trim factor, then drop the wall density."""
        isl = {}
        for f in self.F:
            sc = 1.0 if f.dens < 0 else f.dens
            for p in f.pts:
                u, v = hk.fr_uv(f.ifr, p)
                e = isl.setdefault(f.isl, [1e9, -1e9, 1e9, -1e9, sc])
                e[0] = min(e[0], u); e[1] = max(e[1], u); e[2] = min(e[2], v); e[3] = max(e[3], v)
        ids = sorted(isl.keys())
        best = None
        for ppm in ppms:
            for ts in trims:
                r = []
                for i in ids:
                    u0, u1, v0, v1, sc = isl[i]
                    snap = self.snap.get(i, False)
                    k = sc * (1.0 if snap else ts)
                    w = max((u1 - u0) * k * ppm, 2.0); h = max((v1 - v0) * k * ppm, 2.0)
                    rot = (h > w) and not snap
                    if rot:
                        w, h = h, w
                    r.append((int(math.ceil(w - 1e-4)) + 2 * pad, int(math.ceil(h - 1e-4)) + 2 * pad + (1 if snap else 0), i, rot))
                r.sort(key=lambda a: (-a[1], -a[0]))
                pos = hk.skyline_pack([(a[0], a[1]) for a in r], size, size)
                if pos is not None:
                    best = (ppm, ts, r, pos); break
            if best:
                break
        if best is None:
            raise RuntimeError('atlas packing failed')
        ppm, ts, r, pos = best
        place = {}; used = 0
        for (w, h, i, rot), (x, y) in zip(r, pos):
            place[i] = (x, y, w, h, rot); used += w * h
        self.ppm = ppm
        print('  atlas: %d islands, walls %.1f px/m, trim scale %.2f, fill %.1f%%' % (len(ids), ppm, ts, 100.0 * used / (size * size)))
        self.auv = []
        for f in self.F:
            u0, u1, v0, v1, sc = isl[f.isl]
            x, y, w, h, rot = place[f.isl]
            snap = self.snap.get(f.isl, False)
            s = sc * (1.0 if snap else ts) * ppm
            du = max((u1 - u0) * s, 2.0); dv = max((v1 - v0) * s, 2.0)
            su = du / max(u1 - u0, 1e-9); sv = dv / max(v1 - v0, 1e-9)
            yoff = 0.0
            if snap:
                py0 = y + pad + (0.0 - v0) * sv
                yoff = math.ceil(py0 - 1e-6) - py0
            uvs = []
            for p in f.pts:
                u, v = hk.fr_uv(f.ifr, p)
                if rot:
                    px = x + pad + (v - v0) * sv; py = y + pad + (u1 - u) * su
                else:
                    px = x + pad + (u - u0) * su; py = y + pad + (v - v0) * sv + yoff
                uvs.append((px / size, py / size))
            self.auv.append(uvs)
        return ppm

    def make_object(self, name, mat_order, dup):
        """Blender mesh of the baked source faces (dup=False) or of the instanced copies (dup=True)."""
        key = {}; verts = []; faces = []; la = []; ld = []; fmat = []
        for fi, f in enumerate(self.F):
            if bool(getattr(f, 'dup', False)) != dup:
                continue
            idx = []
            for p in f.pts:
                k = (round(p.x, 4), round(p.y, 4), round(p.z, 4))
                if k not in key:
                    key[k] = len(verts); verts.append(tuple(p))
                idx.append(key[k])
            if len(set(idx)) != len(idx):
                continue
            faces.append(idx); fmat.append(mat_order.index(f.mat))
            la.extend(self.auv[fi]); ld.extend(hk.fr_uv(f.dfr, p) for p in f.pts)
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces); me.update()
        if len(faces):
            assert len(me.loops) == len(la), (len(me.loops), len(la))
            atlas = me.uv_layers.new(name='atlas'); detail = me.uv_layers.new(name='detail')
            atlas.data.foreach_set('uv', [c for uv in la for c in uv])
            detail.data.foreach_set('uv', [c for uv in ld for c in uv])
            me.polygons.foreach_set('material_index', fmat)
            me.polygons.foreach_set('use_smooth', [False] * len(me.polygons))
            me.uv_layers.active = atlas; atlas.active_render = True
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def fill(b, O, U, Vv, outline, holes, mat, dens=1.0, snap=False, flip=False, isl=None, dfr=None, ifr=None):
    """Planar polygon with arbitrary polygonal holes -> watertight triangles in one island."""
    loops = [[Vector((p[0], p[1], 0)) for p in outline]] + [[Vector((p[0], p[1], 0)) for p in h] for h in holes]
    if isl is None:
        isl = b.new_island(snap)
    nrm = U.cross(Vv) * (-1.0 if flip else 1.0)
    flat = [p for l in loops for p in l]
    for t in tessellate_polygon(loops):
        a, c, d = (flat[i] for i in t)
        if abs((c - a).cross(d - a).z) < 1e-9:
            continue
        b.poly([O + U * p.x + Vv * p.y for p in (a, c, d)], mat, dens, isl=isl, face=nrm, dfr=dfr, ifr=ifr)
    return isl


class W(hk.Wall):
    """Wall frame with polygon-hole faces."""

    def face(self, outline, mat, holes=(), dens=WD, d=0.0, snap=True, isl=None, dfr=None):
        return fill(self.b, self.O + self.N * d, self.U, Z, outline, list(holes), mat, dens, snap=snap, isl=isl, dfr=dfr)

    def bfr(self, us):
        """Detail frame with u measured from us (module left edge) so every module starts on a brick joint."""
        return (self.U, Z, -self.O.dot(self.U) - us, 0.0)

    def brick(self, us, outline, holes=(), mat='brick', dens=WD):
        return self.face(outline, mat, holes=holes, dens=dens, dfr=self.bfr(us))


def rect(u0, z0, u1, z1):
    return [(u0, z0), (u1, z0), (u1, z1), (u0, z1)]


def pi_shape(u0, z0, u1, z1, iu0, iu1, iz1):
    """Rectangle u0..u1 x z0..z1 with a notch iu0..iu1 open at the bottom up to iz1 (door frames, walls)."""
    return [(u0, z0), (iu0, z0), (iu0, iz1), (iu1, iz1), (iu1, z0), (u1, z0), (u1, z1), (u0, z1)]


def arch(u0, z0, w, h, kind='round', seg=10, rise=0.18):
    """Opening polygon (CCW): flat sill, straight jambs, round or segmental head. h = sill to apex."""
    if kind == 'rect':
        return rect(u0, z0, u0 + w, z0 + h)
    if kind == 'round':
        r = w / 2; zs = z0 + h - r; cx = u0 + r
        return [(u0, z0), (u0 + w, z0)] + [(cx + r * math.cos(math.pi * i / seg), zs + r * math.sin(math.pi * i / seg)) for i in range(seg + 1)]
    R = (w * w / 4 + rise * rise) / (2 * rise); zc = z0 + h - R; cx = u0 + w / 2
    a0 = math.asin((w / 2) / R)
    return [(u0, z0), (u0 + w, z0)] + [(cx + R * math.sin(a0 - 2 * a0 * i / seg), zc + R * math.cos(a0 - 2 * a0 * i / seg)) for i in range(seg + 1)]


def ribbon(b, A, B_, mat, dens=0.6, smooth=True, closed=False, face=None, crease=0.6):
    """Quads between two 3D polylines A (front) and B (back) unwrapped as one continuous strip.
    Consecutive quads that bend by less than ~35 deg share vertices (one smooth group per gentle
    run -> smooth in the game); sharper corners start a new group and stay hard."""
    isl = b.new_island(False)
    s = 0.0
    n = len(A)
    rng = range(n) if closed else range(n - 1)
    prev = None; grp = None
    for i in rng:
        a0 = Vector(A[i]); a1 = Vector(A[(i + 1) % n]); b0 = Vector(B_[i]); b1 = Vector(B_[(i + 1) % n])
        e = a1 - a0; L = e.length
        if L < 1e-6:
            continue
        Ue = e / L
        dv = b0 - a0; dv = dv - Ue * dv.dot(Ue)
        Vd = dv.normalized()
        ifr = (Ue, Vd, s - a0.dot(Ue), -a0.dot(Vd))
        cen = (a0 + a1 + b0 + b1) / 4
        fh = face(cen) if callable(face) else face
        f = b.poly([a0, a1, b1, b0], mat, dens, isl=isl, ifr=ifr, face=fh)
        s += L
        if f is not None and smooth:
            nrm = poly_normal(f.pts).normalized()
            if prev is None or nrm.angle(prev) > crease:
                grp = ('rib', len(b.sg), id(f))
            b.sg[id(f)] = grp
            prev = nrm
    return isl


def reveal(b, w, poly, depth, mat='brick', dens=WD, d0=0.0, smooth=True):
    """Reveal (jambs + head, not the sill) of an opening polygon, from depth d0 back by `depth`."""
    pts = poly[1:] + [poly[0]]
    cu = sum(p[0] for p in poly) / len(poly); cz = sum(p[1] for p in poly) / len(poly)
    cen = w.P(cu, cz, d0 - depth / 2)
    A = [w.P(p[0], p[1], d0) for p in pts]; B_ = [w.P(p[0], p[1], d0 - depth) for p in pts]
    return ribbon(b, A, B_, mat, dens, smooth=smooth, face=lambda c: cen - c)


def grid_panes(u0, z0, u1, z1, cols, rows, mw=0.035):
    pw = (u1 - u0 - mw * (cols - 1)) / cols; ph = (z1 - z0 - mw * (rows - 1)) / rows
    return [rect(u0 + i * (pw + mw), z0 + j * (ph + mw), u0 + i * (pw + mw) + pw, z0 + j * (ph + mw) + ph)
            for i in range(cols) for j in range(rows)]


def fan_panes(cx, zs, r, n, mw=0.035, hub=0.14, seg=4):
    """Fanlight panes of a semicircle (centre cx,zs, glass radius r) split into n wedges."""
    out = []
    cz = zs + mw / 2
    for k in range(n):
        ga = (mw / 2) / (r * 0.6)
        a0 = math.pi * k / n + ga; a1 = math.pi * (k + 1) / n - ga
        outer = [(cx + r * math.cos(a0 + (a1 - a0) * i / seg), cz + r * math.sin(a0 + (a1 - a0) * i / seg)) for i in range(seg + 1)]
        inner = [(cx + hub * math.cos(a1 - (a1 - a0) * i / 2), cz + hub * math.sin(a1 - (a1 - a0) * i / 2)) for i in range(3)]
        out.append(outer + inner)
    return out


def glaze(b, w, poly, panes, d, frame='frame', dens=0.8, glass_dens=0.25):
    """Frame (poly minus panes) and glass panes, coplanar at depth d."""
    w.face(poly, frame, holes=panes, dens=dens, d=d, snap=False)
    for p in panes:
        fill(b, w.O + w.N * d, w.U, Z, p, [], 'glass', glass_dens)


def recess(b, w, u0, z0, u1, z1, depth, mat, d0=0.0, dens=0.6, back=None, bevel=0.0):
    """Recessed panel: four returns + back face (the surrounding face needs a matching hole)."""
    bv = bevel
    A = [w.P(u0, z0, d0), w.P(u1, z0, d0), w.P(u1, z1, d0), w.P(u0, z1, d0)]
    B_ = [w.P(u0 + bv, z0 + bv, d0 - depth), w.P(u1 - bv, z0 + bv, d0 - depth), w.P(u1 - bv, z1 - bv, d0 - depth), w.P(u0 + bv, z1 - bv, d0 - depth)]
    cen = w.P((u0 + u1) / 2, (z0 + z1) / 2, d0 - depth / 2)
    ribbon(b, A, B_, mat, dens, smooth=False, closed=True, face=lambda c: cen - c)
    b.poly(B_, back or mat, dens, face=w.N)


def cyl(b, cx, cy, r, z0, z1, n, mat, dens=0.6, r1=None, cap=None, cap_mat=None, smooth=True):
    """n-gon cylinder / cone frustum, lateral faces unwrapped as one strip."""
    r1 = r if r1 is None else r1
    A = [Vector((cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z0)) for i in range(n)]
    B_ = [Vector((cx + r1 * math.cos(2 * math.pi * i / n), cy + r1 * math.sin(2 * math.pi * i / n), z1)) for i in range(n)]
    c = Vector((cx, cy, (z0 + z1) / 2))
    ribbon(b, A + [A[0]], B_ + [B_[0]], mat, dens, smooth=smooth, face=lambda q: Vector((q.x - c.x, q.y - c.y, 0.0)))
    if cap in ('top', 'both') and r1 > 1e-4:
        b.poly(B_, cap_mat or mat, dens, face=Z)
    if cap in ('bottom', 'both'):
        b.poly(A, cap_mat or mat, dens, face=-Z)


def bar(b, p0, p1, s=0.035, mat='iron', dens=0.35, up=None):
    """Thin square bar between two points (4 faces, no caps)."""
    p0 = Vector(p0); p1 = Vector(p1)
    ax = p1 - p0; L = ax.length; ax.normalize()
    ref = Z if abs(ax.z) < 0.9 else X
    ay = ref.cross(ax).normalized(); az = ax.cross(ay)
    b.obox(p0, ax, ay, az, (0, L), (-s / 2, s / 2), (-s / 2, s / 2), mat, dens, skip='-x+x')


# =====================================================================
#  bake materials
# =====================================================================
def m_brick(name, bw=BW, bh=BH, nu=PER_U, nv=PER_V, base=0.76, mortar=0.52, var=0.14, jt=0.2, jx=0.06, bump=0.006,
            color=None, dark=0.10, seed=1.0, rough=0.85):
    """Running-bond masonry with a periodic per-brick hash (tiles every nu bricks / nv courses).
    Neutral by default (block_tint); pass color for stone/terracotta."""
    nb = hk.NB(name)
    q = nb.div(nb.v, bh); row = nb.floor(q); t = nb.sub(q, row)
    off = nb.mul(nb.math('FLOORED_MODULO', row, 2.0), 0.5)
    qx = nb.add(nb.div(nb.u, bw), off); col = nb.floor(qx); x = nb.sub(qx, col)
    colp = nb.math('FLOORED_MODULO', col, float(nu)); rowp = nb.math('FLOORED_MODULO', row, float(nv))
    r = nb.rand(colp, rowp, seed); r2 = nb.rand(colp, rowp, seed + 7.0)
    mh = nb.mapr(t, jt - 0.03, jt + 0.03, 1.0, 0.0)
    mv = nb.mapr(x, jx - 0.015, jx + 0.015, 1.0, 0.0)
    m = nb.mx(mh, mv)
    tone = nb.add(1.0 - var / 2, nb.mul(r, var))
    tone = nb.mul(tone, nb.sub(1.0, nb.mul(nb.mapr(r2, 0.86, 0.90), dark)))
    tone = nb.mul(tone, nb.sub(1.0, nb.mul(nb.mapr(t, 0.75, 1.0), 0.05)))
    f = nb.add(nb.mul(nb.mul(tone, base), nb.sub(1.0, m)), nb.mul(m, mortar))
    c = (1, 1, 1) if color is None else color
    scale = 1.0 if color is None else 1.0 / base
    col_ = nb.col((nb.mul(f, c[0] * scale), nb.mul(f, c[1] * scale), nb.mul(f, c[2] * scale)))
    h = nb.mul(nb.sub(1.0, m), nb.add(bump, nb.mul(r, bump * 0.4)))
    return nb.finish(col_, h, rough=rough)


def m_archbrick(name, r_in, r_out, n=22, base=0.72, mortar=0.52):
    """Radial (rowlock) bricks of an arch ring; detail frame is centred on the arch centre."""
    nb = hk.NB(name)
    ang = nb.math('ARCTAN2', nb.v, nb.u)
    q = nb.mul(nb.div(ang, math.pi), float(n)); k = nb.floor(q); x = nb.sub(q, k)
    rad = nb.sqrt(nb.add(nb.mul(nb.u, nb.u), nb.mul(nb.v, nb.v)))
    rr = nb.div(nb.sub(rad, r_in), (r_out - r_in))
    m = nb.mx(nb.mapr(x, 0.10, 0.16, 1.0, 0.0), nb.mapr(nb.abs(nb.sub(rr, 0.5)), 0.44, 0.5, 0.0, 1.0))
    below = nb.math('LESS_THAN', nb.v, 0.0)
    m = nb.mul(m, nb.sub(1.0, below))
    tone = nb.add(0.93, nb.mul(nb.rand(k, 3.0), 0.14))
    f = nb.add(nb.mul(nb.mul(tone, base), nb.sub(1.0, m)), nb.mul(m, mortar))
    return nb.finish(nb.col((f, f, f)), nb.mul(nb.sub(1.0, m), 0.006), rough=0.85)


def m_stripes(name, c1, c2, bw=0.22, along='v'):
    nb = hk.NB(name)
    a = nb.u if along == 'v' else nb.v
    k = nb.math('FLOORED_MODULO', nb.floor(nb.div(a, bw)), 2.0)
    f = nb.add(0.92, nb.mul(nb.noise(nb.u, nb.v, 6.0, 2.0), 0.16))
    c = nb.cscale(nb.cmix(k, nb.col(c1), nb.col(c2)), f)
    return nb.finish(c, None, rough=0.9)


def m_checker(name, c1, c2, s=0.2):
    nb = hk.NB(name)
    k = nb.math('FLOORED_MODULO', nb.add(nb.floor(nb.div(nb.u, s)), nb.floor(nb.div(nb.v, s))), 2.0)
    gx = nb.mapr(nb.fract(nb.div(nb.u, s)), 0.0, 0.06, 0.6, 1.0); gy = nb.mapr(nb.fract(nb.div(nb.v, s)), 0.0, 0.06, 0.6, 1.0)
    c = nb.cscale(nb.cmix(k, nb.col(c1), nb.col(c2)), nb.mul(gx, gy))
    return nb.finish(c, None, rough=0.5)


def m_ghost(name, w, h, base=0.74):
    """Faded painted wall sign, neutral values: pale field, darker illegible block 'lettering'."""
    nb = hk.NB(name)
    u, v = nb.u, nb.v
    ed = nb.mn(nb.mn(u, nb.sub(w, u)), nb.mn(v, nb.sub(h, v)))
    field = nb.mapr(ed, 0.05, 0.25, 0.0, 1.0, smooth=True)
    border = nb.mul(nb.mapr(ed, 0.25, 0.30), nb.mapr(ed, 0.38, 0.43, 1.0, 0.0))
    # two rows of block glyphs
    def glyphs(v0, gh, gw, seed):
        inrow = nb.mul(nb.math('GREATER_THAN', v, v0), nb.math('LESS_THAN', v, v0 + gh))
        q = nb.div(nb.sub(u, 0.7), gw); k = nb.floor(q); x = nb.sub(q, k)
        inside = nb.mul(nb.math('GREATER_THAN', u, 0.7), nb.math('LESS_THAN', u, w - 0.7))
        r = nb.rand(k, seed)
        # each glyph: a vertical stem plus a random bar -> reads as lettering, spells nothing
        stem = nb.math('LESS_THAN', nb.abs(nb.sub(x, 0.3)), 0.11)
        yy = nb.div(nb.sub(v, v0), gh)
        barh = nb.mul(nb.math('LESS_THAN', nb.abs(nb.sub(yy, nb.add(0.2, nb.mul(r, 0.6)))), 0.10), nb.math('LESS_THAN', x, 0.78))
        barv = nb.mul(nb.math('LESS_THAN', nb.abs(nb.sub(x, 0.7)), 0.09), nb.math('GREATER_THAN', nb.rand(k, seed + 3.0), 0.45))
        g = nb.mx(stem, nb.mx(barh, barv))
        g = nb.mul(g, nb.math('LESS_THAN', x, 0.86))
        skip = nb.math('GREATER_THAN', nb.rand(k, seed + 5.0), 0.12)
        return nb.mul(nb.mul(nb.mul(g, inrow), inside), skip)
    g = nb.mx(glyphs(h * 0.52, h * 0.26, h * 0.26 * 0.72, 2.0), glyphs(h * 0.20, h * 0.18, h * 0.18 * 0.72, 9.0))
    wear = nb.mapr(nb.noise(u, v, 2.2, 4.0, 0.7), 0.30, 0.62, 0.15, 1.0, smooth=True)
    courses = nb.mapr(nb.fract(nb.div(v, BH * 2)), 0.0, 0.25, 0.90, 1.0)
    paint = nb.mul(nb.mul(field, wear), 0.20)
    f = nb.add(base * 0.93, paint)
    f = nb.sub(f, nb.mul(nb.mul(nb.mx(g, border), wear), nb.mul(field, 0.30)))
    f = nb.mul(f, courses)
    return nb.finish(nb.col((f, f, f)), None, rough=0.85)


def m_sign(name, w, h, bg=(0.03, 0.08, 0.06), fg=(0.62, 0.50, 0.22)):
    """Shop fascia / hanging sign: border line and an abstract row of blocks (no lettering)."""
    nb = hk.NB(name)
    u, v = nb.u, nb.v
    ed = nb.mn(nb.mn(u, nb.sub(w, u)), nb.mn(v, nb.sub(h, v)))
    border = nb.mul(nb.mapr(ed, 0.03, 0.04), nb.mapr(ed, 0.055, 0.065, 1.0, 0.0))
    gw = h * 0.42
    q = nb.div(nb.sub(u, w * 0.2), gw); k = nb.floor(q); x = nb.sub(q, k)
    inr = nb.mul(nb.mul(nb.math('GREATER_THAN', u, w * 0.2), nb.math('LESS_THAN', u, w * 0.8)),
                 nb.mul(nb.math('GREATER_THAN', v, h * 0.32), nb.math('LESS_THAN', v, h * 0.68)))
    g = nb.mul(nb.mul(nb.math('LESS_THAN', x, 0.62), inr), nb.math('GREATER_THAN', nb.rand(k, 4.0), 0.15))
    m = nb.mx(border, g)
    c = nb.cmix(m, nb.col(bg), nb.col(fg))
    return nb.finish(c, nb.mul(m, 0.004), rough=0.5)


def m_tank(name, color=(0.20, 0.13, 0.08)):
    nb = hk.NB(name)
    q = nb.div(nb.u, 0.13); k = nb.floor(q); x = nb.sub(q, k)
    gap = nb.mapr(x, 0.0, 0.10, 0.55, 1.0)
    hoop = nb.mapr(nb.abs(nb.sub(nb.fract(nb.div(nb.v, 0.62)), 0.5)), 0.0, 0.05, 0.25, 1.0)
    f = nb.mul(nb.mul(gap, hoop), nb.add(0.85, nb.mul(nb.rand(k, 2.0), 0.3)))
    f = nb.mul(f, nb.add(0.85, nb.mul(nb.noise(nb.u, nb.mul(nb.v, 0.3), 3.0, 3.0), 0.3)))
    return nb.finish(nb.cscale(nb.col(color), f), nb.mul(gap, 0.01), rough=0.85)


def make_mats(keys, ppm, P):
    out = {}
    P = dict(P)
    for k in keys:
        n = 'bk_' + k
        if k == 'brick':
            m = m_brick(n, var=P.get('brick_var', 0.14))
        elif k == 'brick_in':       # parapet inner faces / chimneys: real colour, body
            m = m_brick(n, color=P.get('brick_in', (0.30, 0.13, 0.10)), mortar=0.40, var=0.2)
        elif k == 'archbrick':
            m = m_archbrick(n, *P.get('arch_r', (0.62, 0.90)))
        elif k == 'ghost':
            m = m_ghost(n, *P.get('ghost', (6.0, 3.3)))
        elif k == 'ghost2':
            m = m_ghost(n, *P.get('ghost2', (6.0, 3.3)))
        elif k == 'rustic':
            m = m_brick(n, bw=0.75, bh=0.375, nu=4, nv=10, color=P.get('rustic', (0.52, 0.49, 0.43)), base=0.76, mortar=0.30,
                        var=0.10, jt=0.12, jx=0.04, bump=0.03, dark=0.0)
        elif k == 'stone':
            m = hk.mat_paint(n, ppm, color=P.get('stone', (0.62, 0.58, 0.50)), var=0.10)
        elif k == 'granite':
            m = hk.mat_paint(n, ppm, color=P.get('granite', (0.07, 0.07, 0.075)), var=0.35)
        elif k == 'terra':
            m = hk.mat_paint(n, ppm, color=P.get('terra', (0.70, 0.62, 0.46)), var=0.08)
        elif k == 'iron':
            m = hk.mat_paint(n, ppm, color=P.get('iron', (0.035, 0.06, 0.05)), var=0.12)
        elif k == 'frame':
            m = hk.mat_paint(n, ppm, color=P.get('frame', (0.05, 0.07, 0.06)), var=0.10)
        elif k == 'metal':
            m = hk.mat_paint(n, ppm, color=P.get('metal', (0.20, 0.22, 0.22)), var=0.12)
        elif k == 'cornice':
            m = hk.mat_paint(n, ppm, color=P.get('cornice', (0.10, 0.17, 0.14)), var=0.14)
        elif k == 'pipe':
            m = hk.mat_paint(n, ppm, color=(0.16, 0.18, 0.17), var=0.15)
        elif k == 'dark':
            m = hk.mat_paint(n, ppm, color=(0.012, 0.012, 0.014), var=0.0)
        elif k == 'conc':
            m = hk.mat_paint(n, ppm, color=(0.42, 0.41, 0.39), var=0.14)
        elif k == 'walk':
            m = hk.mat_boards(n, ppm, bw=1.5, along='v', color=(0.44, 0.43, 0.41), var=0.06, gap=0.35, gapw=0.02, grain=0.10, bump=0.003, rough=0.9)
        elif k == 'roof':
            m = hk.mat_boards(n, ppm, bw=0.95, along='u', color=P.get('roofmem', (0.085, 0.085, 0.09)), var=0.25, gap=0.35, gapw=0.05, grain=0.30, bump=0.004, rough=0.95)
        elif k == 'awning':
            m = m_stripes(n, P.get('awn1', (0.07, 0.20, 0.13)), P.get('awn2', (0.70, 0.66, 0.54)))
        elif k == 'tile':
            m = m_checker(n, (0.50, 0.47, 0.40), (0.10, 0.10, 0.10), 0.2)
        elif k == 'sign':
            m = m_sign(n, *P.get('sign', (6.0, 0.5)))
        elif k == 'sign2':
            m = m_sign(n, *P.get('sign2', (0.9, 0.6)), bg=(0.10, 0.03, 0.03))
        elif k == 'louvre':
            m = hk.mat_boards(n, ppm, bw=0.07, along='u', color=(0.36, 0.38, 0.38), var=0.03, gap=0.7, gapw=0.4, grain=0.0, bump=0.008)
        elif k == 'grate':
            m = hk.mat_boards(n, ppm, bw=0.06, along='v', color=(0.05, 0.05, 0.055), var=0.1, gap=0.8, gapw=0.35, grain=0.0, bump=0.004)
        elif k == 'tank':
            m = m_tank(n)
        elif k == 'door':
            m = hk.mat_door(n, ppm, color=P.get('door', (0.10, 0.05, 0.03)), panels=P.get('door_panels', ()), wood=True,
                            w=P.get('door_w', 0.9), h=P.get('door_h', 2.2), frames=P.get('door_frames', ()))
        elif k == 'door2':          # solid panelled street door
            dw = P.get('door2_w', 0.92); dh = P.get('door2_h', 2.2)
            m = hk.mat_door(n, ppm, color=P.get('door2', (0.05, 0.10, 0.08)), wood=False, w=dw, h=dh,
                            panels=((0.10, 0.14, dw / 2 - 0.04, 0.95), (dw / 2 + 0.04, 0.14, dw - 0.10, 0.95),
                                    (0.10, 1.08, dw / 2 - 0.04, dh - 0.14), (dw / 2 + 0.04, 1.08, dw - 0.10, dh - 0.14)))
        elif k == 'sdoor':          # steel service door
            m = hk.mat_door(n, ppm, color=(0.16, 0.18, 0.19), panels=((0.08, 0.1, 0.92, 1.0), (0.08, 1.1, 0.92, 2.05)), wood=False, w=1.0, h=2.15)
        elif k == 'lamp':
            m = hk.mat_paint(n, ppm, color=(0.80, 0.72, 0.45), var=0.05)
        elif k == 'brass':
            m = hk.mat_paint(n, ppm, color=(0.55, 0.42, 0.16), var=0.10)
        elif k == 'glass':
            m = hk.mat_glassbake(n, ppm)
        else:
            raise KeyError(k)
        out[k] = m
    return out


# =====================================================================
#  GLB writer (quantised, no normals) -- see module docstring
# =====================================================================
def write_glb(path, node, b, col_path, nrm_path, bounds_x=(-12.0, 12.0), bounds_z=(-10.0, 10.0)):
    order = ['block_tint', 'block_body', 'block_glass']
    conv = lambda p: (p.x, p.z, -p.y)
    P = [conv(p) for f in b.F for p in f.pts]
    mn = [min(p[i] for p in P) for i in range(3)]; mx = [max(p[i] for p in P) for i in range(3)]
    size = [mx[i] - mn[i] for i in range(3)]
    prims = {k: dict(vmap={}, pos=[], uv=[], idx=[]) for k in order}
    for f, uvs in zip(b.F, b.auv):
        k = 'block_tint' if f.mat in TINT else ('block_glass' if f.mat == 'glass' else 'block_body')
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
    binb = bytearray(); views = []; acc = []
    def view(data, **kw):
        while len(binb) % 4:
            binb.append(0)
        views.append(dict(buffer=0, byteOffset=len(binb), byteLength=len(data), **kw)); binb.extend(data)
        return len(views) - 1
    primitives = []; mats = []; stats = {}
    for k in order:
        pr = prims[k]
        if not pr['idx']:
            continue
        nv = len(pr['pos'])
        assert nv < 65536, 'too many vertices in ' + k
        pa = np.zeros((nv, 4), np.uint16); pa[:, :3] = np.array(pr['pos'], np.uint16)
        ua = np.array(pr['uv'], np.uint16); ia = np.array(pr['idx'], np.uint16)
        vp = view(pa.tobytes(), byteStride=8, target=34962)
        vu = view(ua.tobytes(), byteStride=4, target=34962)
        vi = view(ia.tobytes(), target=34963)
        a0 = len(acc)
        acc.append(dict(bufferView=vp, componentType=5123, normalized=True, type='VEC3', count=nv,
                        min=[int(pa[:, i].min()) for i in range(3)], max=[int(pa[:, i].max()) for i in range(3)]))
        acc.append(dict(bufferView=vu, componentType=5123, normalized=True, type='VEC2', count=nv))
        acc.append(dict(bufferView=vi, componentType=5123, type='SCALAR', count=len(ia)))
        primitives.append(dict(attributes=dict(POSITION=a0, TEXCOORD_0=a0 + 1), indices=a0 + 2, material=len(mats), mode=4))
        if k == 'block_glass':
            mats.append(dict(name=k, doubleSided=False, pbrMetallicRoughness=dict(baseColorFactor=[0.03, 0.04, 0.05, 1], metallicFactor=0, roughnessFactor=0.08)))
        else:
            mats.append(dict(name=k, doubleSided=False, normalTexture=dict(index=1),
                             pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=0.85)))
        stats[k] = (len(ia) // 3, nv)
    images = []
    for nm, p in (('basecolor', col_path), ('normal', nrm_path)):
        with open(p, 'rb') as fh:
            images.append(dict(name=node + '_' + nm, mimeType='image/jpeg', bufferView=view(fh.read())))
    while len(binb) % 4:
        binb.append(0)
    js = dict(asset=dict(version='2.0', generator='emerald-city blocks.py'),
              extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'],
              scene=0, scenes=[dict(name='Scene', nodes=[0])],
              nodes=[dict(name=node, mesh=0, translation=[float(v) for v in mn], scale=[float(v) for v in size])],
              meshes=[dict(name=node, primitives=primitives)], materials=mats,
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
    return stats, mn, mx


# =====================================================================
#  shared architectural pieces
# =====================================================================
def xf(ws, us, wd, ud, dz=0.0, mirror=False):
    """Transform taking ws.P(us+a, z, d) to wd.P(ud+a, z+dz, d)  (or wd.P(ud-a, ...) if mirror)."""
    s = -1.0 if mirror else 1.0
    M = Matrix([[s * wd.U[i] * ws.U[j] + wd.N[i] * ws.N[j] + Z[i] * Z[j] for j in range(3)] for i in range(3)])
    t = wd.P(ud, dz, 0.0) - M @ ws.P(us, 0.0, 0.0)
    return M, t


class Mod:
    """A baked source module: faces [i0:i1] spanning u in [us, us+width] on wall ws."""

    def __init__(self, b, ws, us, width=3.0):
        self.b = b; self.ws = ws; self.us = us; self.width = width; self.i0 = b.mark(); self.i1 = None

    def end(self):
        self.i1 = self.b.mark(); return self

    def put(self, wd, ud, dz=0.0, mirror=False, clip=None):
        """Instance with its left edge at u=ud on wall wd (dz = vertical shift)."""
        b = self.b
        M, t = xf(self.ws, self.us, wd, ud + (self.width if mirror else 0.0), dz, mirror)
        j0 = b.mark()
        b.inst(self.i0, self.i1, t, M)
        if clip:
            b.clip(j0, wd.P(clip[0], 0, 0), wd.U)
            b.clip(j0, wd.P(clip[1], 0, 0), -wd.U)


def window(b, w, holes, uc, zs, ww, wh, kind='rect', depth=0.20, panes=(2, 2), seg=10, rise=0.16, sill=0.09, sill_w=0.12,
           lintel=None, frame='frame', rail=True, fan=3, fw=0.06, reveal_mat='brick', sill_mat='stone', sill_skip='+y',
           lintel_h=0.22, lintel_d=0.03, d0=0.0):
    """Window: hole polygon (appended to holes), reveal ribbon, stone sill, optional flat lintel,
    frame + glass recessed by depth.  Returns the opening polygon."""
    u0 = uc - ww / 2; u1 = uc + ww / 2
    op = arch(u0, zs, ww, wh, kind, seg=seg, rise=rise)
    holes.append(op)
    reveal(b, w, op, depth, reveal_mat, d0=d0)
    if sill:
        w.lbox(u0 - sill_w, u1 + sill_w, zs - 0.12, zs + 0.012, d0 - depth, d0 + sill, sill_mat, 0.6, skip=sill_skip)
    if lintel:
        w.lbox(u0 - 0.15, u1 + 0.15, zs + wh, zs + wh + lintel_h, d0, d0 + lintel_d, lintel, 0.6, skip='+y')
    d = d0 - depth
    if kind == 'round':
        r = ww / 2; zc = zs + wh - r
        pan = fan_panes(uc, zc, r - fw, fan)
        top = zc - 0.02
    else:
        pan = []; top = zs + wh - fw - (rise if kind == 'seg' else 0.0)
    cols, rows = panes
    if rail and rows >= 2:
        zm = zs + fw + (top - zs - fw) / 2
        pan += grid_panes(u0 + fw, zs + fw, u1 - fw, zm - 0.025, cols, rows // 2)
        pan += grid_panes(u0 + fw, zm + 0.025, u1 - fw, top, cols, rows // 2)
    else:
        pan += grid_panes(u0 + fw, zs + fw, u1 - fw, top, cols, rows)
    glaze(b, w, op, pan, d, frame)
    return op


def plinth(b, xl, xr, yf, yb, hx=12.0, hy=10.0, h=0.15):
    """Kerb-height plinth filling the exact footprint: kerb faces, a modular front apron (3 m paving
    module, instanced) and low-res margins around the body (xl..xr, yf..yb)."""
    b.strip_begin()
    b.poly([(-hx, -hy, 0), (hx, -hy, 0), (hx, -hy, h), (-hx, -hy, h)], 'conc', 0.25, face=-Y)
    b.poly([(hx, hy, 0), (-hx, hy, 0), (-hx, hy, h), (hx, hy, h)], 'conc', 0.25, face=Y)
    b.poly([(hx, -hy, 0), (hx, hy, 0), (hx, hy, h), (hx, -hy, h)], 'conc', 0.25, face=X)
    b.poly([(-hx, hy, 0), (-hx, -hy, 0), (-hx, -hy, h), (-hx, hy, h)], 'conc', 0.25, face=-X)
    b.strip_end()
    i0 = b.mark()
    b.poly([(-hx, -hy, h), (-hx + 3.0, -hy, h), (-hx + 3.0, yf + 0.3, h), (-hx, yf + 0.3, h)], 'walk', 0.6, face=Z)
    i1 = b.mark()
    for k in range(1, 8):
        b.inst(i0, i1, (3.0 * k, 0, 0))
    b.strip_begin()
    b.poly([(-hx, yf + 0.3, h), (xl + 0.3, yf + 0.3, h), (xl + 0.3, hy, h), (-hx, hy, h)], 'walk', 0.2, face=Z)
    b.poly([(xr - 0.3, yf + 0.3, h), (hx, yf + 0.3, h), (hx, hy, h), (xr - 0.3, hy, h)], 'walk', 0.2, face=Z)
    b.poly([(xl + 0.3, yb - 0.3, h), (xr - 0.3, yb - 0.3, h), (xr - 0.3, hy, h), (xl + 0.3, hy, h)], 'walk', 0.2, face=Z)
    b.strip_end()


def downpipe(b, w, u, z0, z1, d=0.10, r=0.055):
    c = w.P(u, 0, d)
    cyl(b, c.x, c.y, r, z0, z1, 6, 'pipe', 0.4)
    w.lbox(u - 0.14, u + 0.14, z1, z1 + 0.28, 0.0, 0.22, 'pipe', 0.4, skip='+y')          # hopper head
    for z in (z0 + 0.6, (z0 + z1) / 2, z1 - 0.5):
        w.lbox(u - 0.09, u + 0.09, z, z + 0.05, 0.0, d + r + 0.012, 'pipe', 0.4, skip='+y')
    sh = w.P(u, z0, d); o = w.N
    bar(b, sh, sh + o * 0.22 - Z * 0.12, s=0.11, mat='pipe')


def hatch(b, x, y, z):
    b.box(x - 0.55, x + 0.55, y - 0.55, y + 0.55, z, z + 0.32, 'metal', 0.4, skip='-z+z')
    P = [[[Vector((x + sx * 0.6, y + sy * 0.6, z + (0.32 if k == 0 else (0.38 if sy < 0 else 0.48)))) for k in (0, 1)] for sy in (-1, 1)] for sx in (-1, 1)]
    b.hexa(P, 'metal', 0.4)


def vent(b, x, y, z, r=0.11, h=0.7, cap=True):
    cyl(b, x, y, r, z, z + h, 8, 'metal', 0.35)
    if cap:
        cyl(b, x, y, r * 1.9, z + h + 0.06, z + h + 0.20, 8, 'metal', 0.35, r1=r * 0.3, cap='bottom')


def turbine(b, x, y, z):
    cyl(b, x, y, 0.16, z, z + 0.45, 8, 'metal', 0.35)
    cyl(b, x, y, 0.20, z + 0.45, z + 0.60, 8, 'metal', 0.35, r1=0.30)
    cyl(b, x, y, 0.30, z + 0.60, z + 0.78, 8, 'louvre', 0.6)
    cyl(b, x, y, 0.30, z + 0.78, z + 0.92, 8, 'metal', 0.35, r1=0.06, cap='top')


def ac_unit(b, x, y, z, sx=1.3, sy=0.9, h=0.85):
    for dx in (-sx * 0.3, sx * 0.3):
        b.box(x + dx - 0.06, x + dx + 0.06, y - sy / 2 - 0.1, y + sy / 2 + 0.1, z, z + 0.10, 'conc', 0.3, skip='-z')
    b.box(x - sx / 2, x + sx / 2, y - sy / 2, y + sy / 2, z + 0.10, z + 0.10 + h, 'metal', 0.5, skip='-z',
          mats={'-y': 'louvre', '+y': 'louvre'})
    cyl(b, x, y, 0.30, z + 0.10 + h, z + 0.16 + h, 10, 'dark', 0.4, cap='top')


def skylight(b, x0, x1, y0, y1, z, rise=0.45):
    b.box(x0, x1, y0, y1, z, z + 0.25, 'metal', 0.4, skip='-z+z')
    xm = (x0 + x1) / 2; zt = z + 0.25
    n = max(2, int(round((y1 - y0) / 0.7)))
    for sx, xa in ((-1, x0), (1, x1)):
        for i in range(n):
            ya = y0 + (y1 - y0) * i / n + 0.03; yb = y0 + (y1 - y0) * (i + 1) / n - 0.03
            b.poly([(xa + sx * -0.04, ya, zt + 0.02), (xa + sx * -0.04, yb, zt + 0.02), (xm - sx * 0.03, yb, zt + rise), (xm - sx * 0.03, ya, zt + rise)], 'glass', 0.25, face=(sx, 0, 1))
        b.poly([(xa, y0, zt), (xa, y1, zt), (xm, y1, zt + rise - 0.01), (xm, y0, zt + rise - 0.01)], 'metal', 0.4, face=(sx, 0, 1))
    for yy, fy in ((y0, -1), (y1, 1)):
        b.poly([(x0, yy, zt), (x1, yy, zt), (xm, yy, zt + rise)], 'metal', 0.4, face=(0, fy, 0))


def chimney(b, x0, x1, y0, y1, z0, z1):
    b.box(x0, x1, y0, y1, z0, z1, 'brick', 0.5, skip='-z+z')
    b.box(x0 - 0.05, x1 + 0.05, y0 - 0.05, y1 + 0.05, z1, z1 + 0.10, 'stone', 0.4)
    for i in range(2):
        cx = x0 + (x1 - x0) * (0.3 + 0.4 * i)
        cyl(b, cx, (y0 + y1) / 2, 0.10, z1 + 0.10, z1 + 0.42, 6, 'terra', 0.4, r1=0.08, cap='top', cap_mat='dark')


def roof_and_parapet(b, walls, x0, x1, y0, y1, zr, zp, th=0.30, cope=0.14, cope_mat='stone'):
    """Roof deck inside the parapet, parapet inner faces and coping along the four wall frames."""
    b.poly([(x0 + th, y0 + th, zr), (x1 - th, y0 + th, zr), (x1 - th, y1 - th, zr), (x0 + th, y1 - th, zr)], 'roof', 0.13, face=Z)
    b.strip_begin()
    for w in walls:
        b.poly([w.P(th, zr, -th), w.P(w.L - th, zr, -th), w.P(w.L - th, zp - cope, -th), w.P(th, zp - cope, -th)], 'brick', 0.2, face=-w.N)
    b.strip_end()


def coping(b, w, u0, u1, zp, th=0.30, cope=0.14, mat='stone', over=0.05):
    w.lbox(u0, u1, zp - cope, zp, -th - over, over, mat, 0.45, skip='-x+x')


def service_door(b, w, uc, z0, dw=1.0, dh=2.15, depth=0.18):
    """Steel service door in a brick wall: reveal, frame, slab with handle, concrete step, lamp.
    Returns the notch (u0, u1, ztop) the caller must cut into the wall outline (pi_shape)."""
    u0 = uc - dw / 2 - 0.06; u1 = uc + dw / 2 + 0.06; zt = z0 + dh + 0.06
    op = rect(u0, z0, u1, zt)
    reveal(b, w, op, depth, 'brick')
    d = -depth
    w.face(pi_shape(u0, z0, u1, zt, uc - dw / 2, uc + dw / 2, z0 + dh), 'frame', dens=0.6, d=d, snap=False)
    O = w.P(uc - dw / 2, z0, d - 0.03)
    b.poly([w.P(uc - dw / 2, z0, d - 0.03), w.P(uc + dw / 2, z0, d - 0.03), w.P(uc + dw / 2, z0 + dh, d - 0.03), w.P(uc - dw / 2, z0 + dh, d - 0.03)],
           'sdoor', 1.0, face=w.N, dfr=(w.U, Z, -O.dot(w.U), -O.dot(Z)))
    w.lbox(uc + dw / 2 - 0.16, uc + dw / 2 - 0.12, z0 + 0.95, z0 + 1.15, d - 0.03, d + 0.03, 'metal', 0.4, skip='+y')
    w.lbox(uc - dw / 2 - 0.3, uc + dw / 2 + 0.3, z0 - 0.15, z0 + 0.02, -depth, 0.30, 'conc', 0.4, skip='+y-z')
    w.lbox(uc - 0.10, uc + 0.10, z0 + dh + 0.30, z0 + dh + 0.42, 0.0, 0.16, 'metal', 0.4, skip='+y')
    w.lbox(uc - 0.07, uc + 0.07, z0 + dh + 0.22, z0 + dh + 0.30, 0.03, 0.13, 'lamp', 0.4, skip='+y+z')
    return (u0, u1, zt)


def ghost_sign(b, w, u0, z0, sw, sh, mat='ghost'):
    O = w.P(u0, z0, 0.0)
    b.poly([w.P(u0, z0, 0.025), w.P(u0 + sw, z0, 0.025), w.P(u0 + sw, z0 + sh, 0.025), w.P(u0, z0 + sh, 0.025)], mat, 0.7,
           face=w.N, dfr=(w.U, Z, -O.dot(w.U), -O.dot(Z)))


def tie_plate(b, w, u, z):
    """Star/plate anchor of a wall tie rod."""
    w.lbox(u - 0.09, u + 0.09, z - 0.09, z + 0.09, 0.0, 0.025, 'iron', 0.4, skip='+y')


def awning(b, w, u0, u1, z_top, z_front, proj, drop=0.24, scallops=None, d0=0.04):
    """Fabric awning: sloped canopy, scalloped valance, side cheeks (all double sided), iron arms."""
    n = scallops or max(4, int(round((u1 - u0) / 0.5)))
    e = 0.005
    top = [w.P(u0, z_front, proj), w.P(u1, z_front, proj), w.P(u1, z_top, d0), w.P(u0, z_top, d0)]
    f = b.poly(top, 'awning', 0.7, face=Z)
    b.poly([p - Z * e for p in top], 'awning', 0.7, isl=f.isl, face=-Z, ifr=f.ifr, dfr=f.dfr)
    pts = [(u1, z_front), (u0, z_front)]
    sw = (u1 - u0) / n
    for i in range(n):
        a = u0 + i * sw
        pts += [(a, z_front - drop * 0.55), (a + sw * 0.25, z_front - drop * 0.92), (a + sw * 0.5, z_front - drop), (a + sw * 0.75, z_front - drop * 0.92)]
    pts.append((u1, z_front - drop * 0.55))
    fr = hk.auto_frame(w.N)
    isl = fill(b, w.O + w.N * proj, w.U, Z, pts, [], 'awning', 0.7, ifr=fr, dfr=fr)
    fill(b, w.O + w.N * (proj - e), w.U, Z, pts, [], 'awning', 0.7, flip=True, isl=isl, ifr=fr, dfr=fr)
    for uu, fu in ((u0, -1), (u1, 1)):
        tri = [w.P(uu, z_top, d0), w.P(uu, z_front, proj), w.P(uu, z_front - drop * 0.55, proj), w.P(uu, z_front - drop * 0.55, d0 + 0.02)]
        f = b.poly(tri, 'awning', 0.7, face=w.U * fu)
        b.poly([q - w.U * (fu * e) for q in tri], 'awning', 0.7, isl=f.isl, face=w.U * -fu, ifr=f.ifr, dfr=f.dfr)
        bar(b, w.P(uu - fu * 0.03, z_front - drop * 0.5, d0), w.P(uu - fu * 0.03, z_front - 0.03, proj - 0.03), s=0.03)
    bar(b, w.P(u0, z_front - 0.03, proj - 0.03), w.P(u1, z_front - 0.03, proj - 0.03), s=0.03)


def door_leaf(b, w, u0, z0, dw, dh, d, mat='door', lite=None, handle='right', pull=True):
    """Door slab at depth d with optional glass lite (slab-local rect) and a handle."""
    O = w.P(u0, z0, d)
    dfr = (w.U, Z, -O.dot(w.U), -O.dot(Z))
    holes = [rect(u0 + lite[0], z0 + lite[1], u0 + lite[2], z0 + lite[3])] if lite else []
    fill(b, w.O + w.N * d, w.U, Z, rect(u0, z0, u0 + dw, z0 + dh), holes, mat, 1.0, dfr=dfr)
    if lite:
        b.poly([w.P(u0 + lite[0], z0 + lite[1], d), w.P(u0 + lite[2], z0 + lite[1], d), w.P(u0 + lite[2], z0 + lite[3], d), w.P(u0 + lite[0], z0 + lite[3], d)],
               'glass', 0.25, face=w.N)
    hu = u0 + dw - 0.09 if handle == 'right' else u0 + 0.09
    if pull:
        w.lbox(hu - 0.015, hu + 0.015, z0 + 0.92, z0 + 1.32, d + 0.045, d + 0.075, 'brass', 0.4)
        for zz in (z0 + 0.96, z0 + 1.26):
            w.lbox(hu - 0.012, hu + 0.012, zz, zz + 0.024, d, d + 0.05, 'brass', 0.4, skip='+y-y')
    else:
        w.lbox(hu - 0.03, hu + 0.03, z0 + 0.98, z0 + 1.10, d, d + 0.05, 'brass', 0.4, skip='+y')


def iron_column(b, w, uc, z0, z1, hw=0.12, d_back=-0.20, d_front=0.04, mat='iron'):
    """Cast-iron storefront column: plinth block, shaft, necking, flared capital."""
    w.lbox(uc - hw - 0.04, uc + hw + 0.04, z0, z0 + 0.42, d_back, d_front + 0.04, mat, 0.7, skip='+y-z')
    w.lbox(uc - hw, uc + hw, z0 + 0.42, z1 - 0.30, d_back, d_front, mat, 0.7, skip='+y-z+z')
    w.lbox(uc - hw - 0.02, uc + hw + 0.02, z1 - 0.36, z1 - 0.30, d_back, d_front + 0.02, mat, 0.7, skip='+y')
    P = [[[w.P(uc + sx * (hw + (0.0 if k == 0 else 0.06)), (z1 - 0.30, z1)[k], (d_back if sd < 0 else d_front + (0.0 if k == 0 else 0.06)))
           for k in (0, 1)] for sd in (1, -1)] for sx in (-1, 1)]
    b.hexa(P, mat, 0.7, skip='+y-z')


# =====================================================================
#  BLOCK A  -  3 storeys, brick, round-arched windows, corbelled cornice, cast-iron shopfront
# =====================================================================
def side_modules(b, wr, zs, fh, z0, us=3.375, win=None):
    """Sources built on the right side wall: blank upper bay, blank shop-level bay, window bay."""
    S = {}
    m = Mod(b, wr, us)                                   # blank upper (floor 0)
    wr.brick(us, rect(us, zs, us + 3, zs + fh))
    wr.lbox(us, us + 3, zs, zs + 0.12, 0.0, 0.04, 'stone', 0.6, skip='+y-x+x')
    S['up'] = m.end()
    m = Mod(b, wr, us)                                   # blank shop level
    wr.brick(us, rect(us, z0, us + 3, zs))
    wr.lbox(us, us + 3, z0, z0 + 0.45, 0.0, 0.04, 'stone', 0.6, skip='+y-x+x-z')
    S['shop'] = m.end()
    uw = us + 3.0
    m = Mod(b, wr, uw)                                   # upper bay with a window
    holes = []
    (win or (lambda b, w, holes, uc, zf: window(b, w, holes, uc, zf + 0.95, 1.05, 1.85, 'rect', lintel='stone')))(b, wr, holes, uw + 1.5, zs)
    wr.brick(uw, rect(uw, zs, uw + 3, zs + fh), holes)
    wr.lbox(uw, uw + 3, zs, zs + 0.12, 0.0, 0.04, 'stone', 0.6, skip='+y-x+x')
    S['win'] = m.end()
    return S


def fill_wall(b, w, S, u0, nb, zs, fh, nf, z0, wins=(), skip=(), shop_skip=(), src_at=None, shop_clip=None):
    """Tile a wall with the side modules: nb bays from u0, nf upper floors; end strips are clipped
    copies of the blank module.  wins = {(bay, floor)} with windows; skip/shop_skip = cells left
    for unique geometry.  src_at = {'up': (bay, floor), 'shop': bay, 'win': (bay, floor)} cells
    that hold the baked sources on this wall."""
    src_at = src_at or {}
    for f in range(nf):
        dz = f * fh
        for k in range(-1, nb + 1):
            u = u0 + 3.0 * k
            edge = k < 0 or k >= nb
            if edge and (u + 3.0 <= 1e-6 or u >= w.L - 1e-6):
                continue
            if (k, f) in skip:
                continue
            if not edge and (k, f) in wins:
                if src_at.get('win') != (k, f):
                    S['win'].put(w, u, dz)
            else:
                if src_at.get('up') != (k, f):
                    S['up'].put(w, u, dz, mirror=False, clip=(0.0, w.L) if edge else None)
    for k in range(-1, nb + 1):
        u = u0 + 3.0 * k
        edge = k < 0 or k >= nb
        if edge and (u + 3.0 <= 1e-6 or u >= w.L - 1e-6):
            continue
        if k in shop_skip or src_at.get('shop') == k:
            continue
        S['shop'].put(w, u, 0.0, clip=(shop_clip[0], min(shop_clip[1], w.L)) if shop_clip else ((0.0, w.L) if edge else None))


def block_a():
    b = BB()
    XW, YF, YB = 11.75, -9.0, 9.60
    Z0, ZS, FH, NF = 0.15, 3.9, 3.3, 2
    ZR = ZS + NF * FH; ZP = ZR + 1.0
    wf = W(b, (-XW, YF), (XW, YF)); wr = W(b, (XW, YF), (XW, YB)); wb = W(b, (XW, YB), (-XW, YB)); wl = W(b, (-XW, YB), (-XW, YF))
    UF, US = 1.25, 0.30
    plinth(b, -XW, XW, YF, YB)

    # ---- side / back walls from three modules ---------------------------------------
    S = side_modules(b, wr, ZS, FH, Z0, us=US + 3.0)
    # parapet + cornice bands module for sides and back
    us = US + 3.0
    m = Mod(b, wr, us)
    wr.lbox(us, us + 3, ZR + 0.35, ZR + 0.50, 0.0, 0.07, 'brick', WD, skip='+y-x+x')
    wr.lbox(us, us + 3, ZR + 0.50, ZR + 0.61, 0.0, 0.13, 'stone', 0.6, skip='+y-x+x')
    wr.brick(us, rect(us, ZR, us + 3, ZP - 0.14))
    coping(b, wr, us, us + 3, ZP)
    S['par'] = m.end()
    fill_wall(b, wr, S, US, 6, ZS, FH, NF, Z0, wins={(0, 0), (2, 0), (3, 0), (5, 0), (0, 1), (2, 1), (3, 1), (5, 1)},
              src_at={'up': (1, 0), 'shop': 1, 'win': (2, 0)})
    fill_wall(b, wl, S, US, 6, ZS, FH, NF, Z0, wins={(1, 0), (4, 0), (1, 1), (4, 1)})
    for w, n0, u0 in ((wr, 6, US), (wl, 6, US), (wb, 7, UF)):
        for k in range(-1, n0 + 1):
            u = u0 + 3.0 * k
            if (w is wr and k == 1) or u + 3.0 <= 1e-6 or u >= w.L - 1e-6:
                continue
            S['par'].put(w, u, clip=(0.0, w.L) if (k < 0 or k >= n0) else None)
    # back wall: windows, service door bay, two high shop-level windows
    fill_wall(b, wb, S, UF, 7, ZS, FH, NF, Z0, wins={(0, 0), (2, 0), (4, 0), (6, 0), (0, 1), (2, 1), (4, 1), (6, 1)}, shop_skip={1, 3, 5})
    u5 = UF + 15.0
    n0, n1, nz = service_door(b, wb, u5 + 1.3, Z0)
    wb.brick(u5, pi_shape(u5, Z0, u5 + 3, ZS, n0, n1, nz), dens=0.8)
    wb.lbox(u5, u5 + 0.7, Z0, Z0 + 0.45, 0.0, 0.04, 'stone', 0.6, skip='+y-x-z')
    wb.lbox(u5 + 1.9, u5 + 3, Z0, Z0 + 0.45, 0.0, 0.04, 'stone', 0.6, skip='+y+x-z')
    u1 = UF + 3.0
    m = Mod(b, wb, u1)
    holes = []
    window(b, wb, holes, u1 + 1.5, Z0 + 2.15, 1.3, 0.85, 'rect', panes=(3, 1), rail=False, lintel='stone')
    wb.brick(u1, rect(u1, Z0, u1 + 3, ZS), holes, dens=0.8)
    wb.lbox(u1, u1 + 3, Z0, Z0 + 0.45, 0.0, 0.04, 'stone', 0.6, skip='+y-x+x-z')
    for i in range(5):
        uu = u1 + 1.5 - 0.5 + i * 0.25
        bar(b, wb.P(uu, Z0 + 2.12, -0.06), wb.P(uu, Z0 + 3.02, -0.06), s=0.025)
    hs = m.end()
    hs.put(wb, UF + 9.0)
    downpipe(b, wb, UF + 6.0, 0.45, ZR - 0.25)
    downpipe(b, wb, UF + 18.0, 0.45, ZR - 0.25)
    ghost_sign(b, wl, US + 6.2, ZS + FH + 0.35, 5.6, 2.5)
    for w in (wr, wl):
        for k in (1, 3, 5):
            for f in range(NF):
                tie_plate(b, w, US + 3.0 * k, ZS + f * FH + 0.45)

    # ---- front: upper bay module --------------------------------------------------
    uf = UF + 9.0
    zf = ZS
    m = Mod(b, wf, uf)
    holes = []
    uc = uf + 1.5; ww = 1.25; wh = 2.0; zsl = zf + 0.85; r = ww / 2; zc = zsl + wh - r
    op = window(b, wf, holes, uc, zsl, ww, wh, 'round', panes=(2, 2), fan=3, sill=0.10, sill_w=0.14)
    pr = (uc - 0.72, zf + 0.14, uc + 0.72, zf + 0.60)
    holes.append(rect(*pr))
    wf.brick(uf, rect(uf, zf, uf + 3, zf + FH), holes)
    recess(b, wf, *pr, 0.05, 'brick', dens=WD)
    wf.lbox(uf, uf + 3, zf + 0.73, zf + 0.85, 0.0, 0.05, 'stone', 0.6, skip='+y-x+x')          # sill course
    wf.lbox(uf, uf + 3, zf, zf + 0.10, 0.0, 0.035, 'stone', 0.6, skip='+y-x+x')
    ro = r + 0.27
    ring = [(uc + ro * math.cos(math.pi * i / 10), zc + ro * math.sin(math.pi * i / 10)) for i in range(11)] + \
           [(uc + r * math.cos(math.pi * (10 - i) / 10), zc + r * math.sin(math.pi * (10 - i) / 10)) for i in range(11)]
    wf.face(ring, 'archbrick', d=0.03, snap=False, dfr=(wf.U, Z, -wf.O.dot(wf.U) - uc, -zc))
    A = [wf.P(uc + ro * math.cos(math.pi * i / 10), zc + ro * math.sin(math.pi * i / 10), 0.03) for i in range(11)]
    B_ = [wf.P(uc + ro * math.cos(math.pi * i / 10), zc + ro * math.sin(math.pi * i / 10), 0.0) for i in range(11)]
    cen = wf.P(uc, zc, 0.0)
    ribbon(b, A, B_, 'brick', WD, face=lambda c: c - cen)
    P = [[[wf.P(uc + sx * (0.085 if k == 0 else 0.13), (zc + r - 0.04, zc + ro + 0.07)[k], dd) for k in (0, 1)] for dd in (0.10, 0.0)] for sx in (-1, 1)]
    b.hexa(P, 'stone', 0.6, skip='+y')                                                       # keystone
    for sx in (-1, 1):
        a = uc + sx * (r + 0.135)
        wf.lbox(a - 0.165, a + 0.165, zc - 0.13, zc, 0.0, 0.065, 'stone', 0.6, skip='+y')    # imposts
    fup = m.end()
    for f in range(NF):
        for k in range(7):
            if (k, f) != (3, 0):
                fup.put(wf, UF + 3.0 * k, f * FH)
        S['up'].put(wf, UF - 3.0, f * FH, clip=(0.0, wf.L))
        S['up'].put(wf, UF + 21.0, f * FH, clip=(0.0, wf.L))

    # ---- front: corbelled cornice + parapet module ------------------------------------
    m = Mod(b, wf, uf)
    nc = 7
    for i in range(nc):
        a = uf + (i + 0.5) * 3.0 / nc
        wf.lbox(a - 0.10, a + 0.10, ZR - 0.05, ZR + 0.11, 0.0, 0.06, 'brick', WD, skip='+y+z')
        wf.lbox(a - 0.10, a + 0.10, ZR + 0.11, ZR + 0.35, 0.0, 0.12, 'brick', WD, skip='+y+z')
    wf.lbox(uf, uf + 3, ZR + 0.35, ZR + 0.50, 0.0, 0.17, 'brick', WD, skip='+y-x+x')
    wf.lbox(uf, uf + 3, ZR + 0.50, ZR + 0.61, 0.0, 0.23, 'stone', 0.6, skip='+y-x+x')
    wf.brick(uf, rect(uf, ZR, uf + 3, ZP - 0.14))
    coping(b, wf, uf, uf + 3, ZP, over=0.06)
    fcor = m.end()
    for k in range(-1, 8):
        if k != 3:
            fcor.put(wf, UF + 3.0 * k, clip=(0.0, wf.L) if (k < 0 or k > 6) else None)
    # corner blocks closing the cornice bands and coping at the four corners
    for (cx, cy) in ((-XW, YF), (XW, YF), (XW, YB), (-XW, YB)):
        sx = 1 if cx > 0 else -1; sy = 1 if cy > 0 else -1
        b.box(cx - sx * 0.30, cx + sx * 0.24, cy - sy * 0.30, cy + sy * 0.24, ZR + 0.35, ZR + 0.61, 'stone', 0.5)
        b.box(cx - sx * 0.36, cx + sx * 0.07, cy - sy * 0.36, cy + sy * 0.07, ZP - 0.15, ZP + 0.012, 'stone', 0.5)
    roof_and_parapet(b, (wf, wr, wb, wl), -XW, XW, YF, YB, ZR, ZP)

    # ---- front: cast-iron shopfront --------------------------------------------------------
    ZT = 3.22                                  # underside of the fascia
    DG = -0.16                                 # glass plane
    DF = -0.08                                 # bulkhead / frame plane

    def shop_upper(ua):                        # transom bar + transom lights + fascia + shop cornice
        a = ua + 0.12; c = ua + 2.88
        wf.lbox(a, c, 2.55, 2.67, DG, -0.03, 'iron', 0.7, skip='+y-x+x')
        glaze(b, wf, rect(a, 2.67, c, ZT), grid_panes(a + 0.05, 2.72, c - 0.05, ZT - 0.05, 4, 1, mw=0.04), DG, 'iron')
        wf.lbox(ua, ua + 3, ZT, 3.74, -0.20, 0.03, 'iron', 0.7, skip='+y-x+x+z')
        wf.lbox(ua, ua + 3, 3.74, 3.82, 0.0, 0.10, 'iron', 0.7, skip='+y-x+x+z')
        wf.lbox(ua, ua + 3, 3.82, ZS, 0.0, 0.17, 'iron', 0.7, skip='+y-x+x')

    def shop_window(a, c, mull=1):
        pn = [rect(a + 0.07, Z0 + 0.10, a + (c - a) * 0.5 - 0.035, Z0 + 0.50), rect(a + (c - a) * 0.5 + 0.035, Z0 + 0.10, c - 0.07, Z0 + 0.50)]
        wf.face(rect(a, Z0, c, 0.72), 'iron', holes=pn, dens=0.7, d=DF, snap=False)
        for q in pn:
            recess(b, wf, q[0][0], q[0][1], q[2][0], q[2][1], 0.035, 'iron', d0=DF, dens=0.7, bevel=0.02)
        wf.lbox(a, c, 0.72, 0.79, DG, -0.02, 'iron', 0.7, skip='+y-x+x')
        glaze(b, wf, rect(a, 0.79, c, 2.55), grid_panes(a + 0.06, 0.85, c - 0.06, 2.50, mull + 1, 1, mw=0.05), DG, 'iron')

    ua = UF + 3.0
    m = Mod(b, wf, ua)
    shop_upper(ua); shop_window(ua + 0.12, ua + 2.88)
    sb = m.end()
    for k in (0, 2, 4, 5):
        sb.put(wf, UF + 3.0 * k)
    m = Mod(b, wf, UF)
    iron_column(b, wf, UF, Z0, ZT)
    P = [[[wf.P(UF + sx * 0.09, (3.30, 3.74)[k], (0.03 if jd else (0.07 if k == 0 else 0.16))) for k in (0, 1)] for jd in (0, 1)] for sx in (-1, 1)]
    b.hexa(P, 'iron', 0.7, skip='+y+z')
    col = m.end()
    for k in range(1, 8):
        col.put(wf, UF + 3.0 * k)
    # brick piers at the ends (shop level)
    S['shop'].put(wf, UF - 3.0, clip=(0.0, UF - 0.12))
    S['shop'].put(wf, UF + 21.0, clip=(UF + 21.12, wf.L))
    # dark shop interior behind the glass
    for ua_, ub_ in ((UF, UF + 9.0), (UF + 12.0, UF + 19.8)):
        b.poly([wf.P(ua_, Z0, -1.0), wf.P(ub_, Z0, -1.0), wf.P(ub_, ZT, -1.0), wf.P(ua_, ZT, -1.0)], 'dark', 0.1, face=wf.N)
    # entry bay (k=3): recessed doorway with splayed glazed returns
    ua = UF + 9.0; a = ua + 0.12; c = ua + 2.88; de = -1.25; sp = 0.58
    shop_upper(ua)
    ent = [wf.P(a, Z0 + 0.012, 0.04), wf.P(c, Z0 + 0.012, 0.04), wf.P(c - sp, Z0 + 0.012, de), wf.P(a + sp, Z0 + 0.012, de)]
    b.poly(ent, 'tile', 0.6, face=Z)
    b.poly([p + Z * (2.55 - Z0 - 0.012) for p in ent], 'iron', 0.5, face=-Z)
    for side in (0, 1):
        p0 = wf.P(a, 0, DF) if side == 0 else wf.P(c - sp, 0, de)
        p1 = wf.P(a + sp, 0, de) if side == 0 else wf.P(c, 0, DF)
        ws = W(b, (p0.x, p0.y), (p1.x, p1.y))
        ws.face(rect(0, Z0, ws.L, 0.72), 'iron', dens=0.7, snap=False)
        ws.lbox(0, ws.L, 0.72, 0.79, 0.0, 0.04, 'iron', 0.7, skip='+y-x+x')
        glaze(b, ws, rect(0, 0.79, ws.L, 2.55), [rect(0.06, 0.85, ws.L - 0.06, 2.49)], 0.0, 'iron')
    wd = W(b, (wf.P(a + sp, 0, de).x, wf.P(a + sp, 0, de).y), (wf.P(c - sp, 0, de).x, wf.P(c - sp, 0, de).y))
    Ld = wd.L; dw = (Ld - 0.20) / 2
    wd.face(pi_shape(0, Z0, Ld, 2.55, 0.08, Ld - 0.08, 2.30), 'iron', holes=[rect(0.10, 2.36, Ld - 0.10, 2.50)], dens=0.7, snap=False)
    b.poly([wd.P(0.10, 2.36, -0.03), wd.P(Ld - 0.10, 2.36, -0.03), wd.P(Ld - 0.10, 2.50, -0.03), wd.P(0.10, 2.50, -0.03)], 'glass', 0.25, face=wd.N)
    b.poly([wd.P(0, Z0, -0.12), wd.P(Ld, Z0, -0.12), wd.P(Ld, 2.55, -0.12), wd.P(0, 2.55, -0.12)], 'dark', 0.1, face=wd.N)
    door_leaf(b, wd, 0.09, Z0 + 0.01, dw, 2.28, -0.05, 'door', lite=(0.12, 0.85, dw - 0.12, 2.12), handle='right')
    door_leaf(b, wd, Ld - 0.09 - dw, Z0 + 0.01, dw, 2.28, -0.05, 'door', lite=(0.12, 0.85, dw - 0.12, 2.12), handle='left')
    # signboard above the entry
    O = wf.P(ua + 0.35, 3.30, 0.0)
    wf.q(ua + 0.35, 3.30, ua + 2.65, 3.68, 0.055, 'sign', 1.0, dfr=(wf.U, Z, -O.dot(wf.U), -3.30))
    wf.lbox(ua + 0.35, ua + 2.65, 3.30, 3.68, 0.03, 0.055, 'iron', 0.5, skip='+y-y')
    # door bay (k=6): shop window + panelled door to the upper floors
    ua = UF + 18.0
    shop_upper(ua); shop_window(ua + 0.12, ua + 1.72, mull=0)
    wf.lbox(ua + 1.72, ua + 1.84, Z0, 2.55, -0.20, -0.02, 'iron', 0.7, skip='+y-z+z')
    d0 = ua + 1.84; d1 = ua + 2.88
    wf.face(pi_shape(d0, Z0, d1, 2.55, d0 + 0.06, d1 - 0.06, 2.22), 'iron', holes=[rect(d0 + 0.08, 2.28, d1 - 0.08, 2.49)], dens=0.7, d=-0.10, snap=False)
    b.poly([wf.P(d0 + 0.08, 2.28, -0.13), wf.P(d1 - 0.08, 2.28, -0.13), wf.P(d1 - 0.08, 2.49, -0.13), wf.P(d0 + 0.08, 2.49, -0.13)], 'glass', 0.25, face=wf.N)
    b.poly([wf.P(d0, Z0, -0.19), wf.P(d1, Z0, -0.19), wf.P(d1, 2.55, -0.19), wf.P(d0, 2.55, -0.19)], 'dark', 0.1, face=wf.N)
    door_leaf(b, wf, d0 + 0.06, Z0 + 0.01, d1 - d0 - 0.12, 2.21, -0.14, 'door2', pull=False)
    wf.lbox(d0 - 0.02, d1 + 0.02, Z0, Z0 + 0.03, -0.14, 0.02, 'stone', 0.5, skip='+y-z')
    # awning over bays 4-5
    awning(b, wf, UF + 12.14, UF + 17.86, 3.20, 2.62, 0.95)
    # gooseneck lamps above the fascia
    for k in (1.5, 4.5, 6.5):
        uu = UF + 3.0 * k
        bar(b, wf.P(uu, 3.86, 0.0), wf.P(uu, 4.02, 0.40), s=0.03)
        cyl(b, wf.P(uu, 0, 0.40).x, wf.P(uu, 0, 0.40).y, 0.13, 3.86, 3.99, 6, 'iron', 0.35, r1=0.04, cap='bottom', cap_mat='lamp')

    # ---- roof furniture -----------------------------------------------------------------------
    hatch(b, 6.5, 5.5, ZR)
    for (x, y) in ((-7.0, 6.0), (-3.5, -2.0), (2.0, 6.8)):
        vent(b, x, y, ZR)
    turbine(b, -8.0, -4.0, ZR)
    turbine(b, 7.5, -3.0, ZR)
    ac_unit(b, 3.0, 1.5, ZR)
    skylight(b, -3.0, 0.0, 1.0, 5.2, ZR)
    chimney(b, XW - 1.2, XW - 0.31, 2.0, 3.0, ZR, ZP + 1.1)
    return b


PAL_A = dict(door=(0.11, 0.05, 0.03), door_w=0.70, door_h=2.28, door_panels=[(0.10, 0.14, 0.60, 0.72)],
             door_frames=[(0.12, 0.85, 0.58, 2.12)], door2_w=0.92, door2_h=2.21, sign=(2.3, 0.38), ghost=(5.6, 2.5))


# =====================================================================
#  pieces shared by blocks B and C
# =====================================================================
def par_module(b, wr, us, ZR, ZP, bands=((0.35, 0.50, 0.07, 'brick'), (0.50, 0.61, 0.13, 'stone')), cope_mat='stone'):
    """Parapet + plain cornice bands module for side and back walls."""
    m = Mod(b, wr, us)
    for z0, z1, pr, mat in bands:
        wr.lbox(us, us + 3, ZR + z0, ZR + z1, 0.0, pr, mat, WD if mat == 'brick' else 0.6, skip='+y-x+x')
    wr.brick(us, rect(us, ZR, us + 3, ZP - 0.14))
    coping(b, wr, us, us + 3, ZP, mat=cope_mat)
    return m.end()


def put_par(b, par, walls, src_wall, src_k):
    for w, n0, u0 in walls:
        for k in range(-1, n0 + 1):
            u = u0 + 3.0 * k
            if (w is src_wall and k == src_k) or u + 3.0 <= 1e-6 or u >= w.L - 1e-6:
                continue
            par.put(w, u, clip=(0.0, w.L) if (k < 0 or k >= n0) else None)


def back_wall(b, wb, S, UF, Z0, ZS, FH, NF, ZR, wins, door_bay=5, high=(1, 3), pipes=(2, 6), nb=7):
    fill_wall(b, wb, S, UF, nb, ZS, FH, NF, Z0, wins=wins, shop_skip=set(high) | {door_bay})
    u5 = UF + 3.0 * door_bay
    n0, n1, nz = service_door(b, wb, u5 + 1.3, Z0)
    wb.brick(u5, pi_shape(u5, Z0, u5 + 3, ZS, n0, n1, nz), dens=0.8)
    u1 = UF + 3.0 * high[0]
    m = Mod(b, wb, u1)
    holes = []
    window(b, wb, holes, u1 + 1.5, Z0 + 2.15, 1.3, 0.85, 'rect', panes=(3, 1), rail=False, lintel='stone')
    wb.brick(u1, rect(u1, Z0, u1 + 3, ZS), holes, dens=0.8)
    for i in range(5):
        uu = u1 + 1.0 + i * 0.25
        bar(b, wb.P(uu, Z0 + 2.12, -0.06), wb.P(uu, Z0 + 3.02, -0.06), s=0.025)
    hs = m.end()
    for k in high[1:]:
        hs.put(wb, UF + 3.0 * k)
    for k in pipes:
        downpipe(b, wb, UF + 3.0 * k, 0.45, ZR - 0.25)


def profile_cap(b, w, u, prof, plus, mat, dens=0.5):
    """Flat cap closing an extruded profile (list of (d, z)) at wall coordinate u; faces +U if plus."""
    fill(b, w.P(u, 0, 0), w.N, Z, prof, [], mat, dens, flip=plus)


def ladder(b, w, u, z0, z1, d0, d1=None, width=0.42, step=0.33, mat='iron'):
    d1 = d0 if d1 is None else d1
    for s in (-1, 1):
        bar(b, w.P(u + s * width / 2, z0, d0), w.P(u + s * width / 2, z1, d1), s=0.035, mat=mat)
    n = int((z1 - z0) / step)
    for i in range(1, n + 1):
        t = i / (n + 1.0)
        z = z0 + (z1 - z0) * t; d = d0 + (d1 - d0) * t
        bar(b, w.P(u - width / 2, z, d), w.P(u + width / 2, z, d), s=0.024, mat=mat)


def fire_escape(b, w, u0, u1, levels, depth=0.92, roof_z=None, drop_to=2.6):
    """Iron fire escape: grated balconies with railings, ladders between them, a drop ladder and a
    gooseneck ladder to the roof."""
    df = depth - 0.03
    for i, z in enumerate(levels):
        w.lbox(u0, u1, z - 0.05, z, 0.0, depth, 'grate', 0.3, skip='+y')
        for uu in (u0 + 0.2, u1 - 0.2):
            bar(b, w.P(uu, z - 0.05, depth - 0.06), w.P(uu, z - 0.80, 0.02), s=0.04)
        for zz in (z + 0.52, z + 1.02):
            bar(b, w.P(u0, zz, df), w.P(u1, zz, df), s=0.035)
            bar(b, w.P(u0, zz, 0.0), w.P(u0, zz, df), s=0.035)
            bar(b, w.P(u1, zz, 0.0), w.P(u1, zz, df), s=0.035)
        n = max(2, int(round((u1 - u0) / 0.6)))
        for j in range(n + 1):
            uu = u0 + (u1 - u0) * j / n
            bar(b, w.P(uu, z, df), w.P(uu, z + 1.02, df), s=0.028)
        if i < len(levels) - 1:
            ul = (u0 + 0.5) if i % 2 == 0 else (u1 - 0.5)
            ladder(b, w, ul, z, levels[i + 1] + 0.9, 0.62, 0.30)
    ladder(b, w, u1 - 0.5, drop_to, levels[0] + 0.9, df + 0.05)
    if roof_z:
        ul = (u0 + 0.5) if (len(levels) - 1) % 2 == 0 else (u1 - 0.5)
        ladder(b, w, ul, levels[-1], roof_z + 0.9, 0.34, 0.34)


def bulkhead(b, x0, x1, y0, y1, z, h=2.4):
    """Roof stair bulkhead: brick box, sloping metal roof, steel door."""
    b.box(x0, x1, y0, y1, z, z + h, 'brick', 0.3, skip='-z+z')
    P = [[[Vector((x, y, z + h + (0.0 if k == 0 else (0.14 if y == y0 else 0.34)))) for k in (0, 1)] for y in (y0 - 0.12, y1 + 0.12)] for x in (x0 - 0.12, x1 + 0.12)]
    for i in (0, 1):
        for j in (0, 1):
            yy = y0 - 0.12 if j == 0 else y1 + 0.12
            P[i][j][1].z = z + h + (0.14 if j == 0 else 0.34)
    b.hexa(P, 'metal', 0.25)
    O = Vector((x0 + 0.5, y0 - 0.015, z))
    b.poly([(x0 + 0.5, y0 - 0.015, z + 0.05), (x0 + 1.5, y0 - 0.015, z + 0.05), (x0 + 1.5, y0 - 0.015, z + 2.15), (x0 + 0.5, y0 - 0.015, z + 2.15)],
           'sdoor', 0.7, face=-Y, dfr=(X, Z, -O.x, -(z + 0.05)))


def water_tank(b, cx, cy, z, leg=3.0, r=1.45, h=2.7):
    """Wooden roof tank on a braced steel frame, conical roof, ladder and riser pipe."""
    a = 1.15
    for sx in (-1, 1):
        for sy in (-1, 1):
            b.box(cx + sx * a - 0.07, cx + sx * a + 0.07, cy + sy * a - 0.07, cy + sy * a + 0.07, z, z + leg, 'iron', 0.4, skip='-z+z')
            b.box(cx + sx * a - 0.16, cx + sx * a + 0.16, cy + sy * a - 0.16, cy + sy * a + 0.16, z, z + 0.06, 'iron', 0.3, skip='-z')
    for s in (-1, 1):
        bar(b, (cx - a, cy + s * a, z + 0.25), (cx + a, cy + s * a, z + leg - 0.25), s=0.045)
        bar(b, (cx + a, cy + s * a, z + 0.25), (cx - a, cy + s * a, z + leg - 0.25), s=0.045)
        bar(b, (cx + s * a, cy - a, z + 0.25), (cx + s * a, cy + a, z + leg - 0.25), s=0.045)
        bar(b, (cx + s * a, cy + a, z + 0.25), (cx + s * a, cy - a, z + leg - 0.25), s=0.045)
        b.box(cx - a - 0.25, cx + a + 0.25, cy + s * a - 0.08, cy + s * a + 0.08, z + leg, z + leg + 0.20, 'iron', 0.4)
    for i in range(5):
        yy = cy - a + 2 * a * i / 4.0
        b.box(cx - a - 0.3, cx + a + 0.3, yy - 0.05, yy + 0.05, z + leg + 0.20, z + leg + 0.32, 'iron', 0.35, skip='-z')
    zt = z + leg + 0.32
    cyl(b, cx, cy, r, zt, zt + h, 16, 'tank', 0.4, cap='bottom', cap_mat='dark')
    cyl(b, cx, cy, r + 0.12, zt + h, zt + h + 0.75, 16, 'metal', 0.4, r1=0.08, cap='bottom')
    cyl(b, cx, cy, 0.09, zt + h + 0.75, zt + h + 0.95, 6, 'metal', 0.3, cap='top')
    cyl(b, cx + 0.5, cy - 0.3, 0.07, z, zt, 6, 'pipe', 0.3)
    wl_ = W(b, (cx - 0.3, cy - r - 0.06), (cx + 0.3, cy - r - 0.06))
    ladder(b, wl_, 0.3, z + 0.1, zt + h + 0.1, 0.0, width=0.4)


# =====================================================================
#  BLOCK B  -  4 storeys, buff brick + terracotta, paired sashes between pilasters, bracketed
#              metal cornice, corner entrance, blade sign, fire escape on the left side
# =====================================================================
def block_b():
    b = BB()
    XL, XR, YF, YB = -11.0, 11.3, -9.0, 9.60
    Z0, ZS, FH, NF = 0.15, 3.9, 3.3, 3
    ZR = ZS + NF * FH; ZP = 15.0
    wf = W(b, (XL, YF), (XR, YF)); wr = W(b, (XR, YF), (XR, YB)); wb = W(b, (XR, YB), (XL, YB)); wl = W(b, (XL, YB), (XL, YF))
    UF, US = 0.65, 0.30
    CH = 1.6                                   # corner chamfer at shop level
    plinth(b, XL, XR, YF, YB)

    S = side_modules(b, wr, ZS, FH, Z0, us=US + 3.0,
                     win=lambda b, w, holes, uc, zf: window(b, w, holes, uc, zf + 0.92, 1.0, 1.95, 'rect', panes=(1, 2), lintel='terra', sill_mat='terra'))
    S['par'] = par_module(b, wr, US + 3.0, ZR, ZP, bands=((0.30, 0.42, 0.06, 'brick'), (0.42, 0.54, 0.12, 'terra')), cope_mat='terra')
    fill_wall(b, wr, S, US, 6, ZS, FH, NF, Z0, wins={(k, f) for k in (0, 2, 3) for f in range(NF)} | {(5, 0), (5, 1)},
              src_at={'up': (1, 0), 'shop': 1, 'win': (2, 0)}, shop_clip=(CH, 99.0))
    fill_wall(b, wl, S, US, 6, ZS, FH, NF, Z0, wins={(k, f) for k in (2, 4) for f in range(NF)} | {(0, 1), (0, 2)})
    put_par(b, S['par'], ((wr, 6, US), (wl, 6, US), (wb, 7, UF)), wr, 1)
    back_wall(b, wb, S, UF, Z0, ZS, FH, NF, ZR, wins={(k, f) for k in (0, 2, 4, 6) for f in range(NF)})
    downpipe(b, wr, US + 12.0, 0.45, ZR - 0.25)
    ghost_sign(b, wr, US + 12.2, ZS + 2 * FH + 0.45, 5.6, 2.5)
    for k in (1, 4, 5):
        for f in range(NF):
            tie_plate(b, wr, US + 3.0 * k, ZS + f * FH + 0.45)
    # fire escape on the left wall (bays 2-3; bay 2 windows give access)
    fu0 = US + 6.0 + 0.2
    fire_escape(b, wl, fu0, fu0 + 3.9, [ZS + f * FH + 0.75 for f in range(NF)], roof_z=ZP)

    # ---- front upper bay: pilaster + paired sashes ---------------------------------------
    uf = UF + 9.0; zf = ZS; pw = 0.44
    m = Mod(b, wf, uf)
    wf.lbox(uf, uf + pw, zf, zf + FH, 0.0, 0.10, 'brick', WD, skip='+y-z+z')
    pil = m.end()
    m = Mod(b, wf, uf)
    holes = []
    cx = uf + pw + (3.0 - pw) / 2
    for sx in (-1, 1):
        window(b, wf, holes, cx + sx * 0.56, zf + 0.92, 0.95, 1.98, 'rect', panes=(1, 2), sill=0)
    wf.lbox(cx - 1.16, cx + 1.16, zf + 0.79, zf + 0.932, -0.20, 0.09, 'terra', 0.6, skip='+y')
    wf.lbox(cx - 1.16, cx + 1.16, zf + 2.90, zf + 3.10, 0.0, 0.045, 'terra', 0.6, skip='+y')
    pn = (cx - 1.03, zf + 0.20, cx + 1.03, zf + 0.62)
    wf.face(rect(cx - 1.12, zf + 0.12, cx + 1.12, zf + 0.70), 'terra', holes=[rect(*pn)], dens=0.7, d=0.03, snap=False)
    recess(b, wf, *pn, 0.03, 'terra', d0=0.03, dens=0.7, bevel=0.03)
    wf.brick(uf, rect(uf + pw, zf, uf + 3, zf + FH), holes)
    fup = m.end()
    for f in range(NF):
        for k in range(7):
            if (k, f) != (3, 0):
                fup.put(wf, UF + 3.0 * k, f * FH); pil.put(wf, UF + 3.0 * k, f * FH)
        pil.put(wf, UF + 21.0, f * FH, clip=(0.0, wf.L))
        S['up'].put(wf, UF - 3.0, f * FH, clip=(0.0, wf.L))
        S['up'].put(wf, UF + 21.0 + pw, f * FH, clip=(0.0, wf.L)) if UF + 21.0 + pw < wf.L - 1e-3 else None

    # ---- bracketed metal cornice module -------------------------------------------------------
    zc = ZR
    prof = [(0.0, zc - 0.20), (0.06, zc - 0.20), (0.06, zc + 0.30), (0.56, zc + 0.30), (0.56, zc + 0.42), (0.68, zc + 0.58),
            (0.70, zc + 0.58), (0.70, zc + 0.64), (0.0, zc + 0.64)]
    m = Mod(b, wf, uf)
    wf.lbox(uf - 0.04, uf + pw + 0.04, zc - 0.56, zc - 0.44, 0.0, 0.15, 'terra', 0.6, skip='+y')
    wf.lbox(uf - 0.02, uf + pw + 0.02, zc - 0.44, zc - 0.20, 0.0, 0.12, 'terra', 0.6, skip='+y-z+z')
    pp = (uf + 0.62, zc - 0.12, uf + 2.82, zc + 0.22)
    wf.face(rect(uf, zc - 0.20, uf + 3, zc + 0.30), 'cornice', holes=[rect(*pp)], dens=0.7, d=0.06, snap=False)
    recess(b, wf, *pp, 0.025, 'cornice', d0=0.06, dens=0.7, bevel=0.025)
    b.poly([wf.P(uf, zc - 0.20, 0.0), wf.P(uf + 3, zc - 0.20, 0.0), wf.P(uf + 3, zc - 0.20, 0.06), wf.P(uf, zc - 0.20, 0.06)], 'cornice', 0.5, face=-Z)
    for i in range(4):
        a = uf + pw / 2 + i * 0.75
        P = [[[wf.P(a + sx * 0.08, (zc - 0.17, zc + 0.30)[k], (0.06 if jd else (0.16 if k == 0 else 0.50))) for k in (0, 1)] for jd in (0, 1)] for sx in (-1, 1)]
        b.hexa(P, 'cornice', 0.7, skip='+y+z')
    wf.lbox(uf, uf + 3, zc + 0.30, zc + 0.42, 0.0, 0.56, 'cornice', 0.7, skip='+y-x+x+z')
    b.poly([wf.P(uf, zc + 0.42, 0.56), wf.P(uf + 3, zc + 0.42, 0.56), wf.P(uf + 3, zc + 0.58, 0.68), wf.P(uf, zc + 0.58, 0.68)], 'cornice', 0.7, face=wf.N)
    wf.lbox(uf, uf + 3, zc + 0.58, zc + 0.64, 0.0, 0.70, 'cornice', 0.7, skip='+y-x+x-z')
    fcor = m.end()
    m = Mod(b, wf, uf)
    wf.brick(uf, rect(uf, zc + 0.64, uf + 3, ZP - 0.14))
    coping(b, wf, uf, uf + 3, ZP, mat='terra', over=0.06)
    fpar = m.end()
    for k in range(-1, 8):
        if k != 3:
            fcor.put(wf, UF + 3.0 * k, clip=(-0.70, wf.L + 0.70) if (k < 0 or k > 6) else None)
            fpar.put(wf, UF + 3.0 * k, clip=(0.0, wf.L) if (k < 0 or k > 6) else None)
    profile_cap(b, wf, -0.70, prof, False, 'cornice'); profile_cap(b, wf, wf.L + 0.70, prof, True, 'cornice')
    fcor.put(wr, 0.0 - 0.44, clip=(0.0, 0.70)); profile_cap(b, wr, 0.70, prof, True, 'cornice')
    fcor.put(wl, wl.L - 3.0 + 0.2, clip=(wl.L - 0.70, wl.L)); profile_cap(b, wl, wl.L - 0.70, prof, False, 'cornice')
    roof_and_parapet(b, (wf, wr, wb, wl), XL, XR, YF, YB, ZR, ZP)

    # ---- shopfront: terracotta piers, granite bulkheads, prism-glass transoms -----------------
    ZT = 3.30; DG = -0.18; DFp = -0.10; PW = 0.5

    def frieze(w, u0, u1, ends=''):
        pq = (u0 + 0.35, ZT + 0.10, u1 - 0.25, ZT + 0.34) if u1 - u0 > 1.2 else None
        w.face(rect(u0, ZT, u1, 3.72), 'terra', holes=[rect(*pq)] if pq else [], dens=0.7, d=0.06, snap=False)
        if pq:
            recess(b, w, *pq, 0.025, 'terra', d0=0.06, dens=0.7, bevel=0.02)
        b.poly([w.P(u0, ZT, -0.20), w.P(u1, ZT, -0.20), w.P(u1, ZT, 0.06), w.P(u0, ZT, 0.06)], 'terra', 0.5, face=-Z)
        w.lbox(u0, u1, 3.72, 3.80, 0.0, 0.12, 'terra', 0.7, skip='+y+z' + ends)
        w.lbox(u0, u1, 3.80, ZS, 0.0, 0.19, 'terra', 0.7, skip='+y' + ends)

    def pier(w, ua):
        w.lbox(ua - 0.03, ua + PW + 0.03, Z0, Z0 + 0.60, -0.20, 0.14, 'granite', 0.7, skip='+y-z')
        w.lbox(ua, ua + PW, Z0 + 0.60, ZT - 0.12, -0.20, 0.10, 'terra', 0.7, skip='+y-z+z')
        w.lbox(ua - 0.03, ua + PW + 0.03, ZT - 0.12, ZT, -0.20, 0.14, 'terra', 0.7, skip='+y')

    def shopfront(w, a, c, cols=2):
        w.face(rect(a, Z0, c, 0.62), 'granite', dens=0.7, d=DFp, snap=False)
        w.lbox(a, c, 0.62, 0.70, DG, -0.04, 'iron', 0.7, skip='+y-x+x')
        glaze(b, w, rect(a, 0.70, c, 2.60), grid_panes(a + 0.05, 0.75, c - 0.05, 2.55, cols, 1, mw=0.045), DG, 'iron')
        w.lbox(a, c, 2.60, 2.70, DG, -0.05, 'iron', 0.7, skip='+y-x+x')
        glaze(b, w, rect(a, 2.70, c, ZT), grid_panes(a + 0.05, 2.74, c - 0.05, ZT - 0.04, max(2, int(round((c - a) / 0.5))), 2, mw=0.03), DG, 'iron')

    ua = UF + 3.0
    m = Mod(b, wf, ua)
    pier(wf, ua); frieze(wf, ua, ua + 3, '-x+x'); shopfront(wf, ua + PW, ua + 3)
    sb = m.end()
    for k in (0, 2, 3, 4, 5):
        sb.put(wf, UF + 3.0 * k)
    ua = UF + 18.0; ue = wf.L - CH
    pier(wf, ua); frieze(wf, ua, ue, '-x'); shopfront(wf, ua + PW, ue - 0.30, cols=1)
    wf.lbox(ue - 0.30, ue, Z0, ZT, -0.20, 0.10, 'terra', 0.7, skip='+y-z+z')
    frieze(wf, 0.0, UF, '+x')
    S['shop'].put(wf, UF - 3.0, clip=(0.0, UF))
    b.poly([wf.P(UF + PW, Z0, -1.0), wf.P(ue, Z0, -1.0), wf.P(ue, ZT, -1.0), wf.P(UF + PW, ZT, -1.0)], 'dark', 0.1, face=wf.N)
    # corner entrance on the chamfer
    c0 = wf.P(wf.L - CH, 0, 0); c1 = wr.P(CH, 0, 0)
    wc = W(b, (c0.x, c0.y), (c1.x, c1.y))
    Lc = wc.L; dw = 0.74; dm = Lc / 2
    wc.face(pi_shape(0.0, Z0, Lc, ZT, dm - dw - 0.06, dm + dw + 0.06, 2.78), 'terra', dens=0.7, snap=False)
    op = rect(dm - dw - 0.06, Z0, dm + dw + 0.06, 2.78)
    reveal(b, wc, op, 0.22, 'terra', dens=0.7)
    wc.face(pi_shape(dm - dw - 0.06, Z0, dm + dw + 0.06, 2.78, dm - dw, dm + dw, 2.34), 'iron', holes=[rect(dm - dw + 0.02, 2.40, dm + dw - 0.02, 2.72)],
            dens=0.7, d=-0.22, snap=False)
    b.poly([wc.P(dm - dw + 0.02, 2.40, -0.24), wc.P(dm + dw - 0.02, 2.40, -0.24), wc.P(dm + dw - 0.02, 2.72, -0.24), wc.P(dm - dw + 0.02, 2.72, -0.24)], 'glass', 0.25, face=wc.N)
    b.poly([wc.P(dm - dw - 0.06, Z0, -0.32), wc.P(dm + dw + 0.06, Z0, -0.32), wc.P(dm + dw + 0.06, 2.78, -0.32), wc.P(dm - dw - 0.06, 2.78, -0.32)], 'dark', 0.1, face=wc.N)
    door_leaf(b, wc, dm - dw, Z0 + 0.01, dw - 0.005, 2.32, -0.25, 'door', lite=(0.12, 0.90, dw - 0.125, 2.14), handle='right')
    door_leaf(b, wc, dm + 0.005, Z0 + 0.01, dw - 0.005, 2.32, -0.25, 'door', lite=(0.12, 0.90, dw - 0.125, 2.14), handle='left')
    frieze(wc, 0.0, Lc)
    wc.lbox(dm - dw - 0.3, dm + dw + 0.3, Z0, Z0 + 0.03, -0.25, 0.10, 'granite', 0.5, skip='+y-z')
    b.poly([(XR - CH, YF, ZS - 0.001), (XR, YF, ZS - 0.001), (XR, YF + CH, ZS - 0.001)], 'terra', 0.5, face=-Z)
    b.box(XR - 0.30, XR - 0.06, YF + 0.06, YF + 0.30, Z0, ZS, 'iron', 0.6, skip='-z+z')
    b.box(XR - 0.34, XR - 0.02, YF + 0.02, YF + 0.34, Z0, Z0 + 0.40, 'iron', 0.6, skip='-z')
    b.box(XR - 0.34, XR - 0.02, YF + 0.02, YF + 0.34, ZS - 0.30, ZS, 'iron', 0.6, skip='+z')
    # side wall continues the frieze for one pier past the chamfer
    wr.lbox(CH, CH + 0.5, Z0, ZT, -0.20, 0.10, 'terra', 0.7, skip='+y-z+z-x')
    # painted sign panels in two friezes (abstract blocks, no lettering)
    for k in (1, 4):
        u0_ = UF + 3.0 * k + 0.42; O = wf.P(u0_, ZT + 0.12, 0.0)
        wf.q(u0_, ZT + 0.12, u0_ + 2.26, ZT + 0.32, 0.040, 'sign', 1.0, dfr=(wf.U, Z, -O.dot(wf.U), -(ZT + 0.12)))
    awning(b, wf, UF + 6.0 + PW + 0.05, UF + 9.0 - 0.05, 3.22, 2.66, 0.92, d0=0.07)
    # blade sign
    us = UF + 12.0 + 0.22; zb = 5.55
    bar(b, wf.P(us, zb, 0.10), wf.P(us, zb, 0.95), s=0.04)
    bar(b, wf.P(us, zb - 0.55, 0.10), wf.P(us, zb - 0.02, 0.60), s=0.03)
    for dd in (0.25, 0.85):
        bar(b, wf.P(us, zb - 0.02, dd), wf.P(us, zb - 0.14, dd), s=0.02)
    sgn = [wf.P(us, zb - 0.84, 0.17), wf.P(us, zb - 0.84, 0.93), wf.P(us, zb - 0.14, 0.93), wf.P(us, zb - 0.14, 0.17)]
    O = wf.P(us, zb - 0.84, 0.17)
    f = b.poly([p + wf.U * 0.02 for p in sgn], 'sign2', 1.0, face=wf.U, dfr=(wf.N, Z, -O.dot(wf.N), -(zb - 0.84)))
    b.poly([p - wf.U * 0.02 for p in sgn], 'sign2', 1.0, isl=f.isl, face=-wf.U, ifr=f.ifr, dfr=f.dfr)
    ribbon(b, [p + wf.U * 0.02 for p in sgn], [p - wf.U * 0.02 for p in sgn], 'iron', 0.4, smooth=False, closed=True,
           face=lambda c: c - (sgn[0] + sgn[2]) / 2)

    # ---- roof -------------------------------------------------------------------------------------
    bulkhead(b, 3.0, 5.8, 3.5, 6.9, ZR)
    hatch(b, -6.5, 5.5, ZR)
    for (x, y) in ((-7.0, -3.0), (-2.5, 6.5), (8.5, -5.0)):
        vent(b, x, y, ZR)
    turbine(b, -4.0, -5.5, ZR); turbine(b, 8.0, 1.0, ZR)
    ac_unit(b, -1.5, 0.5, ZR); ac_unit(b, 1.2, -4.0, ZR, sx=1.6, sy=1.0, h=1.0)
    return b


PAL_B = dict(awn1=(0.28, 0.05, 0.05), awn2=(0.68, 0.63, 0.50), sign=(2.26, 0.20), stone=(0.60, 0.56, 0.47), terra=(0.70, 0.63, 0.47), iron=(0.07, 0.05, 0.035), frame=(0.52, 0.50, 0.44), cornice=(0.11, 0.18, 0.15),
             door=(0.13, 0.07, 0.035), door_w=0.735, door_h=2.32, door_panels=[(0.10, 0.14, 0.635, 0.76)], door_frames=[(0.12, 0.90, 0.61, 2.14)],
             sign2=(0.76, 0.70), ghost=(5.6, 2.5), brick_var=0.11)


# =====================================================================
#  BLOCK C  -  5 storeys, dark brick over a rusticated stone base, tall arched entrance,
#              belt courses, stepped pediment, roof tank
# =====================================================================
def block_c():
    b = BB()
    XW, YF, YB = 11.75, -9.0, 9.60
    Z0, ZS, FH, NF = 0.15, 3.9, 3.3, 4
    ZR = ZS + NF * FH; ZP = ZR + 0.90
    wf = W(b, (-XW, YF), (XW, YF)); wr = W(b, (XW, YF), (XW, YB)); wb = W(b, (XW, YB), (-XW, YB)); wl = W(b, (-XW, YB), (-XW, YF))
    UF, US = 1.25, 0.30
    plinth(b, -XW, XW, YF, YB)

    S = side_modules(b, wr, ZS, FH, Z0, us=US + 3.0,
                     win=lambda b, w, holes, uc, zf: window(b, w, holes, uc, zf + 0.95, 1.0, 1.9, 'seg', seg=4, panes=(1, 2), rise=0.14, sill_skip='+y-x+x'))
    S['par'] = par_module(b, wr, US + 3.0, ZR, ZP, bands=((0.22, 0.36, 0.07, 'brick'), (0.36, 0.50, 0.13, 'stone')))
    fill_wall(b, wr, S, US, 6, ZS, FH, NF, Z0, wins={(k, f) for k in (2, 5) for f in range(NF)},
              src_at={'up': (1, 0), 'shop': 1, 'win': (2, 0)})
    fill_wall(b, wl, S, US, 6, ZS, FH, NF, Z0, wins={(4, f) for f in range(NF)} | {(1, 0), (1, 1)})
    put_par(b, S['par'], ((wr, 6, US), (wl, 6, US), (wb, 7, UF)), wr, 1)
    back_wall(b, wb, S, UF, Z0, ZS, FH, NF, ZR, wins={(k, f) for k in (1, 3, 5) for f in range(NF)})
    ghost_sign(b, wl, US + 3.2, ZS + 2 * FH + 0.5, 5.6, 2.5)
    ghost_sign(b, wr, US + 9.2, ZS + 2 * FH + 0.6, 5.6, 2.3, mat='ghost2')
    for w in (wr, wl):
        for k in (1, 4):
            for f in range(NF):
                tie_plate(b, w, US + 3.0 * k, ZS + f * FH + 0.45)

    # ---- front upper bay (floors 2-4): recessed field between brick piers, two sashes ------------
    uf = UF + 6.0; zf = ZS + FH; RC = 0.07; PS = 0.30

    def upper(ua, zf, top=False, holes_only=False):
        holes = []
        cx = ua + 1.5
        for sx in (-1, 1):
            if top:
                window(b, wf, holes, cx + sx * 0.60, zf + 0.92, 0.92, 1.95, 'round', panes=(1, 2), fan=2, seg=8, sill=0, d0=-RC)
            else:
                window(b, wf, holes, cx + sx * 0.60, zf + 0.92, 0.92, 1.90, 'rect', panes=(1, 2), sill=0, d0=-RC,
                       lintel='stone', lintel_h=0.20, lintel_d=0.035)
        wf.lbox(ua, ua + 3, zf + 0.78, zf + 0.932, -0.20, 0.07, 'stone', 0.6, skip='+y-x+x')     # belt / sill course
        wf.brick(ua, rect(ua, zf, ua + PS, zf + FH)); wf.brick(ua + 3 - PS, rect(ua + 3 - PS, zf, ua + 3, zf + FH))
        fill(b, wf.O - wf.N * RC, wf.U, Z, rect(ua + PS, zf, ua + 3 - PS, zf + FH), holes, 'brick', WD, snap=True, dfr=wf.bfr(ua))
        for uu, fu in ((ua + PS, 1), (ua + 3 - PS, -1)):
            b.poly([wf.P(uu, zf, 0.0), wf.P(uu, zf, -RC), wf.P(uu, zf + FH, -RC), wf.P(uu, zf + FH, 0.0)], 'brick', WD, face=wf.U * fu)

    m = Mod(b, wf, uf); upper(uf, zf); fup = m.end()
    m = Mod(b, wf, uf); upper(uf, ZS + 3 * FH, top=True); ftop = m.end()
    for k in range(7):
        for f in (1, 2):
            if (k, f) != (2, 1):
                fup.put(wf, UF + 3.0 * k, (f - 1) * FH)
        if k != 3:
            fup.put(wf, UF + 3.0 * k, -FH)
        if k != 2:
            ftop.put(wf, UF + 3.0 * k, 0.0)
    for f in range(NF):
        S['up'].put(wf, UF - 3.0, f * FH, clip=(0.0, wf.L))
        S['up'].put(wf, UF + 21.0, f * FH, clip=(0.0, wf.L))

    # ---- rusticated base: arched shop openings ----------------------------------------------------
    ua = UF + 3.0
    def base_bay(ua, opening=True):
        cx = ua + 1.5
        if opening:
            op = arch(cx - 1.15, Z0 + 0.50, 2.30, 2.75, 'seg', seg=8, rise=0.32)
            reveal(b, wf, op, 0.30, 'rustic', dens=0.8)
            pan = grid_panes(cx - 1.09, Z0 + 0.56, cx + 1.09, Z0 + 2.28, 2, 1, mw=0.05) + grid_panes(cx - 1.09, Z0 + 2.36, cx + 1.09, Z0 + 2.86, 4, 1, mw=0.035)
            glaze(b, wf, op, pan, -0.30, 'iron')
            wf.lbox(cx - 1.15, cx + 1.15, Z0 + 0.40, Z0 + 0.515, -0.30, 0.05, 'granite', 0.7, skip='+y-x+x')
            P = [[[wf.P(cx + sx * (0.13 if k == 0 else 0.19), (Z0 + 2.93, Z0 + 3.42)[k], dd) for k in (0, 1)] for dd in (0.09, 0.0)] for sx in (-1, 1)]
            b.hexa(P, 'stone', 0.6, skip='+y')
            wf.face(rect(ua, Z0, ua + 3, ZS), 'rustic', holes=[op], dens=0.8, dfr=wf.bfr(ua))
        else:
            wf.face(rect(ua, Z0, ua + 3, ZS), 'rustic', dens=0.8, dfr=wf.bfr(ua))
        wf.lbox(ua, ua + 3, Z0, Z0 + 0.40, 0.0, 0.06, 'granite', 0.7, skip='+y-x+x-z')
        wf.lbox(ua, ua + 3, ZS - 0.26, ZS - 0.12, 0.0, 0.07, 'stone', 0.6, skip='+y-x+x')
        wf.lbox(ua, ua + 3, ZS - 0.12, ZS + 0.02, -RC, 0.13, 'stone', 0.6, skip='+y-x+x')

    m = Mod(b, wf, ua); base_bay(ua); bs = m.end()
    for k in (0, 2, 4, 5, 6):
        bs.put(wf, UF + 3.0 * k)
    m = Mod(b, wf, UF - 3.0); base_bay(UF - 3.0, opening=False); bl = m.end()
    b.clip(bl.i0, wf.P(0.0, 0, 0), wf.U, bl.i1)
    bl2 = Mod(b, wf, UF + 21.0); base_bay(UF + 21.0, opening=False); bl2.end()
    b.clip(bl2.i0, wf.P(wf.L, 0, 0), -wf.U, bl2.i1)
    b.poly([wf.P(UF, Z0, -1.1), wf.P(UF + 9, Z0, -1.1), wf.P(UF + 9, ZS - 0.4, -1.1), wf.P(UF, ZS - 0.4, -1.1)], 'dark', 0.1, face=wf.N)
    b.poly([wf.P(UF + 12, Z0, -1.1), wf.P(UF + 21, Z0, -1.1), wf.P(UF + 21, ZS - 0.4, -1.1), wf.P(UF + 12, ZS - 0.4, -1.1)], 'dark', 0.1, face=wf.N)

    # ---- centre bay: tall arched entrance frontispiece (shop level + first upper floor) ----------
    ua = UF + 9.0; cx = ua + 1.5; ZE = 6.05; PR = 0.14
    op = arch(cx - 1.05, Z0, 2.10, 5.05 - Z0, 'round', seg=12)
    front = [(ua, Z0), (cx - 1.05, Z0)] + op[2:][::-1] + [(cx + 1.05, Z0), (ua + 3, Z0), (ua + 3, ZE), (ua, ZE)]
    wf.face(front, 'rustic', dens=0.8, d=PR, dfr=wf.bfr(ua))
    for uu, fu in ((ua, -1), (ua + 3, 1)):
        b.poly([wf.P(uu, Z0, 0.0), wf.P(uu, Z0, PR), wf.P(uu, ZE, PR), wf.P(uu, ZE, 0.0)], 'rustic', 0.8, face=wf.U * fu)
    reveal(b, wf, op, 0.55, 'stone', dens=0.7, d0=PR)
    zc = 5.05 - 1.05
    P = [[[wf.P(cx + sx * (0.16 if k == 0 else 0.24), (5.05 - 0.05, 5.62)[k], dd) for k in (0, 1)] for dd in (PR + 0.10, PR)] for sx in (-1, 1)]
    b.hexa(P, 'stone', 0.6, skip='+y')
    wf.lbox(ua - 0.06, ua + 3.06, ZE - 0.34, ZE - 0.18, 0.0, PR + 0.08, 'stone', 0.6, skip='+y')
    wf.lbox(ua - 0.12, ua + 3.12, ZE - 0.18, ZE, 0.0, PR + 0.16, 'stone', 0.6, skip='+y')
    for sx in (-1, 1):
        a0 = cx + sx * 1.05; a1 = cx + sx * 1.5
        wf.lbox(min(a0, a1), max(a0, a1), Z0, Z0 + 0.45, 0.0, PR + 0.06, 'granite', 0.7, skip='+y-z')
        wf.lbox(min(a0, a1), max(a0, a1), zc - 0.16, zc, 0.0, PR + 0.07, 'stone', 0.6, skip='+y')
    # doors + arched transom inside the recess
    dz = 2.55; dd = -0.55 + PR
    trp = [(cx - 1.05, dz + 0.02), (cx + 1.05, dz + 0.02), (cx + 1.05, zc)] + op[3:-1] + [(cx - 1.05, zc)]
    lower = grid_panes(cx - 0.97, dz + 0.10, cx + 0.97, zc - 0.03, 3, 1, mw=0.05)
    glaze(b, wf, trp, lower + fan_panes(cx, zc, 0.97, 4, mw=0.05, hub=0.22, seg=3), dd, 'iron')
    wf.face(pi_shape(cx - 1.05, Z0, cx + 1.05, dz + 0.02, cx - 0.86, cx + 0.86, dz - 0.08), 'iron', dens=0.7, d=dd, snap=False)
    b.poly([wf.P(cx - 1.05, Z0, dd - 0.10), wf.P(cx + 1.05, Z0, dd - 0.10), wf.P(cx + 1.05, dz + 0.02, dd - 0.10), wf.P(cx - 1.05, dz + 0.02, dd - 0.10)], 'dark', 0.1, face=wf.N)
    door_leaf(b, wf, cx - 0.86, Z0 + 0.01, 0.855, dz - 0.10 - Z0, dd - 0.04, 'door', lite=(0.13, 1.0, 0.725, 2.12), handle='right')
    door_leaf(b, wf, cx + 0.005, Z0 + 0.01, 0.855, dz - 0.10 - Z0, dd - 0.04, 'door', lite=(0.13, 1.0, 0.725, 2.12), handle='left')
    b.poly([wf.P(cx - 1.05, Z0 + 0.012, PR), wf.P(cx + 1.05, Z0 + 0.012, PR), wf.P(cx + 1.05, Z0 + 0.012, dd), wf.P(cx - 1.05, Z0 + 0.012, dd)], 'tile', 0.6, face=Z)
    for sx in (-1, 1):
        uu = cx + sx * 1.30
        wf.lbox(uu - 0.07, uu + 0.07, 2.25, 2.60, PR, PR + 0.16, 'iron', 0.5, skip='+y', mats={'-y': 'lamp', '-x': 'lamp', '+x': 'lamp'})
    # short upper part of the centre bay above the frontispiece
    holes = []
    window(b, wf, holes, cx, 6.25, 1.5, 0.72, 'rect', panes=(3, 1), rail=False, sill=0.08, lintel='stone', lintel_h=0.14)
    wf.brick(ua, rect(ua, ZE, ua + 3, ZS + FH), holes)
    b.poly([wf.P(ua + PS, ZS + FH, -RC), wf.P(ua + 3 - PS, ZS + FH, -RC), wf.P(ua + 3 - PS, ZS + FH, 0.0), wf.P(ua + PS, ZS + FH, 0.0)], 'brick', 0.5, face=Z)

    # ---- cornice, parapet and stepped pediment -----------------------------------------------------
    m = Mod(b, wf, uf)
    for i in range(6):
        a = uf + (i + 0.5) * 0.5
        wf.lbox(a - 0.11, a + 0.11, ZR - 0.02, ZR + 0.22, 0.0, 0.10, 'brick', WD, skip='+y+z')
    wf.lbox(uf, uf + 3, ZR + 0.22, ZR + 0.36, 0.0, 0.15, 'brick', WD, skip='+y-x+x')
    wf.lbox(uf, uf + 3, ZR + 0.36, ZR + 0.50, 0.0, 0.24, 'stone', 0.6, skip='+y-x+x')
    wf.brick(uf, rect(uf, ZR, uf + 3, ZP - 0.14))
    b.poly([wf.P(uf + PS, ZR, -RC), wf.P(uf + 3 - PS, ZR, -RC), wf.P(uf + 3 - PS, ZR, 0.0), wf.P(uf + PS, ZR, 0.0)], 'brick', 0.5, face=-Z)
    coping(b, wf, uf, uf + 3, ZP, over=0.06)
    fcor = m.end()
    for k in range(-1, 8):
        if k != 2:
            fcor.put(wf, UF + 3.0 * k, clip=(0.0, wf.L) if (k < 0 or k > 6) else None)
    for (cx_, cy_) in ((-XW, YF), (XW, YF), (XW, YB), (-XW, YB)):
        sx = 1 if cx_ > 0 else -1; sy = 1 if cy_ > 0 else -1
        b.box(cx_ - sx * 0.30, cx_ + sx * 0.25, cy_ - sy * 0.30, cy_ + sy * 0.25, ZR + 0.22, ZR + 0.50, 'stone', 0.5)
        b.box(cx_ - sx * 0.36, cx_ + sx * 0.07, cy_ - sy * 0.36, cy_ + sy * 0.07, ZP - 0.15, ZP + 0.012, 'stone', 0.5)
    roof_and_parapet(b, (wf, wr, wb, wl), -XW, XW, YF, YB, ZR, ZP)
    # stepped pediment over the three centre bays (parapet 18.0 -> 18.45 -> 18.9)
    for (u0, u1, zt) in ((UF + 6.0, UF + 15.0, ZP + 0.45), (UF + 8.4, UF + 12.6, ZP + 0.90)):
        wf.lbox(u0, u1, ZP - 0.02, zt - 0.12, -0.30, 0.0, 'brick', 0.7, skip='-z+z')
        wf.lbox(u0 - 0.06, u1 + 0.06, zt - 0.12, zt, -0.36, 0.06, 'stone', 0.45)
    cxp = UF + 10.5
    wf.lbox(cxp - 1.45, cxp + 1.45, ZP + 0.08, ZP + 0.66, 0.0, 0.04, 'stone', 0.6, skip='+y')
    wf.lbox(cxp - 1.25, cxp + 1.25, ZP + 0.20, ZP + 0.54, 0.04, 0.065, 'stone', 0.6, skip='+y')
    for uu in (UF + 6.0, UF + 15.0, UF + 8.4, UF + 12.6):
        zz = ZP + (0.45 if uu in (UF + 6.0, UF + 15.0) else 0.90)
        wf.lbox(uu - 0.17, uu + 0.17, zz, zz + 0.10, -0.33, 0.03, 'stone', 0.4, skip='-z')
        c = wf.P(uu, 0, -0.15)
        cyl(b, c.x, c.y, 0.13, zz + 0.10, zz + 0.40, 6, 'stone', 0.4, r1=0.02)

    # ---- roof -----------------------------------------------------------------------------------
    water_tank(b, -5.5, 4.0, ZR)
    bulkhead(b, 3.5, 6.3, 2.5, 5.9, ZR)
    hatch(b, 8.0, -4.0, ZR)
    for (x, y) in ((-8.0, -4.5), (0.5, 6.5), (9.0, 6.0)):
        vent(b, x, y, ZR)
    turbine(b, -1.0, -5.0, ZR)
    ac_unit(b, 4.0, -4.5, ZR); ac_unit(b, 0.0, 1.0, ZR, sx=1.6, sy=1.0, h=1.0)
    return b


PAL_C = dict(stone=(0.56, 0.53, 0.47), rustic=(0.50, 0.47, 0.41), iron=(0.06, 0.05, 0.04), frame=(0.07, 0.07, 0.065),
             door=(0.15, 0.08, 0.04), door_w=0.855, door_h=2.30, door_panels=[(0.11, 0.14, 0.745, 0.86)], door_frames=[(0.13, 1.0, 0.725, 2.12)],
             ghost=(5.6, 2.5), ghost2=(5.6, 2.3), brick_var=0.16)


# =====================================================================
#  pipeline
# =====================================================================
BLOCKS = {}
HEIGHTS = {'a': 11.5, 'b': 15.0, 'c': 18.5}
LIMIT = 480 * 1000


def register():
    BLOCKS['a'] = (block_a, PAL_A)
    if 'block_b' in globals():
        BLOCKS['b'] = (block_b, PAL_B)
    if 'block_c' in globals():
        BLOCKS['c'] = (block_c, PAL_C)


def stats(name, b):
    x0, x1, y0, y1, z0, z1 = b.bounds()
    tris = b.tri_count()
    ok = abs(x0 + 12) < 1e-6 and abs(x1 - 12) < 1e-6 and abs(y0 + 10) < 1e-6 and abs(y1 - 10) < 1e-6 and abs(z0) < 1e-6
    by = {}
    for f in b.F:
        by[f.mat] = by.get(f.mat, 0) + len(f.pts) - 2
    print('  %s: %d tris | X [%.3f, %.3f] Y [%.3f, %.3f] Z [%.3f, %.3f] | footprint %s' % (name, tris, x0, x1, y0, y1, z0, z1, 'OK' if ok else 'VIOLATION'))
    print('  tris by material: ' + ', '.join('%s %d' % kv for kv in sorted(by.items(), key=lambda kv: -kv[1])))
    return tris


def process(key, nobake=False, fast=False):
    t0 = time.time()
    fn, pal = BLOCKS[key]
    name = 'block_' + key
    print('== %s' % name)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    b = fn()
    stats(name, b)
    b.pack_fixed()
    os.makedirs(WORK, exist_ok=True)
    cpath = os.path.join(WORK, name + '_basecolor.jpg'); npath = os.path.join(WORK, name + '_normal.jpg')
    if nobake:
        # size estimate with the previous (or no) textures
        if not (os.path.exists(cpath) and os.path.exists(npath)):
            open(cpath, 'wb').close() if not os.path.exists(cpath) else None
            open(npath, 'wb').close() if not os.path.exists(npath) else None
        st, mn, mx = write_glb(os.path.join(WORK, name + '_geom.glb'), name, b, cpath, npath)
        nb = os.path.getsize(os.path.join(WORK, name + '_geom.glb')) - os.path.getsize(cpath) - os.path.getsize(npath)
        print('  geometry only: %.1f kB  %s' % (nb / 1000.0, st))
        return
    keys = sorted(set(f.mat for f in b.F))
    mats = make_mats(keys, b.ppm, pal)
    ob = b.make_object(name, keys, dup=False)
    occ = b.make_object(name + '_occluder', keys, dup=True)
    for k in keys:
        ob.data.materials.append(mats[k])
    res = hk.bake_all(ob, SIZE, s_col=(6 if fast else 24), s_nrm=(6 if fast else 24), s_ao=(16 if fast else 96))
    hk.save_image(res['color'], os.path.join(WORK, name + '_basecolor_preview.png'), fmt='PNG')
    path = os.path.join(ASSETS, name + '.glb')
    os.makedirs(ASSETS, exist_ok=True)
    for qc, qn in ((90, 86), (86, 82), (82, 78), (78, 74), (74, 70), (70, 66), (64, 60), (58, 54), (50, 48)):
        hk.save_image(res['color'], cpath, quality=qc)
        hk.save_image(res['normal'], npath, noncolor=True, quality=qn)
        st, mn, mx = write_glb(path, name, b, cpath, npath)
        size = os.path.getsize(path)
        if size <= LIMIT - 2000:
            break
    print('  jpeg quality %d/%d: base %.1f kB, normal %.1f kB' % (qc, qn, os.path.getsize(cpath) / 1000.0, os.path.getsize(npath) / 1000.0))
    print('  exported %s  %.1f kB  %s  (%.0fs)' % (path, size / 1000.0, st, time.time() - t0))
    return path


def check_glb(key):
    """Validate the exported file: structure, footprint, heights, materials, triangles, size, textures."""
    name = 'block_' + key
    path = os.path.join(ASSETS, name + '.glb')
    with open(path, 'rb') as fh:
        data = fh.read()
    clen = struct.unpack('<I', data[12:16])[0]
    js = json.loads(data[20:20 + clen])
    node = js['nodes'][0]; T = node['translation']; Sc = node['scale']
    tris = 0; verts = 0; mn = [1e9] * 3; mx = [-1e9] * 3
    for pr in js['meshes'][0]['primitives']:
        a = js['accessors'][pr['attributes']['POSITION']]
        tris += js['accessors'][pr['indices']]['count'] // 3; verts += a['count']
        for i in range(3):
            mn[i] = min(mn[i], T[i] + Sc[i] * a['min'][i] / 65535.0); mx[i] = max(mx[i], T[i] + Sc[i] * a['max'][i] / 65535.0)
    mats = [m['name'] for m in js['materials']]
    imgs = [(i['name'], i['mimeType'], js['bufferViews'][i['bufferView']]['byteLength']) for i in js['images']]
    # emulate the game's loader (src/glb.js): de-quantise, computeVertexNormals on the indexed
    # primitive, and measure how far the resulting vertex normals are from the flat face normals
    binb = data[20 + clen + 8:]
    soft = 0; corners = 0; worst = 0.0
    for pr in js['meshes'][0]['primitives']:
        a = js['accessors'][pr['attributes']['POSITION']]; bv = js['bufferViews'][a['bufferView']]
        raw = np.frombuffer(binb, np.uint16, count=a['count'] * 4, offset=bv['byteOffset']).reshape(-1, 4)[:, :3]
        P = raw.astype(np.float64) / 65535.0 * np.array(Sc) + np.array(T)
        ai = js['accessors'][pr['indices']]; bi = js['bufferViews'][ai['bufferView']]
        I = np.frombuffer(binb, np.uint16, count=ai['count'], offset=bi['byteOffset']).reshape(-1, 3).astype(np.int64)
        fn = np.cross(P[I[:, 1]] - P[I[:, 0]], P[I[:, 2]] - P[I[:, 0]])
        vn = np.zeros_like(P)
        for c in range(3):
            np.add.at(vn, I[:, c], fn)
        vn /= np.maximum(np.linalg.norm(vn, axis=1, keepdims=True), 1e-12)
        fu = fn / np.maximum(np.linalg.norm(fn, axis=1, keepdims=True), 1e-12)
        for c in range(3):
            ang = np.degrees(np.arccos(np.clip((vn[I[:, c]] * fu).sum(axis=1), -1, 1)))
            soft += int((ang > 3.0).sum()); corners += len(ang); worst = max(worst, float(ang.max()))
    print('   loader emulation: %.1f%% of triangle corners get a smoothed normal (ribbons/cylinders), worst deviation %.0f deg' % (100.0 * soft / corners, worst))
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    obs = [o for o in bpy.data.objects if o.type == 'MESH']
    res = sorted(set(tuple(i.size) for i in bpy.data.images if i.size[0] > 0))
    wmin = [1e9] * 3; wmax = [-1e9] * 3
    for o in obs:
        for v in o.data.vertices:
            p = o.matrix_world @ v.co
            for i in range(3):
                wmin[i] = min(wmin[i], p[i]); wmax[i] = max(wmax[i], p[i])
    print('-- %s: %d bytes (%.1f kB) | node %s | materials %s' % (os.path.basename(path), len(data), len(data) / 1000.0, [n['name'] for n in js['nodes']], mats))
    print('   triangles %d, vertices %d | glTF bounds min (%.3f, %.3f, %.3f) max (%.3f, %.3f, %.3f)' % (tris, verts, *mn, *mx))
    print('   re-imported in Blender: bounds X [%.3f, %.3f] Y [%.3f, %.3f] Z [%.3f, %.3f] | image sizes %s' % (wmin[0], wmax[0], wmin[1], wmax[1], wmin[2], wmax[2], res))
    print('   images %s | attributes %s | extensions %s' % (imgs, sorted(js['meshes'][0]['primitives'][0]['attributes']), js.get('extensionsRequired')))
    ok = (abs(mn[0] + 12) < 2e-3 and abs(mx[0] - 12) < 2e-3 and abs(mn[2] + 10) < 2e-3 and abs(mx[2] - 10) < 2e-3 and abs(mn[1]) < 2e-3
          and set(mats) == {'block_tint', 'block_body', 'block_glass'} and 9000 <= tris <= 14000 and len(data) <= LIMIT
          and len(imgs) == 2 and res == [(SIZE, SIZE)] and [n['name'] for n in js['nodes']] == [name])
    print('   contract:', 'OK' if ok else 'FAILED')
    return ok


def main():
    argv = sys.argv[1:]
    register()
    keys = [a for a in argv if a in BLOCKS] or sorted(BLOCKS)
    nobake = '--nobake' in argv
    for k in keys:
        process(k, nobake=nobake, fast='--fast' in argv)
    if not nobake:
        ok = [check_glb(k) for k in keys]
        print('ALL CONTRACT CHECKS', 'OK' if all(ok) else 'FAILED')
    if '--review' in argv:
        import subprocess
        subprocess.run([sys.executable, os.path.join(HERE, 'block_review.py')] + keys + ['--row'], check=False)


if __name__ == '__main__':
    main()
