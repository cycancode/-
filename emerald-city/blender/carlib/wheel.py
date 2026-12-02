"""Wheels: tyre, multi-spoke alloy, ventilated disc, caliper.  Axle = local X, outer face = +X."""
import math
import numpy as np
import geo
from mb import MB


def tyre_profile(R, W, bead):
    hw = W / 2
    s = R - bead                    # sidewall height
    right = [(hw - 0.025, bead - 0.004), (hw - 0.009, bead + 0.004), (hw - 0.002, bead + 0.012),
             (hw - 0.0005, bead + 0.020), (hw - 0.002, bead + 0.027),            # rim protector rib
             (hw - 0.0020, bead + 0.36 * s), (hw + 0.0012, bead + 0.40 * s),     # raised lettering band
             (hw + 0.0012, bead + 0.66 * s), (hw - 0.0020, bead + 0.70 * s),
             (hw - 0.006, R - 0.020), (hw - 0.014, R - 0.008), (hw - 0.026, R - 0.0018), (hw - 0.040, R)]
    tread = []
    for c in (0.072, 0.026, -0.026, -0.072):
        cc = c * (W / 0.27)
        tread += [(cc + 0.0058, R), (cc + 0.0045, R - 0.007), (cc - 0.0045, R - 0.007), (cc - 0.0058, R)]
    left = [(-x, r) for x, r in right[::-1]]
    return right + tread + left


def build_wheel(name, R=0.35, W=0.27, front=True, mirror=False, seg=44):
    k = R / 0.35
    bead = 0.262 * k
    m = MB()
    # ---- tyre
    # tyre: lathe with per-segment variation -> chamfered lateral shoulder grooves and raised
    # abstract lettering blocks on the sidewall band
    prof = np.array(tyre_profile(R, W, bead))
    hw = W / 2
    s_ = R - bead
    ax_, rr_ = np.abs(prof[:, 0]), prof[:, 1]
    shoulder = (rr_ > R - 0.021) & (ax_ > hw - 0.062) & (rr_ > R - 0.0065 - 1e-9) | ((rr_ > R - 0.021) & (ax_ > hw - 0.03))
    letter = (rr_ > bead + 0.39 * s_) & (rr_ < bead + 0.67 * s_)
    tseg = 72
    letters = set()
    for base in (4, 40):
        for q in range(0, 26, 3):
            letters.update({base + q, base + q + 1})
    verts = []
    for i in range(tseg):
        a = 2 * math.pi * i / tseg
        c_, s2 = math.cos(a), math.sin(a)
        pr_ = prof.copy()
        if i % 3 == 2:
            pr_[shoulder, 1] -= 0.0055
        lift = 0.0016 if i in letters else 0.0
        sgn = np.sign(pr_[letter, 0])
        pr_[letter, 0] += sgn * (lift - 0.0012)
        for x_, r_ in pr_:
            verts.append((x_, r_ * c_, r_ * s2))
    k_ = len(prof)
    faces = [(i * k_ + q, ((i + 1) % tseg) * k_ + q, ((i + 1) % tseg) * k_ + q + 1, i * k_ + q + 1)
             for i in range(tseg) for q in range(k_ - 1)]
    m.add(verts, faces, 'rubber', ('away', (0, 0, 0)))
    # ---- rim: outer lip + barrel (inner surface) + inner lip
    lip = [(hw - 0.026, bead - 0.003), (hw - 0.012, bead + 0.003), (hw - 0.004, bead + 0.006), (hw - 0.001, bead + 0.002),
           (hw - 0.003, bead - 0.008), (hw - 0.014, bead - 0.016)]
    m.lathe(lip, seg, 'rim', orient=('dir', (1, 0, 0)))
    barrel = [(hw - 0.014, bead - 0.016), (hw - 0.03, bead - 0.021), (0.02, bead - 0.028), (-hw + 0.03, bead - 0.022),
              (-hw + 0.012, bead - 0.012), (-hw + 0.004, bead + 0.004)]
    m.lathe(barrel, seg, 'rim', orient=('toward', (0, 0, 0)))
    # inner side of the wheel (seen from under the car / through the other side)
    m.lathe([(-hw + 0.004, bead + 0.004), (-hw + 0.02, bead - 0.004)], seg, 'rim', orient=('dir', (-1, 0, 0)))
    # ---- spokes: 5 twin spokes, concave
    r0, r1 = 0.058 * k, bead - 0.019
    x0, x1 = hw - 0.075, hw - 0.021

    def spoke(a_start, a_end):
        secs = []
        n = 5
        for i in range(n + 1):
            t = i / n
            r = r0 + (r1 - r0) * t
            a = a_start + (a_end - a_start) * (t ** 0.9)
            x = x0 + (x1 - x0) * t ** 1.7
            w = (0.036 - 0.012 * t) * k
            th = 0.034 - 0.010 * t
            if i == n:
                r += 0.006
            er = np.array([0, math.cos(a), math.sin(a)])
            et = np.array([0, -math.sin(a), math.cos(a)])
            ex = np.array([1.0, 0, 0])
            c = er * r + ex * x
            sec = [c - et * w / 2 - ex * th * 0.35, c - et * w * 0.36 + ex * 0.0, c + et * w * 0.36 + ex * 0.0,
                   c + et * w / 2 - ex * th * 0.35, c + et * w * 0.4 - ex * th, c - et * w * 0.4 - ex * th]
            secs.append(sec)
        m.loft(secs, 'rim', True, True, 'closed')

    for i in range(5):
        a = math.radians(90 + i * 72)
        d0, d1 = math.radians(9), math.radians(15.5)
        spoke(a - d0, a - d1)
        spoke(a + d0, a + d1)
    # ---- hub + centre cap + lug nuts
    hub = [(x0 - 0.05, 0.085 * k), (x0 - 0.012, 0.084 * k), (x0 + 0.002, 0.076 * k), (x0 + 0.004, 0.040 * k)]
    m.lathe(hub, 20, 'rim', orient=('dir', (1, 0.3, 0)))
    cap = [(x0 + 0.004, 0.040 * k), (x0 + 0.012, 0.036 * k), (x0 + 0.016, 0.030 * k), (x0 + 0.017, 0.0)]
    m.lathe(cap, 20, 'chrome', orient=('dir', (1, 0, 0)))
    for i in range(5):
        a = math.radians(90 + 36 + i * 72)
        c = (0, 0.058 * k * math.cos(a), 0.058 * k * math.sin(a))
        m.lathe([(x0 + 0.002, 0.0105), (x0 + 0.014, 0.0105), (x0 + 0.016, 0.007), (x0 + 0.016, 0.0)], 6, 'chrome',
                orient=('dir', (1, 0, 0)), T=c)
    # ---- ventilated brake disc + hat
    rd = (0.188 if front else 0.172) * k
    xd = 0.036
    disc = [(xd + 0.016, 0.070 * k), (xd + 0.016, 0.100 * k), (xd, 0.106 * k), (xd, rd), (xd - 0.009, rd), (xd - 0.009, rd - 0.010),
            (xd - 0.019, rd - 0.010), (xd - 0.019, rd), (xd - 0.028, rd), (xd - 0.028, 0.106 * k)]
    m.lathe(disc[2:], 36, 'brake_disc', orient=('away', (xd - 0.014, 0, 0)))
    m.lathe(disc[:3], 36, 'rim', orient=('dir', (1, 0.2, 0)))          # hat / bell
    # vent vanes (dark) inside the disc gap
    m.lathe([(xd - 0.009, rd - 0.010), (xd - 0.019, rd - 0.010)], 36, 'trim_black', orient=('away', (0, 0, 0)))
    # slotted friction face
    for j in range(10):
        a0_ = 2 * math.pi * j / 10
        pts = []
        for (r_, da) in ((0.118 * k, 0.0), (rd - 0.012, 0.42), (rd - 0.012, 0.455), (0.118 * k, 0.045)):
            pts.append((xd + 0.0006, r_ * math.cos(a0_ + da), r_ * math.sin(a0_ + da)))
        m.add(pts, [(0, 1, 2, 3)], 'trim_black', ('dir', (1, 0, 0)))
    # hat bolts
    for j in range(8):
        a0_ = 2 * math.pi * (j + 0.5) / 8
        m.lathe([(xd + 0.016, 0.006), (xd + 0.020, 0.006), (xd + 0.021, 0.0)], 6, 'chrome', orient=('dir', (1, 0, 0)),
                T=(0, 0.093 * k * math.cos(a0_), 0.093 * k * math.sin(a0_)))
    # ---- caliper
    ac = math.radians(18 if front else 162)
    span = math.radians(62 if front else 48)
    ri, ro = 0.112 * k, rd + 0.016
    cal = [(xd - 0.034, ri + 0.004), (xd + 0.022, ri + 0.004), (xd + 0.030, ri + 0.016), (xd + 0.030, ro - 0.014),
           (xd + 0.022, ro), (xd - 0.034, ro)]
    m.lathe(cal, 8, 'caliper', a0=ac - span / 2, a1=ac + span / 2, cap=True, closed_profile=True, orient='closed')
    rm_ = (ri + ro) / 2
    # pad slot across the outer face + bolt bosses at both ends
    m.lathe([(xd + 0.0306, rm_ - 0.007), (xd + 0.0306, rm_ + 0.007)], 6, 'trim_black', a0=ac - span * 0.30,
            a1=ac + span * 0.30, orient=('dir', (1, 0, 0)))
    for sgn in (-1, 1):
        ab = ac + sgn * span * 0.40
        for rb in (rm_ - 0.022, rm_ + 0.022):
            m.lathe([(xd + 0.030, 0.0075), (xd + 0.035, 0.0075), (xd + 0.036, 0.0)], 6, 'chrome',
                    orient=('dir', (1, 0, 0)), T=(0, rb * math.cos(ab), rb * math.sin(ab)))
    ob = m.obj(name, 38.0)
    if mirror:
        me = ob.data
        co = np.array([v.co[:] for v in me.vertices])
        co[:, 0] *= -1
        me.vertices.foreach_set('co', co.ravel())
        me.flip_normals()
        geo.smooth_by_angle(ob, 38.0)
    return ob


def build_wheel_lod(m, center, R=0.35, W=0.27, side=1, seg=14):
    """low-poly wheel appended into MB `m` at world position."""
    k = R / 0.35
    hw = W / 2
    bead = 0.262 * k
    prof = [(-hw + 0.01, bead - 0.03), (-hw, bead + 0.02), (-hw, R - 0.03), (-hw + 0.03, R), (hw - 0.03, R), (hw, R - 0.03),
            (hw, bead + 0.02), (hw - 0.012, bead)]
    S = np.diag([side, 1, 1])
    A0 = -math.pi / 2          # a vertex on the ground contact line
    A1 = A0 + 2 * math.pi
    m.lathe(prof, seg, 'rubber', orient=('away', (0, 0, 0)), R=S, T=center, a0=A0, a1=A1 - 1e-12)
    face = [(hw - 0.012, bead), (hw - 0.03, bead - 0.03), (hw - 0.07, 0.07 * k), (hw - 0.06, 0.0)]
    m.lathe(face, seg, 'rim', orient=('dir', (1, 0, 0)), R=S, T=center, a0=A0, a1=A1 - 1e-12)
    # dark windows between five spokes
    for i in range(5):
        a0 = math.radians(90 + i * 72 + 14)
        a1 = math.radians(90 + i * 72 + 58)
        pts = []
        for a, r in ((a0, 0.105 * k), (a1, 0.105 * k), (a1, bead - 0.045), (a0, bead - 0.045)):
            t = (r - 0.07 * k) / (bead - 0.03 - 0.07 * k)
            x = (hw - 0.07) + (0.04) * t + 0.004
            pts.append((x * side, r * math.cos(a), r * math.sin(a)))
        m.add(np.array(pts) + np.asarray(center, float), [(0, 1, 2, 3)], 'trim_black', ('dir', (side, 0, 0)))
    back = [(-hw + 0.01, bead - 0.03), (-hw + 0.03, 0.0)]
    m.lathe(back, seg, 'trim_black', orient=('dir', (-1, 0, 0)), R=S, T=center, a0=A0, a1=A1 - 1e-12)


def build_wheel_mid(m, center, R=0.35, W=0.27, side=1, front=True, seg=24):
    """mid-detail wheel appended into MB `m`: round tyre, lipped rim with five modelled spokes,
    brake disc and caliper.  A tyre vertex sits on the ground contact line."""
    k = R / 0.35
    hw = W / 2
    bead = 0.262 * k
    s_ = R - bead
    S = np.diag([side, 1, 1])
    A0 = -math.pi / 2
    kw = dict(R=S, T=center, a0=A0, a1=A0 + 2 * math.pi - 1e-12)
    half = [(hw - 0.025, bead - 0.004), (hw - 0.003, bead + 0.012), (hw, bead + 0.5 * s_), (hw - 0.012, R - 0.012),
            (hw - 0.042, R)]
    tyre = [(-x, r) for x, r in half] + half[::-1]
    m.lathe(tyre, seg, 'rubber', orient=('away', (0, 0, 0)), **kw)
    m.lathe([(hw - 0.025, bead - 0.004), (hw - 0.008, bead + 0.004), (hw - 0.004, bead - 0.006), (hw - 0.018, bead - 0.017)],
            seg, 'rim', orient=('dir', (1, 0, 0)), **kw)
    m.lathe([(hw - 0.018, bead - 0.017), (-hw + 0.03, bead - 0.026)], seg, 'rim',
            orient=('toward', (0, 0, 0)), **kw)
    # dark backing behind the spokes (faces outward) and the wheel's inner face (faces inward)
    m.lathe([(-hw + 0.03, bead - 0.026), (-hw + 0.055, 0.0)], seg // 2, 'trim_black', orient=('dir', (1, 0, 0)), **kw)
    m.lathe([(-hw + 0.025, bead - 0.004), (-hw + 0.05, 0.0)], seg // 2, 'trim_black', orient=('dir', (-1, 0, 0)), **kw)
    r0, r1 = 0.05 * k, bead - 0.020
    x0, x1 = hw - 0.072, hw - 0.022
    for i in range(5):
        a = math.radians(90 + i * 72)
        secs = []
        for t in (0.0, 0.5, 1.0):
            r = r0 + (r1 - r0) * t + (0.008 if t == 1.0 else 0.0)
            x = x0 + (x1 - x0) * t ** 1.6
            w = (0.075 - 0.030 * t) * k
            th = 0.030 - 0.008 * t
            er = np.array([0, math.cos(a), math.sin(a)])
            et = np.array([0, -math.sin(a), math.cos(a)])
            ex = np.array([1.0, 0, 0])
            c = er * r + ex * x
            secs.append([c - et * w / 2 - ex * th * 0.45, c - et * w * 0.30, c + et * w * 0.30,
                         c + et * w / 2 - ex * th * 0.45, c - ex * th])
        m.loft(secs, 'rim', True, True, 'closed', R=S, T=center)
    m.lathe([(x0 - 0.04, 0.082 * k), (x0 + 0.002, 0.076 * k), (x0 + 0.010, 0.034 * k)], 10, 'rim',
            orient=('dir', (1, 0.3, 0)), R=S, T=center)
    m.lathe([(x0 + 0.010, 0.034 * k), (x0 + 0.016, 0.026 * k), (x0 + 0.017, 0.0)], 10, 'chrome',
            orient=('dir', (1, 0, 0)), R=S, T=center)
    rd = (0.188 if front else 0.172) * k
    xd = 0.036
    m.lathe([(xd, 0.075 * k), (xd, rd), (xd - 0.024, rd)], 18, 'brake_disc', orient=('away', (xd - 0.05, 0, 0)), R=S,
            T=center)
    ac = math.radians(18 if front else 162)
    span = math.radians(58 if front else 46)
    ri, ro = 0.112 * k, rd + 0.016
    cal = [(xd - 0.03, ri + 0.004), (xd + 0.026, ri + 0.004), (xd + 0.030, ro - 0.012), (xd + 0.022, ro), (xd - 0.03, ro)]
    m.lathe(cal, 4, 'caliper', a0=ac - span / 2, a1=ac + span / 2, cap=True, closed_profile=True, orient='closed',
            R=S, T=center)
