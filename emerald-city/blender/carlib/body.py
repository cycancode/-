"""Analytic car-body surface.

The body skin is defined by ten longitudinal *feature lines* (top centre-line T,
hood/roof inner H, rail R, belt/fender crest B, shoulder crease S, max-width M,
lower side L, rocker K, floor edge F, bottom centre-line U).  Every line is a
smooth 3D curve given by key tables; cross-sections are built by Hermite
interpolation through the ten lines with per-line crease control.  At the nose and
tail each line sweeps in to the centre-line on a super-ellipse, so the tips of the
lines form the side-view profile of the fascia.

Everything is evaluated with numpy at any resolution, which gives the hero skin,
the low-res LOD skin, offset inner linings and a dense reference for normals from
one definition.
"""
import numpy as np

FEATS = ['T', 'H', 'R', 'B', 'S', 'M', 'L', 'K', 'F', 'U']


# --------------------------------------------------------------------------- curves
def _pchip(xk, yk, x):
    xk = np.asarray(xk, float)
    yk = np.asarray(yk, float)
    h = np.diff(xk)
    d = np.diff(yk) / h
    m = np.zeros_like(yk)
    for i in range(1, len(xk) - 1):
        if d[i - 1] * d[i] > 0:
            w1 = 2 * h[i] + h[i - 1]
            w2 = h[i] + 2 * h[i - 1]
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i])
    m[0] = d[0]
    m[-1] = d[-1]
    xc = np.clip(x, xk[0], xk[-1])
    idx = np.clip(np.searchsorted(xk, xc) - 1, 0, len(xk) - 2)
    t = (xc - xk[idx]) / h[idx]
    h00 = 2 * t ** 3 - 3 * t ** 2 + 1
    h10 = t ** 3 - 2 * t ** 2 + t
    h01 = -2 * t ** 3 + 3 * t ** 2
    h11 = t ** 3 - t ** 2
    return h00 * yk[idx] + h10 * h[idx] * m[idx] + h01 * yk[idx + 1] + h11 * h[idx] * m[idx + 1]


def _c2(xk, yk, x):
    """natural cubic spline (C2) through keys, flat extrapolation."""
    xk = np.asarray(xk, float)
    yk = np.asarray(yk, float)
    n = len(xk)
    h = np.diff(xk)
    A = np.zeros((n, n))
    r = np.zeros(n)
    A[0, 0] = 1
    A[-1, -1] = 1
    for i in range(1, n - 1):
        A[i, i - 1] = h[i - 1]
        A[i, i] = 2 * (h[i - 1] + h[i])
        A[i, i + 1] = h[i]
        r[i] = 6 * ((yk[i + 1] - yk[i]) / h[i] - (yk[i] - yk[i - 1]) / h[i - 1])
    M = np.linalg.solve(A, r)
    xc = np.clip(x, xk[0], xk[-1])
    idx = np.clip(np.searchsorted(xk, xc) - 1, 0, n - 2)
    a = xk[idx + 1] - xc
    b = xc - xk[idx]
    hh = h[idx]
    return (M[idx] * a ** 3 + M[idx + 1] * b ** 3) / (6 * hh) + (yk[idx] / hh - M[idx] * hh / 6) * a + \
        (yk[idx + 1] / hh - M[idx + 1] * hh / 6) * b


class Curve:
    """Smooth 1D design curve through keys [(y, value), ...] (spline + gaussian)."""
    LO, HI, N = -3.2, 3.2, 3201

    def __init__(self, keys, sigma=0.05, kind='c2'):
        keys = sorted(keys)
        self.Y = np.linspace(self.LO, self.HI, self.N)
        f = _c2 if (kind == 'c2' and len(keys) > 2) else _pchip
        v = f([k[0] for k in keys], [k[1] for k in keys], self.Y)
        if sigma > 0:
            step = self.Y[1] - self.Y[0]
            r = int(4 * sigma / step)
            k = np.exp(-0.5 * (np.arange(-r, r + 1) * step / sigma) ** 2)
            k /= k.sum()
            v = np.convolve(np.pad(v, r, mode='edge'), k, mode='valid')
        self.V = v

    def __call__(self, y):
        return np.interp(y, self.Y, self.V)

    def shifted(self, sh, drop):
        """curve y -> self(y - sh(y)) - drop(y)"""
        c = Curve([(-3, 0), (3, 0)], 0)
        c.V = self(c.Y - sh.V) - drop.V
        return c

    def plus(self, other, k=1.0):
        c = Curve([(-3, 0), (3, 0)], 0)
        c.V = self.V + k * other.V
        return c


def C(*keys, s=0.05, k='c2'):
    return Curve(list(keys), s, k)


def P(*keys, s=0.05):
    return Curve(list(keys), s, 'pchip')


def const(v):
    return Curve([(-3, v), (3, v)], 0)


def smoother(u):
    u = np.clip(u, 0, 1)
    return u * u * u * (u * (u * 6 - 15) + 10)


# --------------------------------------------------------------------------- body
class Body:
    def __init__(self, d):
        self.d = d
        self.L = d['L']
        self.y0 = -d['L'] / 2
        self.y1 = d['L'] / 2
        self.x = d['x']          # dict feat -> Curve (nominal half-width)
        self.z = d['z']          # dict feat -> Curve (height, absolute)
        self.crease = d['crease']  # dict feat -> Curve (0..1)
        self.tf = d['tip_front']  # dict feat -> offset behind the nose tip
        self.tr = d['tip_rear']
        self.nose = d['nose']    # dict(a, p)
        self.tail = d['tail']
        self.subdiv = d.get('subdiv', [5, 5, 6, 5, 5, 4, 3, 3, 3])
        self.undercut = d.get('undercut')
        self.lip_out = d.get('lip_out', 0.0)
        self.dome = d.get('dome')
        self.tension = d.get('tension', [0.36] * 9)
        self.wheels = d['wheels']  # list of dict(y, z, r_arch)
        self.flare = d.get('flare', dict(amp=0.010, sig=0.055))
        self.xscale = 1.0
        self.zscale = 1.0
        self._fit()

    # --- stations -------------------------------------------------------------
    def _cap_u(self, n_cap, p, xfrac=0.93):
        """station parameters over an end cap: uniform in half-width near the tip (so the fascia
        gets evenly sized columns), then uniform along the length."""
        n1 = max(2, int(round(n_cap * 0.68)))
        n2 = max(1, n_cap - n1)
        xs = np.linspace(0, xfrac, n1 + 1)
        u1 = 1 - (1 - xs ** p) ** (1 / p)
        u2 = np.linspace(u1[-1], 1.0, n2 + 1)[1:]
        return np.concatenate([u1, u2])

    def stations(self, n_cap=18, step=0.052, gamma=None):
        a0, a1 = self.nose['a'], self.tail['a']
        front = self.y0 + a0 * self._cap_u(n_cap, self.nose['p'])
        rear = self.y1 - a1 * self._cap_u(n_cap, self.tail['p'])[::-1]
        nm = max(2, int(round((rear[0] - front[-1]) / step)))
        mid = np.linspace(front[-1], rear[0], nm + 1)[1:-1]
        return np.concatenate([front, mid, rear])

    def _caps(self, Y):
        un = np.clip((Y - self.y0) / self.nose['a'], 0, 1)
        ut = np.clip((self.y1 - Y) / self.tail['a'], 0, 1)
        pn, pt = self.nose['p'], self.tail['p']
        fn = (1 - (1 - un) ** pn) ** (1 / pn)
        ft = (1 - (1 - ut) ** pt) ** (1 / pt)
        # the tip offsets fade out over a longer distance than the cap so no feature line ever
        # runs backwards (d * max|h'| < 1)
        an = max(self.nose['a'], 2.6 * max(self.tf.values()))
        at = max(self.tail['a'], 2.6 * max(self.tr.values()))
        hn = 1 - smoother((Y - self.y0) / an)
        ht = 1 - smoother((self.y1 - Y) / at)
        return fn * ft, hn, ht

    def feature_points(self, Y):
        """P[k, i, 3] feature points for nominal stations Y."""
        Y = np.asarray(Y, float)
        f, hn, ht = self._caps(Y)
        P = np.zeros((len(Y), len(FEATS), 3))
        for i, name in enumerate(FEATS):
            y = Y + self.tf[name] * hn - self.tr[name] * ht
            P[:, i, 1] = y
            P[:, i, 0] = self.x[name](y) * f * self.xscale
            P[:, i, 2] = self.z[name](y) * self.zscale
        P[:, 0, 0] = 0
        P[:, -1, 0] = 0
        return P, f

    # --- sections -------------------------------------------------------------
    def _rows(self, mult=1):
        """row parameter list (feature index as float) for sampling."""
        t = [0.0]
        for j, n in enumerate(self.subdiv):
            n = max(1, int(round(n * mult)))
            for q in range(1, n + 1):
                t.append(j + q / n)
        return np.array(t)

    def eval(self, Y, rows=None, mult=1, flare=True):
        """returns V[k, r, 3], rows"""
        if rows is None:
            rows = self._rows(mult)
        P, f = self.feature_points(Y)
        nk, nf, _ = P.shape
        chord = P[:, 1:] - P[:, :-1]                       # nk, nf-1, 3
        ln = np.linalg.norm(chord, axis=2, keepdims=True) + 1e-12
        cd = chord / ln
        # smooth tangent at interior features
        din = np.zeros_like(P)
        dout = np.zeros_like(P)
        for i in range(1, nf - 1):
            la, lb = ln[:, i - 1], ln[:, i]
            sm = cd[:, i - 1] * lb + cd[:, i] * la
            sm /= np.linalg.norm(sm, axis=1, keepdims=True) + 1e-12
            c = self.crease[FEATS[i]](P[:, i, 1])[:, None]
            a = sm * (1 - c) + cd[:, i - 1] * c
            b = sm * (1 - c) + cd[:, i] * c
            din[:, i] = a / (np.linalg.norm(a, axis=1, keepdims=True) + 1e-12)
            dout[:, i] = b / (np.linalg.norm(b, axis=1, keepdims=True) + 1e-12)
        ex = np.array([1.0, 0, 0])
        w = np.clip(f, 0, 1)[:, None] ** 0.5
        a = ex * w + cd[:, 0] * (1 - w)
        dout[:, 0] = a / np.linalg.norm(a, axis=1, keepdims=True)
        b = -ex * w + cd[:, -1] * (1 - w)
        din[:, -1] = b / np.linalg.norm(b, axis=1, keepdims=True)

        V = np.zeros((nk, len(rows), 3))
        for r, t in enumerate(rows):
            j = min(int(np.floor(t)), nf - 2)
            u = t - j
            if u < 1e-9:
                V[:, r] = P[:, j]
                continue
            k = self.tension[j]
            p0 = P[:, j]
            p3 = P[:, j + 1]
            p1 = p0 + dout[:, j] * ln[:, j] * k
            p2 = p3 - din[:, j + 1] * ln[:, j] * k
            V[:, r] = ((1 - u) ** 3) * p0 + 3 * u * (1 - u) ** 2 * p1 + 3 * u * u * (1 - u) * p2 + u ** 3 * p3
        if flare:
            V = self._flare(V, rows)
        V[:, 0, 0] = 0
        V[:, -1, 0] = 0
        tip = f < 1e-9
        V[tip, :, 0] = 0
        return V, rows

    def _flare(self, V, rows):
        amp, sig = self.flare['amp'], self.flare['sig']
        # weight by row: 0 above B (3), 1 from S(4)..K(7), 0 at F(8)
        wr = np.interp(rows, [0, 3.2, 4.2, 7.0, 7.6, 9], [0, 0, 1, 1, 0, 0])
        if self.dome is not None:
            # step down just outboard of the hood crease so the raised centre section reads crisply
            g = np.interp(rows, [0, 2.0, 2.18, 2.6, 3.0, 9], [0, 0, 1, 0.55, 0, 0])
            V[:, :, 2] -= self.dome(V[:, :, 1]) * g[None, :]
        if self.undercut is not None:
            # shadowed undercut just below the shoulder crease
            g = np.interp(rows, [0, 4.0, 4.22, 4.6, 5.0, 9], [0, 0, 1, 0.45, 0, 0])
            V[:, :, 0] -= self.undercut(V[:, :, 1]) * g[None, :] * (V[:, :, 0] > 0.3)
        for wh in self.wheels:
            r = np.sqrt((V[:, :, 1] - wh['y']) ** 2 + (V[:, :, 2] - wh['z']) ** 2)
            b = amp * np.exp(-((r - wh['r_arch']) / sig) ** 2)
            b = np.where(r < wh['r_arch'], amp, b)
            V[:, :, 0] += b * wr[None, :] * (V[:, :, 0] > 0.3)
        return V

    def _fit(self):
        """rescale so the skin hits the exact length/width/height contract."""
        Y = self.stations(n_cap=40)
        self.tf = dict(self.tf)
        self.tr = dict(self.tr)
        for _ in range(3):
            V, _ = self.eval(Y, mult=3)
            self.xscale *= (self.d['W'] / 2 - self.lip_out) / V[:, :, 0].max()
            self.zscale *= self.d['H'] / V[:, :, 2].max()
            e0 = self.y0 - V[:, :, 1].min()
            e1 = V[:, :, 1].max() - self.y1
            for k in self.tf:
                self.tf[k] += e0
                self.tr[k] += e1

    # --- queries --------------------------------------------------------------
    def X(self, name, y):
        """half-width of a feature line at y (mid-body, ignores nose/tail caps)."""
        return self.x[name](y) * self.xscale

    def Z(self, name, y):
        return self.z[name](y) * self.zscale

    def line(self, name, n_cap=40, step=0.02):
        """dense 3D polyline of a feature line (nose tip -> tail tip)."""
        Y = self.stations(n_cap, step)
        P, _ = self.feature_points(Y)
        return P[:, FEATS.index(name)]

    # --- grids ----------------------------------------------------------------
    def grid(self, n_cap=18, step=0.052, mult=1):
        Y = self.stations(n_cap, step)
        V, rows = self.eval(Y, mult=mult)
        return V, rows, Y


def grid_normals(V):
    """per-vertex outward normals of a half grid V[k, r, 3] (x >= 0 side)."""
    ds = np.gradient(V, axis=0)
    dt = np.gradient(V, axis=1)
    n = np.cross(dt, ds)
    ln = np.linalg.norm(n, axis=2, keepdims=True)
    # degenerate (tips): borrow neighbour
    bad = ln[:, :, 0] < 1e-10
    n = n / np.maximum(ln, 1e-12)
    if bad.any():
        nk = V.shape[0]
        for k, r in zip(*np.nonzero(bad)):
            kk = 1 if k == 0 else (nk - 2 if k == nk - 1 else k)
            n[k, r] = n[kk, r]
    # make sure outward: at mid station, mid row, x-normal positive
    k = V.shape[0] // 2
    r = int(np.argmax(V[k, :, 0]))
    if n[k, r, 0] < 0:
        n = -n
    onx = np.abs(V[:, :, 0]) < 1e-7
    n[onx, 0] = 0
    n /= np.maximum(np.linalg.norm(n, axis=2, keepdims=True), 1e-12)
    return n


def grid_faces(nk, nr, flip=False):
    faces = []
    for k in range(nk - 1):
        for r in range(nr - 1):
            a = k * nr + r
            b = (k + 1) * nr + r
            c = (k + 1) * nr + r + 1
            d = k * nr + r + 1
            faces.append((a, b, c, d) if not flip else (a, d, c, b))
    return faces


# --------------------------------------------------------------------------- designs
def coupe_design():
    L = 4.58
    yf, yr = -L / 2, L / 2
    fa, ra = -1.39, 1.31
    # ---- top group: T (centre-line profile), H and R follow T with plan sweep + crown drop
    zT = C((-1.93, 0.742), (-1.65, 0.820), (fa, 0.870), (-1.0, 0.912), (-0.72, 0.930), (-0.62, 0.938),
           (-0.52, 0.985), (-0.30, 1.095), (-0.10, 1.188), (0.05, 1.245), (0.30, 1.28), (0.60, 1.268),
           (0.9, 1.215), (1.25, 1.125), (1.62, 1.022), (1.95, 0.948), (2.12, 0.942), (2.29, 0.966), s=0.03)
    shH = P((-1.2, 0.0), (-0.8, 0.038), (-0.1, 0.03), (0.25, 0.0), (0.7, 0.0), (1.0, -0.03), (1.7, -0.03), (2.1, 0.0))
    dH = P((-2.3, 0.002), (fa, 0.003), (-0.75, 0.005), (-0.5, 0.010), (0.0, 0.012), (0.4, 0.010),
           (1.0, 0.012), (1.6, 0.010), (2.3, 0.003))
    shR = P((-1.3, 0.0), (-0.9, 0.04), (-0.61, 0.13), (-0.47, 0.14), (0.0, 0.09), (0.35, 0.0), (0.6, 0.0),
            (0.9, -0.04), (1.3, -0.07), (1.7, -0.07), (2.1, -0.01), (2.29, 0.0))
    dR = P((-2.3, 0.003), (-1.9, 0.004), (fa, 0.004), (-0.9, 0.005), (-0.47, 0.018), (0.0, 0.026), (0.35, 0.042),
           (0.8, 0.040), (1.3, 0.035), (1.7, 0.020), (2.05, 0.006), (2.3, 0.002))
    zH = zT.shifted(shH, dH)
    zR = zT.shifted(shR, dR)
    # ---- side group: B belt / fender crest (absolute); S hangs off B
    xB = C((-2.3, 0.76), (fa, 0.765), (-0.9, 0.805), (-0.45, 0.838), (0.3, 0.846), (0.9, 0.846), (ra, 0.84),
           (1.8, 0.81), (2.3, 0.79))
    zB = C((-2.16, 0.64), (-1.9, 0.728), (-1.65, 0.795), (fa, 0.832), (-1.0, 0.866), (-0.7, 0.884), (-0.45, 0.897),
           (0.3, 0.91), (0.9, 0.925), (ra, 0.945), (1.8, 0.948), (2.1, 0.948), (2.29, 0.966), k='pchip')
    dxS = P((-2.3, 0.155), (fa, 0.165), (-0.8, 0.07), (0.0, 0.042), (0.7, 0.05), (ra, 0.115), (1.9, 0.13), (2.3, 0.13))
    dzS = P((-2.3, 0.05), (-1.8, 0.03), (fa, 0.037), (-0.8, 0.07), (0.0, 0.075), (0.7, 0.07), (ra, 0.06),
            (1.9, 0.03), (2.15, 0.004), (2.3, 0.0))
    x = dict(
        T=const(0), U=const(0),
        H=C((-2.3, 0.24), (fa, 0.34), (-0.6, 0.42), (0.0, 0.37), (0.4, 0.36), (1.0, 0.34), (1.7, 0.36), (2.3, 0.38)),
        R=P((-2.3, 0.40), (fa, 0.575), (-0.9, 0.665), (-0.47, 0.745), (-0.2, 0.705), (0.10, 0.672), (0.4, 0.662),
            (0.8, 0.645), (1.2, 0.625), (1.65, 0.63), (2.0, 0.66), (2.3, 0.68)),
        B=xB, S=xB.plus(dxS),
        M=C((-2.3, 0.955), (fa, 0.972), (-0.8, 0.925), (0.0, 0.915), (0.7, 0.925), (ra, 0.975), (1.9, 0.96),
            (2.3, 0.94)),
        L=C((-2.3, 0.95), (fa, 0.965), (-0.8, 0.885), (0.0, 0.866), (0.7, 0.888), (ra, 0.965), (2.3, 0.93)),
        K=C((-2.3, 0.92), (fa, 0.93), (-0.8, 0.915), (0.7, 0.92), (ra, 0.93), (2.3, 0.86)),
        F=C((-2.3, 0.80), (0.7, 0.80), (2.3, 0.76)),
    )
    z = dict(
        T=zT, H=zH, R=zR, B=zB, S=zB.plus(dzS, -1),
        M=P((-2.29, 0.475), (-1.9, 0.54), (fa, 0.69), (-0.8, 0.62), (0, 0.60), (0.7, 0.62), (ra, 0.72),
            (1.9, 0.69), (2.29, 0.66)),
        L=P((-2.29, 0.30), (fa, 0.36), (-0.8, 0.325), (0.0, 0.37), (0.6, 0.47), (0.92, 0.53), (ra, 0.50), (1.8, 0.48),
            (2.29, 0.48)),
        K=P((-2.29, 0.185), (fa, 0.19), (0.7, 0.19), (ra, 0.22), (1.9, 0.31), (2.29, 0.37)),
        F=P((-2.29, 0.16), (fa, 0.155), (0.7, 0.155), (ra, 0.17), (1.9, 0.26), (2.29, 0.31)),
        U=P((-2.3, 0.16), (0.7, 0.16), (ra, 0.175), (1.9, 0.265), (2.29, 0.31)),
    )
    crease = dict(
        T=const(0), H=const(0), U=const(0),
        M=P((-2.3, 0.55), (-1.95, 0.45), (-1.7, 0.0), (1.70, 0.0), (1.95, 0.6), (2.3, 0.78)),
        L=P((-2.3, 0.0), (-1.0, 0.0), (-0.78, 0.75), (0.82, 0.75), (0.98, 0.0), (2.3, 0.0)),
        R=P((-2.3, 0), (-2.05, 0.0), (-1.85, 0.88), (-0.75, 0.88), (-0.45, 0.45), (1.0, 0.35), (1.7, 0.0), (2.3, 0)),
        B=P((-2.3, 0.0), (-1.6, 0.25), (0, 0.3), (1.6, 0.25), (2.3, 0.0)),
        S=P((-2.3, 0.15), (-1.95, 0.5), (-1.65, 0.85), (1.7, 0.85), (1.95, 0.9), (2.3, 0.94)),
        K=const(0.6), F=const(0.5),
    )
    tip_front = dict(U=0.45, F=0.12, K=0.03, L=0.0, M=0.0, S=0.09, B=0.17, R=0.25, H=0.33, T=0.41)
    tip_rear = dict(U=0.42, F=0.24, K=0.16, L=0.07, M=0.02, S=0.0, B=0.06, R=0.12, H=0.19, T=0.27)
    return dict(
        name='coupe', L=L, W=1.95, H=1.28, x=x, z=z, crease=crease,
        subdiv=[5, 5, 6, 5, 7, 5, 3, 3, 3], lip_out=0.005, flare=dict(amp=0.004, sig=0.05),
        undercut=P((-2.3, 0.0), (-1.85, 0.0), (-1.3, 0.006), (-0.7, 0.011), (1.0, 0.011), (1.5, 0.007), (1.95, 0.0),
                   (2.3, 0.0)),
        dome=P((-2.3, 0.0), (-2.0, 0.0), (-1.7, 0.010), (-0.95, 0.010), (-0.66, 0.0), (2.3, 0.0)),
        vent=[(-0.925, 0.455), (-0.865, 0.685), (-0.715, 0.665), (-0.735, 0.44)],
        tip_front=tip_front, tip_rear=tip_rear,
        nose=dict(a=0.60, p=3.0),
        tail=dict(a=0.50, p=4.0, lamp_x=0.90, lamp_top=0.90, lamp_h=(0.05, 0.10), lamp_grow=(0.45, 0.85),
                  plate=(0.21, 0.535, 0.715), diffuser=(0.74, 0.83, 0.47),
                  valance=[(-0.93, 0.10), (0.93, 0.10), (0.91, 0.40), (0.80, 0.47), (-0.80, 0.47), (-0.91, 0.40)],
                  diff_open=[(-0.46, 0.10), (0.46, 0.10), (0.42, 0.405), (-0.42, 0.405)],
                  exh=[(0.545, 0.292), (0.775, 0.302), (0.755, 0.402), (0.565, 0.402)], line_z=0.505),
        gh=dict(ws_base=-0.61, ws_sweep=0.14, cowl=0.065, a_base=-0.47, ws_top=0.03, ws_top_sweep=0.07,
                a_pillar=0.032, hood_inset=0.05, rg_top=0.80, rg_top_sweep=-0.05, rg_bot=1.58,
                rg_bot_sweep=-0.08, c_inset=0.065, belt_up=0.012, rail_down=0.030, dlo=(-0.46, 1.16),
                dlo_taper=0.40, bpillar=(0.70, 0.78), door=(-0.63, 0.78), trunk_x=0.64, trunk_z=0.74,
                fuel=(1.80, 0.80), frit=0.045, frit_side=0.02),
        grille=dict(main=[(-0.46, 0.445), (-0.19, 0.445), (-0.19, 0.265), (0.19, 0.265), (0.19, 0.445), (0.46, 0.445),
                          (0.61, 0.355), (0.535, 0.222), (-0.535, 0.222), (-0.61, 0.355)],
                    main_r=[0.04, 0.02, 0.025, 0.025, 0.02, 0.04, 0.045, 0.04, 0.04, 0.045],
                    side=[(0.69, 0.245), (0.875, 0.27), (0.90, 0.42), (0.735, 0.435)], slats=8,
                    plate=(0.17, 0.283, 0.433)),
        handle=(0.52, 0.765),
        headlight=dict(center=(0.655, -1.97), dir=(0.42, 0.9),
                       shape=[(-0.31, -0.012), (-0.22, 0.050), (0.12, 0.074), (0.30, 0.052), (0.335, 0.012),
                              (0.23, -0.058), (-0.10, -0.076), (-0.28, -0.050)], r=0.022),
        wheels=[dict(y=fa, z=0.35, r_arch=0.395), dict(y=ra, z=0.35, r_arch=0.395)],
        wheel_r=0.35, wheel_w=0.27, track=0.82, axles=(fa, ra),
    )


def _traffic_design(name, L, W, H, fa, ra, wheel_r, wheel_w, track, r_arch, zT, shR, dR, xR, xH, xB, zB, dxS, dzS,
                    xM, zM, xL, zL, xK, zK, zF, tip_rear, nose, tail, gh, grille, headlight, handle, lod_grid=None):
    """shared assembly for the traffic cars (same feature-line scheme as the coupe)."""
    k3 = lambda c, f: Curve([(-3, 0), (3, 0)], 0)
    shH = Curve([(-3, 0), (3, 0)], 0)
    shH.V = shR.V * 0.3
    dH = Curve([(-3, 0), (3, 0)], 0)
    dH.V = dR.V * 0.3
    zU = Curve([(-3, 0), (3, 0)], 0)
    zU.V = zF.V + 0.005
    x = dict(T=const(0), U=const(0), H=xH, R=xR, B=xB, S=xB.plus(dxS), M=xM, L=xL, K=xK,
             F=P((-3, 0.8 * W / 1.95), (3, 0.77 * W / 1.95)))
    z = dict(T=zT, H=zT.shifted(shH, dH), R=zT.shifted(shR, dR), B=zB, S=zB.plus(dzS, -1), M=zM, L=zL, K=zK, F=zF, U=zU)
    hy = L / 2
    crease = dict(
        T=const(0), H=const(0), U=const(0),
        M=P((-hy, 0.5), (-hy + 0.35, 0.4), (-hy + 0.6, 0.0), (hy - 0.6, 0.0), (hy - 0.35, 0.5), (hy, 0.7)),
        L=const(0),
        R=P((-hy, 0), (gh['a_base'] - 0.3, 0.0), (gh['a_base'], 0.4), (hy - 1.0, 0.35), (hy - 0.4, 0.2), (hy, 0)),
        B=P((-hy, 0.0), (fa, 0.25), (0, 0.3), (ra, 0.25), (hy, 0.0)),
        S=P((-hy, 0.1), (fa, 0.1), (fa + 0.5, 0.6), (ra - 0.3, 0.65), (ra + 0.3, 0.55), (hy - 0.3, 0.8), (hy, 0.9)),
        K=const(0.6), F=const(0.5),
    )
    tip_front = dict(U=0.45, F=0.12, K=0.03, L=0.0, M=0.0, S=0.08, B=0.15, R=0.22, H=0.29, T=0.36)
    return dict(
        name=name, L=L, W=W, H=H, x=x, z=z, crease=crease, tip_front=tip_front, tip_rear=tip_rear,
        nose=nose, tail=tail, gh=gh, grille=grille, headlight=headlight, handle=handle,
        wheels=[dict(y=fa, z=wheel_r, r_arch=r_arch), dict(y=ra, z=wheel_r, r_arch=r_arch)],
        wheel_r=wheel_r, wheel_w=wheel_w, track=track, axles=(fa, ra), lod_grid=lod_grid,
    )


def sedan_design(mid=False):
    fa, ra = -1.46, 1.42
    zT = C(*([(-2.34, 0.705), (-2.2, 0.762)] if mid else []), (-2.06, 0.80), (-1.75, 0.862), (fa, 0.905), (-1.0, 0.962), (-0.88, 0.985), (-0.80, 1.005), (-0.70, 1.06),
           (-0.45, 1.20), (-0.2, 1.33), (-0.05, 1.395), (0.2, 1.44), (0.5, 1.45), (0.9, 1.44), (1.2, 1.40),
           (1.4, 1.32), (1.65, 1.195), (1.85, 1.105), (2.0, 1.085), (2.2, 1.065), (2.42, 1.05), s=0.03)
    return _traffic_design(
        'sedan', 4.84, 1.87, 1.45, fa, ra, 0.335, 0.245, 0.80, 0.38, zT,
        shR=P((-1.4, 0), (-1.0, 0.04), (-0.80, 0.12), (-0.6, 0.14), (-0.05, 0.08), (0.3, 0), (1.0, 0), (1.25, -0.04),
              (1.6, -0.08), (1.9, -0.06), (2.3, 0)),
        dR=P((-2.5, 0.004), (fa, 0.012), (-0.6, 0.02), (-0.05, 0.03), (0.3, 0.045), (1.0, 0.045), (1.5, 0.04),
             (1.9, 0.02), (2.3, 0.004)),
        xR=P((-2.5, 0.44), (fa, 0.50), (-1.0, 0.60), (-0.6, 0.735), (-0.3, 0.69), (0.0, 0.645), (0.5, 0.635),
             (1.2, 0.625), (1.6, 0.635), (1.95, 0.68), (2.5, 0.70)),
        xH=C((-2.5, 0.26), (fa, 0.30), (-0.7, 0.40), (0.0, 0.36), (1.0, 0.34), (1.8, 0.36), (2.5, 0.38)),
        xB=C((-2.5, 0.74), (fa, 0.76), (-0.6, 0.82), (0.4, 0.83), (1.3, 0.82), (1.9, 0.79), (2.5, 0.77)),
        zB=P((-2.27, 0.70), (-1.9, 0.80), (fa, 0.895), (-1.0, 0.93), (-0.6, 0.955), (0.4, 0.97), (1.3, 0.99),
             (1.9, 1.02), (2.42, 1.035)),
        dxS=P((-2.5, 0.14), (fa, 0.15), (-0.8, 0.06), (0.4, 0.045), (1.0, 0.06), (ra, 0.125), (2.0, 0.12), (2.5, 0.12)),
        dzS=P((-2.5, 0.05), (fa, 0.04), (-0.8, 0.07), (0.4, 0.08), (ra, 0.07), (2.0, 0.04), (2.42, 0.008)),
        xM=C((-2.5, 0.915), (fa, 0.932), (-0.8, 0.91), (0.3, 0.905), (0.9, 0.91), (ra, 0.935), (2.0, 0.92), (2.5, 0.90)),
        zM=P((-2.42, 0.50), (-1.9, 0.58), (fa, 0.71), (-0.8, 0.64), (0.3, 0.62), (0.9, 0.64), (ra, 0.72), (2.0, 0.70),
             (2.42, 0.68)),
        xL=C((-2.5, 0.91), (fa, 0.925), (-0.8, 0.89), (0.3, 0.885), (0.9, 0.89), (ra, 0.925), (2.5, 0.89)),
        zL=P((-2.42, 0.33), (fa, 0.38), (0.9, 0.37), (ra, 0.42), (2.42, 0.47)),
        xK=C((-2.5, 0.88), (fa, 0.895), (0.3, 0.895), (ra, 0.895), (2.5, 0.84)),
        zK=P((-2.42, 0.20), (fa, 0.205), (0.9, 0.205), (ra, 0.23), (2.0, 0.30), (2.42, 0.35)),
        zF=P((-2.42, 0.175), (0.9, 0.17), (ra, 0.18), (2.0, 0.26), (2.42, 0.30)),
        tip_rear=dict(U=0.40, F=0.20, K=0.12, L=0.05, M=0.015, S=0.0, B=0.05, R=0.10, H=0.16, T=0.22),
        nose=dict(a=0.62, p=3.0),
        tail=dict(a=0.50, p=4.2, lamp_x=0.86, lamp_top=0.965, lamp_h=(0.045, 0.11), lamp_grow=(0.42, 0.80),
                  plate=(0.21, 0.60, 0.78), diffuser=(0.70, 0.78, 0.47)),
        gh=dict(ws_base=-0.80, ws_sweep=0.14, cowl=0.06, a_base=-0.62, ws_top=-0.05, ws_top_sweep=0.08,
                a_pillar=0.035, hood_inset=0.05, rg_top=1.28, rg_top_sweep=-0.05, rg_bot=1.84, rg_bot_sweep=-0.09,
                c_inset=0.07, belt_up=0.012, rail_down=0.035, dlo=(-0.60, 1.62), dlo_taper=1.05, dlo_pow=1.6,
                bpillar=(0.35, 0.43), door=(-0.78, 0.40), door2=(0.985, 1.26), handles=[(0.22, 0.86), (1.02, 0.878)],
                trunk_x=0.62, trunk_z=0.80, fuel=(1.95, 0.85), frit=0.03),
        grille=dict(main=[(-0.42, 0.60), (0.42, 0.60), (0.52, 0.50), (0.46, 0.40), (-0.46, 0.40), (-0.52, 0.50)],
                    side=[(0.55, 0.25), (0.84, 0.27), (0.86, 0.37), (0.58, 0.38)]),
        headlight=dict(center=(0.63, -2.10), dir=(0.42, 0.9),
                       shape=[(-0.29, -0.012), (-0.21, 0.050), (0.11, 0.072), (0.28, 0.052), (0.31, 0.012),
                              (0.22, -0.058), (-0.10, -0.074), (-0.26, -0.050)], r=0.022),
        handle=(0.25, 0.86), lod_grid=dict(n_cap=8, step=0.215, mult=0.42),
    )


def suv_design(mid=False):
    fa, ra = -1.43, 1.39
    zT = C(*([(-2.30, 0.90), (-2.15, 0.955)] if mid else []), (-2.01, 0.99), (-1.75, 1.03), (fa, 1.06), (-1.0, 1.095), (-0.92, 1.11), (-0.85, 1.13), (-0.75, 1.20),
           (-0.55, 1.40), (-0.35, 1.58), (-0.25, 1.645), (0.0, 1.70), (0.6, 1.72), (1.3, 1.705), (1.72, 1.67),
           (1.88, 1.60), (2.0, 1.47), (2.15, 1.285), (2.27, 1.14), (2.37, 1.10), s=0.03, k='pchip')
    return _traffic_design(
        'suv', 4.74, 1.96, 1.72, fa, ra, 0.385, 0.275, 0.825, 0.44, zT,
        shR=P((-1.4, 0), (-1.05, 0.04), (-0.85, 0.11), (-0.68, 0.13), (-0.25, 0.07), (0.1, 0), (1.6, 0), (1.9, -0.03),
              (2.2, -0.02), (2.37, 0)),
        dR=P((-2.5, 0.004), (fa, 0.012), (-0.68, 0.02), (-0.25, 0.03), (0.1, 0.045), (1.6, 0.045), (2.0, 0.03),
             (2.37, 0.01)),
        xR=P((-2.5, 0.46), (fa, 0.52), (-1.0, 0.63), (-0.68, 0.76), (-0.4, 0.72), (-0.2, 0.685), (0.5, 0.68),
             (1.6, 0.67), (2.0, 0.665), (2.37, 0.66)),
        xH=C((-2.5, 0.28), (fa, 0.32), (-0.7, 0.42), (0.0, 0.38), (1.0, 0.37), (1.8, 0.37), (2.5, 0.37)),
        xB=C((-2.5, 0.76), (fa, 0.78), (-0.68, 0.85), (0.4, 0.86), (1.4, 0.855), (2.0, 0.83), (2.5, 0.80)),
        zB=P((-2.22, 0.90), (-1.9, 0.98), (fa, 1.045), (-1.0, 1.07), (-0.68, 1.085), (0.4, 1.10), (1.4, 1.12),
             (2.0, 1.13), (2.37, 1.10)),
        dxS=P((-2.5, 0.13), (fa, 0.14), (-0.8, 0.06), (0.4, 0.045), (1.0, 0.055), (ra, 0.11), (2.0, 0.10), (2.5, 0.10)),
        dzS=P((-2.5, 0.06), (fa, 0.05), (-0.8, 0.08), (0.4, 0.09), (ra, 0.08), (2.0, 0.05), (2.37, 0.02)),
        xM=C((-2.5, 0.955), (fa, 0.977), (-0.8, 0.955), (0.3, 0.95), (0.9, 0.955), (ra, 0.98), (2.0, 0.965), (2.5, 0.94)),
        zM=P((-2.37, 0.62), (-1.9, 0.70), (fa, 0.86), (-0.8, 0.76), (0.3, 0.74), (0.9, 0.76), (ra, 0.87), (2.0, 0.82),
             (2.37, 0.78)),
        xL=C((-2.5, 0.95), (fa, 0.97), (-0.8, 0.935), (0.3, 0.93), (0.9, 0.935), (ra, 0.97), (2.5, 0.93)),
        zL=P((-2.37, 0.42), (fa, 0.48), (0.9, 0.46), (ra, 0.52), (2.37, 0.56)),
        xK=C((-2.5, 0.92), (fa, 0.94), (0.3, 0.94), (ra, 0.94), (2.5, 0.88)),
        zK=P((-2.37, 0.27), (fa, 0.26), (0.9, 0.26), (ra, 0.28), (2.0, 0.36), (2.37, 0.42)),
        zF=P((-2.37, 0.24), (0.9, 0.225), (ra, 0.235), (2.0, 0.30), (2.37, 0.36)),
        tip_rear=dict(U=0.38, F=0.18, K=0.10, L=0.03, M=0.01, S=0.0, B=0.02, R=0.03, H=0.04, T=0.05),
        nose=dict(a=0.58, p=3.4),
        tail=dict(a=0.42, p=5.0, lamp_x=0.90, lamp_top=1.06, lamp_h=(0.05, 0.13), lamp_grow=(0.45, 0.82),
                  plate=(0.21, 0.72, 0.90), diffuser=(0.70, 0.80, 0.52)),
        gh=dict(ws_base=-0.85, ws_sweep=0.13, cowl=0.06, a_base=-0.68, ws_top=-0.25, ws_top_sweep=0.07,
                a_pillar=0.035, hood_inset=0.05, rg_top=1.9, rg_top_sweep=0.0, rg_bot=2.2, rg_bot_sweep=0.0,
                rg_rear=(0.60, 1.20, 1.55), c_inset=0.07, belt_up=0.012, rail_down=0.04, dlo=(-0.66, 2.02),
                dlo_taper=1.55, dlo_pow=2.0, bpillar=(0.32, 0.40), door=(-0.80, 0.38), door2=(0.90, 1.20),
                handles=[(0.18, 0.985), (0.98, 1.0)], tailgate=(0.70, 0.85, 1.615), trunk_x=0.62, trunk_z=0.85,
                fuel=(1.9, 0.95), frit=0.03),
        grille=dict(main=[(-0.50, 0.80), (0.50, 0.80), (0.58, 0.70), (0.52, 0.58), (-0.52, 0.58), (-0.58, 0.70)],
                    side=[(0.55, 0.33), (0.86, 0.35), (0.88, 0.48), (0.58, 0.50)]),
        headlight=dict(center=(0.66, -2.07), dir=(0.30, 0.95), bias=(0.05, -0.8, 0.45),
                       shape=[(-0.27, -0.012), (-0.20, 0.050), (0.10, 0.070), (0.26, 0.052), (0.29, 0.012),
                              (0.21, -0.058), (-0.10, -0.072), (-0.24, -0.050)], r=0.022),
        handle=(0.20, 0.98), lod_grid=dict(n_cap=8, step=0.215, mult=0.42),
    )
