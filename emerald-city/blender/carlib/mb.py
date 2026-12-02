"""Small multi-material mesh builder for hard-surface parts."""
import math
import numpy as np
import bpy
import bmesh
from mathutils import Matrix, Vector


def rot_x(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[1, 0, 0], [0, c, -s], [0, s, c]])


def rot_y(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]])


def rot_z(a):
    c, s = math.cos(a), math.sin(a)
    return np.array([[c, -s, 0], [s, c, 0], [0, 0, 1]])


class MB:
    def __init__(self):
        self.v = []
        self.f = []
        self.m = []
        self.mats = []
        self.nv = 0

    def _mi(self, mat):
        if mat not in self.mats:
            self.mats.append(mat)
        return self.mats.index(mat)

    def add(self, verts, faces, mat, orient=None, R=None, T=None):
        """orient: None (as given) | 'closed' (recalc outward) | ('away', p) | ('toward', p) | ('dir', v)"""
        v = np.asarray(verts, float).reshape(-1, 3)
        faces = [tuple(int(i) for i in f) for f in faces]
        if orient is not None:
            faces = self._orient(v, faces, orient)        # orientation hints are in local space
        if R is not None:
            v = v @ np.asarray(R).T
            if np.linalg.det(np.asarray(R, float)) < 0:    # mirrored: restore outward winding
                faces = [tuple(reversed(f)) for f in faces]
        if T is not None:
            v = v + np.asarray(T, float)
        mi = self._mi(mat)
        self.v.append(v)
        for f in faces:
            self.f.append(tuple(i + self.nv for i in f))
            self.m.append(mi)
        self.nv += len(v)
        return self

    @staticmethod
    def _orient(v, faces, orient):
        if orient == 'closed':
            bm = bmesh.new()
            bv = [bm.verts.new(p) for p in v]
            for f in faces:
                try:
                    bm.faces.new([bv[i] for i in f])
                except ValueError:
                    pass
            bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
            out = [tuple(x.index for x in f.verts) for f in bm.faces]
            bm.free()
            return out
        kind, p = orient
        p = np.asarray(p, float)
        acc = 0.0
        for f in faces:
            a, b, c = v[f[0]], v[f[1]], v[f[2]]
            n = np.cross(b - a, c - a)
            cen = v[list(f)].mean(0)
            if kind == 'away':
                acc += np.dot(n, cen - p)
            elif kind == 'toward':
                acc += np.dot(n, p - cen)
            else:
                acc += np.dot(n, p)
        if acc < 0:
            faces = [tuple(reversed(f)) for f in faces]
        return faces

    # ---- primitives ----------------------------------------------------------
    def lathe(self, profile, n, mat, axis='x', orient=None, R=None, T=None, a0=0.0, a1=2 * math.pi, cap=False,
              closed_profile=False):
        """revolve profile [(axial, radius), ...] around an axis."""
        prof = np.asarray(profile, float)
        full = abs((a1 - a0) - 2 * math.pi) < 1e-9
        m = n if full else n + 1
        ang = a0 + (a1 - a0) * np.arange(m) / n
        verts = []
        for a in ang:
            c, s = math.cos(a), math.sin(a)
            for x, r in prof:
                if axis == 'x':
                    verts.append((x, r * c, r * s))
                elif axis == 'y':
                    verts.append((r * s, x, r * c))
                else:
                    verts.append((r * c, r * s, x))
        k = len(prof)
        faces = []
        for i in range(n):
            j = (i + 1) % m
            for q in range(k if closed_profile else k - 1):
                q2 = (q + 1) % k
                if prof[q, 1] < 1e-9 and prof[q2, 1] < 1e-9:
                    continue
                a_, b_, c_, d_ = i * k + q, j * k + q, j * k + q2, i * k + q2
                if prof[q, 1] < 1e-9:
                    faces.append((a_, c_, d_))
                elif prof[q2, 1] < 1e-9:
                    faces.append((a_, b_, d_))
                else:
                    faces.append((a_, b_, c_, d_))
        if cap and not full:
            faces.append(tuple(range(0, k)))
            faces.append(tuple(range((m - 1) * k, m * k))[::-1])
        return self.add(verts, faces, mat, orient, R, T)

    def loft(self, sections, mat, closed_ring=True, caps=True, orient='closed', R=None, T=None):
        """sections: list of point lists with equal counts (rings if closed_ring)."""
        sec = [np.asarray(s, float) for s in sections]
        k = len(sec[0])
        verts = np.vstack(sec)
        faces = []
        for i in range(len(sec) - 1):
            for q in range(k if closed_ring else k - 1):
                r = (q + 1) % k
                faces.append((i * k + q, i * k + r, (i + 1) * k + r, (i + 1) * k + q))
        if caps and closed_ring:
            faces.append(tuple(range(k))[::-1])
            faces.append(tuple(range((len(sec) - 1) * k, len(sec) * k)))
        return self.add(verts, faces, mat, orient, R, T)

    def box(self, center, size, mat, bevel=0.0, seg=2, R=None, taper=None):
        bm = bmesh.new()
        bmesh.ops.create_cube(bm, size=1.0)
        for v in bm.verts:
            v.co.x *= size[0]
            v.co.y *= size[1]
            v.co.z *= size[2]
        if taper:
            # taper = (axis, factor_x, factor_y) scale of the +axis end
            ax, fa, fb = taper
            for v in bm.verts:
                if v.co[ax] > 0:
                    o = [i for i in range(3) if i != ax]
                    v.co[o[0]] *= fa
                    v.co[o[1]] *= fb
        if bevel > 0:
            bmesh.ops.bevel(bm, geom=bm.edges[:], offset=bevel, segments=seg, profile=0.5, affect='EDGES')
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        v = np.array([p.co[:] for p in bm.verts])
        f = [tuple(x.index for x in fc.verts) for fc in bm.faces]
        bm.free()
        return self.add(v, f, mat, None, R, center)

    def sphere(self, center, radii, mat, nu=12, nv=8, R=None, power=1.0):
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=nu, v_segments=nv, radius=1.0)
        v = np.array([p.co[:] for p in bm.verts])
        if power != 1.0:
            v = np.sign(v) * np.abs(v) ** power
        v = v * np.asarray(radii, float)
        f = [tuple(x.index for x in fc.verts) for fc in bm.faces]
        bm.free()
        return self.add(v, f, mat, 'closed', R, center)

    def tube(self, path, radius, mat, n=8, caps=True):
        """round tube along a 3D polyline."""
        p = np.asarray(path, float)
        secs = []
        up = np.array([0, 0, 1.0])
        for i in range(len(p)):
            t = p[min(i + 1, len(p) - 1)] - p[max(i - 1, 0)]
            t /= np.linalg.norm(t)
            a = np.cross(t, up)
            if np.linalg.norm(a) < 1e-6:
                a = np.cross(t, [1.0, 0, 0])
            a /= np.linalg.norm(a)
            b = np.cross(t, a)
            r = radius[i] if hasattr(radius, '__len__') else radius
            secs.append([p[i] + r * (math.cos(q) * a + math.sin(q) * b) for q in
                         np.arange(n) / n * 2 * math.pi])
        return self.loft(secs, mat, True, caps)

    def bar(self, path, w, h, mat, up=(0, 0, 1), caps=True):
        """rectangular bar along a 3D polyline (w across, h along `up`)."""
        p = np.asarray(path, float)
        secs = []
        up_ = np.asarray(up, float)
        ups = up_ if up_.ndim == 2 else np.tile(up_, (len(p), 1))
        for i in range(len(p)):
            t = p[min(i + 1, len(p) - 1)] - p[max(i - 1, 0)]
            t /= np.linalg.norm(t)
            u = ups[i] - t * np.dot(ups[i], t)
            u /= np.linalg.norm(u)
            a = np.cross(t, u)
            ww = w[i] if hasattr(w, '__len__') else w
            hh = h[i] if hasattr(h, '__len__') else h
            secs.append([p[i] + a * ww / 2 - u * hh / 2, p[i] + a * ww / 2 + u * hh / 2,
                         p[i] - a * ww / 2 + u * hh / 2, p[i] - a * ww / 2 - u * hh / 2])
        return self.loft(secs, mat, True, caps)

    def quad(self, pts, mat, orient=None):
        return self.add(pts, [tuple(range(len(pts)))], mat, orient)

    # ---- output --------------------------------------------------------------
    def obj(self, name, smooth_angle=35.0):
        import geo
        verts = np.vstack(self.v) if self.v else np.zeros((0, 3))
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts.tolist(), [], self.f)
        for m in self.mats:
            me.materials.append(bpy.data.materials[m])
        me.polygons.foreach_set('material_index', self.m)
        me.update()
        ob = bpy.data.objects.new(name, me)
        bpy.context.scene.collection.objects.link(ob)
        if smooth_angle is not None:
            geo.smooth_by_angle(ob, smooth_angle)
        return ob
