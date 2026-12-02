#!/usr/bin/env python
"""Review renders of assets/dragon.glb (the file the game loads), Cycles CPU.

  python dragon_review.py <tag> [views...] [--clay] [--ao] [--backface] [--noao]
                          [--samples N] [--res WxH]

Views: front f34 side back b34 face walk sit (the default set), plus game top under walkb sitb wild
wildb rest glide glideb lids closed snout feet backd.  Poses are made exactly the way the game will make them: by setting the rotation
of the imported part objects about their own origins - nothing is re-modelled.
Modes:  beauty (base colour x baked AO), --noao (base colour only), --clay (glossy grey, shows
lumps and facets), --ao (vertex colours only), --backface (back faces glow magenta).
Renders go to the scratchpad review folder as <tag>_<view>.png.
"""
import math
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import bpy
from mathutils import Euler, Matrix, Vector

import dragon as G

OUT = '/tmp/claude-0/-home-user/ee3799fd-45ce-5e44-8293-1b31c8a69519/scratchpad/dragon_review'
PARTS = ['body', 'head', 'arm_L', 'arm_R', 'leg_L', 'leg_R', 'tail', 'wing_L', 'wing_R', 'lid_L', 'lid_R']
def lid_open_deg():
    J, _ = G.read_glb(G.OUT_GLB)
    for n in J['nodes']:
        if n['name'] == 'lid_L':
            return float(n['extras']['open_rotation_x_deg'])


LID_OPEN = lid_open_deg()    # deg about X (negative = up): lids fully hidden under the skin

# pose: part -> Euler XYZ in degrees, Blender axes (X = game X, Blender Z = game Y, Blender -Y = game Z).
# 'root' moves everything (the game would move its group).
POSES = {
    'bind': {},
    'walk': {'leg_L': (-40, 0, 0), 'leg_R': (40, 0, 0), 'arm_L': (40, 0, 0), 'arm_R': (-40, 0, 0),
             'tail': (0, 0, 32), 'head': (8, 0, 38), 'wing_L': (0, 0, -25), 'wing_R': (0, 0, 25)},
    'sit': {'leg_L': (-85, 0, 0), 'leg_R': (-85, 0, 0), 'arm_L': (-25, 0, 0), 'arm_R': (-25, 0, 0),
            'tail': (0, 0, -40), 'head': (-10, 0, -20), 'root': (0.0, 0.0, -0.118)},
    # the two below use the game's own numbers (src/hero.js): ('game', rx, ry, rz) = three.js Euler XYZ in radians
    'rest': {'wing_L': ('game', 0, -0.15, 0.25), 'wing_R': ('game', 0, 0.15, -0.25)},
    'glide': {'head': ('game', -0.6, 0, 0), 'leg_L': ('game', 0.9, 0, 0), 'leg_R': ('game', 0.9, 0, 0),
              'arm_L': ('game', 0, 0, 0.55), 'arm_R': ('game', 0, 0, -0.55), 'tail': ('game', 0.5, 0, 0),
              'wing_L': ('game', 0, -0.525, 1.0), 'wing_R': ('game', 0, 0.525, -1.0)},
    'wild': {'leg_L': (60, 0, 0), 'leg_R': (-60, 0, 0), 'arm_L': (-60, 0, 0), 'arm_R': (60, 0, 20),
             'tail': (25, 0, 60), 'head': (20, 15, -60), 'wing_L': (0, 40, -40), 'wing_R': (0, -40, 40)},
}

# view: (camera azimuth deg [0 = in front, 180 = behind, + toward the character's left], elevation deg,
#        distance, target (x, y, z), vertical fov, pose, lid rotation deg)
VIEWS = {
    'front': (0, 4, 4.6, (0, 0, 0.58), 17.5, 'bind', LID_OPEN),
    'f34':   (35, 10, 4.6, (0, 0, 0.58), 17.5, 'bind', LID_OPEN),
    'side':  (90, 4, 4.6, (0, 0.05, 0.58), 17.5, 'bind', LID_OPEN),
    'back':  (180, 4, 4.6, (0, 0.05, 0.58), 17.5, 'bind', LID_OPEN),
    'b34':   (152, 32, 4.6, (0, 0.05, 0.52), 17.5, 'bind', LID_OPEN),
    'game':  (180, 22, 4.2, (0, -0.3, 0.80), 30.0, 'walk', LID_OPEN),
    'face':  (12, 2, 2.6, (0, 0, 0.86), 15.0, 'bind', LID_OPEN),
    'top':   (180, 68, 4.6, (0, 0.08, 0.55), 17.5, 'bind', LID_OPEN),
    'under': (25, -28, 4.6, (0, 0, 0.5), 17.5, 'bind', LID_OPEN),
    'walk':  (48, 12, 4.8, (0, 0, 0.58), 17.5, 'walk', LID_OPEN),
    'walkb': (215, 22, 4.8, (0, 0, 0.58), 17.5, 'walk', LID_OPEN),
    'sit':   (38, 14, 4.6, (0, -0.08, 0.48), 17.5, 'sit', LID_OPEN),
    'sitb':  (150, 24, 4.6, (0, 0, 0.48), 17.5, 'sit', LID_OPEN),
    'wild':  (40, 12, 4.9, (0, 0, 0.58), 17.5, 'wild', LID_OPEN),
    'wildb': (200, 25, 4.9, (0, 0, 0.58), 17.5, 'wild', LID_OPEN),
    'rest':  (150, 26, 4.6, (0, 0.05, 0.55), 17.5, 'rest', LID_OPEN),
    'glide': (40, 14, 4.9, (0, 0.05, 0.60), 17.5, 'glide', LID_OPEN),
    'glideb': (155, 26, 4.9, (0, 0.05, 0.60), 17.5, 'glide', LID_OPEN),
    'lids':  (12, 2, 2.6, (0, 0, 0.86), 15.0, 'bind', -62.0),
    'closed': (12, 2, 2.6, (0, 0, 0.86), 15.0, 'bind', 0.0),
    'snout': (28, 0, 1.6, (0, -0.22, 0.80), 13.0, 'bind', LID_OPEN),
    'feet':  (30, 18, 2.2, (0, -0.05, 0.12), 15.0, 'bind', LID_OPEN),
    'backd': (160, 20, 2.4, (0, 0.2, 0.48), 16.0, 'bind', LID_OPEN),
}
DEFAULT = ['front', 'f34', 'side', 'back', 'b34', 'face', 'walk', 'sit']


def review_material(m, mode):
    name = m.name
    col, metal, rough = G.MAT_DEFS.get(name, ((0.8, 0.0, 0.8), 0.0, 0.5))
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    b = nt.nodes.new('ShaderNodeBsdfPrincipled')
    b.inputs['Base Color'].default_value = (*col, 1)
    b.inputs['Metallic'].default_value = metal
    b.inputs['Roughness'].default_value = rough
    surf = b.outputs[0]
    vc = nt.nodes.new('ShaderNodeVertexColor')
    vc.layer_name = 'Color'
    if mode == 'beauty':
        mix = nt.nodes.new('ShaderNodeMix')
        mix.data_type = 'RGBA'
        mix.blend_type = 'MULTIPLY'
        mix.inputs[0].default_value = 1.0
        mix.inputs[6].default_value = (*col, 1)
        nt.links.new(vc.outputs['Color'], mix.inputs[7])
        nt.links.new(mix.outputs[2], b.inputs['Base Color'])
    elif mode == 'clay':
        b.inputs['Base Color'].default_value = (0.62, 0.62, 0.64, 1)
        b.inputs['Roughness'].default_value = 0.22
    elif mode == 'ao':
        nt.nodes.remove(b)
        e = nt.nodes.new('ShaderNodeEmission')
        mr = nt.nodes.new('ShaderNodeMapRange')          # stretch the baked range 0.4..1 to 0..1 for inspection
        mr.inputs['From Min'].default_value = 0.4
        mr.inputs['From Max'].default_value = 1.0
        sep = nt.nodes.new('ShaderNodeSeparateColor')
        nt.links.new(vc.outputs['Color'], sep.inputs[0])
        nt.links.new(sep.outputs[0], mr.inputs['Value'])
        gam = nt.nodes.new('ShaderNodeMath')
        gam.operation = 'POWER'
        gam.inputs[1].default_value = 2.2
        nt.links.new(mr.outputs[0], gam.inputs[0])
        nt.links.new(gam.outputs[0], e.inputs['Color'])
        surf = e.outputs[0]
    if mode == 'backface' or mode == 'beauty' or mode == 'noao' or mode == 'clay':
        # three.js draws front faces only: make back faces transparent (or magenta in --backface)
        g = nt.nodes.new('ShaderNodeNewGeometry')
        mixs = nt.nodes.new('ShaderNodeMixShader')
        if mode == 'backface':
            alt = nt.nodes.new('ShaderNodeEmission')
            alt.inputs['Color'].default_value = (1, 0, 1, 1)
            alt.inputs['Strength'].default_value = 2.0
        else:
            alt = nt.nodes.new('ShaderNodeBsdfTransparent')
        nt.links.new(g.outputs['Backfacing'], mixs.inputs[0])
        nt.links.new(surf, mixs.inputs[1])
        nt.links.new(alt.outputs[0], mixs.inputs[2])
        surf = mixs.outputs[0]
    nt.links.new(surf, out.inputs['Surface'])


def setup(mode, samples, res):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=G.OUT_GLB)
    sc = bpy.context.scene
    objs = {o.name: o for o in sc.objects if o.type == 'MESH'}
    assert sorted(objs) == sorted(PARTS), sorted(objs)
    for o in objs.values():
        assert o.parent is None
        o.rotation_mode = 'XYZ'
    for m in bpy.data.materials:
        review_material(m, mode)
    # ground
    bpy.ops.mesh.primitive_plane_add(size=60, location=(0, 0, -0.0005))
    g = bpy.context.object
    gm = bpy.data.materials.new('rv_ground')
    gm.use_nodes = True
    gb = gm.node_tree.nodes['Principled BSDF']
    gb.inputs['Base Color'].default_value = (0.30, 0.36, 0.30, 1) if mode != 'ao' else (0.02, 0.02, 0.02, 1)
    gb.inputs['Roughness'].default_value = 0.9
    g.data.materials.append(gm)
    w = bpy.data.worlds.new('rv_world')
    sc.world = w
    w.use_nodes = True
    bg = w.node_tree.nodes['Background']
    if mode == 'ao':
        bg.inputs['Color'].default_value = (0.02, 0.02, 0.02, 1)
        bg.inputs['Strength'].default_value = 1.0
    else:
        bg.inputs['Color'].default_value = (0.72, 0.80, 0.92, 1)
        bg.inputs['Strength'].default_value = 0.95
        sd = bpy.data.lights.new('rv_sun', 'SUN')
        sd.energy = 3.3
        sd.angle = math.radians(4.0)
        sd.color = (1.0, 0.96, 0.9)
        so = bpy.data.objects.new('rv_sun', sd)
        sc.collection.objects.link(so)
        so.rotation_mode = 'QUATERNION'
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = samples
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.adaptive_threshold = 0.02
    sc.cycles.max_bounces = 6
    sc.cycles.diffuse_bounces = 2
    sc.cycles.glossy_bounces = 3
    sc.cycles.transparent_max_bounces = 12
    try:
        sc.cycles.use_denoising = True
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        sc.cycles.use_denoising = False
    sc.render.threads_mode = 'FIXED'
    sc.render.threads = 4
    sc.render.resolution_x, sc.render.resolution_y = res
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'Standard'
    try:
        sc.view_settings.look = 'None'
    except Exception:
        pass
    return sc, objs


def apply_pose(objs, bind, pose, lid_deg):
    P = POSES[pose]
    root = Vector(P.get('root', (0, 0, 0)))
    for name, o in objs.items():
        o.location = bind[name] + root
        r = P.get(name, (0, 0, 0))
        if r[0] == 'game':
            # three.js: R = Rx * Ry * Rz about game axes; game Y is Blender Z, game Z is Blender -Y
            m = Matrix.Rotation(r[1], 3, 'X') @ Matrix.Rotation(r[2], 3, 'Z') @ Matrix.Rotation(-r[3], 3, 'Y')
            o.rotation_euler = m.to_euler('XYZ')
        else:
            o.rotation_euler = Euler([math.radians(a) for a in r], 'XYZ')
    head = objs['head']
    hm = head.rotation_euler.to_matrix()
    for s in ('lid_L', 'lid_R'):
        # the lids ride on the head: same rotation about the neck, then their own blink rotation about X
        o = objs[s]
        o.location = head.location + hm @ (bind[s] - bind['head'])
        o.rotation_euler = (hm @ Euler((math.radians(lid_deg), 0, 0), 'XYZ').to_matrix()).to_euler('XYZ')


def camera(sc, az, el, dist, target, fov):
    a, e = math.radians(az), math.radians(el)
    t = Vector(target)
    loc = t + dist * Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e)))
    cd = bpy.data.cameras.new('rv_cam')
    co = bpy.data.objects.new('rv_cam', cd)
    sc.collection.objects.link(co)
    co.location = loc
    co.rotation_mode = 'QUATERNION'
    co.rotation_quaternion = (t - loc).to_track_quat('-Z', 'Y')
    cd.clip_start = 0.05
    cd.clip_end = 200
    cd.sensor_fit = 'VERTICAL'
    cd.sensor_height = 24.0
    cd.lens = 12.0 / math.tan(math.radians(fov) / 2)
    sc.camera = co
    sun = bpy.data.objects.get('rv_sun')
    if sun is not None:
        sa, se = math.radians(az - 42.0), math.radians(46.0)
        d = Vector((math.sin(sa) * math.cos(se), -math.cos(sa) * math.cos(se), math.sin(se)))
        sun.rotation_quaternion = d.to_track_quat('Z', 'Y')
    return co


def main():
    args = sys.argv[1:]
    mode = 'beauty'
    samples = 56
    res = (900, 900)
    for flag in ('ao', 'backface', 'clay', 'noao'):
        if '--' + flag in args:
            mode = flag
            args.remove('--' + flag)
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
    sc, objs = setup(mode, samples, res)
    bind = {n: o.location.copy() for n, o in objs.items()}
    for v in views:
        az, el, dist, tgt, fov, pose, lid = VIEWS[v]
        apply_pose(objs, bind, pose, lid)
        bpy.data.objects['Plane'].hide_render = el < 0
        if sc.camera:
            bpy.data.objects.remove(sc.camera)
        camera(sc, az, el, dist, tgt, fov)
        path = os.path.join(OUT, f'{tag}_{v}.png')
        sc.render.filepath = path
        t0 = time.time()
        bpy.ops.render.render(write_still=True)
        print(f'[render] {path}  {time.time() - t0:.1f}s', flush=True)


if __name__ == '__main__':
    main()
