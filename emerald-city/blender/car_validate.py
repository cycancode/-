"""Validate exported GLBs: parses the glTF JSON (glTF Y-up coordinates) and re-imports in Blender.

    /home/user/.bpy/bin/python car_validate.py            # all files in ../assets
"""
import json
import os
import struct
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ASSETS = os.path.normpath(os.path.join(HERE, '..', 'assets'))
ALLOWED = {'paint', 'glass', 'trim_black', 'chrome', 'rubber', 'rim', 'brake_disc', 'caliper', 'headlight',
           'taillight', 'indicator', 'interior', 'plate', 'lamp_glass'}


def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, length = struct.unpack('<4sII', data[:12])
    assert magic == b'glTF'
    clen, ctype = struct.unpack('<II', data[12:20])
    return json.loads(data[20:20 + clen].decode('utf8')), len(data)


def gltf_report(path):
    js, size = read_glb(path)
    print('=' * 78)
    print('%s  (%.1f kB)' % (path, size / 1024))
    mats = [m['name'] for m in js.get('materials', [])]
    total = 0
    lo = [1e9] * 3
    hi = [-1e9] * 3
    for n in js['nodes']:
        if 'mesh' not in n:
            continue
        t = n.get('translation', [0, 0, 0])
        mesh = js['meshes'][n['mesh']]
        tris = 0
        nlo = [1e9] * 3
        nhi = [-1e9] * 3
        used = []
        for pr in mesh['primitives']:
            acc = js['accessors'][pr['indices']]
            tris += acc['count'] // 3
            pa = js['accessors'][pr['attributes']['POSITION']]
            for i in range(3):
                nlo[i] = min(nlo[i], pa['min'][i] + t[i])
                nhi[i] = max(nhi[i], pa['max'][i] + t[i])
            used.append(mats[pr['material']] if 'material' in pr else None)
            assert 'NORMAL' in pr['attributes']
        total += tris
        for i in range(3):
            lo[i] = min(lo[i], nlo[i])
            hi[i] = max(hi[i], nhi[i])
        print('  node %-9s tris %6d  origin (%.3f, %.3f, %.3f)  rot %s  bounds x[%.3f, %.3f] y[%.3f, %.3f] z[%.3f, %.3f]'
              % (n['name'], tris, t[0], t[1], t[2], n.get('rotation', 'none'), nlo[0], nhi[0], nlo[1], nhi[1], nlo[2], nhi[2]))
        print('       materials:', ', '.join(sorted(set(used))))
    print('  TOTAL tris %d' % total)
    print('  bounds (glTF, Y up, +Z = car front): x[%.3f, %.3f] y[%.3f, %.3f] z[%.3f, %.3f]' % (lo[0], hi[0], lo[1], hi[1], lo[2], hi[2]))
    print('  size: width(x) %.3f  height(y) %.3f  length(z) %.3f' % (hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]))
    bad = [m for m in mats if m not in ALLOWED]
    print('  materials in file: %s%s' % (', '.join(mats), '   !!! NOT ALLOWED: %s' % bad if bad else '   (all allowed)'))
    return total


def blender_report(path):
    import bpy
    import bmesh
    import numpy as np
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.ops.import_scene.gltf(filepath=path)
    print('  re-import (Blender Z up, -Y = car front):')
    for o in sorted(bpy.data.objects, key=lambda o: o.name):
        if o.type != 'MESH':
            print('    non-mesh object', o.name, o.type)
            continue
        me = o.data
        co = np.array([(o.matrix_world @ v.co)[:] for v in me.vertices])
        bm = bmesh.new()
        bm.from_mesh(me)
        bmesh.ops.remove_doubles(bm, verts=bm.verts, dist=1e-5)
        nonman = sum(1 for e in bm.edges if len(e.link_faces) > 2)
        degen = sum(1 for f in bm.faces if f.calc_area() < 1e-10)
        bm.free()
        loc = o.matrix_world.translation
        print('    %-9s loc (%.3f, %.3f, %.3f) min (%.3f, %.3f, %.3f) max (%.3f, %.3f, %.3f) verts %d  >2-face edges %d  zero-area faces %d'
              % (o.name, loc.x, loc.y, loc.z, *co.min(0), *co.max(0), len(me.vertices), nonman, degen))


if __name__ == '__main__':
    files = [a for a in sys.argv[1:] if a.endswith('.glb')] or sorted(
        os.path.join(ASSETS, f) for f in os.listdir(ASSETS) if f.startswith('car_') and f.endswith('.glb'))
    for f in files:
        gltf_report(f)
        blender_report(f)
