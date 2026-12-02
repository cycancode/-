"""Materials, studio lighting and review cameras."""
import math
import bpy
from mathutils import Vector

MATS = {
    #  name        base colour            metal rough  extras
    'paint':      dict(col=(0.10, 0.30, 0.36), metal=0.85, rough=0.26, coat=1.0),
    'glass':      dict(col=(0.02, 0.03, 0.035), metal=0.0, rough=0.03, alpha=0.28, coat=1.0),
    'lamp_glass': dict(col=(0.9, 0.92, 0.95), metal=0.0, rough=0.02, alpha=0.10, coat=1.0),
    'trim_black': dict(col=(0.012, 0.012, 0.014), metal=0.0, rough=0.38),
    'chrome':     dict(col=(0.85, 0.85, 0.86), metal=1.0, rough=0.08),
    'rubber':     dict(col=(0.028, 0.028, 0.03), metal=0.0, rough=0.62),
    'rim':        dict(col=(0.50, 0.51, 0.53), metal=1.0, rough=0.30),
    'brake_disc': dict(col=(0.42, 0.41, 0.40), metal=1.0, rough=0.42),
    'caliper':    dict(col=(0.75, 0.04, 0.03), metal=0.1, rough=0.35, coat=0.6),
    'headlight':  dict(col=(1.0, 1.0, 1.0), metal=0.0, rough=0.2, emit=(1.0, 0.97, 0.92), estr=2.2),
    'taillight':  dict(col=(0.6, 0.01, 0.01), metal=0.0, rough=0.25, emit=(1.0, 0.03, 0.02), estr=2.0),
    'indicator':  dict(col=(0.9, 0.35, 0.02), metal=0.0, rough=0.25, emit=(1.0, 0.40, 0.02), estr=1.2),
    'interior':   dict(col=(0.13, 0.10, 0.085), metal=0.0, rough=0.65),
    'plate':      dict(col=(0.85, 0.85, 0.82), metal=0.0, rough=0.45),
}


def make_materials(opaque_glass=False):
    out = {}
    for name, p in MATS.items():
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_nodes = True
        nt = m.node_tree
        b = nt.nodes.get('Principled BSDF')
        b.inputs['Base Color'].default_value = (*p['col'], 1)
        b.inputs['Metallic'].default_value = p['metal']
        b.inputs['Roughness'].default_value = p['rough']
        if 'coat' in p:
            b.inputs['Coat Weight'].default_value = p['coat']
            b.inputs['Coat Roughness'].default_value = 0.03
        if 'emit' in p:
            b.inputs['Emission Color'].default_value = (*p['emit'], 1)
            b.inputs['Emission Strength'].default_value = p['estr']
        if 'alpha' in p and not (opaque_glass and name == 'glass'):
            b.inputs['Alpha'].default_value = p['alpha']
            try:
                m.surface_render_method = 'BLENDED'
            except Exception:
                pass
        m.use_backface_culling = True
        m.diffuse_color = (*p['col'], 1.0 if (opaque_glass and name == 'glass') else p.get('alpha', 1.0))
        out[name] = m
    return out


def setup_studio(scene, samples=32, res=(960, 540)):
    scene.render.engine = 'CYCLES'
    scene.cycles.device = 'CPU'
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.cycles.max_bounces = 6
    scene.cycles.transparent_max_bounces = 8
    scene.render.threads_mode = 'FIXED'
    scene.render.threads = 4
    scene.render.resolution_x, scene.render.resolution_y = res
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = 'PNG'
    w = bpy.data.worlds.new('studio')
    scene.world = w
    w.use_nodes = True
    nt = w.node_tree
    nt.nodes.clear()
    tc = nt.nodes.new('ShaderNodeTexCoord')
    sep = nt.nodes.new('ShaderNodeSeparateXYZ')
    ramp = nt.nodes.new('ShaderNodeValToRGB')
    mp = nt.nodes.new('ShaderNodeMapRange')
    bg = nt.nodes.new('ShaderNodeBackground')
    out = nt.nodes.new('ShaderNodeOutputWorld')
    nt.links.new(tc.outputs['Generated'], sep.inputs[0])
    mp.inputs['From Min'].default_value = -1
    mp.inputs['From Max'].default_value = 1
    nt.links.new(sep.outputs['Z'], mp.inputs['Value'])
    nt.links.new(mp.outputs[0], ramp.inputs[0])
    cr = ramp.color_ramp
    cr.elements[0].position = 0.0
    cr.elements[0].color = (0.03, 0.03, 0.035, 1)
    cr.elements[1].position = 1.0
    cr.elements[1].color = (0.10, 0.16, 0.30, 1)
    for pos, col in [(0.485, (0.04, 0.04, 0.045, 1)), (0.505, (0.95, 0.92, 0.85, 1)), (0.56, (0.50, 0.55, 0.64, 1)),
                     (0.72, (0.20, 0.28, 0.45, 1))]:
        e = cr.elements.new(pos)
        e.color = col
    nt.links.new(ramp.outputs[0], bg.inputs[0])
    bg.inputs[1].default_value = 1.0
    nt.links.new(bg.outputs[0], out.inputs[0])

    # ground
    import bmesh
    me = bpy.data.meshes.new('ground')
    bm = bmesh.new()
    bmesh.ops.create_grid(bm, x_segments=1, y_segments=1, size=60)
    bm.to_mesh(me)
    bm.free()
    g = bpy.data.objects.new('studio_ground', me)
    scene.collection.objects.link(g)
    gm = bpy.data.materials.new('studio_ground')
    gm.use_nodes = True
    b = gm.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (0.22, 0.22, 0.23, 1)
    b.inputs['Roughness'].default_value = 0.55
    me.materials.append(gm)

    # lights: key sun + long overhead strips for highlight lines
    sun = bpy.data.objects.new('studio_sun', bpy.data.lights.new('sun', 'SUN'))
    sun.data.energy = 1.6
    sun.data.angle = math.radians(12)
    sun.rotation_euler = (math.radians(48), 0, math.radians(-35))
    scene.collection.objects.link(sun)
    for i, (x, e) in enumerate([(-2.6, 90), (0.0, 110), (2.6, 90)]):
        la = bpy.data.lights.new('strip%d' % i, 'AREA')
        la.shape = 'RECTANGLE'
        la.size = 0.7
        la.size_y = 9.0
        la.energy = e
        o = bpy.data.objects.new('studio_strip%d' % i, la)
        o.location = (x, 0, 4.2)
        scene.collection.objects.link(o)
    return g


def look_at(obj, target):
    d = Vector(target) - obj.location
    obj.rotation_euler = d.to_track_quat('-Z', 'Y').to_euler()


VIEWS = {
    # name: (location, target, lens or ('ORTHO', scale))
    'front34': ((3.3, -4.9, 1.45), (0, -0.15, 0.55), 50),
    'rear34': ((-3.3, 5.0, 1.9), (0, 0.15, 0.50), 50),
    'chase': ((0.0, 6.4, 2.6), (0, 0, 0.6), 45),
    'side': ((12, 0, 0.64), (0, 0, 0.64), ('ORTHO', 5.2)),
    'front': ((0, -12, 0.64), (0, 0, 0.64), ('ORTHO', 3.0)),
    'rear': ((0, 12, 0.64), (0, 0, 0.64), ('ORTHO', 3.0)),
    'top': ((0, 0, 12), (0, 0, 0), ('ORTHO', 5.2)),
    'wheel': ((2.3, -2.6, 0.62), (0.85, -1.39, 0.36), 60),
    'headlight': ((1.7, -3.6, 1.15), (0.45, -2.0, 0.55), 50),
    'tail': ((-1.9, 4.0, 1.25), (-0.2, 2.2, 0.68), 50),
    'interior': ((2.6, -0.5, 1.55), (0.1, 0.2, 0.85), 50),
    'front34low': ((2.6, -4.6, 0.55), (0, -0.4, 0.55), 50),
    'rear34low': ((-2.9, 4.6, 0.75), (0, 0.4, 0.55), 50),
    'frontq': ((1.2, -4.6, 0.9), (0.2, -1.5, 0.55), 60),
    'rearq': ((-1.2, 4.6, 1.0), (-0.2, 1.5, 0.6), 60),
    'top34': ((2.6, -3.2, 4.6), (0, 0, 0.5), 50),
}


def render_view(scene, name, path, view=None):
    loc, tgt, lens = view or VIEWS[name]
    cam = bpy.data.objects.get('review_cam')
    if cam is None:
        cam = bpy.data.objects.new('review_cam', bpy.data.cameras.new('review_cam'))
        scene.collection.objects.link(cam)
    scene.camera = cam
    cam.location = loc
    look_at(cam, tgt)
    if isinstance(lens, tuple):
        cam.data.type = 'ORTHO'
        cam.data.ortho_scale = lens[1]
        if name == 'top':
            cam.rotation_euler = (0, 0, math.radians(90))
    else:
        cam.data.type = 'PERSP'
        cam.data.lens = lens
    cam.data.clip_start = 0.05
    cam.data.clip_end = 200
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
