import * as THREE from 'three';

const matCache = new Map();
function mat(color, roughness = 0.62, metalness = 0.08, extra = null) {
  const key = `${color}|${roughness}|${metalness}|${extra ? JSON.stringify(extra) : ''}`;
  if (!matCache.has(key)) {
    matCache.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness, ...(extra || {}) }));
  }
  return matCache.get(key);
}

function emissiveMat(color, intensity = 1.2) {
  return mat(color, 0.3, 0.05, { emissive: color, emissiveIntensity: intensity });
}

function addPart(parent, geo, material, pos = [0, 0, 0], rot = [0, 0, 0]) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function boxGeo(w, h, d) {
  return new THREE.BoxGeometry(w, h, d);
}

function cylGeo(rt, rb, h, seg = 12) {
  return new THREE.CylinderGeometry(rt, rb, h, seg);
}

// Procedural lit-window building facade texture (Cities: Skylines look)
const facadeCache = new Map();
function facadeTexture(baseHex, litHex, cols = 6, rows = 12, seed = 1) {
  const key = `${baseHex}|${litHex}|${cols}|${rows}|${seed}`;
  if (facadeCache.has(key)) return facadeCache.get(key);
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 512;
  const ctx = c.getContext('2d');
  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, c.width, c.height);

  // Subtle vertical architectural fins
  ctx.fillStyle = 'rgba(255,255,255,0.06)';
  for (let i = 0; i < cols; i++) {
    ctx.fillRect(Math.floor((i / cols) * c.width), 0, 3, c.height);
  }

  let s = seed * 9301 + 49297;
  const rand = () => {
    s = (s * 9301 + 49297) % 233280;
    return s / 233280;
  };

  const padX = 8;
  const padY = 8;
  const cellW = (c.width - padX * 2) / cols;
  const cellH = (c.height - padY * 2) / rows;
  for (let r = 0; r < rows; r++) {
    for (let col = 0; col < cols; col++) {
      const lit = rand() > 0.36;
      const warm = rand() > 0.45;
      ctx.fillStyle = lit ? (warm ? litHex : '#9de4ff') : '#162231';
      ctx.fillRect(
        padX + col * cellW + 3,
        padY + r * cellH + 4,
        Math.max(4, cellW - 6),
        Math.max(4, cellH - 8)
      );
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  facadeCache.set(key, tex);
  return tex;
}

// --- 1. CUSTOM RIGGED PROCEDURAL CHARACTERS ---
const CHARACTER_STYLES = {
  'female-f': { skin: '#f1c29b', hair: '#4a2e1f', top: '#a83c59', bottom: '#2b3f5c', shoes: '#1f242c', hairStyle: 'bob', skirt: false },
  'female-b': { skin: '#f4c8a4', hair: '#251d1a', top: '#e27474', bottom: '#4d3a68', shoes: '#222630', hairStyle: 'twintails', skirt: true },
  'female-c': { skin: '#ecc098', hair: '#2d2018', top: '#3c78b5', bottom: '#8c3547', shoes: '#22252e', hairStyle: 'bun', skirt: true, accessory: 'necklace' },
  'female-e': { skin: '#f0c4a0', hair: '#1c1b20', top: '#eef2f6', bottom: '#273242', shoes: '#1d222a', hairStyle: 'ponytail', skirt: false },
  'male-a': { skin: '#eab892', hair: '#1d1c21', top: '#3a8c67', bottom: '#2c415e', shoes: '#20242c', hairStyle: 'short', glasses: true },
  'male-b': { skin: '#e6b289', hair: '#593b25', top: '#d97236', bottom: '#2c4a70', shoes: '#24262e', hairStyle: 'bald', beard: true },
  'male-e': { skin: '#e8b68e', hair: '#222026', top: '#3f76a8', bottom: '#263447', shoes: '#1f232b', hairStyle: 'short' },
  'male-f': { skin: '#e4b087', hair: '#1e1d22', top: '#438a5e', bottom: '#5e4633', shoes: '#23242a', hairStyle: 'short' },
};

function makeQuatTrack(boneName, times, eulers) {
  const values = [];
  const q = new THREE.Quaternion();
  const e = new THREE.Euler();
  for (const [rx, ry, rz] of eulers) {
    e.set(rx, ry, rz);
    q.setFromEuler(e);
    values.push(q.x, q.y, q.z, q.w);
  }
  return new THREE.QuaternionKeyframeTrack(`${boneName}.quaternion`, times, values);
}

function buildCharacterAnimations() {
  const idle = new THREE.AnimationClip('idle', 2.4, [
    makeQuatTrack('torso', [0, 1.2, 2.4], [[0, 0, 0], [0.025, 0, 0], [0, 0, 0]]),
    makeQuatTrack('head', [0, 1.2, 2.4], [[0, -0.04, 0], [0.02, 0.04, 0], [0, -0.04, 0]]),
    makeQuatTrack('arm-left', [0, 1.2, 2.4], [[0.04, 0, 0.08], [-0.03, 0, 0.1], [0.04, 0, 0.08]]),
    makeQuatTrack('arm-right', [0, 1.2, 2.4], [[-0.03, 0, -0.08], [0.04, 0, -0.1], [-0.03, 0, -0.08]]),
    makeQuatTrack('leg-left', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
    makeQuatTrack('leg-right', [0, 2.4], [[0, 0, 0], [0, 0, 0]]),
  ]);

  const walk = new THREE.AnimationClip('walk', 0.8, [
    makeQuatTrack('torso', [0, 0.2, 0.4, 0.6, 0.8], [[0.04, 0.04, 0], [0.02, 0, 0], [0.04, -0.04, 0], [0.02, 0, 0], [0.04, 0.04, 0]]),
    makeQuatTrack('leg-left', [0, 0.2, 0.4, 0.6, 0.8], [[0.52, 0, 0], [0, 0, 0], [-0.52, 0, 0], [0, 0, 0], [0.52, 0, 0]]),
    makeQuatTrack('leg-right', [0, 0.2, 0.4, 0.6, 0.8], [[-0.52, 0, 0], [0, 0, 0], [0.52, 0, 0], [0, 0, 0], [-0.52, 0, 0]]),
    makeQuatTrack('arm-left', [0, 0.2, 0.4, 0.6, 0.8], [[-0.45, 0, 0.08], [0, 0, 0.08], [0.45, 0, 0.08], [0, 0, 0.08], [-0.45, 0, 0.08]]),
    makeQuatTrack('arm-right', [0, 0.2, 0.4, 0.6, 0.8], [[0.45, 0, -0.08], [0, 0, -0.08], [-0.45, 0, -0.08], [0, 0, -0.08], [0.45, 0, -0.08]]),
  ]);

  const sit = new THREE.AnimationClip('sit', 1.6, [
    makeQuatTrack('torso', [0, 0.8, 1.6], [[0.06, 0, 0], [0.08, 0, 0], [0.06, 0, 0]]),
    makeQuatTrack('leg-left', [0, 1.6], [[-1.38, 0, 0], [-1.38, 0, 0]]),
    makeQuatTrack('leg-right', [0, 1.6], [[-1.38, 0, 0], [-1.38, 0, 0]]),
    makeQuatTrack('arm-left', [0, 0.8, 1.6], [[-0.72, 0.14, 0.12], [-0.66, 0.16, 0.12], [-0.72, 0.14, 0.12]]),
    makeQuatTrack('arm-right', [0, 0.8, 1.6], [[-0.72, -0.14, -0.12], [-0.66, -0.16, -0.12], [-0.72, -0.14, -0.12]]),
  ]);

  const drive = new THREE.AnimationClip('drive', 1.2, [
    makeQuatTrack('torso', [0, 1.2], [[0.08, 0, 0], [0.08, 0, 0]]),
    makeQuatTrack('leg-left', [0, 1.2], [[-1.35, 0, 0], [-1.35, 0, 0]]),
    makeQuatTrack('leg-right', [0, 1.2], [[-1.35, 0, 0], [-1.35, 0, 0]]),
    makeQuatTrack('arm-left', [0, 0.6, 1.2], [[-0.95, 0.18, 0.08], [-0.85, 0.12, 0.08], [-0.95, 0.18, 0.08]]),
    makeQuatTrack('arm-right', [0, 0.6, 1.2], [[-0.85, -0.12, -0.08], [-0.95, -0.18, -0.08], [-0.85, -0.12, -0.08]]),
  ]);

  return [idle, walk, sit, drive];
}

function skinGeometryToBone(geometry, boneIndex) {
  const count = geometry.attributes.position.count;
  const skinIndices = new Uint16Array(count * 4);
  const skinWeights = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    skinIndices[i * 4] = boneIndex;
    skinWeights[i * 4] = 1;
  }
  geometry.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(skinIndices, 4));
  geometry.setAttribute('skinWeight', new THREE.Float32BufferAttribute(skinWeights, 4));
  return geometry;
}

function buildProceduralCharacter(key) {
  const style = CHARACTER_STYLES[key] || CHARACTER_STYLES['male-a'];
  const rootGroup = new THREE.Group();
  rootGroup.name = `procedural-${key}`;

  // Build skeletal hierarchy matching employee-look.js & actors.js
  const root = new THREE.Bone();
  root.name = 'root';
  root.position.set(0, 0.78, 0);

  const torso = new THREE.Bone();
  torso.name = 'torso';
  torso.position.set(0, 0.05, 0);
  root.add(torso);

  const head = new THREE.Bone();
  head.name = 'head';
  head.position.set(0, 0.56, 0);
  torso.add(head);

  const armLeft = new THREE.Bone();
  armLeft.name = 'arm-left';
  armLeft.position.set(0.24, 0.44, 0);
  torso.add(armLeft);

  const armRight = new THREE.Bone();
  armRight.name = 'arm-right';
  armRight.position.set(-0.24, 0.44, 0);
  torso.add(armRight);

  const legLeft = new THREE.Bone();
  legLeft.name = 'leg-left';
  legLeft.position.set(0.11, -0.02, 0);
  root.add(legLeft);

  const legRight = new THREE.Bone();
  legRight.name = 'leg-right';
  legRight.position.set(-0.11, -0.02, 0);
  root.add(legRight);

  const bones = [root, torso, head, armLeft, armRight, legLeft, legRight];
  const skeleton = new THREE.Skeleton(bones);

  // Primary skinned meshes required by characterFigure()
  const torsoGeo = skinGeometryToBone(new THREE.CapsuleGeometry(0.17, 0.28, 6, 12), 1);
  torsoGeo.translate(0, 0.24, 0);
  const bodyMat = new THREE.MeshStandardMaterial({ color: style.top, roughness: 0.65, metalness: 0.05 });
  const bodyMesh = new THREE.SkinnedMesh(torsoGeo, bodyMat);
  bodyMesh.name = 'body-mesh';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.add(root);
  bodyMesh.bind(skeleton);
  rootGroup.add(bodyMesh);

  const headGeo = skinGeometryToBone(new THREE.SphereGeometry(0.185, 16, 14), 2);
  headGeo.translate(0, 0.19, 0);
  const skinMat = mat(style.skin, 0.58, 0.02);
  const headMesh = new THREE.SkinnedMesh(headGeo, skinMat);
  headMesh.name = 'head-mesh';
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headMesh.bind(skeleton);
  rootGroup.add(headMesh);

  // Attach stylized visual details directly to bones so they animate smoothly!
  const bottomMat = mat(style.bottom, 0.72, 0.04);
  const shoeMat = mat(style.shoes, 0.55, 0.1);
  const hairMat = mat(style.hair, 0.68, 0.06);

  // Collar / blazer lapel accent on torso
  addPart(torso, cylGeo(0.075, 0.09, 0.08, 10), skinMat, [0, 0.51, 0]);
  if (style.skirt) {
    addPart(torso, cylGeo(0.16, 0.22, 0.22, 12), bottomMat, [0, -0.04, 0]);
  } else {
    addPart(torso, boxGeo(0.32, 0.12, 0.2), bottomMat, [0, 0.01, 0]);
  }
  if (style.accessory === 'necklace') {
    addPart(torso, new THREE.TorusGeometry(0.095, 0.012, 8, 16), mat('#f2cf7e', 0.3, 0.7), [0, 0.48, 0.02], [Math.PI / 2.2, 0, 0]);
  }

  // Arms + hands
  for (const [bone, side] of [[armLeft, 1], [armRight, -1]]) {
    const sleeve = addPart(bone, new THREE.CapsuleGeometry(0.058, 0.24, 5, 10), bodyMat, [side * 0.02, -0.16, 0]);
    sleeve.userData.outfitPart = true;
    addPart(bone, new THREE.SphereGeometry(0.052, 10, 8), skinMat, [side * 0.02, -0.34, 0.01]);
  }

  // Legs + shoes
  for (const bone of [legLeft, legRight]) {
    addPart(bone, new THREE.CapsuleGeometry(0.068, 0.44, 5, 10), bottomMat, [0, -0.36, 0]);
    addPart(bone, boxGeo(0.11, 0.09, 0.21), shoeMat, [0, -0.69, 0.04]);
  }

  // Eyes, brows, and hair on head bone
  const eyeMat = mat('#1a1f29', 0.2, 0.1);
  addPart(head, new THREE.SphereGeometry(0.022, 8, 8), eyeMat, [0.065, 0.2, 0.165]);
  addPart(head, new THREE.SphereGeometry(0.022, 8, 8), eyeMat, [-0.065, 0.2, 0.165]);

  if (style.glasses) {
    const frameMat = mat('#222834', 0.3, 0.6);
    addPart(head, new THREE.TorusGeometry(0.042, 0.008, 6, 14), frameMat, [0.065, 0.2, 0.175]);
    addPart(head, new THREE.TorusGeometry(0.042, 0.008, 6, 14), frameMat, [-0.065, 0.2, 0.175]);
    addPart(head, boxGeo(0.05, 0.01, 0.01), frameMat, [0, 0.2, 0.178]);
  }
  if (style.beard) {
    addPart(head, new THREE.SphereGeometry(0.11, 10, 8), hairMat, [0, 0.1, 0.11]);
  }

  // Hairstyles
  if (style.hairStyle !== 'bald') {
    addPart(head, new THREE.SphereGeometry(0.198, 14, 12, 0, Math.PI * 2, 0, Math.PI * 0.62), hairMat, [0, 0.21, -0.015]);
  }
  if (style.hairStyle === 'bob') {
    addPart(head, cylGeo(0.19, 0.21, 0.22, 12), hairMat, [0, 0.14, -0.04]);
  } else if (style.hairStyle === 'ponytail') {
    addPart(head, new THREE.CapsuleGeometry(0.06, 0.18, 6, 10), hairMat, [0, 0.17, -0.22], [0.4, 0, 0]);
  } else if (style.hairStyle === 'bun') {
    addPart(head, new THREE.SphereGeometry(0.085, 10, 10), hairMat, [0, 0.36, -0.1]);
    addPart(head, new THREE.TorusGeometry(0.075, 0.016, 6, 12), mat('#e86884', 0.4, 0.1), [0, 0.34, -0.09], [Math.PI / 2, 0, 0]);
  } else if (style.hairStyle === 'twintails') {
    addPart(head, new THREE.CapsuleGeometry(0.05, 0.17, 5, 8), hairMat, [0.19, 0.14, -0.07], [0, 0, -0.3]);
    addPart(head, new THREE.CapsuleGeometry(0.05, 0.17, 5, 8), hairMat, [-0.19, 0.14, -0.07], [0, 0, 0.3]);
  }

  return { scene: rootGroup, animations: buildCharacterAnimations() };
}

// --- 2. CITIES: SKYLINES ARCHITECTURAL BUILDINGS ---
function buildSkyscraper(variant = 'a') {
  const g = new THREE.Group();
  const palettes = {
    a: { wall: '#2c3d52', glass: '#3f6e8f', lit: '#ffd996', roof: '#42556b', tiers: 2 },
    c: { wall: '#314459', glass: '#397b8c', lit: '#ffe4ad', roof: '#4e6378', tiers: 3 },
    d: { wall: '#283648', glass: '#4c6d99', lit: '#ffd285', roof: '#3c4e63', tiers: 2 },
  };
  const p = palettes[variant] || palettes.a;
  const seed = variant.charCodeAt(0);
  const tex = facadeTexture(p.wall, p.lit, 6, 14, seed);
  const towerMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: tex,
    emissive: '#ffdca8',
    emissiveMap: tex,
    emissiveIntensity: 0.22,
    roughness: 0.34,
    metalness: 0.35,
  });

  // Ground podium / lobby
  addPart(g, boxGeo(1.04, 0.16, 1.04), mat('#243344', 0.55, 0.2), [0, 0.08, 0]);
  addPart(g, boxGeo(0.7, 0.12, 1.06), emissiveMat('#ffe6b8', 0.45), [0, 0.07, 0]);

  // Main shaft
  addPart(g, boxGeo(0.96, 1.48, 0.96), towerMat, [0, 0.9, 0]);
  // Setback upper tier
  addPart(g, boxGeo(0.76, 0.44, 0.76), towerMat, [0, 1.84, 0]);
  if (p.tiers >= 3) {
    addPart(g, boxGeo(0.52, 0.32, 0.52), towerMat, [0, 2.2, 0]);
  }
  const topY = p.tiers >= 3 ? 2.36 : 2.06;
  // Rooftop mechanical penthouse + spire + aviation beacon
  addPart(g, boxGeo(0.32, 0.1, 0.28), mat(p.roof, 0.65, 0.25), [0.12, topY + 0.05, -0.08]);
  addPart(g, cylGeo(0.015, 0.025, 0.32, 8), mat('#9ab0c7', 0.4, 0.6), [-0.1, topY + 0.16, 0.08]);
  addPart(g, new THREE.SphereGeometry(0.028, 8, 8), emissiveMat('#ff5c5c', 1.6), [-0.1, topY + 0.33, 0.08]);
  return g;
}

function buildCityBuilding(variant = 'a') {
  const g = new THREE.Group();
  const colors = {
    a: ['#4b5e73', '#c96f53'],
    b: ['#586b7a', '#4f7a6d'],
    c: ['#646078', '#b88b58'],
    d: ['#4f6970', '#5878a3'],
    f: ['#5d685c', '#a86552'],
    i: ['#546175', '#67859e'],
  };
  const [wallHex, roofHex] = colors[variant] || colors.a;
  const tex = facadeTexture(wallHex, '#ffdf9e', 4, 6, variant.charCodeAt(0) + 11);
  const bodyMat = new THREE.MeshStandardMaterial({
    color: '#ffffff',
    map: tex,
    emissive: '#ffdca8',
    emissiveMap: tex,
    emissiveIntensity: 0.18,
    roughness: 0.58,
    metalness: 0.12,
  });
  addPart(g, boxGeo(1.0, 1.05, 0.96), bodyMat, [0, 0.525, 0]);
  addPart(g, boxGeo(1.06, 0.08, 1.02), mat(roofHex, 0.65, 0.15), [0, 1.09, 0]);
  addPart(g, boxGeo(0.34, 0.14, 0.32), mat('#3a4857', 0.7, 0.2), [0.22, 1.18, -0.18]);
  return g;
}

// --- 3. STYLIZED VEHICLES ---
function buildVehicle(kind) {
  const g = new THREE.Group();
  const bodyColors = {
    sedan: '#3d7cc9',
    taxi: '#f2be35',
    van: '#e6edf5',
    delivery: '#d9783b',
    ambulance: '#f5f7fa',
    'garbage-truck': '#3d8259',
  };
  const bodyColor = bodyColors[kind] || '#4c7fb8';
  const isTall = kind === 'van' || kind === 'delivery' || kind === 'ambulance' || kind === 'garbage-truck';

  // Lower chassis
  addPart(g, boxGeo(0.92, 0.36, 2.05), mat(bodyColor, 0.42, 0.28), [0, 0.34, 0]);
  // Cabin / cargo box
  if (isTall) {
    addPart(g, boxGeo(0.9, 0.52, 1.25), mat(kind === 'delivery' ? '#e8dfd1' : bodyColor, 0.5, 0.15), [0, 0.74, -0.32]);
    addPart(g, boxGeo(0.84, 0.4, 0.62), mat('#24384f', 0.22, 0.5), [0, 0.68, 0.58]);
  } else {
    addPart(g, boxGeo(0.82, 0.34, 1.02), mat(bodyColor, 0.42, 0.28), [0, 0.66, -0.08]);
    addPart(g, boxGeo(0.84, 0.24, 0.92), mat('#22364d', 0.2, 0.5), [0, 0.67, -0.06]);
  }

  // Headlights & taillights
  addPart(g, boxGeo(0.18, 0.09, 0.05), emissiveMat('#fff4cc', 1.4), [0.3, 0.36, 1.03]);
  addPart(g, boxGeo(0.18, 0.09, 0.05), emissiveMat('#fff4cc', 1.4), [-0.3, 0.36, 1.03]);
  addPart(g, boxGeo(0.2, 0.09, 0.05), emissiveMat('#ff3b3b', 1.2), [0.3, 0.36, -1.03]);
  addPart(g, boxGeo(0.2, 0.09, 0.05), emissiveMat('#ff3b3b', 1.2), [-0.3, 0.36, -1.03]);

  if (kind === 'taxi') {
    addPart(g, boxGeo(0.26, 0.1, 0.14), emissiveMat('#ffe37a', 1.1), [0, 0.88, -0.05]);
  } else if (kind === 'ambulance') {
    addPart(g, boxGeo(0.36, 0.09, 0.12), emissiveMat('#ff3b5c', 1.5), [0, 1.04, 0.55]);
  }

  // 4 wheels
  const wheelMat = mat('#1d2128', 0.85, 0.1);
  for (const x of [-0.46, 0.46]) {
    for (const z of [-0.62, 0.62]) {
      addPart(g, cylGeo(0.19, 0.19, 0.12, 12), wheelMat, [x, 0.19, z], [0, 0, Math.PI / 2]);
    }
  }
  return g;
}

// --- 4. CUSTOM OFFICE FURNITURE & PROPS ---
function buildFurniture(name) {
  const g = new THREE.Group();
  const wood = mat('#c69b6d', 0.58, 0.05);
  const darkWood = mat('#6e4e35', 0.62, 0.05);
  const steel = mat('#2a3542', 0.4, 0.55);
  const white = mat('#e8edf2', 0.5, 0.08);
  const fabric = mat('#3e6478', 0.85, 0.02);

  if (name === 'desk' || name === 'deskcorner' || name === 'table') {
    addPart(g, boxGeo(1.8, 0.06, 0.78), wood, [0, 0.74, 0]);
    for (const x of [-0.82, 0.82]) {
      for (const z of [-0.32, 0.32]) addPart(g, boxGeo(0.06, 0.72, 0.06), steel, [x, 0.36, z]);
    }
    if (name === 'deskcorner') {
      addPart(g, boxGeo(0.76, 0.06, 1.35), wood, [-0.52, 0.74, 0.28]);
      addPart(g, boxGeo(0.06, 0.72, 0.06), steel, [-0.82, 0.36, 0.88]);
    }
    return g;
  }
  if (name === 'tableround' || name === 'tablecoffee') {
    const h = name === 'tablecoffee' ? 0.44 : 0.74;
    addPart(g, cylGeo(0.58, 0.58, 0.05, 18), wood, [0, h, 0]);
    addPart(g, cylGeo(0.07, 0.09, h, 10), steel, [0, h / 2, 0]);
    addPart(g, cylGeo(0.32, 0.34, 0.04, 14), steel, [0, 0.02, 0]);
    return g;
  }
  if (name === 'chairdesk' || name === 'chairmoderncushion' || name === 'stoolbar') {
    const seatY = name === 'stoolbar' ? 0.62 : 0.44;
    addPart(g, cylGeo(0.04, 0.05, seatY, 8), steel, [0, seatY / 2, 0]);
    addPart(g, cylGeo(0.26, 0.28, 0.04, 10), steel, [0, 0.02, 0]);
    addPart(g, boxGeo(0.46, 0.07, 0.44), fabric, [0, seatY, 0]);
    if (name !== 'stoolbar') {
      addPart(g, boxGeo(0.44, 0.46, 0.06), fabric, [0, seatY + 0.25, -0.2]);
    }
    return g;
  }
  if (name === 'computerscreen' || name === 'televisionmodern') {
    const isTv = name === 'televisionmodern';
    const w = isTv ? 1.35 : 0.54;
    const h = isTv ? 0.76 : 0.34;
    addPart(g, boxGeo(w, h, 0.04), steel, [0, h / 2 + 0.08, 0]);
    addPart(g, boxGeo(w - 0.04, h - 0.04, 0.01), emissiveMat('#76d7ea', 0.65), [0, h / 2 + 0.08, 0.022]);
    addPart(g, boxGeo(0.08, 0.1, 0.05), steel, [0, 0.05, 0]);
    addPart(g, boxGeo(w * 0.42, 0.02, 0.16), steel, [0, 0.01, 0.02]);
    return g;
  }
  if (name === 'computerkeyboard') {
    addPart(g, boxGeo(0.44, 0.025, 0.15), steel, [0, 0.012, 0]);
    addPart(g, boxGeo(0.4, 0.01, 0.11), mat('#95a8bd', 0.5, 0.2), [0, 0.026, 0]);
    return g;
  }
  if (name === 'laptop') {
    addPart(g, boxGeo(0.35, 0.02, 0.24), mat('#aeb9c7', 0.35, 0.5), [0, 0.01, 0]);
    addPart(g, boxGeo(0.35, 0.22, 0.015), mat('#2d3745', 0.3, 0.5), [0, 0.12, -0.11], [-0.2, 0, 0]);
    addPart(g, boxGeo(0.32, 0.19, 0.008), emissiveMat('#8ce3f5', 0.7), [0, 0.12, -0.102], [-0.2, 0, 0]);
    return g;
  }
  if (name === 'loungesofa' || name === 'loungechair' || name === 'benchcushion') {
    const w = name === 'loungesofa' ? 2.2 : name === 'benchcushion' ? 1.35 : 0.88;
    addPart(g, boxGeo(w, 0.24, 0.82), fabric, [0, 0.26, 0]);
    addPart(g, boxGeo(w, 0.08, 0.78), darkWood, [0, 0.1, 0]);
    if (name !== 'benchcushion') {
      addPart(g, boxGeo(w, 0.46, 0.18), fabric, [0, 0.56, -0.32]);
      addPart(g, boxGeo(0.16, 0.32, 0.82), fabric, [-w / 2 + 0.08, 0.42, 0]);
      addPart(g, boxGeo(0.16, 0.32, 0.82), fabric, [w / 2 - 0.08, 0.42, 0]);
    }
    return g;
  }
  if (name === 'bookcaseopen') {
    addPart(g, boxGeo(1.24, 1.72, 0.4), darkWood, [0, 0.86, 0]);
    const bookColors = ['#e06c75', '#61afef', '#98c379', '#e5c07b', '#c678dd'];
    for (let row = 0; row < 4; row++) {
      for (let i = 0; i < 5; i++) {
        addPart(g, boxGeo(0.16, 0.26, 0.26), mat(bookColors[(row + i) % bookColors.length], 0.7, 0.05), [-0.42 + i * 0.21, 0.28 + row * 0.38, 0.04]);
      }
    }
    return g;
  }
  if (name === 'pottedplant' || name === 'plantsmall1' || name === 'plantsmall2') {
    addPart(g, cylGeo(0.22, 0.16, 0.32, 12), mat('#c27a56', 0.72, 0.05), [0, 0.16, 0]);
    addPart(g, cylGeo(0.19, 0.19, 0.04, 12), mat('#3c2f26', 0.9, 0), [0, 0.31, 0]);
    const leafMat = mat('#3c8c58', 0.65, 0.04);
    const leafMat2 = mat('#4fa86c', 0.62, 0.04);
    addPart(g, new THREE.DodecahedronGeometry(0.24, 1), leafMat, [0, 0.56, 0]);
    addPart(g, new THREE.DodecahedronGeometry(0.18, 1), leafMat2, [0.12, 0.74, 0.08]);
    addPart(g, new THREE.DodecahedronGeometry(0.16, 1), leafMat, [-0.12, 0.68, -0.06]);
    return g;
  }
  if (name === 'server-rack') {
    addPart(g, boxGeo(0.78, 1.9, 0.84), mat('#1b222c', 0.4, 0.6), [0, 0.95, 0]);
    for (let i = 0; i < 6; i++) {
      addPart(g, boxGeo(0.68, 0.22, 0.04), mat('#263242', 0.35, 0.5), [0, 0.28 + i * 0.27, 0.42]);
      addPart(g, boxGeo(0.05, 0.03, 0.05), emissiveMat(i % 2 ? '#59f2c0' : '#4ec3ff', 1.4), [-0.26, 0.28 + i * 0.27, 0.44]);
    }
    return g;
  }
  if (name === 'kitchenbar' || name === 'kitchencabinet' || name === 'cabinettelevision' || name === 'bathroomcabinet') {
    addPart(g, boxGeo(1.2, 0.88, 0.58), white, [0, 0.44, 0]);
    addPart(g, boxGeo(1.24, 0.06, 0.62), wood, [0, 0.91, 0]);
    return g;
  }
  if (name === 'kitchencoffeemachine') {
    addPart(g, boxGeo(0.36, 0.44, 0.36), steel, [0, 0.22, 0]);
    addPart(g, boxGeo(0.24, 0.14, 0.22), mat('#161b22', 0.3, 0.5), [0, 0.1, 0.1]);
    addPart(g, new THREE.SphereGeometry(0.025, 8, 8), emissiveMat('#78e0cc', 1.3), [0.11, 0.36, 0.18]);
    return g;
  }
  if (name === 'kitchenfridgesmall') {
    addPart(g, boxGeo(0.68, 1.15, 0.64), mat('#dbe3ec', 0.35, 0.35), [0, 0.575, 0]);
    addPart(g, boxGeo(0.04, 0.36, 0.05), steel, [0.26, 0.72, 0.34]);
    return g;
  }
  if (name === 'toilet') {
    addPart(g, cylGeo(0.22, 0.18, 0.42, 12), white, [0, 0.21, 0.08]);
    addPart(g, boxGeo(0.42, 0.46, 0.22), white, [0, 0.54, -0.22]);
    return g;
  }
  if (name === 'bathroomsink') {
    addPart(g, boxGeo(0.64, 0.14, 0.46), white, [0, 0.78, 0]);
    addPart(g, cylGeo(0.09, 0.11, 0.72, 10), white, [0, 0.36, -0.04]);
    return g;
  }
  if (name === 'lamproundfloor') {
    addPart(g, cylGeo(0.18, 0.2, 0.04, 12), steel, [0, 0.02, 0]);
    addPart(g, cylGeo(0.025, 0.025, 1.45, 8), steel, [0, 0.74, 0]);
    addPart(g, cylGeo(0.18, 0.24, 0.28, 14), emissiveMat('#ffdfa8', 0.85), [0, 1.5, 0]);
    return g;
  }
  if (name === 'rugrectangle') {
    addPart(g, boxGeo(3.2, 0.02, 2.3), mat('#3a566e', 0.92, 0), [0, 0.01, 0]);
    return g;
  }
  if (name === 'bedsingle') {
    addPart(g, boxGeo(1.4, 0.32, 2.1), darkWood, [0, 0.16, 0]);
    addPart(g, boxGeo(1.32, 0.24, 1.98), mat('#e7ecf2', 0.8, 0), [0, 0.4, 0]);
    addPart(g, boxGeo(1.34, 0.25, 1.3), mat('#4b7399', 0.85, 0), [0, 0.41, 0.32]);
    return g;
  }
  if (name === 'cardboardboxclosed') {
    addPart(g, boxGeo(0.44, 0.36, 0.44), mat('#c29463', 0.82, 0), [0, 0.18, 0]);
    addPart(g, boxGeo(0.45, 0.04, 0.08), mat('#9e7447', 0.75, 0), [0, 0.36, 0]);
    return g;
  }
  if (name === 'lampsquareceiling' || name === 'lampwall') {
    addPart(g, boxGeo(1.2, 0.1, 0.28), steel, [0, 0.05, 0]);
    addPart(g, boxGeo(1.1, 0.04, 0.22), emissiveMat('#fff1d6', 0.9), [0, 0.01, 0]);
    return g;
  }
  if (name === 'arcade-machine') {
    addPart(g, boxGeo(0.72, 1.68, 0.74), mat('#242b3d', 0.45, 0.2), [0, 0.84, 0]);
    addPart(g, boxGeo(0.58, 0.46, 0.04), emissiveMat('#68e8d4', 1.1), [0, 1.14, 0.36], [-0.18, 0, 0]);
    addPart(g, boxGeo(0.64, 0.16, 0.06), emissiveMat('#ff75a0', 1.1), [0, 1.56, 0.36]);
    return g;
  }
  if (name === 'books') {
    addPart(g, boxGeo(0.26, 0.06, 0.18), mat('#d96868', 0.7, 0), [0, 0.03, 0]);
    addPart(g, boxGeo(0.24, 0.06, 0.17), mat('#5d9ad4', 0.7, 0), [0.01, 0.09, 0], [0, 0.18, 0]);
    return g;
  }
  if (name === 'pillowblue') {
    addPart(g, boxGeo(0.36, 0.14, 0.24), mat('#5a90c4', 0.85, 0), [0, 0.07, 0]);
    return g;
  }

  // Fallback clean studio cube prop
  addPart(g, boxGeo(0.6, 0.6, 0.6), mat('#51667a', 0.6, 0.1), [0, 0.3, 0]);
  return g;
}

// --- 5. STYLIZED TREES ---
function buildTree(small = false) {
  const g = new THREE.Group();
  const s = small ? 0.72 : 1.0;
  addPart(g, cylGeo(0.12 * s, 0.19 * s, 0.95 * s, 8), mat('#6b4c35', 0.85, 0), [0, 0.475 * s, 0]);
  addPart(g, new THREE.DodecahedronGeometry(0.76 * s, 1), mat('#2f7849', 0.78, 0.02), [0, 1.32 * s, 0]);
  addPart(g, new THREE.DodecahedronGeometry(0.58 * s, 1), mat('#43965d', 0.75, 0.02), [0.22 * s, 1.72 * s, 0.14 * s]);
  addPart(g, new THREE.DodecahedronGeometry(0.5 * s, 1), mat('#55ad6f', 0.72, 0.02), [-0.22 * s, 1.56 * s, -0.14 * s]);
  return g;
}

/**
 * Universal 100% custom procedural 3D asset generator replacing all external .glb models.
 */
export function buildProceduralModel(path) {
  let result;
  if (path.startsWith('people/character-')) {
    const key = path.slice('people/character-'.length);
    result = buildProceduralCharacter(key);
  } else if (path.startsWith('district/building-skyscraper-')) {
    result = { scene: buildSkyscraper(path.slice('district/building-skyscraper-'.length)), animations: [] };
  } else if (path.startsWith('district/building-type-')) {
    result = { scene: buildCityBuilding(path.slice('district/building-type-'.length)), animations: [] };
  } else if (['district/sedan', 'district/taxi', 'district/van', 'district/delivery', 'district/ambulance', 'district/garbage-truck'].includes(path)) {
    result = { scene: buildVehicle(path.slice('district/'.length)), animations: [] };
  } else if (path.startsWith('nature/tree')) {
    result = { scene: buildTree(path.includes('small')), animations: [] };
  } else {
    const shortName = path.includes('/') ? path.split('/').pop() : path;
    result = { scene: buildFurniture(shortName), animations: [] };
  }

  result.scene.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(result.scene);
  const size = bounds.getSize(new THREE.Vector3());
  if (size.x < 0.01) size.x = 0.5;
  if (size.y < 0.01) size.y = 0.5;
  if (size.z < 0.01) size.z = 0.5;
  return { ...result, bounds, size };
}
