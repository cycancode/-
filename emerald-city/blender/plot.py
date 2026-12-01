"""Tiny numpy line plotter (no matplotlib in this python): writes PNG via bpy."""
import numpy as np
import bpy


class Plot:
    def __init__(self, bounds, w=960, h=540, bg=1.0):
        self.x0, self.x1, self.y0, self.y1 = bounds
        self.w, self.h = w, h
        self.img = np.full((h, w, 3), bg, np.float32)

    def _px(self, x, y):
        u = (np.asarray(x, float) - self.x0) / (self.x1 - self.x0) * (self.w - 1)
        v = (np.asarray(y, float) - self.y0) / (self.y1 - self.y0) * (self.h - 1)
        return u, v

    def line(self, xs, ys, col=(0, 0, 0)):
        u, v = self._px(xs, ys)
        for i in range(len(u) - 1):
            n = int(max(abs(u[i + 1] - u[i]), abs(v[i + 1] - v[i]))) + 2
            uu = np.linspace(u[i], u[i + 1], n).round().astype(int)
            vv = np.linspace(v[i], v[i + 1], n).round().astype(int)
            ok = (uu >= 0) & (uu < self.w) & (vv >= 0) & (vv < self.h)
            self.img[vv[ok], uu[ok]] = col

    def grid(self, step, col=(0.85, 0.85, 0.85)):
        for x in np.arange(np.ceil(self.x0 / step) * step, self.x1, step):
            self.line([x, x], [self.y0, self.y1], col if abs(x) > 1e-9 else (0.6, 0.6, 0.6))
        for y in np.arange(np.ceil(self.y0 / step) * step, self.y1, step):
            self.line([self.x0, self.x1], [y, y], col if abs(y) > 1e-9 else (0.6, 0.6, 0.6))

    def save(self, path):
        im = bpy.data.images.new('plot', self.w, self.h)
        px = np.concatenate([self.img, np.ones((self.h, self.w, 1), np.float32)], axis=2)
        im.pixels.foreach_set(px.ravel())
        im.filepath_raw = path
        im.file_format = 'PNG'
        im.save()
        bpy.data.images.remove(im)
