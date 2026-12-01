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


class Curve:
    """Smooth 1D design curve through keys [(y, value), ...] (PCHIP + gaussian)."""
    LO, HI, N = -3.2, 3.2, 3201

    def __init__(self, keys, sigma=0.05):
        keys = sorted(keys)
        self.Y = np.linspace(self.LO, self.HI, self.N)
        v = _pchip([k[0] for k in keys], [k[1] for k in keys], self.Y)
        if sigma > 0:
            step = self.Y[1] - self.Y[0]
            r = int(4 * sigma / step)
            k = np.exp(-0.5 * (np.arange(-r, r + 1) * step / sigma) ** 2)
            k /= k.sum()
            v = np.convolve(np.pad(v, r, mode='edge'), k, mode='valid')
        self.V = v

    def __call__(self, y):
        return np.interp(y, self.Y, self.V)


def C(*keys, s=0.05):
    return Curve(list(keys), s)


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
        self.tension = d.get('tension', [0.36] * 9)
        self.wheels = d['wheels']  # list of dict(y, z, r_arch)
        self.flare = d.get('flare', dict(amp=0.010, sig=0.055))
        self.xscale = 1.0
        self.zscale = 1.0
        self._fit()

    # --- stations -------------------------------------------------------------
    def stations(self, n_cap=18, step=0.052, gamma=2.3):
        a0, a1 = self.nose['a'], self.tail['a']
        u = (np.arange(n_cap + 1) / n_cap) ** gamma
        front = self.y0 + a0 * u
        rear = self.y1 - a1 * u[::-1]
        nm = max(2, int(round((rear[0] - front[-1]) / step)))
        mid = np.linspace(front[-1], rear[0], nm + 1)[1:-1]
        return np.concatenate([front, mid, rear])

    def _caps(self, Y):
        un = np.clip((Y - self.y0) / self.nose['a'], 0, 1)
        ut = np.clip((self.y1 - Y) / self.tail['a'], 0, 1)
        pn, pt = self.nose['p'], self.tail['p']
        fn = (1 - (1 - un) ** pn) ** (1 / pn)
        ft = (1 - (1 - ut) ** pt) ** (1 / pt)
        hn = 1 - smoother(un)
        ht = 1 - smoother(ut)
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
        for wh in self.wheels:
            r = np.sqrt((V[:, :, 1] - wh['y']) ** 2 + (V[:, :, 2] - wh['z']) ** 2)
            b = amp * np.exp(-((r - wh['r_arch']) / sig) ** 2)
            b = np.where(r < wh['r_arch'], amp, b)
            V[:, :, 0] += b * wr[None, :] * (V[:, :, 0] > 0.3)
        return V

    def _fit(self):
        """rescale so the skin hits the exact width/height contract."""
        Y = self.stations()
        for _ in range(2):
            V, _ = self.eval(Y, mult=2)
            self.xscale *= (self.d['W'] / 2) / V[:, :, 0].max()
            self.zscale *= self.d['H'] / V[:, :, 2].max()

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
    def grid(self, n_cap=18, step=0.052, mult=1, gamma=2.3):
        Y = self.stations(n_cap, step, gamma)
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
    zT = C((-1.93, 0.728), (-1.65, 0.775), (fa, 0.815), (-1.0, 0.882), (-0.70, 0.922), (-0.61, 0.940),
           (-0.40, 1.045), (-0.20, 1.14), (0.02, 1.238), (0.30, 1.28), (0.55, 1.272), (0.80, 1.238),
           (1.2, 1.14), (1.62, 1.025), (1.95, 0.962), (2.29, 0.955), s=0.035)
    dH = C((-2.3, 0.004), (fa, 0.004), (-0.75, 0.006), (-0.5, 0.010), (0.0, 0.012), (0.4, 0.010),
           (1.0, 0.012), (1.6, 0.010), (2.3, 0.004))
    # plan sweep of the screen base / header / backlight: H follows T shifted along y
    sh = C((-1.2, 0.0), (-0.8, 0.038), (-0.1, 0.03), (0.25, 0.0), (0.7, 0.0), (1.0, -0.03), (1.7, -0.03), (2.1, 0.0))
    zH = Curve([(-3, 0), (3, 0)], 0)
    zH.V = zT(zH.Y - sh.V) - dH.V
    x = dict(
        T=const(0), U=const(0),
        H=C((-2.3, 0.30), (fa, 0.34), (-0.6, 0.40), (0.0, 0.37), (0.4, 0.36), (1.0, 0.34), (1.7, 0.36), (2.3, 0.38)),
        R=C((-2.3, 0.56), (fa, 0.56), (-0.9, 0.63), (-0.47, 0.745), (-0.2, 0.705), (0.10, 0.672), (0.4, 0.662),
            (0.8, 0.645), (1.2, 0.625), (1.65, 0.63), (2.0, 0.66), (2.3, 0.68)),
        B=C((-2.3, 0.74), (fa, 0.75), (-0.9, 0.805), (-0.45, 0.838), (0.3, 0.852), (0.9, 0.852), (ra, 0.835),
            (1.8, 0.80), (2.3, 0.78)),
        S=C((-2.3, 0.90), (fa, 0.935), (-0.8, 0.905), (0.0, 0.895), (0.7, 0.905), (ra, 0.952), (1.9, 0.93),
            (2.3, 0.90)),
        M=C((-2.3, 0.955), (fa, 0.972), (-0.8, 0.935), (0.0, 0.925), (0.7, 0.935), (ra, 0.972), (1.9, 0.955),
            (2.3, 0.93)),
        L=C((-2.3, 0.94), (fa, 0.965), (-0.8, 0.92), (0.0, 0.915), (0.7, 0.925), (ra, 0.965), (2.3, 0.92)),
        K=C((-2.3, 0.90), (fa, 0.93), (-0.8, 0.905), (0.7, 0.91), (ra, 0.93), (2.3, 0.86)),
        F=C((-2.3, 0.80), (0.7, 0.80), (2.3, 0.78)),
    )
    z = dict(
        T=zT, H=zH,
        R=C((-2.10, 0.672), (-1.8, 0.745), (fa, 0.795), (-0.9, 0.862), (-0.47, 0.918), (-0.30, 1.005),
            (-0.10, 1.112), (0.10, 1.212), (0.38, 1.238), (0.75, 1.20), (1.2, 1.105), (1.65, 1.0),
            (2.0, 0.955), (2.29, 0.95), s=0.035),
        B=C((-2.18, 0.635), (-1.9, 0.72), (-1.6, 0.805), (fa, 0.84), (-1.0, 0.865), (-0.45, 0.895), (0.3, 0.91),
            (0.9, 0.925), (ra, 0.94), (1.8, 0.95), (2.1, 0.95), (2.29, 0.945)),
        S=C((-2.24, 0.585), (-2.05, 0.615), (-1.8, 0.72), (fa, 0.80), (-0.9, 0.81), (0, 0.835), (0.7, 0.855),
            (ra, 0.875), (1.8, 0.905), (2.1, 0.935), (2.29, 0.945)),
        M=C((-2.29, 0.44), (-1.9, 0.52), (fa, 0.66), (-0.8, 0.62), (0, 0.60), (0.7, 0.62), (ra, 0.70),
            (1.9, 0.66), (2.29, 0.60)),
        L=C((-2.29, 0.30), (fa, 0.36), (-0.8, 0.36), (0.7, 0.36), (ra, 0.40), (2.29, 0.40)),
        K=C((-2.29, 0.185), (fa, 0.19), (0.7, 0.19), (ra, 0.22), (1.9, 0.27), (2.29, 0.30)),
        F=C((-2.29, 0.16), (fa, 0.155), (0.7, 0.155), (ra, 0.17), (1.9, 0.24), (2.29, 0.28)),
        U=C((-2.3, 0.16), (0.7, 0.16), (ra, 0.175), (1.9, 0.245), (2.29, 0.285)),
    )
    crease = dict(
        T=const(0), H=const(0), U=const(0), M=const(0), L=const(0),
        R=C((-2.3, 0), (-0.9, 0.0), (-0.45, 0.35), (1.0, 0.35), (1.7, 0.0), (2.3, 0)),
        B=C((-2.3, 0.0), (-1.6, 0.25), (0, 0.3), (1.6, 0.25), (2.3, 0.0)),
        S=C((-2.3, 0.1), (-1.6, 0.1), (-0.9, 0.45), (1.0, 0.5), (1.6, 0.45), (1.95, 0.8), (2.3, 0.9)),
        K=const(0.6), F=const(0.5),
    )
    tip_front = dict(U=0.40, F=0.10, K=0.03, L=0.005, M=0.0, S=0.05, B=0.11, R=0.19, H=0.28, T=0.38)
    tip_rear = dict(U=0.30, F=0.10, K=0.04, L=0.01, M=0.0, S=0.04, B=0.10, R=0.17, H=0.25, T=0.34)
    return dict(
        name='coupe', L=L, W=1.95, H=1.28, x=x, z=z, crease=crease,
        tip_front=tip_front, tip_rear=tip_rear,
        nose=dict(a=0.72, p=2.5),
        tail=dict(a=0.55, p=3.6, lamp_x=0.90, lamp_top=0.90, lamp_h=(0.05, 0.10), lamp_grow=(0.45, 0.85),
                  plate=(0.21, 0.50, 0.68), diffuser=(0.70, 0.78, 0.43)),
        gh=dict(ws_base=-0.61, ws_sweep=0.14, cowl=0.065, a_base=-0.47, ws_top=0.03, ws_top_sweep=0.07,
                a_pillar=0.045, hood_inset=0.05, rg_top=0.80, rg_top_sweep=-0.05, rg_bot=1.58,
                rg_bot_sweep=-0.08, c_inset=0.065, belt_up=0.012, rail_down=0.04, dlo=(-0.46, 1.16),
                dlo_taper=0.40, bpillar=(0.70, 0.78), door=(-0.63, 0.78), trunk_x=0.64, trunk_z=0.74,
                fuel=(1.80, 0.80), frit=0.03),
        grille=dict(main=[(-0.40, 0.50), (0.40, 0.50), (0.58, 0.40), (0.50, 0.235), (-0.50, 0.235), (-0.58, 0.40)],
                    side=[(0.66, 0.27), (0.87, 0.30), (0.89, 0.40), (0.68, 0.43)]),
        headlight=dict(center=(0.62, -1.97), dir=(0.5, 0.87),
                       shape=[(-0.26, 0.0), (-0.18, 0.05), (0.10, 0.065), (0.27, 0.045), (0.29, 0.0),
                              (0.20, -0.05), (-0.12, -0.06)], r=0.03),
        wheels=[dict(y=fa, z=0.35, r_arch=0.395), dict(y=ra, z=0.35, r_arch=0.395)],
        wheel_r=0.35, wheel_w=0.27, track=0.82, axles=(fa, ra),
    )
