"""Review renders of assets/base_kit.glb (the re-imported file, as the game gets it).

    python base_review.py [--views solo,row,street,doors] [--tag X]

Cycles CPU, 900x560, 48 samples.  Modules stand against a plain tower box (wall plane at glTF Z = 0),
back faces are transparent (three.js FrontSide) and base_tint is multiplied by a stone colour.
Output: $BASE_REVIEW (default: session scratchpad base_review/).
"""
import bpy, sys, os, math
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(os.path.dirname(HERE), 'assets')
OUT = os.environ.get('BASE_REVIEW', '/tmp/claude-0/-home-user/ee3799fd-45ce-5e44-8293-1b31c8a69519/scratchpad/base_review')
NAMES = ['base_lobby', 'base_retail', 'base_glass', 'base_stone', 'base_garage', 'base_corner']
TINT = (0.80, 0.75, 0.68)
SUN_DIR = (-0.50, -0.70, 0.60)
ROW = [('base_stone', -12.0), ('base_retail', -6.0), ('base_lobby', 0.0), ('base_glass', 6.0), ('base_garage', 12.0)]


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'; sc.cycles.device = 'CPU'
    sc.cycles.samples = 48; sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 4; sc.cycles.diffuse_bounces = 2; sc.cycles.glossy_bounces = 2; sc.cycles.transparent_max_bounces = 8
    try:
        sc.cycles.use_denoising = True; sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception as e:
        print('denoiser:', e)
    sc.render.threads_mode = 'FIXED'; sc.render.threads = 4
    sc.render.resolution_x = 900; sc.render.resolution_y = 560; sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'Standard'; sc.view_settings.look = 'None'
    w = bpy.data.worlds.new('World'); sc.world = w; w.use_nodes = True
    nt = w.node_tree; bg = nt.nodes['Background']
    tc = nt.nodes.new('ShaderNodeTexCoord'); sp = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sp.inputs[0])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0; ramp.color_ramp.elements[0].color = (0.62, 0.72, 0.82, 1)
    ramp.color_ramp.elements[1].position = 0.6; ramp.color_ramp.elements[1].color = (0.22, 0.42, 0.78, 1)
    nt.links.new(sp.outputs[2], ramp.inputs[0]); nt.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 1.0
    sd = bpy.data.lights.new('Sun', 'SUN'); sd.energy = 3.2; sd.angle = math.radians(1.5); sd.color = (1.0, 0.96, 0.9)
    so = bpy.data.objects.new('Sun', sd); sc.collection.objects.link(so)
    so.rotation_euler = Vector(SUN_DIR).normalized().to_track_quat('Z', 'Y').to_euler()
    return sc


def flat(name, color, rough=0.8):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    return m


def backdrop(x0, x1):
    """Pavement and a plain tower box whose street wall is the plane y = 0 (glTF Z = 0)."""
    sc = bpy.context.scene
    me = bpy.data.meshes.new('ground'); s = 200
    me.from_pydata([(-s, -s, 0), (s, -s, 0), (s, s, 0), (-s, s, 0)], [], [(0, 1, 2, 3)])
    ob = bpy.data.objects.new('ground', me); sc.collection.objects.link(ob); ob.data.materials.append(flat('pave', (0.20, 0.20, 0.20), 0.9))
    me = bpy.data.meshes.new('tower'); h = 40.0; y1 = 20.0
    v = [(x0, 0, 0), (x1, 0, 0), (x1, y1, 0), (x0, y1, 0), (x0, 0, h), (x1, 0, h), (x1, y1, h), (x0, y1, h)]
    me.from_pydata(v, [], [(0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7), (4, 5, 6, 7)])
    ob = bpy.data.objects.new('tower', me); sc.collection.objects.link(ob); ob.data.materials.append(flat('tower', (0.16, 0.20, 0.25), 0.25))


def cull_backfaces(mat):
    nt = mat.node_tree
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    if not out.inputs[0].links:
        return
    src = out.inputs[0].links[0].from_socket
    mix = nt.nodes.new('ShaderNodeMixShader'); tr = nt.nodes.new('ShaderNodeBsdfTransparent'); geo = nt.nodes.new('ShaderNodeNewGeometry')
    nt.links.new(geo.outputs['Backfacing'], mix.inputs[0]); nt.links.new(src, mix.inputs[1]); nt.links.new(tr.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])


def load_kit():
    bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, 'base_kit.glb'))
    for m in bpy.data.materials:
        if m.name.startswith('base_tint'):
            nt = m.node_tree
            b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
            src = b.inputs['Base Color'].links[0].from_socket
            mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'; mx.inputs[0].default_value = 1.0
            nt.links.new(src, mx.inputs[6]); mx.inputs[7].default_value = (*TINT, 1)
            nt.links.new(mx.outputs[2], b.inputs['Base Color'])
        if m.name.startswith('base_glass'):
            b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            b.inputs['Roughness'].default_value = 0.05; b.inputs['Base Color'].default_value = (0.02, 0.025, 0.03, 1)
        if m.name.startswith('base_'):
            cull_backfaces(m)
    obs = {}
    for o in bpy.data.objects:
        if o.type == 'MESH' and o.name.split('.')[0] in NAMES:
            obs[o.name.split('.')[0]] = o
    return obs


def place(obs, layout):
    """layout: {name: (x, y)} in Blender coords (the node's own translation is kept). Others are hidden."""
    for n, o in obs.items():
        if n in layout:
            o.hide_render = False
            if 'home' not in o:
                o['home'] = list(o.location)
            o.location = Vector(o['home']) + Vector((layout[n][0], layout[n][1], 0.0))
        else:
            o.hide_render = True


def camera(loc, target, lens):
    sc = bpy.context.scene
    cd = bpy.data.cameras.new('cam'); cd.lens = lens; cd.sensor_width = 36
    co = bpy.data.objects.new('cam', cd); sc.collection.objects.link(co)
    co.location = Vector(loc)
    co.rotation_euler = (Vector(target) - Vector(loc)).to_track_quat('-Z', 'Y').to_euler()
    sc.camera = co


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('rendered', path)


def main():
    argv = sys.argv[1:]
    views = ['solo', 'row', 'street', 'doors']
    tag = ''
    for i, a in enumerate(argv):
        if a == '--views':
            views = argv[i + 1].split(',')
        if a == '--tag':
            tag = argv[i + 1]
    os.makedirs(OUT, exist_ok=True)
    if 'solo' in views:
        reset(); backdrop(-9.0, 9.0); obs = load_kit()
        for n in NAMES:
            place(obs, {n: (0.0, 0.0) if n != 'base_corner' else (0.0, -0.05)})
            if n == 'base_corner':
                camera((3.4, -4.4, 1.7), (0.0, 0.0, 2.5), 22)
            else:
                camera((5.4, -5.9, 1.7), (0.0, 0.0, 2.55), 22)          # eye height, 8 m, 3/4
            render(os.path.join(OUT, '%s%s.png' % (n, tag)))
    if any(v in views for v in ('row', 'street', 'doors')):
        reset(); backdrop(-15.0, 15.0); obs = load_kit()
        lay = {n: (x, 0.0) for n, x in ROW}
        lay['base_corner'] = (-15.05, -0.05)                              # centre 5 cm outside the tower corner on both axes
        place(obs, lay)
        if 'row' in views:
            camera((-21.5, -8.5, 1.7), (-3.0, 0.0, 2.5), 20)
            render(os.path.join(OUT, 'base_row_eye%s.png' % tag))
            camera((7.5, -7.5, 1.7), (-3.5, 0.0, 2.5), 20)
            render(os.path.join(OUT, 'base_row_eye2%s.png' % tag))
        if 'street' in views:
            bpy.context.scene.render.resolution_x = 1200
            camera((0.0, -20.0, 1.7), (0.0, 0.0, 3.0), 19)
            render(os.path.join(OUT, 'base_row_street%s.png' % tag))
            bpy.context.scene.render.resolution_x = 900
        if 'doors' in views:
            camera((1.9, -4.3, 1.6), (0.1, 0.1, 1.35), 30)
            render(os.path.join(OUT, 'base_lobby_doors%s.png' % tag))


if __name__ == '__main__':
    main()
