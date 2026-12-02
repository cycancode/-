// Minimal synchronous GLB reader for the Blender-authored assets: geometry, node transforms,
// material names and embedded images. (No async loader, no fetch: works from a single file.)
import * as THREE from 'three';

const COMP = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZE = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

export function parseGLB(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error('not a GLB');
  let off = 12, json = null, bin = null;
  while (off < u8.byteLength) {
    const len = dv.getUint32(off, true), type = dv.getUint32(off + 4, true);
    const chunk = new Uint8Array(u8.buffer, u8.byteOffset + off + 8, len);
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(chunk)); else if (type === 0x004e4942) bin = chunk;
    off += 8 + len;
  }
  const accessor = (i) => {
    const a = json.accessors[i], bv = json.bufferViews[a.bufferView], n = SIZE[a.type], T = COMP[a.componentType];
    const start = bin.byteOffset + (bv.byteOffset || 0) + (a.byteOffset || 0), stride = bv.byteStride || 0;
    const out = new T(a.count * n);
    if (!stride || stride === n * T.BYTES_PER_ELEMENT) out.set(new T(bin.buffer.slice(start, start + a.count * n * T.BYTES_PER_ELEMENT)));
    else { const d = new DataView(bin.buffer); const get = { 5126: 'getFloat32', 5123: 'getUint16', 5125: 'getUint32', 5121: 'getUint8', 5122: 'getInt16', 5120: 'getInt8' }[a.componentType];
      for (let k = 0; k < a.count; k++) for (let c = 0; c < n; c++) out[k * n + c] = d[get](start + k * stride + c * T.BYTES_PER_ELEMENT, true); }
    return { array: out, size: n, normalized: !!a.normalized };
  };
  const images = (json.images || []).map((im) => {
    if (im.bufferView === undefined) return null;
    const bv = json.bufferViews[im.bufferView];
    const blob = new Blob([bin.slice(bv.byteOffset || 0, (bv.byteOffset || 0) + bv.byteLength)], { type: im.mimeType || 'image/jpeg' });
    return URL.createObjectURL(blob);
  });
  const texCache = new Map();
  const texture = (ti, srgb) => {
    if (ti === undefined || ti === null) return null;
    const si = json.textures[ti.index ?? ti].source, key = si + (srgb ? 's' : 'l'); if (texCache.has(key)) return texCache.get(key);       // one GPU texture per image
    const src = images[si]; if (!src) return null;
    const t = new THREE.Texture(); t.flipY = false; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 16; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    const img = new Image(); img.onload = () => { t.image = img; t.needsUpdate = true; }; img.src = src;
    texCache.set(key, t); return t;
  };
  const materials = (json.materials || []).map((m) => {
    const p = m.pbrMetallicRoughness || {};
    return { name: m.name || '', color: p.baseColorFactor || [1, 1, 1, 1], metalness: p.metallicFactor ?? 1, roughness: p.roughnessFactor ?? 1,
      map: texture(p.baseColorTexture, true), normalMap: texture(m.normalTexture, false), emissive: m.emissiveFactor || [0, 0, 0], alpha: m.alphaMode || 'OPAQUE' };
  });
  const meshes = (json.meshes || []).map((m) => m.primitives.map((pr) => {
    const g = new THREE.BufferGeometry(), A = pr.attributes;
    const set = (name, key) => { if (A[key] === undefined) return; const a = accessor(A[key]); let arr = a.array;
      // normalised integer attributes (vertex colours) become plain floats so they can be merged
      if (a.normalized && !(arr instanceof Float32Array)) { const k = arr instanceof Uint16Array ? 65535 : arr instanceof Uint8Array ? 255 : 1, f = new Float32Array(arr.length); for (let i = 0; i < arr.length; i++) f[i] = arr[i] / k; arr = f; }
      g.setAttribute(name, new THREE.BufferAttribute(arr, a.size)); };
    set('position', 'POSITION'); set('normal', 'NORMAL'); set('uv', 'TEXCOORD_0'); set('color', 'COLOR_0');
    if (pr.indices !== undefined) { const a = accessor(pr.indices); g.setIndex(new THREE.BufferAttribute(a.array instanceof Uint8Array ? new Uint16Array(a.array) : a.array, 1)); }
    if (!g.attributes.normal) g.computeVertexNormals();
    return { geometry: g, material: materials[pr.material] || { name: '' } };
  }));
  const nodes = [];
  const walk = (i, parent, pnode = null) => {
    const n = json.nodes[i], m = new THREE.Matrix4();
    if (n.matrix) m.fromArray(n.matrix); else m.compose(new THREE.Vector3(...(n.translation || [0, 0, 0])), new THREE.Quaternion(...(n.rotation || [0, 0, 0, 1])), new THREE.Vector3(...(n.scale || [1, 1, 1])));
    const world = parent.clone().multiply(m);
    const node = { name: n.name || '', local: m, world, primitives: n.mesh !== undefined ? meshes[n.mesh] : [], parent: pnode, index: i };
    nodes.push(node);
    for (const c of n.children || []) walk(c, world, node);
  };
  const scene = json.scenes[json.scene || 0];
  for (const r of scene.nodes) walk(r, new THREE.Matrix4());
  const under = (n, root) => { for (let q = n; q; q = q.parent) if (q === root) return true; return false; };
  return { nodes, materials, json, under };
}

/** Merge all primitives under the named nodes (or all nodes) into one geometry per material name, baked to `space`. */
export function mergeByMaterial(glb, filter = () => true, bake = (n) => n.world) {
  const groups = new Map();
  for (const n of glb.nodes) {
    if (!filter(n)) continue;
    const mat = bake(n), nm = new THREE.Matrix3().getNormalMatrix(mat);
    for (const pr of n.primitives) {
      const g = pr.geometry.clone(); g.applyMatrix4(mat); void nm;
      const key = pr.material.name; if (!groups.has(key)) groups.set(key, { list: [], material: pr.material }); groups.get(key).list.push(g.index ? g.toNonIndexed() : g);
    }
  }
  const out = new Map();
  for (const [key, { list, material }] of groups) {
    const names = ['position', 'normal', 'uv', 'color'].filter((a) => list.every((g) => g.attributes[a]));
    const g = new THREE.BufferGeometry();
    for (const a of names) { const size = list[0].attributes[a].itemSize, total = list.reduce((s, x) => s + x.attributes[a].count, 0), arr = new Float32Array(total * size); let o = 0; for (const x of list) { arr.set(x.attributes[a].array, o); o += x.attributes[a].array.length; } g.setAttribute(a, new THREE.BufferAttribute(arr, size)); }
    g.computeBoundingSphere(); g.computeBoundingBox();
    out.set(key, { geometry: g, material });
  }
  return out;
}
