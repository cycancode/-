"""Render the review sheet from a saved .blend:  python car_review.py <blend> <prefix> [views...] [--samples N]"""
import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, 'carlib'))
import bpy
import studio

ALL = ['front34', 'rear34', 'side', 'front', 'rear', 'top', 'wheel', 'headlight', 'tail', 'interior']


def main():
    args = [a for a in sys.argv[1:]]
    samples = 32
    if '--samples' in args:
        i = args.index('--samples')
        samples = int(args[i + 1])
        del args[i:i + 2]
    backface = '--backface' in args
    if backface:
        args.remove('--backface')
    sheet = '--sheet' in args
    if sheet:
        args.remove('--sheet')
    blend, prefix = args[0], args[1]
    views = args[2:] or ALL
    bpy.ops.wm.open_mainfile(filepath=blend)
    sc = bpy.context.scene
    studio.setup_studio(sc, samples=samples)
    if backface:
        # winding check: every back-facing surface (culled in three.js) is drawn in flat magenta
        for m in bpy.data.materials:
            if m.name == 'glass' or not m.use_nodes or m.name.startswith('studio'):
                continue
            nt = m.node_tree
            out = [n for n in nt.nodes if n.type == 'OUTPUT_MATERIAL'][0]
            src = out.inputs['Surface'].links[0].from_socket
            geo_ = nt.nodes.new('ShaderNodeNewGeometry')
            em = nt.nodes.new('ShaderNodeEmission')
            em.inputs['Color'].default_value = (1, 0, 1, 1)
            em.inputs['Strength'].default_value = 3
            mix = nt.nodes.new('ShaderNodeMixShader')
            nt.links.new(geo_.outputs['Backfacing'], mix.inputs['Fac'])
            nt.links.new(src, mix.inputs[1])
            nt.links.new(em.outputs[0], mix.inputs[2])
            nt.links.new(mix.outputs[0], out.inputs['Surface'])
    if sheet:
        sc.render.resolution_x, sc.render.resolution_y = 480, 270
        studio.VIEWS['wheel_low'] = ((2.0, -2.75, 0.30), (0.88, -1.42, 0.36), 50)
        studio.VIEWS['gloss'] = ((2.9, -3.6, 3.3), (0.0, -0.1, 0.55), 50)
    for v in views:
        t = time.time()
        studio.render_view(sc, v, '%s_%s.png' % (prefix, v))
        print('rendered %s in %.1fs' % (v, time.time() - t))
    if sheet:
        import numpy as np
        tiles = []
        for v in views:
            im = bpy.data.images.load('%s_%s.png' % (prefix, v))
            w, h = im.size
            px = np.zeros(w * h * 4, np.float32)
            im.pixels.foreach_get(px)
            tiles.append(px.reshape(h, w, 4))
        cols = 3
        rows = (len(tiles) + cols - 1) // cols
        H, W = tiles[0].shape[:2]
        out = np.ones((rows * H, cols * W, 4), np.float32)
        for i, tl in enumerate(tiles):
            r, c = i // cols, i % cols
            out[(rows - 1 - r) * H:(rows - r) * H, c * W:(c + 1) * W] = tl
        im = bpy.data.images.new('sheet', cols * W, rows * H)
        im.pixels.foreach_set(out.ravel())
        im.filepath_raw = prefix + '_sheet.png'
        im.file_format = 'PNG'
        im.save()
        print('sheet', prefix + '_sheet.png')


if __name__ == '__main__':
    main()
