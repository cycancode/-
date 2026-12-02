"""Review renders of the exported house GLBs (exported-equivalent state: the re-imported files).

    python house_review.py [a b c] [--views front,f34l,...] [--tint] [--only-tint] [--skirt] [--tag X]

Cycles CPU, 960x540, sun + sky, ground plane, back faces rendered transparent (as three.js FrontSide).
Output dir: $HOUSE_REVIEW (default: session scratchpad house_review/).
"""
import bpy, sys, os, math
from mathutils import Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.join(os.path.dirname(HERE), 'assets')
OUT = os.environ.get('HOUSE_REVIEW', '/tmp/claude-0/-home-user/ee3799fd-45ce-5e44-8293-1b31c8a69519/scratchpad/house_review')

VIEWS = {
    'front': ((0.0, -25.0, 1.7), (0, 0, 3.7), 50),
    'f34l': ((-15.0, -19.0, 1.7), (0, -0.5, 3.6), 50),
    'f34r': ((15.0, -19.0, 1.7), (0, -0.5, 3.6), 50),
    'rear': ((13.0, 20.0, 2.4), (0, 0.5, 3.6), 50),
    'aerial': ((-15.0, -16.0, 23.0), (0, -0.3, 2.6), 50),
    'porch': ((2.4, -11.5, 1.75), (0.0, -3.0, 2.0), 58),
    'detail1': ((-9.5, -7.0, 2.2), (-4.2, 0.5, 2.0), 50),      # side wall / foundation close-up
    'detail2': ((6.0, -11.0, 11.0), (0.5, -2.0, 6.0), 50),      # roof close-up
}
PORCH = {'a': ((0.75, -11.5, 1.75), (0.15, -3.0, 2.05), 58),
         'b': ((0.4, -12.2, 1.75), (-2.1, -3.0, 2.1), 58),
         'c': ((1.9, -12.5, 1.75), (-0.5, -3.6, 2.1), 58)}
SUN_DIR = (-0.45, -0.72, 0.62)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 40
    sc.cycles.use_adaptive_sampling = True
    sc.cycles.max_bounces = 4
    sc.cycles.diffuse_bounces = 2
    sc.cycles.glossy_bounces = 2
    sc.cycles.transparent_max_bounces = 8
    try:
        sc.cycles.use_denoising = True
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception as e:
        print('denoiser:', e)
    sc.render.threads_mode = 'FIXED'; sc.render.threads = 4
    sc.render.resolution_x = 960; sc.render.resolution_y = 540
    sc.render.resolution_percentage = 100
    sc.render.image_settings.file_format = 'PNG'
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.view_settings.exposure = 0.0
    # world: simple vertical gradient sky (soft ambient fill)
    w = bpy.data.worlds.new('World'); sc.world = w
    w.use_nodes = True
    nt = w.node_tree
    bg = nt.nodes['Background']
    tc = nt.nodes.new('ShaderNodeTexCoord'); sp = nt.nodes.new('ShaderNodeSeparateXYZ')
    nt.links.new(tc.outputs['Generated'], sp.inputs[0])
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    ramp.color_ramp.elements[0].position = 0.0; ramp.color_ramp.elements[0].color = (0.62, 0.72, 0.82, 1)
    ramp.color_ramp.elements[1].position = 0.6; ramp.color_ramp.elements[1].color = (0.22, 0.42, 0.78, 1)
    nt.links.new(sp.outputs[2], ramp.inputs[0])
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 1.0
    # sun
    sd = bpy.data.lights.new('Sun', 'SUN'); sd.energy = 3.2; sd.angle = math.radians(1.5)
    sd.color = (1.0, 0.96, 0.9)
    so = bpy.data.objects.new('Sun', sd); sc.collection.objects.link(so)
    d = Vector(SUN_DIR).normalized()
    so.rotation_euler = d.to_track_quat('Z', 'Y').to_euler()
    return sc


def ground(z=0.0):
    me = bpy.data.meshes.new('ground')
    s = 150
    me.from_pydata([(-s, -s, z), (s, -s, z), (s, s, z), (-s, s, z)], [], [(0, 1, 2, 3)])
    ob = bpy.data.objects.new('ground', me); bpy.context.scene.collection.objects.link(ob)
    m = bpy.data.materials.new('ground'); m.use_nodes = True
    nt = m.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    n = nt.nodes.new('ShaderNodeTexNoise'); n.inputs['Scale'].default_value = 1.5; n.inputs['Detail'].default_value = 6
    r = nt.nodes.new('ShaderNodeValToRGB')
    r.color_ramp.elements[0].color = (0.06, 0.10, 0.035, 1); r.color_ramp.elements[1].color = (0.13, 0.19, 0.07, 1)
    nt.links.new(n.outputs[0], r.inputs[0]); nt.links.new(r.outputs[0], b.inputs['Base Color'])
    b.inputs['Roughness'].default_value = 0.95
    ob.data.materials.append(m)
    return ob


def cull_backfaces(mat):
    nt = mat.node_tree
    out = next(n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL')
    if not out.inputs[0].links:
        return
    src = out.inputs[0].links[0].from_socket
    mix = nt.nodes.new('ShaderNodeMixShader')
    tr = nt.nodes.new('ShaderNodeBsdfTransparent')
    geo = nt.nodes.new('ShaderNodeNewGeometry')
    nt.links.new(geo.outputs['Backfacing'], mix.inputs[0])
    nt.links.new(src, mix.inputs[1]); nt.links.new(tr.outputs[0], mix.inputs[2])
    nt.links.new(mix.outputs[0], out.inputs[0])


def tint_material(mat, color):
    nt = mat.node_tree
    b = next(n for n in nt.nodes if n.type == 'BSDF_PRINCIPLED')
    l = b.inputs['Base Color'].links[0]
    src = l.from_socket
    mx = nt.nodes.new('ShaderNodeMix'); mx.data_type = 'RGBA'; mx.blend_type = 'MULTIPLY'
    mx.inputs[0].default_value = 1.0
    nt.links.new(src, mx.inputs[6]); mx.inputs[7].default_value = (*color, 1)
    nt.links.new(mx.outputs[2], b.inputs['Base Color'])


def import_house(key, loc=(0, 0, 0), tint=None):
    before = set(bpy.data.objects)
    mb = set(bpy.data.materials)
    bpy.ops.import_scene.gltf(filepath=os.path.join(ASSETS, 'house_%s.glb' % key))
    new = [o for o in bpy.data.objects if o not in before]
    for o in new:
        if o.parent is None:
            o.location = Vector(loc)
    for m in bpy.data.materials:
        if m in mb:
            continue
        if tint is not None and m.name.startswith('house_siding'):
            tint_material(m, tint)
        if m.name.startswith('house_glass'):
            b = next(n for n in m.node_tree.nodes if n.type == 'BSDF_PRINCIPLED')
            b.inputs['Roughness'].default_value = 0.05
            b.inputs['Base Color'].default_value = (0.02, 0.025, 0.03, 1)
            try:
                b.inputs['Specular IOR Level'].default_value = 1.0
            except Exception:
                pass
        cull_backfaces(m)
    return new


def camera(loc, target, lens):
    sc = bpy.context.scene
    cd = bpy.data.cameras.new('cam'); cd.lens = lens; cd.sensor_width = 36
    co = bpy.data.objects.new('cam', cd); sc.collection.objects.link(co)
    co.location = Vector(loc)
    d = Vector(target) - Vector(loc)
    co.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()
    sc.camera = co
    return co


def render(path):
    bpy.context.scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    print('rendered', path)


def main():
    argv = sys.argv[1:]
    keys = [a for a in argv if a in ('a', 'b', 'c')] or ['a', 'b', 'c']
    views = [v for v in VIEWS.keys() if not v.startswith('detail')]
    out = OUT
    do_tint = '--tint' in argv
    only_tint = '--only-tint' in argv
    skirt = '--skirt' in argv
    tag = ''
    for i, a in enumerate(argv):
        if a == '--views':
            views = argv[i + 1].split(',')
        if a == '--out':
            out = argv[i + 1]
        if a == '--tag':
            tag = argv[i + 1]
    os.makedirs(out, exist_ok=True)
    if not only_tint:
        for k in keys:
            reset(); ground(-2.5 if skirt else 0.0)
            import_house(k)
            for v in views:
                loc, tgt, lens = PORCH[k] if v == 'porch' else VIEWS[v]
                if skirt:
                    loc = (loc[0], loc[1], loc[2] - 1.5)
                    tgt = (tgt[0], tgt[1], tgt[2] - 1.5)
                camera(loc, tgt, lens)
                render(os.path.join(out, 'house_%s_%s%s.png' % (k, v, tag)))
    if do_tint or only_tint:
        sc = reset(); ground()
        tints = {'a': (0.20, 0.30, 0.22), 'b': (0.62, 0.50, 0.25), 'c': (0.22, 0.33, 0.50)}
        for i, k in enumerate(('a', 'b', 'c')):
            if os.path.exists(os.path.join(ASSETS, 'house_%s.glb' % k)):
                import_house(k, ((i - 1) * 12.5, 0, 0), tints[k])
        camera((-7.0, -42.0, 7.0), (0, 0, 3.6), 35)
        sc.render.resolution_x = 1280; sc.render.resolution_y = 540
        render(os.path.join(out, 'houses_tinted%s.png' % tag))


if __name__ == '__main__':
    main()
