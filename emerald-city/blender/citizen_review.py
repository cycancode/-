#!/usr/bin/env python
"""Review renders of assets/citizen.glb (what the game gets), Cycles CPU.

  python citizen_review.py <tag> [shots...] [--samples N] [--res WxH] [--list] [--ao | --limb | --backface]

The GLB is parsed directly; limb / zone / AO are decoded from COLOR_0 exactly as the game's shader
does, optional kit is hidden per shot, and poses are applied by rotating each limb's vertices about
the X axis through the pivots reported by citizen.py (the same rX() as the vertex shader).
Renders go to the scratchpad review folder as <tag>_<shot>.png.
"""
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import numpy as np
import bpy
from mathutils import Vector

import citizen as C

OUT = '/tmp/claude-0/-home-user/ee3799fd-45ce-5e44-8293-1b31c8a69519/scratchpad/citizen_review'
SUN_DIR = Vector((0.42, -0.66, 0.62)).normalized()        # direction TO the sun (Blender axes)
D = math.pi / 180

# zone palettes (linear RGB), in the spirit of the game's fragment shader
PAL = {
    'teal':    {0: (0.62, 0.40, 0.30), 1: (0.05, 0.30, 0.32), 2: (0.08, 0.11, 0.20), 4: (0.16, 0.09, 0.04)},
    'mustard': {0: (0.42, 0.26, 0.18), 1: (0.60, 0.48, 0.10), 2: (0.14, 0.13, 0.12), 4: (0.03, 0.025, 0.02)},
    'red':     {0: (0.20, 0.12, 0.085), 1: (0.28, 0.07, 0.07), 2: (0.30, 0.26, 0.20), 4: (0.03, 0.025, 0.02)},
    'grey':    {0: (0.62, 0.40, 0.30), 1: (0.42, 0.42, 0.40), 2: (0.04, 0.05, 0.08), 4: (0.45, 0.33, 0.14)},
    'clay':    {0: (0.80, 0.80, 0.80), 1: (0.80, 0.80, 0.80), 2: (0.80, 0.80, 0.80), 4: (0.80, 0.80, 0.80)},
}
FIXED = {3: (0.04, 0.04, 0.045), 9: (0.03, 0.03, 0.035), 11: (0.86, 0.86, 0.84), 8: (0.80, 0.78, 0.72)}


def palette(name):
    p = dict(PAL[name])
    top, bot = p[1], p[2]
    p.update(FIXED)
    p[5] = tuple(c * 0.6 + 0.03 for c in bot) if name != 'grey' else (0.40, 0.12, 0.06)
    p[6] = p[4]
    p[7] = tuple(c * 0.7 for c in top) if name != 'teal' else (0.50, 0.20, 0.05)
    p[10] = (0.42, 0.10, 0.08) if name != 'red' else (0.10, 0.16, 0.26)
    if name == 'clay':
        for k in range(12):
            p[k] = (0.8, 0.8, 0.8)
    return p


def rX(P, a, py):
    c, s = math.cos(a), math.sin(a)
    y = P[:, 1] - py
    return np.stack([P[:, 0], py + y * c - P[:, 2] * s, y * s + P[:, 2] * c], -1)


def rXn(N, a):
    c, s = math.cos(a), math.sin(a)
    return np.stack([N[:, 0], N[:, 1] * c - N[:, 2] * s, N[:, 1] * s + N[:, 2] * c], -1)


def pose(P, N, limb, a):
    """a: dict of angles in radians: arL elL arR elR thL knL thR knR (missing = 0), like the shader."""
    P = P.copy()
    N = N.copy()
    g = lambda k: a.get(k, 0.0)
    chain = {1: [(g('arL'), C.SHOULDER_Y)], 2: [(g('elL'), C.ELBOW_Y), (g('arL'), C.SHOULDER_Y)],
             3: [(g('arR'), C.SHOULDER_Y)], 4: [(g('elR'), C.ELBOW_Y), (g('arR'), C.SHOULDER_Y)],
             5: [(g('thL'), C.HIP_Y)], 6: [(g('knL'), C.KNEE_Y), (g('thL'), C.HIP_Y)],
             7: [(g('thR'), C.HIP_Y)], 8: [(g('knR'), C.KNEE_Y), (g('thR'), C.HIP_Y)]}
    for L, ops in chain.items():
        m = limb == L
        for ang, py in ops:
            if ang != 0.0:
                P[m] = rX(P[m], ang, py)
                N[m] = rXn(N[m], ang)
    return P, N


POSES = {
    'rest': {},
    'walk': dict(thL=-30 * D, thR=30 * D, knL=55 * D, knR=6 * D, arL=25 * D, arR=-25 * D, elL=-25 * D, elR=-25 * D),
    'walk2': dict(thL=30 * D, thR=-30 * D, knR=55 * D, knL=6 * D, arL=-25 * D, arR=25 * D, elL=-25 * D, elR=-25 * D),
    'extreme': dict(arR=-100 * D, elR=-90 * D, thL=-70 * D, knL=80 * D, arL=70 * D, elL=-90 * D, thR=70 * D, knR=80 * D),
    'extreme2': dict(arL=-100 * D, elL=-90 * D, thR=-70 * D, knR=80 * D, arR=60 * D, elR=-70 * D, thL=40 * D, knL=80 * D),
    'cup': dict(thL=-25 * D, thR=25 * D, knL=40 * D, knR=6 * D, arL=22 * D, elL=-22 * D, arR=-0.25, elR=-1.25),
    'phone': dict(arR=-0.95, elR=-1.55),
    'reachL': dict(arL=-70 * D, elL=-25 * D),      # arm held out in front so the palm can be seen
    'reachR': dict(arR=-70 * D, elR=-25 * D),
}
KITS = {
    'bare': (),
    'pack': (5, 7, 8),          # backpack + beanie + cup
    'scarf': (6, 10, 9),        # long hair + scarf + glasses
    'all': (5, 6, 7, 8, 9, 10),
    'beanie': (7,),
    'long': (6,),
    'glasses': (9,),
    'longbeanie': (6, 7),
}

# cameras in GAME coordinates (x left, y up, z forward): (position, target, vertical fov deg)
CAMS = {
    'front':  ((0.0, 1.20, 4.9), (0, 0.88, 0), 22.5),
    'q34':    ((2.9, 1.55, 3.9), (0, 0.88, 0), 22.5),
    'q34r':   ((-2.9, 1.55, 3.9), (0, 0.88, 0), 22.5),
    'side':   ((4.9, 1.20, 0.1), (0, 0.88, 0), 22.5),
    'sideR':  ((-4.9, 1.20, 0.1), (0, 0.88, 0), 22.5),
    'back':   ((-0.5, 1.35, -4.9), (0, 0.88, 0), 22.5),
    'b34':    ((-2.6, 1.60, -4.0), (0, 0.88, 0), 22.5),
    'game':   ((1.2, 3.2, -7.5), (0, 0.9, 0), 20.0),
    'head':   ((0.30, 1.63, 0.95), (0, 1.585, 0.01), 22.0),
    'headf':  ((0.0, 1.59, 1.00), (0, 1.585, 0.01), 21.0),
    'heads':  ((1.0, 1.60, 0.10), (0, 1.585, 0.0), 21.0),
    'headb':  ((-0.45, 1.68, -0.90), (0, 1.575, 0.0), 22.0),
    'hands':  ((0.78, 0.86, 0.42), (0.175, 0.775, 0.01), 17.0),
    'handsS': ((0.95, 0.80, 0.14), (0.18, 0.765, 0.01), 14.0),
    'handsP': ((-0.25, 0.80, 0.30), (0.17, 0.77, 0.01), 22.0),
    'handsR': ((-0.25, 0.95, 0.75), (-0.19, 0.80, 0.02), 20.0),
    'shoes':  ((0.55, 0.30, 0.75), (0.03, 0.065, 0.04), 24.0),
    'shoesb': ((0.45, 0.25, -0.75), (0.03, 0.065, 0.02), 24.0),
    'torso':  ((0.55, 1.30, 1.55), (0, 1.16, 0), 26.0),
    'torsob': ((-0.65, 1.35, -1.55), (0, 1.16, 0), 26.0),
    'legs':   ((0.9, 0.75, 1.9), (0, 0.5, 0), 28.0),
    'cupc':   ((-0.70, 1.22, 1.00), (-0.14, 1.07, 0.22), 26.0),
    'hipR':   ((-0.65, 1.00, 0.75), (-0.10, 0.88, 0.05), 20.0),
    'palmL':  ((-0.30, 1.34, 0.66), (0.19, 1.272, 0.575), 26.0),
    'backL':  ((0.70, 1.34, 0.66), (0.19, 1.272, 0.575), 26.0),
    'tipsL':  ((0.06, 1.36, 1.05), (0.19, 1.272, 0.575), 22.0),
    'palmR':  ((0.30, 1.34, 0.66), (-0.19, 1.272, 0.575), 26.0),
    'backR':  ((-0.70, 1.34, 0.66), (-0.19, 1.272, 0.575), 26.0),
    'restR':  ((-0.78, 0.86, 0.42), (-0.175, 0.765, 0.01), 17.0),
    'restRb': ((-0.70, 0.84, -0.50), (-0.175, 0.765, 0.0), 17.0),
    'hairF':  ((0.0, 1.66, 0.95), (0, 1.615, 0.02), 20.0),
    'hairS':  ((1.0, 1.64, 0.0), (0, 1.60, 0.0), 21.0),
    'hairSR': ((-1.0, 1.64, 0.0), (0, 1.60, 0.0), 21.0),
    'hairB':  ((0.0, 1.66, -0.98), (0, 1.585, 0.0), 21.0),
    'hairB34': ((-0.62, 1.70, -0.74), (0, 1.585, 0.0), 21.0),
    'hairT':  ((0.05, 2.45, 0.30), (0, 1.62, 0.0), 20.0),
    'earL':   ((0.50, 1.585, 0.10), (0.085, 1.578, 0.0), 14.0),
}
# shot: (kit, pose, camera, palette)
SHOTS = {
    'front':        ('bare', 'rest', 'front', 'teal'),
    'q34':          ('bare', 'rest', 'q34', 'teal'),
    'side':         ('bare', 'rest', 'side', 'teal'),
    'back':         ('bare', 'rest', 'back', 'teal'),
    'head':         ('bare', 'rest', 'head', 'teal'),
    'headf':        ('bare', 'rest', 'headf', 'teal'),
    'heads':        ('bare', 'rest', 'heads', 'teal'),
    'headb':        ('bare', 'rest', 'headb', 'teal'),
    'hands':        ('bare', 'rest', 'hands', 'teal'),
    'handsS':       ('bare', 'rest', 'handsS', 'teal'),
    'handsP':       ('bare', 'walk', 'handsP', 'teal'),
    'handsR':       ('bare', 'rest', 'handsR', 'teal'),
    'shoes':        ('bare', 'rest', 'shoes', 'teal'),
    'shoesb':       ('bare', 'rest', 'shoesb', 'teal'),
    'torso':        ('bare', 'rest', 'torso', 'teal'),
    'torsob':       ('bare', 'rest', 'torsob', 'teal'),
    'legs':         ('bare', 'rest', 'legs', 'teal'),
    'clay':         ('bare', 'rest', 'q34', 'clay'),
    'kit_bare':     ('bare', 'rest', 'q34r', 'grey'),
    'kit_pack':     ('pack', 'rest', 'q34', 'mustard'),
    'kit_pack_b':   ('pack', 'rest', 'b34', 'mustard'),
    'kit_pack_head': ('pack', 'rest', 'head', 'mustard'),
    'kit_scarf':    ('scarf', 'rest', 'q34', 'red'),
    'kit_scarf_b':  ('scarf', 'rest', 'b34', 'red'),
    'kit_scarf_head': ('scarf', 'rest', 'head', 'red'),
    'kit_scarf_heads': ('scarf', 'rest', 'heads', 'red'),
    'kit_all':      ('all', 'rest', 'q34', 'grey'),
    'walk_side':    ('bare', 'walk', 'side', 'teal'),
    'walk_q34':     ('bare', 'walk', 'q34', 'teal'),
    'walk_back':    ('bare', 'walk2', 'b34', 'grey'),
    'extreme_side': ('bare', 'extreme', 'side', 'teal'),
    'extreme_sideR': ('bare', 'extreme', 'sideR', 'teal'),
    'extreme_q34':  ('bare', 'extreme', 'q34', 'teal'),
    'extreme_back': ('bare', 'extreme2', 'b34', 'grey'),
    'cup_walk':     ('pack', 'cup', 'q34r', 'mustard'),
    'cup_close':    ('pack', 'cup', 'cupc', 'mustard'),
    'hipR':         ('pack', 'cup', 'hipR', 'mustard'),
    'hand_palm_L':  ('bare', 'reachL', 'palmL', 'teal'),
    'hand_back_L':  ('bare', 'reachL', 'backL', 'teal'),
    'hand_tips_L':  ('bare', 'reachL', 'tipsL', 'teal'),
    'hand_palm_R':  ('bare', 'reachR', 'palmR', 'grey'),
    'hand_back_R':  ('bare', 'reachR', 'backR', 'grey'),
    'hand_rest_R':  ('bare', 'rest', 'restR', 'mustard'),
    'hand_rest_Rb': ('bare', 'rest', 'restRb', 'mustard'),
    'hand_cup_palm': ('pack', 'reachR', 'palmR', 'mustard'),
    'hand_cup_back': ('pack', 'reachR', 'backR', 'mustard'),
    'hair_front':   ('bare', 'rest', 'hairF', 'teal'),
    'hair_side':    ('bare', 'rest', 'hairS', 'teal'),
    'hair_sideR':   ('bare', 'rest', 'hairSR', 'grey'),
    'hair_back':    ('bare', 'rest', 'hairB', 'teal'),
    'hair_back34':  ('bare', 'rest', 'hairB34', 'grey'),
    'hair_top':     ('bare', 'rest', 'hairT', 'teal'),
    'beanie_front': ('beanie', 'rest', 'hairF', 'mustard'),
    'beanie_side':  ('beanie', 'rest', 'hairS', 'mustard'),
    'beanie_back':  ('beanie', 'rest', 'hairB34', 'mustard'),
    'long_front':   ('long', 'rest', 'hairF', 'red'),
    'long_side':    ('long', 'rest', 'hairS', 'red'),
    'long_back':    ('long', 'rest', 'hairB', 'red'),
    'long_back34':  ('long', 'rest', 'hairB34', 'grey'),
    'long_beanie':  ('longbeanie', 'rest', 'hairB34', 'teal'),
    'ear':          ('bare', 'rest', 'earL', 'teal'),
    'phone':        ('pack', 'phone', 'q34r', 'mustard'),
    'game':         ('scarf', 'walk', 'game', 'red'),
}
DEFAULT = ['front', 'q34', 'side', 'back', 'head', 'heads', 'headb', 'ear', 'hands', 'handsS', 'shoes', 'shoesb', 'torso',
           'torsob', 'hand_palm_L', 'hand_back_L', 'hand_tips_L', 'hand_palm_R', 'hand_back_R', 'hand_rest_R', 'hand_rest_Rb',
           'hand_cup_palm', 'hand_cup_back', 'hair_front', 'hair_side', 'hair_sideR', 'hair_back', 'hair_back34', 'hair_top',
           'beanie_front', 'beanie_side', 'beanie_back', 'long_front', 'long_side', 'long_back', 'long_back34', 'long_beanie',
           'kit_bare', 'kit_pack', 'kit_pack_b', 'kit_pack_head', 'kit_scarf', 'kit_scarf_b', 'kit_scarf_head', 'walk_side',
           'walk_q34', 'walk_back', 'extreme_side', 'extreme_q34', 'extreme_back', 'cup_walk', 'cup_close', 'game']
BACKFACE = DEFAULT + ['extreme_sideR', 'kit_all', 'phone', 'handsR', 'legs']        # shots for the --backface check


def g2b(p):
    return Vector((p[0], -p[2], p[1]))


def load():
    J, A = C.read_glb(C.OUT_GLB)
    P = A['POSITION'].astype(np.float64)
    N = A['NORMAL'].astype(np.float64)
    col = np.asarray(A['COLOR_0'], np.float64)
    I = A['indices'].reshape(-1, 3).astype(np.int64)
    limb = np.floor(col[:, 0] * 16.0 + 0.5).astype(int)        # exactly what the shader does
    zone = np.floor(col[:, 1] * 16.0 + 0.5).astype(int)
    return P, N, I, limb, zone, col[:, 2]


def setup(samples, res):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.0005))
    g = bpy.context.object
    gm = bpy.data.materials.new('rv_ground')
    gm.use_nodes = True
    gb = gm.node_tree.nodes['Principled BSDF']
    gb.inputs['Base Color'].default_value = (0.20, 0.21, 0.21, 1)
    gb.inputs['Roughness'].default_value = 0.85
    g.data.materials.append(gm)
    w = bpy.data.worlds.new('rv_world')
    sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes['Background']
    sky = nt.nodes.new('ShaderNodeTexSky')
    try:
        sky.sky_type = 'HOSEK_WILKIE'
        sky.sun_direction = SUN_DIR
        sky.turbidity = 3.0
        sky.ground_albedo = 0.3
        nt.links.new(sky.outputs[0], bg.inputs['Color'])
        bg.inputs['Strength'].default_value = 2.6
    except Exception as e:  # noqa
        bg.inputs['Color'].default_value = (0.55, 0.62, 0.72, 1)
        bg.inputs['Strength'].default_value = 1.2
    sd = bpy.data.lights.new('rv_sun', 'SUN')
    sd.energy = 3.2
    sd.angle = 3.0 * D
    so = bpy.data.objects.new('rv_sun', sd)
    sc.collection.objects.link(so)
    so.rotation_mode = 'QUATERNION'
    so.rotation_quaternion = SUN_DIR.to_track_quat('Z', 'Y')
    sc['rv_sun'] = so.name
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.03
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 2
    try:
        sc.cycles.use_denoising = True
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        sc.cycles.use_denoising = False
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 3
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'AgX'
    try:
        sc.view_settings.look = 'AgX - Medium High Contrast'
    except Exception:
        pass
    m = bpy.data.materials.new('rv_citizen')
    m.use_nodes = True
    nt = m.node_tree
    b = nt.nodes['Principled BSDF']
    a = nt.nodes.new('ShaderNodeVertexColor')
    a.layer_name = 'zcol'
    nt.links.new(a.outputs['Color'], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.78
    m.use_backface_culling = True
    ma = bpy.data.materials.new('rv_ao')
    ma.use_nodes = True
    nt = ma.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    e = nt.nodes.new('ShaderNodeEmission')
    a = nt.nodes.new('ShaderNodeVertexColor')
    a.layer_name = 'zcol'
    nt.links.new(a.outputs['Color'], e.inputs['Color'])
    nt.links.new(e.outputs[0], out.inputs['Surface'])
    # backface check: anything the game's back-face culling would show as a hole glows magenta
    mb = bpy.data.materials.new('rv_backface')
    mb.use_nodes = True
    nt = mb.node_tree
    b = nt.nodes['Principled BSDF']
    out = [n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'][0]
    a = nt.nodes.new('ShaderNodeVertexColor')
    a.layer_name = 'zcol'
    nt.links.new(a.outputs['Color'], b.inputs['Base Color'])
    g = nt.nodes.new('ShaderNodeNewGeometry')
    e = nt.nodes.new('ShaderNodeEmission')
    e.inputs['Color'].default_value = (1, 0, 1, 1)
    e.inputs['Strength'].default_value = 3.0
    lp = nt.nodes.new('ShaderNodeLightPath')                 # only what the camera sees directly counts
    mul = nt.nodes.new('ShaderNodeMath')
    mul.operation = 'MULTIPLY'
    nt.links.new(g.outputs['Backfacing'], mul.inputs[0])
    nt.links.new(lp.outputs['Is Camera Ray'], mul.inputs[1])
    mix = nt.nodes.new('ShaderNodeMixShader')
    nt.links.new(mul.outputs[0], mix.inputs[0])
    nt.links.new(b.outputs[0], mix.inputs[1])
    nt.links.new(e.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs['Surface'])
    return sc, m, ma, mb


def make(sc, data, kit, pose_name, pal, mat, mode='beauty'):
    P, N, I, limb, zone, ao = data
    old = bpy.data.objects.get('citizen')
    if old is not None:
        me = old.data
        bpy.data.objects.remove(old)
        bpy.data.meshes.remove(me)
    Pp, Np = pose(P, N, limb, POSES[pose_name])
    hide = [z for z in C.KIT_ZONES if z not in KITS[kit]]
    tz, tl = zone[I[:, 0]], limb[I[:, 0]]
    keep = ~np.isin(tz, hide)
    if 8 in hide:
        keep &= ~((tz == 11) & (tl == 4))                    # the lid goes with the cup
    T = I[keep]
    Vb = np.stack([Pp[:, 0], -Pp[:, 2], Pp[:, 1]], -1)
    Nb = np.stack([Np[:, 0], -Np[:, 2], Np[:, 1]], -1)
    me = bpy.data.meshes.new('citizen')
    me.from_pydata(Vb.tolist(), [], T.tolist())
    me.polygons.foreach_set('use_smooth', np.ones(len(T), dtype=bool))
    me.update()
    me.normals_split_custom_set_from_vertices(Nb.tolist())
    attr = me.color_attributes.new(name='zcol', type='FLOAT_COLOR', domain='POINT')
    p = palette(pal)
    col = np.ones((len(P), 4), dtype=np.float32)
    if mode == 'ao':
        col[:, 0] = col[:, 1] = col[:, 2] = ao
    elif mode == 'limb':
        lc = np.array([(0.7, 0.7, 0.7), (0.9, 0.2, 0.2), (0.9, 0.6, 0.1), (0.2, 0.3, 0.9), (0.1, 0.7, 0.9), (0.2, 0.8, 0.2),
                       (0.8, 0.9, 0.1), (0.7, 0.2, 0.8), (0.9, 0.4, 0.7)])
        col[:, :3] = lc[limb]
    else:
        for z in range(12):
            col[zone == z, :3] = p[z]
    attr.data.foreach_set('color', col.reshape(-1))
    me.materials.append(mat)
    ob = bpy.data.objects.new('citizen', me)
    sc.collection.objects.link(ob)
    return ob


def camera(sc, loc, target, fov_v):
    if sc.camera:
        cd = sc.camera.data
        bpy.data.objects.remove(sc.camera)
        bpy.data.cameras.remove(cd)
    cd = bpy.data.cameras.new('rv_cam')
    co = bpy.data.objects.new('rv_cam', cd)
    sc.collection.objects.link(co)
    co.location = g2b(loc)
    d = g2b(target) - g2b(loc)
    co.rotation_mode = 'QUATERNION'
    co.rotation_quaternion = d.to_track_quat('-Z', 'Y')
    cd.clip_start = 0.05
    cd.clip_end = 200
    cd.sensor_fit = 'VERTICAL'
    cd.sensor_height = 24.0
    cd.lens = 12.0 / math.tan(math.radians(fov_v) / 2)
    sc.camera = co
    return co


def main():
    args = sys.argv[1:]
    samples = 48
    res = (720, 900)
    mode = 'beauty'
    if '--list' in args:
        print('\n'.join(SHOTS))
        return
    for flag in ('--ao', '--limb', '--backface'):
        if flag in args:
            mode = flag[2:]
            args.remove(flag)
    if '--samples' in args:
        i = args.index('--samples')
        samples = int(args[i + 1])
        del args[i:i + 2]
    if '--res' in args:
        i = args.index('--res')
        res = tuple(int(x) for x in args[i + 1].split('x'))
        del args[i:i + 2]
    tag = args[0]
    shots = args[1:] or (BACKFACE if mode == 'backface' else DEFAULT)
    os.makedirs(OUT, exist_ok=True)
    data = load()
    sc, mat, mat_ao, mat_bf = setup(samples, res)
    for s in shots:
        kit, pose_name, cam, pal = SHOTS[s]
        make(sc, data, kit, pose_name, pal, {'beauty': mat, 'backface': mat_bf}.get(mode, mat_ao), mode)
        camera(sc, *CAMS[cam])
        # keep the sun on the camera's side of the figure (front-left, or back-right for rear views)
        cp = CAMS[cam][0]
        sd = Vector((SUN_DIR.x if cp[0] > -0.2 else -SUN_DIR.x, SUN_DIR.y if cp[2] > -0.2 else -SUN_DIR.y, SUN_DIR.z))
        bpy.data.objects[sc['rv_sun']].rotation_quaternion = sd.to_track_quat('Z', 'Y')
        path = os.path.join(OUT, f'{tag}_{s}.png')
        sc.render.filepath = path
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print(f'[render] {path}  {time.time() - t0:.1f}s', flush=True)


if __name__ == '__main__':
    main()
