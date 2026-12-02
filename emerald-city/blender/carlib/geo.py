"""Mesh helpers: prisms from 2D outlines, exact booleans, grooves, reference normals."""
import math
import numpy as np
import bpy
import bmesh
from mathutils import Vector, kdtree
from mathutils.bvhtree import BVHTree
from mathutils.geometry import tessellate_polygon


# --------------------------------------------------------------------------- 2D shapes
def resample(pts, step, closed=True):
    p = np.asarray(pts, float)
    if closed:
        p = np.vstack([p, p[:1]])
    seg = np.linalg.norm(np.diff(p, axis=0), axis=1)
    s = np.concatenate([[0], np.cumsum(seg)])
    n = max(3, int(round(s[-1] / step)))
    t = np.linspace(0, s[-1], n + 1)
    if closed:
        t = t[:-1]
    return np.stack([np.interp(t, s, p[:, 0]), np.interp(t, s, p[:, 1])], axis=1)


def fillet(pts, r, n=6, closed=True):
    """round the corners of a polygon/polyline. r: scalar or per-vertex list."""
    p = [np.asarray(q, float) for q in pts]
    m = len(p)
    rs = r if isinstance(r, (list, tuple)) else [r] * m
    out = []
    for i in range(m):
        if not closed and (i == 0 or i == m - 1):
            out.append(p[i])
            continue
        a, b, c = p[i - 1], p[i], p[(i + 1) % m]
        u = a - b
        v = c - b
        lu, lv = np.linalg.norm(u), np.linalg.norm(v)
        u /= lu
        v /= lv
        cosang = float(np.clip(np.dot(u, v), -1, 1))
        ang = math.acos(cosang)
        if rs[i] <= 1e-6 or ang > math.pi - 0.02 or ang < 0.02:
            out.append(b)
            continue
        t = rs[i] / math.tan(ang / 2)
        t = min(t, lu * 0.48, lv * 0.48)
        rr = t * math.tan(ang / 2)
        p0 = b + u * t
        p1 = b + v * t
        bis = (u + v)
        bis /= np.linalg.norm(bis)
        cen = b + bis * (rr / math.sin(ang / 2))
        a0 = math.atan2(p0[1] - cen[1], p0[0] - cen[0])
        a1 = math.atan2(p1[1] - cen[1], p1[0] - cen[0])
        da = a1 - a0
        while da > math.pi:
            da -= 2 * math.pi
        while da < -math.pi:
            da += 2 * math.pi
        for k in range(n + 1):
            aa = a0 + da * k / n
            out.append(cen + rr * np.array([math.cos(aa), math.sin(aa)]))
    return np.array(out)


def smooth_poly(pts, sigma, step=0.01, closed=True):
    """resample + gaussian smooth a polyline (rounds corners, sigma in metres)."""
    p = resample(pts, step, closed)
    r = max(1, int(3 * sigma / step))
    k = np.exp(-0.5 * (np.arange(-r, r + 1) * step / sigma) ** 2)
    k /= k.sum()
    out = np.zeros_like(p)
    for a in range(2):
        if closed:
            ext = np.concatenate([p[-r:, a], p[:, a], p[:r, a]])
        else:
            ext = np.pad(p[:, a], r, mode='reflect', reflect_type='odd')
        out[:, a] = np.convolve(ext, k, mode='valid')
    return out


def poly_area(p):
    p = np.asarray(p)
    x, y = p[:, 0], p[:, 1]
    return 0.5 * float(np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y))


def ccw(p):
    p = np.asarray(p, float)
    return p if poly_area(p) > 0 else p[::-1].copy()


def offset(pts, d, closed=True):
    """offset polyline by d (positive = outward for a CCW polygon / to the right of travel)."""
    p = np.asarray(pts, float)
    if closed:
        prev = np.roll(p, 1, axis=0)
        nxt = np.roll(p, -1, axis=0)
    else:
        prev = np.vstack([p[:1] * 2 - p[1:2], p[:-1]])
        nxt = np.vstack([p[1:], p[-1:] * 2 - p[-2:-1]])
    t1 = p - prev
    t2 = nxt - p
    t1 /= np.linalg.norm(t1, axis=1, keepdims=True) + 1e-12
    t2 /= np.linalg.norm(t2, axis=1, keepdims=True) + 1e-12
    n1 = np.stack([t1[:, 1], -t1[:, 0]], axis=1)
    n2 = np.stack([t2[:, 1], -t2[:, 0]], axis=1)
    n = n1 + n2
    ln = np.linalg.norm(n, axis=1, keepdims=True) + 1e-12
    n /= ln
    cosh = np.clip((n * n1).sum(1, keepdims=True), 0.35, 1)
    return p + n * d / cosh


def clip_halfplane(poly, a, b, c):
    """keep the part of polygon where a*x + b*y + c >= 0 (Sutherland-Hodgman)."""
    p = np.asarray(poly, float)
    out = []
    m = len(p)
    for i in range(m):
        s, e = p[i], p[(i + 1) % m]
        ds = a * s[0] + b * s[1] + c
        de = a * e[0] + b * e[1] + c
        if ds >= 0:
            out.append(s)
        if (ds >= 0) != (de >= 0):
            t = ds / (ds - de)
            out.append(s + (e - s) * t)
    return np.array(out)


def ellipse(cx, cy, rx, ry, n=48, a0=0.0):
    t = a0 + np.arange(n) / n * 2 * math.pi
    return np.stack([cx + rx * np.cos(t), cy + ry * np.sin(t)], axis=1)


def rrect(x0, y0, x1, y1, r, n=5):
    return fillet([(x0, y0), (x1, y0), (x1, y1), (x0, y1)], r, n)


# --------------------------------------------------------------------------- frames
class Frame:
    """projection frame: world = O + u*U + v*V + d*W."""

    def __init__(self, O, U, V):
        self.O = np.asarray(O, float)
        self.U = np.asarray(U, float)
        self.U /= np.linalg.norm(self.U)
        V = np.asarray(V, float)
        V = V - self.U * np.dot(V, self.U)
        self.V = V / np.linalg.norm(V)
        self.W = np.cross(self.U, self.V)

    def to_world(self, uv, d=0.0):
        uv = np.asarray(uv, float)
        return self.O + uv[..., 0:1] * self.U + uv[..., 1:2] * self.V + np.asarray(d)[..., None] * self.W

    def to_local(self, p):
        q = np.asarray(p, float) - self.O
        return np.stack([q @ self.U, q @ self.V, q @ self.W], axis=-1)


SIDE = Frame((0, 0, 0), (0, 1, 0), (0, 0, 1))     # u=y, v=z, w=+x
TOP = Frame((0, 0, 0), (1, 0, 0), (0, 1, 0))      # u=x, v=y, w=+z
FRONT = Frame((0, 0, 0), (1, 0, 0), (0, 0, 1))    # u=x, v=z, w=-y
REAR = Frame((0, 0, 0), (-1, 0, 0), (0, 0, 1))    # u=-x, v=z, w=+y


# --------------------------------------------------------------------------- objects
CUTDEFS = {}
def new_obj(name, verts, faces, mat=None, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(map(float, v)) for v in verts], [], [tuple(f) for f in faces])
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    if mat is not None:
        me.materials.append(mat if not isinstance(mat, str) else bpy.data.materials[mat])
    if smooth:
        me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    return ob


def obj_from_bm(name, bm, mats=None):
    me = bpy.data.meshes.new(name)
    bm.to_mesh(me)
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    for m in mats or []:
        me.materials.append(bpy.data.materials[m] if isinstance(m, str) else m)
    return ob


def dup(ob, name=None):
    o = ob.copy()
    o.data = ob.data.copy()
    if name:
        o.name = name
        o.data.name = name
    bpy.context.scene.collection.objects.link(o)
    return o


def remove(ob):
    CUTDEFS.pop(ob.name, None)
    me = ob.data
    bpy.data.objects.remove(ob, do_unlink=True)
    if me and me.users == 0:
        bpy.data.meshes.remove(me)


def _jitter(verts):
    """tiny deterministic rigid perturbation so cutter faces never line up with skin edges
    (the float boolean solver silently fails on coincident geometry)."""
    v = np.asarray(verts, float)
    c = v.mean(0)
    a, b, g = 2.1e-4, -1.7e-4, 1.3e-4
    R = np.array([[1, -g, b], [g, 1, -a], [-b, a, 1]])
    return (v - c) @ R.T + c + np.array([3.1e-5, -2.3e-5, 1.7e-5])


def prism(name, pts2d, frame, d0, d1):
    """closed solid from a simple 2D polygon extruded along frame.W between d0 and d1."""
    p = ccw(pts2d)
    n = len(p)
    a = frame.to_world(p, np.full(n, d0))
    b = frame.to_world(p, np.full(n, d1))
    verts = np.vstack([a, b])
    tris = tessellate_polygon([[Vector((q[0], q[1], 0)) for q in p]])
    faces = []
    for t in tris:
        faces.append((t[0], t[1], t[2]))               # facing -W ... fixed by recalc below
        faces.append((t[2] + n, t[1] + n, t[0] + n))
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, j + n, i + n))
    ob = new_obj(name, verts, faces, smooth=False)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    CUTDEFS[ob.name] = [(frame, np.asarray(p), None, min(d0, d1), max(d0, d1))]
    return ob


def ribbon(path, width, closed):
    """2D polygon(s) for a slot of given width along a path. Returns list of simple polygons."""
    p = np.asarray(path, float)
    a = offset(p, width / 2, closed)
    b = offset(p, -width / 2, closed)
    if not closed:
        return [np.vstack([a, b[::-1]])]
    # closed ring -> split into two C-shaped simple polygons (avoid a polygon with hole)
    n = len(p)
    h = n // 2
    r1 = np.vstack([a[:h + 1], b[:h + 1][::-1]])
    r2 = np.vstack([a[h:], a[:1], b[:1], b[h:][::-1]])
    return [r1, r2]


def slot_prism(name, path, width, frame, d0, d1, closed):
    if not closed:
        return prism(name, ribbon(path, width, False)[0], frame, d0, d1)
    # closed ring: one manifold solid (annulus extruded)
    p = np.asarray(path, float)
    a = offset(p, width / 2, True)
    b = offset(p, -width / 2, True)
    n = len(p)
    verts = np.vstack([frame.to_world(a, np.full(n, d0)), frame.to_world(b, np.full(n, d0)),
                       frame.to_world(a, np.full(n, d1)), frame.to_world(b, np.full(n, d1))])
    faces = []
    for i in range(n):
        j = (i + 1) % n
        faces.append((i, j, n + j, n + i))                         # bottom annulus
        faces.append((2 * n + i, 3 * n + i, 3 * n + j, 2 * n + j))  # top annulus
        faces.append((i, 2 * n + i, 2 * n + j, j))                 # wall a
        faces.append((n + i, n + j, 3 * n + j, 3 * n + i))         # wall b
    ob = new_obj(name, verts, faces, smooth=False)
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    bm.to_mesh(ob.data)
    bm.free()
    if poly_area(a) < poly_area(b) if poly_area(a) > 0 else poly_area(a) > poly_area(b):
        a, b = b, a
    CUTDEFS[ob.name] = [(frame, a, b, min(d0, d1), max(d0, d1))]
    return ob


def union(c1, c2):
    """merge two cutters into c1."""
    d = CUTDEFS.get(c1.name, []) + CUTDEFS.get(c2.name, [])
    boolean(c1, c2, 'UNION', solid=True)
    CUTDEFS[c1.name] = d
    return c1


def pip(pts, poly):
    """even-odd point-in-polygon, vectorised over points (N,2)."""
    x, y = pts[:, 0], pts[:, 1]
    inside = np.zeros(len(pts), bool)
    px, py = poly[:, 0], poly[:, 1]
    n = len(poly)
    for i in range(n):
        j = (i + 1) % n
        yi, yj = py[i], py[j]
        if yi == yj:
            continue
        c = ((yi > y) != (yj > y)) & (x < (px[j] - px[i]) * (y - yi) / (yj - yi) + px[i])
        inside ^= c
    return inside


def inside_cutter(cutter, pts):
    out = np.zeros(len(pts), bool)
    for frame, a, b, d0, d1 in CUTDEFS[cutter.name]:
        loc = frame.to_local(pts)
        m = (loc[:, 2] >= d0) & (loc[:, 2] <= d1) & pip(loc[:, :2], a)
        if b is not None:
            m &= ~pip(loc[:, :2], b)
        out |= m
    return out


def face_interior_points(me):
    """one robust interior point per polygon (centroid of its largest triangle)."""
    me.calc_loop_triangles()
    nt = len(me.loop_triangles)
    tv = np.zeros(nt * 3, int)
    me.loop_triangles.foreach_get('vertices', tv)
    tp = np.zeros(nt, int)
    me.loop_triangles.foreach_get('polygon_index', tp)
    ta = np.zeros(nt)
    me.loop_triangles.foreach_get('area', ta)
    co = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    cen = co[tv.reshape(-1, 3)].mean(1)
    order = np.lexsort((ta, tp))          # last per polygon = largest
    last = np.ones(nt, bool)
    last[:-1] = tp[order][1:] != tp[order][:-1]
    sel = order[last]
    pts = np.zeros((len(me.polygons), 3))
    pts[tp[sel]] = cen[sel]
    return pts


def join(obs, name=None):
    """join mesh objects into the first (keeps material slots by name)."""
    obs = [o for o in obs if o is not None]
    base = obs[0]
    mats = [m.name for m in base.data.materials]
    bm = bmesh.new()
    bm.from_mesh(base.data)
    for o in obs[1:]:
        remap = []
        for m in o.data.materials:
            if m.name not in mats:
                mats.append(m.name)
                base.data.materials.append(m)
            remap.append(mats.index(m.name))
        tmp = bmesh.new()
        tmp.from_mesh(o.data)
        tmp.transform(base.matrix_world.inverted() @ o.matrix_world)
        if remap:
            for f in tmp.faces:
                f.material_index = remap[min(f.material_index, len(remap) - 1)]
        me = bpy.data.meshes.new('tmpjoin')
        tmp.to_mesh(me)
        tmp.free()
        bm.from_mesh(me)
        bpy.data.meshes.remove(me)
        remove(o)
    bm.to_mesh(base.data)
    bm.free()
    if name:
        base.name = name
        base.data.name = name
    return base


def _apply_bool(ob, cutter, op, solver, keep_attr):
    me0 = ob.data
    if keep_attr:
        at = me0.attributes.get('keep') or me0.attributes.new('keep', 'INT', 'FACE')
        at.data.foreach_set('value', [1] * len(me0.polygons))
    m = ob.modifiers.new('b', 'BOOLEAN')
    m.object = cutter
    m.operation = op
    m.solver = solver
    dg = bpy.context.evaluated_depsgraph_get()
    dg.update()
    me = bpy.data.meshes.new_from_object(ob.evaluated_get(dg))
    ob.modifiers.remove(m)
    if keep_attr:
        at = me.attributes.get('keep')
        vals = np.zeros(len(me.polygons), int)
        if at is not None and len(vals):
            at.data.foreach_get('value', vals)
        if (vals == 0).any():
            bm = bmesh.new()
            bm.from_mesh(me)
            bm.faces.ensure_lookup_table()
            bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.nonzero(vals == 0)[0]], context='FACES')
            bm.to_mesh(me)
            bm.free()
        for mm in (me, me0):
            at = mm.attributes.get('keep')
            if at is not None:
                mm.attributes.remove(at)
    return me


def _keep_faces(me, mask):
    if mask.all():
        return
    bm = bmesh.new()
    bm.from_mesh(me)
    bm.faces.ensure_lookup_table()
    bmesh.ops.delete(bm, geom=[bm.faces[i] for i in np.nonzero(~mask)[0]], context='FACES')
    bm.to_mesh(me)
    bm.free()


def boolean(ob, cutter, op, solver=None, solid=False):
    """solid=True: ordinary exact solid boolean.
    solid=False: `ob` is an open surface cut by a closed prism cutter.  The exact solver is used
    only to imprint the intersection (it cannot be trusted to classify open shells); which side of
    every resulting face lies in the cutter is decided analytically from the cutter's 2D outline."""
    me0 = ob.data
    mats = [m for m in me0.materials if m is not None]
    if not solid and len(me0.polygons) == 0:
        return ob
    if solid:
        me = _apply_bool(ob, cutter, op, solver or 'EXACT', False)
    else:
        me = _apply_bool(ob, cutter, 'DIFFERENCE', 'EXACT', True)
        if len(me.polygons) == 0:
            # the exact solver returns nothing for inward-facing shells: imprint with flipped winding
            bpy.data.meshes.remove(me)
            me0.flip_normals()
            me = _apply_bool(ob, cutter, 'DIFFERENCE', 'EXACT', True)
            me0.flip_normals()
            me.flip_normals()
        ins = inside_cutter(cutter, face_interior_points(me)) if len(me.polygons) else np.zeros(0, bool)
        if op == 'DIFFERENCE':
            _keep_faces(me, ~ins)
        else:
            if not ins.any():
                bpy.data.meshes.remove(me)
                me = _apply_bool(ob, cutter, 'INTERSECT', 'EXACT', True)
                ins = inside_cutter(cutter, face_interior_points(me)) if len(me.polygons) else np.zeros(0, bool)
            _keep_faces(me, ins)
    ob.data = me
    me.name = me0.name
    if me0.users == 0:
        bpy.data.meshes.remove(me0)
    me.materials.clear()
    for mm in mats:
        me.materials.append(mm)
    if len(me.polygons) and len(me.materials):
        mi = np.zeros(len(me.polygons), int)
        me.polygons.foreach_get('material_index', mi)
        if mi.max() >= len(me.materials):
            me.polygons.foreach_set('material_index', np.minimum(mi, len(me.materials) - 1))
    return ob


def set_mat(ob, mat):
    me = ob.data
    me.materials.clear()
    me.materials.append(bpy.data.materials[mat])
    me.polygons.foreach_set('material_index', [0] * len(me.polygons))


def tri_count(ob):
    me = ob.data
    return sum(len(p.vertices) - 2 for p in me.polygons)


# --------------------------------------------------------------------------- reference surface
class Ref:
    """dense reference of the analytic skin for smooth normals / projection."""

    def __init__(self, V, N):
        nk, nr, _ = V.shape
        v = V.reshape(-1, 3)
        n = N.reshape(-1, 3)
        vm = v * np.array([-1, 1, 1])
        nm = n * np.array([-1, 1, 1])
        self.v = np.vstack([v, vm])
        self.n = np.vstack([n, nm])
        tris = []
        for k in range(nk - 1):
            for r in range(nr - 1):
                a = k * nr + r
                b = (k + 1) * nr + r
                c = (k + 1) * nr + r + 1
                d = k * nr + r + 1
                tris.append((a, b, c))
                tris.append((a, c, d))
        t = np.array(tris)
        self.t = np.vstack([t, t + len(v)])
        self.bvh = BVHTree.FromPolygons([Vector(p) for p in self.v], [tuple(int(i) for i in q) for q in self.t])

    def lookup(self, pts):
        """returns (nearest points, interpolated normals, distance)"""
        pts = np.asarray(pts, float)
        loc = np.zeros_like(pts)
        idx = np.zeros(len(pts), int)
        for i, p in enumerate(pts):
            l, _, ix, _ = self.bvh.find_nearest(Vector(p))
            loc[i] = l
            idx[i] = ix
        tri = self.t[idx]
        a, b, c = self.v[tri[:, 0]], self.v[tri[:, 1]], self.v[tri[:, 2]]
        v0, v1, v2 = b - a, c - a, loc - a
        d00 = (v0 * v0).sum(1)
        d01 = (v0 * v1).sum(1)
        d11 = (v1 * v1).sum(1)
        d20 = (v2 * v0).sum(1)
        d21 = (v2 * v1).sum(1)
        den = d00 * d11 - d01 * d01
        den = np.where(np.abs(den) < 1e-20, 1e-20, den)
        w1 = np.clip((d11 * d20 - d01 * d21) / den, 0, 1)
        w2 = np.clip((d00 * d21 - d01 * d20) / den, 0, 1)
        w0 = np.clip(1 - w1 - w2, 0, 1)
        n = self.n[tri[:, 0]] * w0[:, None] + self.n[tri[:, 1]] * w1[:, None] + self.n[tri[:, 2]] * w2[:, None]
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        on = np.abs(pts[:, 0]) < 1e-6
        n[on, 0] = 0
        n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
        return loc, n, np.linalg.norm(loc - pts, axis=1)

    def ray(self, origin, direction, dist=10.0):
        l, n, ix, d = self.bvh.ray_cast(Vector(origin), Vector(direction), dist)
        return None if l is None else np.array(l)


# --------------------------------------------------------------------------- boundary tools
def boundary_edges(bm, skip_sym=True):
    out = []
    for e in bm.edges:
        if e.is_boundary:
            if skip_sym and abs(e.verts[0].co.x) < 1e-6 and abs(e.verts[1].co.x) < 1e-6:
                continue
            out.append(e)
    return out


def boundary_keys(ob):
    """set of rounded midpoints of current open boundary edges (to tell new ones apart later)."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    keys = set()
    for e in boundary_edges(bm):
        m = (e.verts[0].co + e.verts[1].co) / 2
        keys.add((round(m.x, 4), round(m.y, 4), round(m.z, 4)))
    bm.free()
    return keys


def extrude_boundary(ob, move, mat_index=None, old_keys=None, steps=1, edge_filter=None):
    """extrude the (new) open boundary edges of ob.  move(points ndarray, step) -> new points.
    returns number of edges extruded."""
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    wl = bm.faces.layers.int.get('wall') or bm.faces.layers.int.new('wall')
    edges = boundary_edges(bm)
    if old_keys:
        ne = []
        for e in edges:
            m = (e.verts[0].co + e.verts[1].co) / 2
            if (round(m.x, 4), round(m.y, 4), round(m.z, 4)) not in old_keys:
                ne.append(e)
        edges = ne
    if edge_filter:
        edges = [e for e in edges if edge_filter(e)]
    n = len(edges)
    for st in range(steps):
        if not edges:
            break
        res = bmesh.ops.extrude_edge_only(bm, edges=edges)
        nv = [g for g in res['geom'] if isinstance(g, bmesh.types.BMVert)]
        nf = [g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)]
        pts = np.array([v.co[:] for v in nv])
        new = move(pts, st)
        for v, p in zip(nv, new):
            v.co = p
        if mat_index is not None:
            for f in nf:
                f.material_index = mat_index
        nfs = set(nf)
        for f in nf:
            f.smooth = True
            f[wl] = 1
            # keep winding consistent with the face the wall grows out of (edge shared with a
            # face that is not part of this extrusion step)
            for l in f.loops:
                other = [g for g in l.edge.link_faces if g not in nfs]
                if other:
                    lo = [q for q in other[0].loops if q.edge == l.edge][0]
                    if lo.vert == l.vert:
                        f.normal_flip()
                    break
        nvs = set(nv)
        edges = [g for g in res['geom'] if isinstance(g, bmesh.types.BMEdge)
                 and all(v in nvs for v in g.verts)]
    bm.to_mesh(ob.data)
    bm.free()
    return n


def mat_index(ob, name):
    for i, m in enumerate(ob.data.materials):
        if m.name == name:
            return i
    ob.data.materials.append(bpy.data.materials[name])
    return len(ob.data.materials) - 1


def weld(ob, dist=2e-4):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=dist)
    bm.to_mesh(ob.data)
    bm.free()


def move_along(ref, depth):
    def f(pts, step=0):
        _, n, _ = ref.lookup(pts)
        return pts - n * depth
    return f


def move_vec(vec):
    v = np.asarray(vec, float)

    def f(pts, step=0):
        return pts + v
    return f


def groove(skin, cutter, ref, depth=0.007, wall='paint', floor='trim_black', vec=None):
    """cut a slot into the skin and rebuild it as a recessed channel (walls + floor)."""
    mv = move_vec(vec) if vec is not None else move_along(ref, depth)
    fl = dup(skin, 'floor')
    boolean(fl, cutter, 'INTERSECT')
    if len(fl.data.polygons) == 0:
        remove(fl)
        return False
    keys = boundary_keys(skin)
    boolean(skin, cutter, 'DIFFERENCE')
    extrude_boundary(skin, mv, mat_index(skin, wall), old_keys=keys)
    # floor: push down
    co = np.array([v.co[:] for v in fl.data.vertices])
    co = mv(co, 0)
    fl.data.vertices.foreach_set('co', co.ravel())
    set_mat(fl, floor)
    join([skin, fl])
    weld(skin, 3e-4)
    return True


def cut_hole(skin, cutter, ref=None, flange=0.0, wall='paint', vec=None, keep=True, steps=1, move=None,
             edge_filter=None):
    """cut a hole; returns the removed piece (object) if keep; extrudes a flange along the hole edge."""
    piece = None
    if keep:
        piece = dup(skin, 'piece')
        boolean(piece, cutter, 'INTERSECT')
    keys = boundary_keys(skin)
    boolean(skin, cutter, 'DIFFERENCE')
    if flange or vec is not None or move is not None:
        mv = move or (move_vec(vec) if vec is not None else move_along(ref, flange))
        extrude_boundary(skin, mv, mat_index(skin, wall), old_keys=keys, steps=steps, edge_filter=edge_filter)
    return piece


def displace(ob, ref, depth):
    co = np.array([v.co[:] for v in ob.data.vertices])
    if len(co) == 0:
        return
    _, n, _ = ref.lookup(co)
    co -= n * depth
    ob.data.vertices.foreach_set('co', co.ravel())
    ob.data.update()


def mirror_x(ob, weld_dist=1e-5):
    bm = bmesh.new()
    bm.from_mesh(ob.data)
    geom = bm.verts[:] + bm.edges[:] + bm.faces[:]
    res = bmesh.ops.duplicate(bm, geom=geom)
    nv = [g for g in res['geom'] if isinstance(g, bmesh.types.BMVert)]
    nf = [g for g in res['geom'] if isinstance(g, bmesh.types.BMFace)]
    for v in nv:
        v.co.x = -v.co.x
    bmesh.ops.reverse_faces(bm, faces=nf)
    onx = [v for v in bm.verts if abs(v.co.x) < 1e-6]
    for v in onx:
        v.co.x = 0
    bmesh.ops.remove_doubles(bm, verts=onx, dist=weld_dist)
    bm.to_mesh(ob.data)
    bm.free()
    return ob


def set_normals(ob, ref, surf_angle=40.0, wall_angle=42.0, surf_dist=None):
    """custom split normals: faces that follow the reference surface get its analytic normals,
    the rest (walls, flanges) get normals smoothed among themselves."""
    me = ob.data
    me.calc_loop_triangles()
    nl = len(me.loops)
    lv = np.zeros(nl, int)
    me.loops.foreach_get('vertex_index', lv)
    co = np.zeros(len(me.vertices) * 3)
    me.vertices.foreach_get('co', co)
    co = co.reshape(-1, 3)
    npoly = len(me.polygons)
    fn = np.zeros(npoly * 3)
    me.polygons.foreach_get('normal', fn)
    fn = fn.reshape(-1, 3)
    fc = np.zeros(npoly * 3)
    me.polygons.foreach_get('center', fc)
    fc = fc.reshape(-1, 3)
    ls = np.zeros(npoly, int)
    lt = np.zeros(npoly, int)
    me.polygons.foreach_get('loop_start', ls)
    me.polygons.foreach_get('loop_total', lt)
    area = np.zeros(npoly)
    me.polygons.foreach_get('area', area)
    wat = me.attributes.get('wall')
    if wat is not None:
        wv = np.zeros(npoly, int)
        wat.data.foreach_get('value', wv)
        surf = wv == 0
    else:
        _, rn_c, dist_c = ref.lookup(fc)
        cosang = (rn_c * fn).sum(1)
        surf = cosang > math.cos(math.radians(surf_angle))
    _, rn_v, _ = ref.lookup(co)
    lpoly = np.repeat(np.arange(npoly), lt)
    normals = rn_v[lv].copy()
    # walls: smooth among wall faces around each vertex within angle
    wall_loops = np.nonzero(~surf[lpoly])[0]
    if len(wall_loops):
        from collections import defaultdict
        vf = defaultdict(list)
        for l in wall_loops:
            vf[lv[l]].append(lpoly[l])
        cw = math.cos(math.radians(wall_angle))
        for l in wall_loops:
            f = lpoly[l]
            acc = np.zeros(3)
            for g in vf[lv[l]]:
                if np.dot(fn[g], fn[f]) > cw:
                    acc += fn[g] * area[g]
            ln = np.linalg.norm(acc)
            normals[l] = acc / ln if ln > 1e-12 else fn[f]
    me.polygons.foreach_set('use_smooth', [True] * npoly)
    me.normals_split_custom_set([tuple(n) for n in normals])
    me.update()


def smooth_by_angle(ob, angle=35.0):
    """generic parts: custom normals = area-weighted average of adjacent faces within angle."""
    me = ob.data
    nl = len(me.loops)
    if nl == 0:
        return
    lv = np.zeros(nl, int)
    me.loops.foreach_get('vertex_index', lv)
    npoly = len(me.polygons)
    fn = np.zeros(npoly * 3)
    me.polygons.foreach_get('normal', fn)
    fn = fn.reshape(-1, 3)
    lt = np.zeros(npoly, int)
    me.polygons.foreach_get('loop_total', lt)
    area = np.zeros(npoly)
    me.polygons.foreach_get('area', area)
    lpoly = np.repeat(np.arange(npoly), lt)
    # weld coincident vertices virtually (so separate shells that touch still shade consistently)
    from collections import defaultdict
    vf = defaultdict(list)
    for l in range(nl):
        vf[lv[l]].append(lpoly[l])
    cw = math.cos(math.radians(angle))
    normals = np.zeros((nl, 3))
    for l in range(nl):
        f = lpoly[l]
        gs = np.array(vf[lv[l]])
        d = fn[gs] @ fn[f]
        m = d > cw
        acc = (fn[gs[m]] * area[gs[m], None]).sum(0)
        ln = np.linalg.norm(acc)
        normals[l] = acc / ln if ln > 1e-12 else fn[f]
    me.polygons.foreach_set('use_smooth', [True] * npoly)
    me.normals_split_custom_set([tuple(n) for n in normals])
    me.update()


def final_join(name, objs):
    """merge objects into one mesh object, carrying over their final split normals."""
    V, F, MI, NRM = [], [], [], []
    mats = []
    off = 0
    for o in objs:
        me = o.data
        if len(me.polygons) == 0:
            continue
        mw = np.array(o.matrix_world)
        co = np.zeros(len(me.vertices) * 3)
        me.vertices.foreach_get('co', co)
        co = co.reshape(-1, 3) @ mw[:3, :3].T + mw[:3, 3]
        nl = len(me.loops)
        lv = np.zeros(nl, int)
        me.loops.foreach_get('vertex_index', lv)
        ls = np.zeros(len(me.polygons), int)
        lt = np.zeros(len(me.polygons), int)
        me.polygons.foreach_get('loop_start', ls)
        me.polygons.foreach_get('loop_total', lt)
        mi = np.zeros(len(me.polygons), int)
        me.polygons.foreach_get('material_index', mi)
        remap = []
        for m in me.materials:
            if m.name not in mats:
                mats.append(m.name)
            remap.append(mats.index(m.name))
        remap = np.array(remap if remap else [0])
        cn = np.zeros(nl * 3)
        me.corner_normals.foreach_get('vector', cn)
        cn = cn.reshape(-1, 3) @ mw[:3, :3].T
        area = np.zeros(len(me.polygons))
        me.polygons.foreach_get('area', area)
        keep = area > 1e-9                      # drop zero-area slivers left by the booleans
        ls, lt, mi = ls[keep], lt[keep], mi[keep]
        if len(ls) == 0:
            continue
        for a, n in zip(ls, lt):
            F.append(tuple((lv[a:a + n] + off).tolist()))
        # loops must be stored polygon by polygon in order
        order = np.concatenate([np.arange(a, a + n) for a, n in zip(ls, lt)])
        NRM.append(cn[order])
        MI.append(remap[np.minimum(mi, len(remap) - 1)])
        V.append(co)
        off += len(co)
    me = bpy.data.meshes.new(name)
    me.from_pydata(np.vstack(V).tolist(), [], F)
    for m in mats:
        me.materials.append(bpy.data.materials[m])
    me.polygons.foreach_set('material_index', np.concatenate(MI))
    me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    me.update()
    me.normals_split_custom_set(np.vstack(NRM).tolist())
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    for o in objs:
        remove(o)
    return ob
