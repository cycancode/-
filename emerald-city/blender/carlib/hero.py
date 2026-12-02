"""Hero body: skin with real panel gaps, flush glazing, lamp apertures, open arches."""
import math
import numpy as np
import bpy
import bmesh
import geo
import skin as skinmod
from geo import SIDE, TOP, FRONT, REAR
from skin import GAP, GAP_D, GLASS_D


def arch_lip(wheel):
    cy, cz = wheel['y'], wheel['z']

    def mv(pts, step):
        r = pts[:, 1:3] - np.array([cy, cz])
        r /= np.maximum(np.linalg.norm(r, axis=1, keepdims=True), 1e-9)
        out = pts.copy()
        if step == 0:          # proud bead standing off the fender
            out[:, 0] += 0.005
            out[:, 1:3] -= r * 0.003
        elif step == 1:        # face of the lip, rolling in towards the tyre
            out[:, 0] -= 0.003
            out[:, 1:3] -= r * 0.011
        elif step == 2:        # return flange into the wheel house
            out[:, 0] -= 0.03
            out[:, 1:3] -= r * 0.001
        else:
            out[:, 0] -= 0.012
            out[:, 1:3] += r * 0.035
        return out
    return mv


def build_skin(B, ref):
    """returns (list of ref-shaded objects [skin first], builder)"""
    d = B.d
    g = d['gh']
    sb = skinmod.SkinBuilder(B, ref)
    o = sb.o
    skin = sb.skin
    surf = []        # objects that follow the analytic surface (get reference normals)

    # ------------------------------------------------------------- panel gaps
    geo.groove(skin, sb.slot('hood', o['hood'], TOP, 0.5, 1.4, True), ref, GAP_D)
    geo.groove(skin, sb.slot('door', o['door'], SIDE, 0.3, 1.3, False), ref, GAP_D)
    c1 = sb.slot('trunk_top', o['trunk_top'], TOP, g['trunk_z'] - 0.002, 1.4, False)
    c2 = sb.slot('trunk_rear', o['trunk_rear'], REAR, 1.8, 2.6, False)
    geo.union(c1, c2)
    geo.groove(skin, c1, ref, GAP_D)
    geo.groove(skin, sb.slot('seam_f', o['seam_f'], SIDE, 0.3, 1.3, False), ref, GAP_D)
    geo.groove(skin, sb.slot('seam_r', o['seam_r'], SIDE, 0.3, 1.3, False), ref, GAP_D)
    geo.groove(skin, sb.cut('handle', o['handle'], SIDE, 0.3, 1.3), ref, 0.02, wall='trim_black', floor='trim_black')
    if 'bumper_line' in o:
        geo.groove(skin, sb.slot('bumper_line', o['bumper_line'], REAR, 1.6, 2.6, False), ref, GAP_D)
    if 'plate_f' in o:
        geo.groove(skin, sb.cut('plate_f', o['plate_f'], FRONT, 1.6, 2.6), ref, vec=(0, 0.014, 0), floor='paint')
    # rear plate recess
    geo.groove(skin, sb.cut('plate_r', o['plate_r'], REAR, 1.8, 2.6), ref, vec=(0, -0.018, 0), floor='paint')

    # ------------------------------------------------------------- glazing
    def glazing(key, frame, d0, d1, clear_polys):
        O = o[key]
        pane = sb.pane(sb.cut(key, O, frame, d0, d1, expand=0.008), 'trim_black')
        geo.cut_hole(skin, sb.cut(key, O, frame, d0, d1), ref, flange=GLASS_D + 0.0005, keep=False)
        cl = [sb.cut(key + '_clear%d' % i, p, frame, d0, d1) for i, p in enumerate(clear_polys)]
        surf.extend(sb.split_pane(pane, cl, 'trim_black', 'glass'))
        return cl

    sb.clear = {}
    sb.clear_frames = dict(windscreen=TOP, rearglass=TOP, dlo=SIDE)
    sb.clear['windscreen'] = glazing('windscreen', TOP, 0.7, 1.4, [geo.offset(geo.ccw(o['windscreen']), -g['frit'])])
    sb.clear['rearglass'] = glazing('rearglass', TOP, 0.8, 1.4, [geo.offset(o['rearglass'], -g['frit'])])
    inner = geo.offset(geo.ccw(o['dlo']), -g.get('frit_side', 0.014))
    b0, b1 = o['bpillar']
    door_gl = geo.clip_halfplane(inner, -1, 0, b0)
    quarter = geo.clip_halfplane(inner, 1, 0, -b1)
    sb.clear['dlo'] = glazing('dlo', SIDE, 0.3, 1.3, [door_gl, quarter])

    # ------------------------------------------------------------- lamps / fascia apertures
    hl = d['headlight']
    fr = sb.hl_frame
    hs = geo.fillet(hl['shape'], hl.get('r', 0.03), 6)
    hc = sb.cut('headlight', hs, fr, -0.14, 0.2)
    lens = sb.pane(hc, 'lamp_glass', depth=0.0008)
    surf.append(lens)
    vec = -fr.W * hl.get('depth', 0.075)
    piece = geo.cut_hole(skin, hc, vec=vec, wall='trim_black')
    piece.data.vertices.foreach_set('co', (np.array([v.co[:] for v in piece.data.vertices]) + vec).ravel())
    geo.set_mat(piece, 'trim_black')
    sb.hl_floor = piece
    sb.parts.append(piece)

    tc = sb.cut('taillamp', o['taillamp'], REAR, 1.5, 2.6)
    surf.append(sb.pane(tc, 'lamp_glass', depth=0.0008))
    vec = (0, -0.035, 0)
    piece = geo.cut_hole(skin, tc, vec=vec, wall='trim_black')
    piece.data.vertices.foreach_set('co', (np.array([v.co[:] for v in piece.data.vertices]) + vec).ravel())
    geo.set_mat(piece, 'trim_black')
    sb.parts.append(piece)

    for key, depth in (('grille', 0.09), ('intake', 0.06)):
        gc = sb.cut(key, o[key], FRONT, 1.6, 2.6)
        vec = (0, depth, 0)
        piece = geo.cut_hole(skin, gc, vec=vec, wall='trim_black')
        piece.data.vertices.foreach_set('co', (np.array([v.co[:] for v in piece.data.vertices]) + vec).ravel())
        geo.set_mat(piece, 'trim_black')
        sb.parts.append(piece)

    # black lower valance (follows the bumper surface, slightly inset) with the diffuser opening and
    # shaped exhaust cut-outs in it
    y_val = d['axles'][1] + d['wheels'][1]['r_arch'] + 0.055
    vc = sb.cut('valance', o['valance'], REAR, y_val, 2.6)
    val = geo.cut_hole(skin, vc, ref, flange=0.004)
    geo.displace(val, ref, 0.004)
    geo.set_mat(val, 'trim_black')
    val.name = 'valance'
    geo.cut_hole(val, sb.cut('diff_open', o['diff_open'], REAR, y_val + 0.06, 2.6), vec=(0, -0.03, 0.0),
                 wall='trim_black', keep=False)
    ec = sb.cut('exh', o['exh'], REAR, 1.6, 2.6)
    vec = (0, -0.085, 0)
    piece = geo.cut_hole(val, ec, vec=vec, wall='trim_black')
    piece.data.vertices.foreach_set('co', (np.array([v.co[:] for v in piece.data.vertices]) + vec).ravel())
    sb.parts.append(piece)
    surf.append(val)
    # side vent behind the front wheel
    if 'vent' in o:
        vcut = sb.cut('vent', o['vent'], SIDE, 0.5, 1.3)
        vec = (-0.035, 0, 0)
        piece = geo.cut_hole(skin, vcut, vec=vec, wall='trim_black')
        piece.data.vertices.foreach_set('co', (np.array([v.co[:] for v in piece.data.vertices]) + vec).ravel())
        geo.set_mat(piece, 'trim_black')
        sb.parts.append(piece)

    # ------------------------------------------------------------- wheel arches
    for key, wh in (('arch_f', d['wheels'][0]), ('arch_r', d['wheels'][1])):
        ac = sb.cut(key, o[key], SIDE, 0.52, 1.3)
        geo.cut_hole(skin, ac, move=arch_lip(wh), keep=False, steps=3, edge_filter=lambda e: min(
            e.verts[0].co.x, e.verts[1].co.x) > 0.6)

    # ------------------------------------------------------------- mirror + asymmetric
    for ob in [skin] + surf + sb.parts:
        geo.mirror_x(ob)
    fuel = geo.slot_prism('slot_fuel', o['fuel'], GAP, SIDE, -1.3, -0.4, True)
    geo.groove(skin, fuel, ref, GAP_D)
    geo.remove(fuel)
    return [skin] + surf, sb
