"""Cabin: inner lining (follows the skin, offset inward), floor, bulkheads, seats, dash, wheel, console."""
import math
import numpy as np
import bpy
import bmesh
import body as bodymod
import geo
from mb import MB, rot_x, rot_y, rot_z
from parts import basis_from_x, mirrored

LINING_T = 0.030


def lining(B, ref, sb):
    g = B.d['gh']
    y0 = g['ws_base'] - 0.24
    y1 = g['rg_bot'] + 0.12
    yb = B.d['axles'][1] - B.d['wheels'][1]['r_arch'] - 0.06      # rear bulkhead (ahead of rear wheel wells)
    Y = np.linspace(y0, y1, int((y1 - y0) / 0.085) + 1)
    kb = int(np.argmin(np.abs(Y - yb)))
    rows = np.array([0, 0.5, 1, 1.5, 2, 2.33, 2.66, 3, 3.5, 4, 4.5, 5, 6, 7, 8])
    rs = int(np.nonzero(rows == 4)[0][0])                          # shelf row (shoulder line)
    V, _ = B.eval(Y, rows=rows, flare=False)
    N = bodymod.grid_normals(V)
    P = V - N * LINING_T
    nk, nr, _ = P.shape
    verts = P.reshape(-1, 3)
    faces = []
    for k in range(nk - 1):
        for r in range(nr - 1):
            if k >= kb and r >= rs:
                continue
            a, b, c, d = k * nr + r, (k + 1) * nr + r, (k + 1) * nr + r + 1, k * nr + r + 1
            faces.append((a, d, c, b))
    lin = geo.new_obj('lining', verts, faces, 'interior')
    # window apertures + reveals out to the glass (cut while the shell still faces outward).
    # The reveal walls run along the cutter's projection axis so they meet the glass exactly on
    # the edge of the clear area.
    def reveal(frame):
        W = frame.W

        def mv(pts, step=0):
            _, n, _ = ref.lookup(pts)
            out = pts.copy()
            for i, p in enumerate(pts):
                d = W if np.dot(n[i], W) > 0 else -W
                hit = ref.ray(p - d * 0.002, d, 0.4)
                if hit is None:
                    out[i] = p + n[i] * (LINING_T - 0.0045)
                else:
                    nh = ref.lookup(np.array([hit]))[1][0]
                    out[i] = hit - d * (0.0045 / max(0.3, abs(float(np.dot(nh, d)))))
            return out
        return mv

    for key, cl in sb.clear.items():
        keys = geo.boundary_keys(lin)
        for c in cl:
            geo.boolean(lin, c, 'DIFFERENCE')
        geo.extrude_boundary(lin, reveal(sb.clear_frames[key]), old_keys=keys)
    # pillar / header trim must be visible from outside too: back the reveal walls with flipped copies
    bm = bmesh.new()
    bm.from_mesh(lin.data)
    wl = bm.faces.layers.int.get('wall')
    if wl is not None:
        walls = [f for f in bm.faces if f[wl] == 1]
        res = bmesh.ops.duplicate(bm, geom=walls)
        bmesh.ops.reverse_faces(bm, faces=[q for q in res['geom'] if isinstance(q, bmesh.types.BMFace)])
    bm.to_mesh(lin.data)
    bm.free()
    # orientation: normals must face the cabin axis
    me = lin.data
    acc = 0.0
    for p in me.polygons:
        acc += p.area * (p.normal[0] * (0.0 - p.center[0]) + p.normal[2] * (0.72 - p.center[2]))
    if acc < 0:
        me.flip_normals()
    geo.mirror_x(lin)
    geo.smooth_by_angle(lin, 50)

    # closing surfaces
    m = MB()
    full = lambda pts: np.vstack([pts, mirrored(pts)[::-1]])
    m.quad(full(P[0, :, :]), 'interior', orient=('dir', (0, 1, 0)))                      # firewall
    m.quad(full(P[-1, :rs + 1, :]), 'interior', orient=('dir', (0, -1, 0)))             # rear end under glass
    m.quad(full(P[kb, rs:, :]), 'interior', orient=('dir', (0, -1, 0)))                 # bulkhead behind seats
    # (the last lining row runs to the centre-line, so the shell already closes the floor)
    for k in range(kb, nk - 1):                                                          # parcel shelf
        m.quad([P[k, rs], P[k + 1, rs], mirrored(P[k + 1, rs]), mirrored(P[k, rs])], 'interior',
               orient=('dir', (0, 0, 1)))
    caps = m.obj('lining_caps', 30)
    info = dict(floor_z=float(P[:kb, -1, 2].max()), yb=float(Y[kb]), y0=float(Y[0]),
                shelf_z=float(P[kb, rs, 2]), wall_x=float(P[nk // 3, rs + 2, 0]))
    return [lin, caps], info


def furniture(B, info):
    g = B.d['gh']
    m = MB()
    fz = info['floor_z']
    yb = info['yb']
    wb = g['ws_base']
    it = 'interior'
    # ---- seats
    sy = yb - 0.62
    for sx in (0.37, -0.37):
        m.box((sx, sy + 0.02, fz + 0.075), (0.44, 0.46, 0.09), it, bevel=0.02, seg=1)                 # base / rails
        m.box((sx, sy, fz + 0.185), (0.50, 0.52, 0.13), it, bevel=0.045, seg=2, R=rot_x(0.10))        # cushion
        for bx in (-0.225, 0.225):
            m.box((sx + bx, sy + 0.01, fz + 0.215), (0.085, 0.46, 0.11), it, bevel=0.035, seg=2, R=rot_x(0.10))
        Rb = rot_x(-0.36)
        cb = np.array([sx, sy + 0.335, fz + 0.50])
        m.box(cb, (0.47, 0.12, 0.60), it, bevel=0.045, seg=2, R=Rb, taper=(2, 0.86, 0.9))            # backrest
        for bx in (-0.215, 0.215):
            m.box(cb + Rb @ np.array([bx, -0.05, -0.04]), (0.085, 0.13, 0.46), it, bevel=0.035, seg=2, R=Rb)
        m.box(cb + Rb @ np.array([0, -0.01, 0.385]), (0.27, 0.10, 0.19), it, bevel=0.04, seg=2, R=Rb)  # headrest
    # ---- dashboard
    prof = [(-0.20, 0.60), (-0.20, 0.895), (0.10, 0.918), (0.27, 0.885), (0.335, 0.80), (0.30, 0.62), (0.22, 0.56)]
    secs = []
    wx = info['wall_x'] - 0.045
    for x in (-wx, -0.6, -0.25, 0.0, 0.25, 0.6, wx):
        sweep = g['ws_sweep'] * (abs(x) / 0.75) ** 2 * 0.8
        drop = 0.055 * (abs(x) / wx) ** 2
        secs.append([(x, wb + y + sweep * (1 - max(0, (y - 0.1)) / 0.3), z * B.zscale - drop * (z > 0.7)) for y, z in prof])
    m.loft(secs, it, True, True, 'closed')
    # binnacle over the instruments (driver on the left, +X)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=6, radius=1.0)
    v = np.array([q.co[:] for q in bm.verts])
    f = [tuple(x.index for x in fc.verts) for fc in bm.faces]
    bm.free()
    v = v * np.array([0.20, 0.15, 0.075])
    v[:, 2] = np.maximum(v[:, 2], -0.02)
    v[:, 1] = np.minimum(v[:, 1], 0.09)
    m.add(v, f, it, 'closed', T=(0.37, wb + 0.22, 0.915 * B.zscale))
    m.quad([(0.24, wb + 0.312, 0.855), (0.50, wb + 0.312, 0.855), (0.50, wb + 0.318, 0.925), (0.24, wb + 0.318, 0.925)],
           'trim_black', orient=('dir', (0, 1, 0)))
    # centre screen
    m.box((0.0, wb + 0.335, 0.80), (0.30, 0.016, 0.13), 'trim_black', bevel=0.004, seg=1, R=rot_x(-0.25))
    # ---- steering wheel + column
    ax = np.array([0.0, 0.93, 0.36])
    ax /= np.linalg.norm(ax)
    Rm = basis_from_x(ax)
    c = np.array([0.37, wb + 0.49, 0.80])
    rw, rt = 0.180, 0.016
    circ = [(rt * math.cos(a), rw + rt * math.sin(a)) for a in np.arange(8) / 8 * 2 * math.pi]
    m.lathe(circ, 22, it, closed_profile=True, orient='closed', R=Rm, T=c)
    m.lathe([(0.03, 0.0), (0.03, 0.045), (0.0, 0.055), (-0.03, 0.05)], 12, it, orient=('dir', (1, 0, 0)), R=Rm,
            T=c + ax * -0.0)
    for a in (0.0, math.pi, -math.pi / 2):
        p0 = np.array([0.005, 0.04 * math.cos(a), 0.04 * math.sin(a)])
        p1 = np.array([0.0, (rw - 0.004) * math.cos(a), (rw - 0.004) * math.sin(a)])
        m.bar([c + Rm @ p0, c + Rm @ p1], 0.03, 0.012, it, up=tuple(Rm @ np.array([1.0, 0, 0])))
    m.tube([c, c - ax * 0.30], 0.035, it, n=8)
    # ---- centre console + armrest + selector
    m.box((0.0, (wb + 0.30 + yb) / 2, fz + 0.14), (0.25, yb - wb - 0.35, 0.28), it, bevel=0.03, seg=1)
    m.box((0.0, wb + 0.42, fz + 0.33), (0.27, 0.30, 0.42), it, bevel=0.035, seg=1, R=rot_x(0.35))
    m.box((0.0, yb - 0.42, fz + 0.31), (0.22, 0.34, 0.07), it, bevel=0.025, seg=2)
    m.box((0.0, wb + 0.78, fz + 0.31), (0.05, 0.08, 0.06), 'trim_black', bevel=0.012, seg=1)
    # ---- door armrests
    wx = info['wall_x']
    for sx in (1, -1):
        m.box((sx * (wx - 0.035), wb + 0.95, fz + 0.43), (0.09, 0.80, 0.07), it, bevel=0.025, seg=1)
    return m.obj('furniture', 38.0)
