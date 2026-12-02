#!/usr/bin/env python
"""Review renders of assets/needle.glb (what the game gets), Cycles CPU.

  python needle_review.py <tag> [views...] [--ao] [--backface] [--samples N] [--res WxH]

Renders go to the scratchpad review folder as <tag>_<view>.png.
"""
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Vector

import needle as N

OUT = '/tmp/claude-0/-home-user/ee3799fd-45ce-5e44-8293-1b31c8a69519/scratchpad/needle_review'
SUN_DIR = Vector((-0.55, -0.62, 0.56)).normalized()        # direction TO the sun


def review_material(name, mode):
    col, metal, rough, emit = N.MAT_DEFS[name]
    m = bpy.data.materials.get(name)
    if m is None:
        return
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    if emit > 0:
        b.inputs['Emission Color'].default_value = (*col, 1)
        b.inputs['Emission Strength'].default_value = emit
    surf = b.outputs[0]
    if name == 'needle_glass' and mode == 'beauty':
        # COLOR_0 alpha is the opacity hint (clear barrier glass = 0.3)
        a = nt.nodes.new('ShaderNodeVertexColor')
        a.layer_name = 'Color'
        nt.links.new(a.outputs['Alpha'], b.inputs['Alpha'])
    if mode == 'ao':
        nt.nodes.remove(b)
        e = nt.nodes.new('ShaderNodeEmission')
        a = nt.nodes.new('ShaderNodeVertexColor')
        a.layer_name = 'Color'
        nt.links.new(a.outputs['Color'], e.inputs['Color'])
        surf = e.outputs[0]
    elif mode == 'backface':
        g = nt.nodes.new('ShaderNodeNewGeometry')
        e = nt.nodes.new('ShaderNodeEmission')
        e.inputs['Color'].default_value = (1, 0, 1, 1)
        e.inputs['Strength'].default_value = 2.0
        mix = nt.nodes.new('ShaderNodeMixShader')
        nt.links.new(g.outputs['Backfacing'], mix.inputs[0])
        nt.links.new(b.outputs[0], mix.inputs[1])
        nt.links.new(e.outputs[0], mix.inputs[2])
        surf = mix.outputs[0]
    nt.links.new(surf, out.inputs['Surface'])


def emission_mat(name, col, strength=1.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    e = nt.nodes.new('ShaderNodeEmission')
    e.inputs['Color'].default_value = (*col, 1)
    e.inputs['Strength'].default_value = strength
    nt.links.new(e.outputs[0], out.inputs['Surface'])
    return m


def setup(mode, samples, res):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=N.OUT_GLB)
    sc = bpy.context.scene
    for name in N.MATS:
        review_material(name, mode)
    needle = bpy.data.objects['needle']
    cab = bpy.data.objects['elevator']
    # three cabs on their rails (review only)
    cabs = []
    for a, z in zip(N.A_ELEV, (131.0, 62.0, 108.0)):
        o = cab.copy()
        sc.collection.objects.link(o)
        o.rotation_mode = 'XYZ'
        o.rotation_euler = (0, 0, a)
        o.location = (math.cos(a) * N.RAIL_R, math.sin(a) * N.RAIL_R, z)
        cabs.append(o)
    cab.hide_render = True
    # ground
    bpy.ops.mesh.primitive_plane_add(size=6000, location=(0, 0, -0.02))
    g = bpy.context.object
    gm = bpy.data.materials.new('rv_ground')
    gm.use_nodes = True
    gb = gm.node_tree.nodes['Principled BSDF']
    gb.inputs['Base Color'].default_value = (0.16, 0.17, 0.16, 1)
    gb.inputs['Roughness'].default_value = 0.9
    g.data.materials.append(gm)
    # sky + sun
    w = bpy.data.worlds.new('rv_world')
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes['Background']
    if mode == 'ao':
        bg.inputs['Color'].default_value = (0.05, 0.05, 0.06, 1)
        bg.inputs['Strength'].default_value = 1.0
    else:
        sky = nt.nodes.new('ShaderNodeTexSky')
        sky.sky_type = 'HOSEK_WILKIE'
        sky.sun_direction = SUN_DIR
        sky.turbidity = 2.6
        sky.ground_albedo = 0.3
        nt.links.new(sky.outputs[0], bg.inputs['Color'])
        bg.inputs['Strength'].default_value = 2.3
        sd = bpy.data.lights.new('rv_sun', 'SUN')
        sd.energy = 3.8
        sd.angle = math.radians(1.2)
        so = bpy.data.objects.new('rv_sun', sd)
        sc.collection.objects.link(so)
        so.rotation_mode = 'QUATERNION'
        so.rotation_quaternion = SUN_DIR.to_track_quat('Z', 'Y')
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.03
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 2
    sc.cycles.glossy_bounces = 3
    try:
        sc.cycles.use_denoising = True
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception as e:  # noqa
        sc.cycles.use_denoising = False
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'AgX' if mode != 'ao' else 'Standard'
    try:
        if mode != 'ao':
            sc.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass
    sc.render.film_transparent = False
    return sc, needle, cabs


def camera(sc, loc, target, fov_v=None, ortho=None, shift_y=0.0):
    cd = bpy.data.cameras.new('rv_cam')
    co = bpy.data.objects.new('rv_cam', cd)
    sc.collection.objects.link(co)
    co.location = loc
    d = Vector(target) - Vector(loc)
    co.rotation_mode = 'QUATERNION'
    co.rotation_quaternion = d.to_track_quat('-Z', 'Y')
    cd.clip_start = 0.5
    cd.clip_end = 5000
    cd.sensor_fit = 'VERTICAL'
    if ortho:
        cd.type = 'ORTHO'
        cd.ortho_scale = ortho
        cd.sensor_fit = 'VERTICAL'
    else:
        cd.sensor_height = 24.0
        cd.lens = 12.0 / math.tan(math.radians(fov_v) / 2)
    cd.shift_y = shift_y
    sc.camera = co
    return co


def text(sc, s, loc, size, mat, align='RIGHT'):
    cu = bpy.data.curves.new('t', 'FONT')
    cu.body = s
    cu.size = size
    cu.align_x = align
    cu.align_y = 'CENTER'
    o = bpy.data.objects.new('t', cu)
    sc.collection.objects.link(o)
    o.location = loc
    o.rotation_euler = (math.radians(90), 0, 0)
    o.data.materials.append(mat)
    return o


def bar(sc, p0, p1, th, mat):
    p0, p1 = Vector(p0), Vector(p1)
    bpy.ops.mesh.primitive_cube_add(size=1, location=(p0 + p1) / 2)
    o = bpy.context.object
    d = p1 - p0
    o.scale = (max(abs(d.x), th), th, max(abs(d.z), th))
    o.data.materials.append(mat)
    return o


def elevation_overlay(sc):
    """Height scale and reference lines for the orthographic elevation (camera looks along +Y)."""
    before = set(sc.objects)
    _elevation_overlay(sc)
    return [o for o in sc.objects if o not in before]


def _elevation_overlay(sc):
    red = emission_mat('rv_red', (1.0, 0.08, 0.05), 1.0)
    blk = emission_mat('rv_blk', (0.0, 0.0, 0.0), 1.0)
    yb = 40.0      # behind the tower
    refs = [(0, '0'), (N.Z_SKY, 'SkyLine 30.5'), (N.Z_WAIST, 'waist 113.7'), (N.Z_REST, 'Loupe 152.4'),
            (N.Z_OBS, 'deck 158.5'), (N.H_TIP, 'tip 184.4')]
    for z, label in refs:
        bar(sc, (-34, yb, z), (34, yb, z), 0.12, red)
        text(sc, label, (-35, yb, z), 3.2, red)
    for x in (-N.R_HALO, N.R_HALO):
        bar(sc, (x, yb, 140), (x, yb, 172), 0.12, red)
    text(sc, 'halo 42.06', (N.R_HALO + 1, yb, 170), 3.2, red, 'LEFT')
    for x in (-15.5, 15.5):
        bar(sc, (x, yb, 0), (x, yb, 12), 0.12, red)
    text(sc, 'base r 15.5', (17, yb, 10), 3.2, red, 'LEFT')
    # scale
    xs = 40.0
    bar(sc, (xs, yb, 0), (xs, yb, 190), 0.25, blk)
    for z in range(0, 191, 10):
        bar(sc, (xs, yb, z), (xs + (3.0 if z % 50 == 0 else 1.5), yb, z), 0.2, blk)
        if z % 50 == 0:
            text(sc, f'{z} m', (xs + 4, yb, z), 3.6, blk, 'LEFT')


VIEWS = {
    # name: (location, target, vertical fov deg or None, ortho scale or None)
    'full':     ((95.0, -235.0, 1.7), (0, 0, 91.0), 41.0, None),
    'kerry':    ((-330.0, -420.0, 135.0), (0, 0, 93.0), 21.5, None),
    'top_below': ((40.0, -62.0, 112.0), (0, 0, 156.5), 43.0, None),
    'top_above': ((38.0, -50.0, 196.0), (0, 0, 164.0), 44.0, None),
    'waist':    ((31.0, -24.0, 101.0), (0, 0, 111.0), 40.0, None),
    'skyline':  ((30.0, -40.0, 20.0), (0, 0, 31.0), 44.0, None),
    'base':     ((28.0, -44.0, 3.0), (0, 0, 9.0), 46.0, None),
    'elev':     ((0.0, -500.0, 93.0), (0, 0, 93.0), None, 196.0),
    'under':    ((15.6, -9.0, 1.7), (1.5, -0.9, 150.0), 62.0, None),
    'halo':     ((27.0, -22.0, 156.5), (0, 6, 154.5), 40.0, None),
    'deck':     ((14.0, -21.5, 163.0), (2.0, -8.0, 159.6), 50.0, None),
    'spire':    ((14.0, -19.0, 181.0), (0, 0, 175.0), 44.0, None),
    'cab':      ((15.5, -5.0, 110.5), (3.2, -1.85, 109.6), 30.0, None),
    'elev_top': ((0.0, -500.0, 160.0), (0, 0, 160.0), None, 58.0),
    'legs_up':  ((17.5, -26.0, 1.7), (0, -8.0, 70.0), 62.0, None),
    'far':      ((-520.0, 610.0, 60.0), (0, 0, 100.0), 14.0, None),
}
DEFAULT = ['full', 'kerry', 'top_below', 'top_above', 'waist', 'skyline', 'base', 'elev']


def main():
    args = sys.argv[1:]
    mode = 'beauty'
    samples = 32
    res = (800, 1000)
    if '--ao' in args:
        mode = 'ao'
        args.remove('--ao')
    if '--backface' in args:
        mode = 'backface'
        args.remove('--backface')
    if '--samples' in args:
        i = args.index('--samples')
        samples = int(args[i + 1])
        del args[i:i + 2]
    if '--res' in args:
        i = args.index('--res')
        res = tuple(int(x) for x in args[i + 1].split('x'))
        del args[i:i + 2]
    tag = args[0]
    views = args[1:] or DEFAULT
    os.makedirs(OUT, exist_ok=True)
    sc, needle, cabs = setup(mode, samples, res)
    overlay = []
    for v in views:
        loc, tgt, fov, ortho = VIEWS[v]
        if ortho and not overlay:
            overlay = elevation_overlay(sc)
        elif not ortho and overlay:
            for o in overlay:
                bpy.data.objects.remove(o)
            overlay = []
        if sc.camera:
            bpy.data.objects.remove(sc.camera)
        camera(sc, loc, tgt, fov, ortho)
        path = os.path.join(OUT, f'{tag}_{v}.png')
        sc.render.filepath = path
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print(f'[render] {path}  {time.time() - t0:.1f}s', flush=True)


if __name__ == '__main__':
    main()
