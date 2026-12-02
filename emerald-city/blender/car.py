"""Emerald City cars -- regenerates every car asset end to end.

    /home/user/.bpy/bin/python car.py              # hero coupe + the three traffic LODs
    /home/user/.bpy/bin/python car.py hero         # only the hero coupe
    /home/user/.bpy/bin/python car.py lod          # only the LODs (coupe_lod / sedan_lod / suv_lod also work)
    /home/user/.bpy/bin/python car.py mid          # only the mid-detail traffic cars (coupe_mid / sedan_mid / suv_mid)

Outputs: ../assets/car_coupe.glb, car_coupe_lod.glb, car_sedan_lod.glb, car_suv_lod.glb
A .blend of each build is saved to $CAR_SCRATCH for car_review.py (review renders);
car_validate.py prints triangle counts, bounds, node names and materials of the exported files.
Helper modules live in ./carlib (body = analytic surface + designs, skin/hero = cuts,
parts/interior/wheel = detail geometry, lod = traffic versions, geo/mb = mesh tools, studio = review scene).
"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'carlib'))
import numpy as np
import bpy
import bmesh

import body as bodymod
import geo
import skin as skinmod
import hero
import parts
import interior
import wheel
import lod
import mid
import studio

ASSETS = os.path.normpath(os.path.join(HERE, '..', 'assets'))
SCRATCH = os.environ.get('CAR_SCRATCH', '/tmp/claude-0/-home-user/ee3799fd-45ce-5e44-8293-1b31c8a69519/scratchpad/car_review')


def reset(opaque_glass=False):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return studio.make_materials(opaque_glass=opaque_glass)


def build_hero(design):
    t0 = time.time()
    B = bodymod.Body(design)
    ref = skinmod.make_ref(B)
    surf, sb = hero.build_skin(B, ref)
    extra = list(sb.parts)
    extra.append(parts.arch_liners(B, ref))
    extra.append(parts.headlights(B, ref, sb.hl_frame))
    extra.append(parts.taillights(B, ref))
    extra += parts.grille(B, ref, sb)
    extra.append(parts.aero(B, ref))
    extra += parts.exterior_bits(B, ref)
    lin, info = interior.lining(B, ref, sb)
    extra += lin
    extra.append(interior.furniture(B, info))
    sb.cleanup()
    for o in surf:
        geo.set_normals(o, ref)
    for o in sb.parts:
        geo.smooth_by_angle(o, 40)
    body = geo.final_join('body', surf + extra)
    d = design
    R, W, tr = d['wheel_r'], d['wheel_w'], d['track']
    fa, ra = d['axles']
    wheels = []
    for nm, x, y, front, mir in (('wheel_FL', tr, fa, True, False), ('wheel_FR', -tr, fa, True, True),
                                 ('wheel_RL', tr, ra, False, False), ('wheel_RR', -tr, ra, False, True)):
        w = wheel.build_wheel(nm, R, W, front=front, mirror=mir)
        w.location = (x, y, R)
        wheels.append(w)
    print('hero built in %.1fs: body %d tris, wheel %d tris' % (time.time() - t0, geo.tri_count(body),
                                                                 geo.tri_count(wheels[0])))
    return body, wheels, B


def export(path, objs):
    for o in bpy.data.objects:
        o.select_set(False)
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    bpy.ops.export_scene.gltf(filepath=path, export_format='GLB', export_apply=True, export_yup=True,
                              use_selection=True, export_cameras=False, export_lights=False,
                              export_materials='EXPORT', export_normals=True, export_texcoords=False,
                              export_animations=False)
    print('exported', path, os.path.getsize(path), 'bytes')


def main(argv):
    what = argv[0] if argv else 'all'
    os.makedirs(ASSETS, exist_ok=True)
    os.makedirs(SCRATCH, exist_ok=True)
    if what in ('all', 'hero'):
        reset()
        body, wheels, B = build_hero(bodymod.coupe_design())
        export(os.path.join(ASSETS, 'car_coupe.glb'), [body] + wheels)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SCRATCH, 'car_coupe.blend'))
    lods = [('coupe', bodymod.coupe_design), ('sedan', bodymod.sedan_design), ('suv', bodymod.suv_design)]
    for nm, fn in lods:
        if what in ('all', 'lod', nm + '_lod'):
            reset(opaque_glass=True)
            car, B = lod.build_lod(fn())
            print('%s lod: %d tris' % (nm, geo.tri_count(car)))
            export(os.path.join(ASSETS, 'car_%s_lod.glb' % nm), [car])
            bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SCRATCH, 'car_%s_lod.blend' % nm))
    mids = [('coupe', lambda: bodymod.coupe_design()), ('sedan', lambda: bodymod.sedan_design(mid=True)),
            ('suv', lambda: bodymod.suv_design(mid=True))]
    for nm, fn in mids:
        if what in ('all', 'mid', nm + '_mid'):
            reset(opaque_glass=True)
            car, B = mid.build_mid(fn())
            print('%s mid: %d tris' % (nm, geo.tri_count(car)))
            export(os.path.join(ASSETS, 'car_%s_mid.glb' % nm), [car])
            bpy.ops.wm.save_as_mainfile(filepath=os.path.join(SCRATCH, 'car_%s_mid.blend' % nm))


if __name__ == '__main__':
    main([a for a in sys.argv[1:] if not a.startswith('-')])
