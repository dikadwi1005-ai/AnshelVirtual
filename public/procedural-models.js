import * as THREE from 'three';

const matCache = new Map();
function pMat(color, roughness = 0.56, metalness = 0.08, extra = null, tintRole = null, name = '') {
  const key = `${color}|${roughness}|${metalness}|${tintRole || ''}|${name}|${extra ? JSON.stringify(extra) : ''}`;
  if (!matCache.has(key)) {
    const m = new THREE.MeshStandardMaterial({ color, roughness, metalness, ...(extra || {}) });
    if (name) m.name = name;
    m.userData.procedural = true;
    if (tintRole) m.userData.tintRole = tintRole;
    matCache.set(key, m);
  }
  return matCache.get(key);
}

function glowMat(color, intensity = 1.15) {
  return pMat(color, 0.28, 0.05, { emissive: color, emissiveIntensity: intensity });
}

function glassMat(color = '#a8d8e6', opacity = 0.34) {
  return pMat(color, 0.12, 0.18, { transparent: true, opacity, depthWrite: false });
}

function addPart(parent, geo, material, pos = [0, 0, 0], rot = [0, 0, 0], cast = true) {
  const m = new THREE.Mesh(geo, material);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = cast;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

const box = (w, h, d) => new THREE.BoxGeometry(w, h, d);
const cyl = (rt, rb, h, seg = 14) => new THREE.CylinderGeometry(rt, rb, h, seg);

// 2-triangle screen plane matching displays.js screenGeometry() contract (name === 'metal')
function addScreenPlane(parent, w, h, pos, rot = [0, 0, 0]) {
  const screenMat = new THREE.MeshStandardMaterial({ color: '#132234', roughness: 0.22, metalness: 0.25 });
  screenMat.name = 'metal';
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), screenMat);
  m.position.set(...pos);
  m.rotation.set(...rot);
  m.castShadow = false;
  m.receiveShadow = false;
  parent.add(m);
  return m;
}

// ============================================================================
// 1. ORGANIC SCULPTED STYLIZED 3D CHARACTERS (Lathe Torso, Soft Head, Fluid Anim)
// ============================================================================
const CHARACTER_STYLES = {
  'female-f': { skin: '#f5ccb0', blush: '#eb9d94', hair: '#3b2419', top: '#b03b5a', inner: '#fff5f0', bottom: '#25364a', shoes: '#1e242d', hairStyle: 'long-wavy', female: true, skirt: false, blazer: true, clip: '#f2c97d' },
  'female-b': { skin: '#f7d1b7', blush: '#eca298', hair: '#241b18', top: '#e47272', inner: '#fff7f2', bottom: '#43345e', shoes: '#232833', hairStyle: 'twintails', female: true, skirt: true },
  'female-c': { skin: '#f0c4a0', blush: '#e6988f', hair: '#2b1f18', top: '#3a78b8', inner: '#f4f8fc', bottom: '#823045', shoes: '#222630', hairStyle: 'bun', female: true, skirt: true, accessory: 'necklace' },
  'female-e': { skin: '#f4c9a8', blush: '#e89a90', hair: '#1d1b22', top: '#eef3f8', inner: '#d9e5f2', bottom: '#273445', shoes: '#1d222b', hairStyle: 'ponytail', female: true, skirt: false, blazer: true },
  'male-a':   { skin: '#eebc96', hair: '#1e1c22', top: '#358a66', inner: '#edf4f1', bottom: '#293e59', shoes: '#1f242c', hairStyle: 'quiff', glasses: true, collar: true },
  'male-b':   { skin: '#eab58d', hair: '#4a3121', top: '#dc7438', inner: '#f6ede5', bottom: '#284569', shoes: '#232730', hairStyle: 'fade', beard: true },
  'male-e':   { skin: '#ecba92', hair: '#211f26', top: '#346ea6', inner: '#eff4f9', bottom: '#253447', shoes: '#1e232c', hairStyle: 'quiff', blazer: true, collar: true },
  'male-f':   { skin: '#e8b48a', hair: '#1e1d23', top: '#3c855a', inner: '#eff5f0', bottom: '#564130', shoes: '#21252d', hairStyle: 'undercut', collar: true },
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

function makePosTrack(boneName, times, positions) {
  return new THREE.VectorKeyframeTrack(`${boneName}.position`, times, positions.flat());
}

function buildCharacterAnimations() {
  const standY = 0.80;
  const sitY = 0.41;

  // Fluid, organic breathing & subtle weight-shift idle
  const idle = new THREE.AnimationClip('idle', 3.2, [
    makePosTrack('root', [0, 0.8, 1.6, 2.4, 3.2], [
      [0, standY, 0], [0.008, standY + 0.015, 0], [0, standY + 0.004, 0], [-0.008, standY + 0.015, 0], [0, standY, 0],
    ]),
    makeQuatTrack('torso', [0, 1.6, 3.2], [[0.01, -0.025, 0.012], [0.035, 0.025, -0.012], [0.01, -0.025, 0.012]]),
    makeQuatTrack('head', [0, 1.1, 2.2, 3.2], [
      [0.01, -0.06, 0.01], [0.03, 0.07, -0.015], [-0.01, 0.02, 0.015], [0.01, -0.06, 0.01],
    ]),
    makeQuatTrack('arm-left', [0, 1.6, 3.2], [[0.06, 0, 0.09], [-0.04, 0.03, 0.12], [0.06, 0, 0.09]]),
    makeQuatTrack('arm-right', [0, 1.6, 3.2], [[-0.04, -0.03, -0.09], [0.06, 0, -0.12], [-0.04, -0.03, -0.09]]),
    makeQuatTrack('leg-left', [0, 3.2], [[0, 0.04, 0.02], [0, 0.04, 0.02]]),
    makeQuatTrack('leg-right', [0, 3.2], [[0, -0.04, -0.02], [0, -0.04, -0.02]]),
  ]);

  // Natural lively walk cycle with hip sway, torso counter-rotation, and smooth swing
  const walk = new THREE.AnimationClip('walk', 0.76, [
    makePosTrack('root', [0, 0.19, 0.38, 0.57, 0.76], [
      [0, standY - 0.01, 0], [0.014, standY + 0.032, 0], [0, standY - 0.01, 0], [-0.014, standY + 0.032, 0], [0, standY - 0.01, 0],
    ]),
    makeQuatTrack('torso', [0, 0.19, 0.38, 0.57, 0.76], [
      [0.07, 0.09, -0.03], [0.04, 0, 0], [0.07, -0.09, 0.03], [0.04, 0, 0], [0.07, 0.09, -0.03],
    ]),
    makeQuatTrack('head', [0, 0.19, 0.38, 0.57, 0.76], [
      [-0.03, -0.05, 0.02], [-0.02, 0, 0], [-0.03, 0.05, -0.02], [-0.02, 0, 0], [-0.03, -0.05, 0.02],
    ]),
    makeQuatTrack('leg-left', [0, 0.19, 0.38, 0.57, 0.76], [
      [0.54, 0, 0], [0.05, 0, 0], [-0.54, 0, 0], [-0.12, 0, 0], [0.54, 0, 0],
    ]),
    makeQuatTrack('leg-right', [0, 0.19, 0.38, 0.57, 0.76], [
      [-0.54, 0, 0], [-0.12, 0, 0], [0.54, 0, 0], [0.05, 0, 0], [-0.54, 0, 0],
    ]),
    makeQuatTrack('arm-left', [0, 0.19, 0.38, 0.57, 0.76], [
      [-0.48, 0.05, 0.10], [-0.05, 0, 0.09], [0.42, -0.05, 0.10], [-0.05, 0, 0.09], [-0.48, 0.05, 0.10],
    ]),
    makeQuatTrack('arm-right', [0, 0.19, 0.38, 0.57, 0.76], [
      [0.42, 0.05, -0.10], [-0.05, 0, -0.09], [-0.48, -0.05, -0.10], [-0.05, 0, -0.09], [0.42, 0.05, -0.10],
    ]),
  ]);

  const sit = new THREE.AnimationClip('sit', 2.0, [
    makePosTrack('root', [0, 1.0, 2.0], [[0, sitY, 0.05], [0, sitY + 0.006, 0.05], [0, sitY, 0.05]]),
    makeQuatTrack('torso', [0, 1.0, 2.0], [[0.06, -0.015, 0], [0.09, 0.015, 0], [0.06, -0.015, 0]]),
    makeQuatTrack('head', [0, 1.0, 2.0], [[0.06, -0.03, 0], [0.10, 0.035, 0], [0.06, -0.03, 0]]),
    makeQuatTrack('leg-left', [0, 2.0], [[-1.34, 0.07, 0], [-1.34, 0.07, 0]]),
    makeQuatTrack('leg-right', [0, 2.0], [[-1.34, -0.07, 0], [-1.34, -0.07, 0]]),
    makeQuatTrack('arm-left', [0, 1.0, 2.0], [[-0.72, 0.18, 0.08], [-0.66, 0.21, 0.08], [-0.72, 0.18, 0.08]]),
    makeQuatTrack('arm-right', [0, 1.0, 2.0], [[-0.72, -0.18, -0.08], [-0.66, -0.21, -0.08], [-0.72, -0.18, -0.08]]),
  ]);

  const drive = new THREE.AnimationClip('drive', 1.2, [
    makePosTrack('root', [0, 1.2], [[0, sitY, 0.05], [0, sitY, 0.05]]),
    makeQuatTrack('torso', [0, 0.6, 1.2], [[0.08, 0, 0], [0.11, 0, 0], [0.08, 0, 0]]),
    makeQuatTrack('leg-left', [0, 1.2], [[-1.34, 0.06, 0], [-1.34, 0.06, 0]]),
    makeQuatTrack('leg-right', [0, 1.2], [[-1.34, -0.06, 0], [-1.34, -0.06, 0]]),
    makeQuatTrack('arm-left', [0, 0.6, 1.2], [[-0.96, 0.20, 0.06], [-0.86, 0.14, 0.06], [-0.96, 0.20, 0.06]]),
    makeQuatTrack('arm-right', [0, 0.6, 1.2], [[-0.86, -0.14, -0.06], [-0.96, -0.20, -0.06], [-0.86, -0.14, -0.06]]),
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

// Organic LatheGeometry contoured torso profile (natural waist, chest, shoulders — never a rigid tube!)
function buildContouredTorsoGeo(female) {
  const profile = female
    ? [
        [0.01, 0.00], [0.155, 0.02], [0.145, 0.10], [0.118, 0.20],
        [0.142, 0.34], [0.162, 0.45], [0.145, 0.51], [0.065, 0.54], [0.01, 0.54],
      ]
    : [
        [0.01, 0.00], [0.152, 0.02], [0.146, 0.14], [0.156, 0.28],
        [0.184, 0.43], [0.188, 0.49], [0.155, 0.53], [0.072, 0.55], [0.01, 0.55],
      ];
  const pts = profile.map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.scale(1.08, 1, 0.72);
  return geo;
}

// Organic sculpted stylized head profile (gentle chin, soft cheeks, rounded cranium)
function buildSculptedHeadGeo() {
  const pts = [
    [0.005, 0.02], [0.068, 0.04], [0.118, 0.09], [0.148, 0.16],
    [0.158, 0.23], [0.155, 0.29], [0.132, 0.34], [0.082, 0.375], [0.005, 0.388],
  ].map(([r, y]) => new THREE.Vector2(r, y));
  const geo = new THREE.LatheGeometry(pts, 20);
  geo.scale(1.0, 1.0, 0.96);
  return geo;
}

function buildProceduralCharacter(key) {
  const style = CHARACTER_STYLES[key] || CHARACTER_STYLES['male-a'];
  const rootGroup = new THREE.Group();
  rootGroup.name = `anshel-avatar-${key}`;

  const root = new THREE.Bone();
  root.name = 'root';
  root.position.set(0, 0.80, 0);

  const torso = new THREE.Bone();
  torso.name = 'torso';
  torso.position.set(0, 0.03, 0);
  root.add(torso);

  const head = new THREE.Bone();
  head.name = 'head';
  head.position.set(0, 0.56, 0);
  torso.add(head);

  const shoulderX = style.female ? 0.19 : 0.225;
  const armLeft = new THREE.Bone();
  armLeft.name = 'arm-left';
  armLeft.position.set(shoulderX, 0.455, 0);
  torso.add(armLeft);

  const armRight = new THREE.Bone();
  armRight.name = 'arm-right';
  armRight.position.set(-shoulderX, 0.455, 0);
  torso.add(armRight);

  const legLeft = new THREE.Bone();
  legLeft.name = 'leg-left';
  legLeft.position.set(0.092, -0.02, 0);
  root.add(legLeft);

  const legRight = new THREE.Bone();
  legRight.name = 'leg-right';
  legRight.position.set(-0.092, -0.02, 0);
  root.add(legRight);

  const bones = [root, torso, head, armLeft, armRight, legLeft, legRight];
  root.updateMatrixWorld(true);
  const skeleton = new THREE.Skeleton(bones);
  const torsoWorldY = 0.80 + 0.03;
  const headWorldY = torsoWorldY + 0.56;

  // Sculpted LatheGeometry torso in bind-pose world space
  const torsoGeo = skinGeometryToBone(buildContouredTorsoGeo(style.female), 1);
  torsoGeo.translate(0, torsoWorldY, 0);
  const bodyMat = new THREE.MeshStandardMaterial({ color: style.top, roughness: 0.56, metalness: 0.04 });
  const bodyMesh = new THREE.SkinnedMesh(torsoGeo, bodyMat);
  bodyMesh.name = 'body-mesh';
  bodyMesh.castShadow = true;
  bodyMesh.receiveShadow = true;
  bodyMesh.add(root);
  bodyMesh.bind(skeleton);
  rootGroup.add(bodyMesh);

  // Sculpted LatheGeometry stylized head in bind-pose world space
  const headGeo = skinGeometryToBone(buildSculptedHeadGeo(), 2);
  headGeo.translate(0, headWorldY, 0);
  const skinMat = pMat(style.skin, 0.50, 0.02);
  const headMesh = new THREE.SkinnedMesh(headGeo, skinMat);
  headMesh.name = 'head-mesh';
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headMesh.bind(skeleton);
  rootGroup.add(headMesh);

  const bottomMat = pMat(style.bottom, 0.70, 0.04);
  const shoeMat = pMat(style.shoes, 0.42, 0.14);
  const hairMat = pMat(style.hair, 0.54, 0.10);
  const innerMat = pMat(style.inner || '#f4f6f9', 0.60, 0.02);

  // Neck + tailored blazer/collar/shirt layering
  addPart(torso, cyl(0.050, 0.062, 0.11, 12), skinMat, [0, 0.535, 0]);
  if (style.blazer || style.collar) {
    addPart(torso, box(0.095, 0.22, 0.045), innerMat, [0, 0.37, 0.092]);
    addPart(torso, new THREE.TorusGeometry(0.072, 0.020, 8, 16), innerMat, [0, 0.505, 0.005], [Math.PI / 2.2, 0, 0]);
    if (style.blazer) {
      // Sculpted blazer lapels
      const lapelMat = bodyMat;
      addPart(torso, box(0.045, 0.24, 0.03), lapelMat, [0.06, 0.38, 0.105], [0, 0, -0.18]).userData.outfitPart = true;
      addPart(torso, box(0.045, 0.24, 0.03), lapelMat, [-0.06, 0.38, 0.105], [0, 0, 0.18]).userData.outfitPart = true;
    }
  }
  if (style.skirt) {
    // Flared A-line office skirt with ample stride clearance so legs never clip
    const skirtPts = [[0.145, 0.14], [0.188, 0.03], [0.242, -0.22], [0.232, -0.23], [0.14, -0.22]].map(([r, y]) => new THREE.Vector2(r, y));
    const skirtGeo = new THREE.LatheGeometry(skirtPts, 20);
    skirtGeo.scale(1.02, 1, 0.96);
    addPart(torso, skirtGeo, bottomMat, [0, -0.02, 0]);
  } else {
    addPart(torso, cyl(0.155, 0.162, 0.13, 14), bottomMat, [0, 0.02, 0]).scale.set(1.06, 1, 0.78);
    addPart(torso, cyl(0.160, 0.160, 0.028, 14), pMat('#1b222e', 0.38, 0.4), [0, 0.078, 0]).scale.set(1.06, 1, 0.78);
    addPart(torso, box(0.042, 0.034, 0.025), pMat('#d8b66c', 0.25, 0.8), [0, 0.078, 0.125], [0, 0, 0], false);
  }
  if (style.accessory === 'necklace') {
    addPart(torso, new THREE.TorusGeometry(0.078, 0.010, 8, 18), pMat('#f2cf7e', 0.25, 0.8), [0, 0.49, 0.015], [Math.PI / 2.2, 0, 0]);
  }

  // Smoothly articulated arms (rounded shoulder, tapered upper arm, subtle elbow bend, forearm, hand)
  for (const [bone, side] of [[armLeft, 1], [armRight, -1]]) {
    addPart(bone, new THREE.SphereGeometry(0.056, 12, 10), bodyMat, [0, 0, 0]).userData.outfitPart = true;
    addPart(bone, new THREE.CapsuleGeometry(0.046, 0.15, 6, 12), bodyMat, [side * 0.01, -0.11, 0]).userData.outfitPart = true;
    addPart(bone, new THREE.CapsuleGeometry(0.038, 0.14, 6, 10), style.blazer ? bodyMat : skinMat, [side * 0.015, -0.255, 0.022], [-0.14, 0, 0]).userData.outfitPart = style.blazer;
    // Sculpted hand + thumb hint
    const hand = addPart(bone, new THREE.SphereGeometry(0.040, 12, 10), skinMat, [side * 0.015, -0.37, 0.038]);
    hand.scale.set(0.88, 1.12, 0.78);
  }

  // Seamless pelvis + articulated legs (thigh, knee contour, tapered calf, detailed sneakers)
  const pelvis = addPart(root, new THREE.SphereGeometry(style.skirt ? 0.135 : 0.155, 14, 10), bottomMat, [0, 0.0, 0]);
  pelvis.scale.set(1.02, 0.76, 0.80);
  for (const bone of [legLeft, legRight]) {
    addPart(bone, new THREE.SphereGeometry(style.skirt ? 0.052 : 0.066, 10, 8), bottomMat, [0, 0, 0]);
    const legMat = style.skirt ? skinMat : bottomMat;
    addPart(bone, new THREE.CapsuleGeometry(style.skirt ? 0.050 : 0.060, 0.25, 6, 12), style.skirt ? bottomMat : legMat, [0, -0.16, 0]);
    addPart(bone, new THREE.CapsuleGeometry(0.047, 0.30, 6, 12), legMat, [0, -0.47, -0.005]);
    // Sculpted sneaker with rounded toe & crisp white sole
    const shoe = addPart(bone, new THREE.CapsuleGeometry(0.046, 0.095, 6, 10), shoeMat, [0, -0.705, 0.035], [Math.PI / 2, 0, 0]);
    shoe.scale.set(1.02, 1.0, 0.82);
    addPart(bone, box(0.094, 0.022, 0.185), pMat('#f0f4f8', 0.55, 0.05), [0, -0.742, 0.035]);
  }

  // Expressive stylized face: layered eyes with white sclera, colored iris, tiny white catchlight, brows, nose, warm smile
  const scleraMat = pMat('#ffffff', 0.25, 0);
  const irisMat = pMat(style.female ? '#241a2e' : '#1b2230', 0.14, 0.2);
  const catchMat = glowMat('#ffffff', 0.6);
  const browMat = pMat(style.hair, 0.65, 0);
  for (const sx of [-1, 1]) {
    const eyeW = addPart(head, new THREE.SphereGeometry(0.027, 10, 8), scleraMat, [sx * 0.054, 0.205, 0.132], [0, 0, 0], false);
    eyeW.scale.set(1.05, 1.15, 0.65);
    const iris = addPart(head, new THREE.SphereGeometry(0.018, 10, 8), irisMat, [sx * 0.054, 0.204, 0.146], [0, 0, 0], false);
    iris.scale.set(1.0, 1.15, 0.6);
    addPart(head, new THREE.SphereGeometry(0.0055, 6, 6), catchMat, [sx * 0.054 + 0.006, 0.213, 0.155], [0, 0, 0], false);
    addPart(head, new THREE.CapsuleGeometry(0.0055, 0.032, 4, 6), browMat, [sx * 0.054, 0.246, 0.142], [0, 0, Math.PI / 2 + sx * -0.10], false);
    if (style.blush) {
      const bl = addPart(head, new THREE.SphereGeometry(0.022, 8, 6), pMat(style.blush, 0.85, 0), [sx * 0.084, 0.165, 0.124], [0, 0, 0], false);
      bl.scale.set(1.2, 0.65, 0.5);
    }
  }
  addPart(head, new THREE.SphereGeometry(0.026, 8, 8), skinMat, [0.152, 0.195, -0.005], [0, 0, 0], false);
  addPart(head, new THREE.SphereGeometry(0.026, 8, 8), skinMat, [-0.152, 0.195, -0.005], [0, 0, 0], false);
  addPart(head, new THREE.SphereGeometry(0.014, 8, 8), skinMat, [0, 0.178, 0.152], [0, 0, 0], false);
  // Warm curved smile
  addPart(head, new THREE.TorusGeometry(0.022, 0.0045, 6, 12, Math.PI * 0.85), pMat('#c96868', 0.45, 0), [0, 0.142, 0.142], [0.15, 0, Math.PI * 1.07], false);

  if (style.glasses) {
    const frameMat = pMat('#1e2634', 0.22, 0.75);
    addPart(head, new THREE.TorusGeometry(0.037, 0.0055, 6, 16), frameMat, [0.054, 0.205, 0.158], [0, 0, 0], false);
    addPart(head, new THREE.TorusGeometry(0.037, 0.0055, 6, 16), frameMat, [-0.054, 0.205, 0.158], [0, 0, 0], false);
    addPart(head, box(0.038, 0.007, 0.007), frameMat, [0, 0.206, 0.160], [0, 0, 0], false);
  }
  if (style.beard) {
    const bd = addPart(head, new THREE.SphereGeometry(0.088, 12, 8), hairMat, [0, 0.105, 0.088], [0, 0, 0], false);
    bd.scale.set(1.12, 0.78, 0.85);
  }

  // Volumetric multi-part hairstyles
  const crown = addPart(head, new THREE.SphereGeometry(0.172, 18, 14, 0, Math.PI * 2, 0, Math.PI * 0.58), hairMat, [0, 0.232, -0.015]);
  crown.scale.set(1.03, 1.04, 1.02);

  if (style.female) {
    // Flowing side-swept bangs
    addPart(head, new THREE.CapsuleGeometry(0.034, 0.11, 5, 8), hairMat, [0.115, 0.235, 0.095], [0.15, 0.2, -0.28]);
    addPart(head, new THREE.CapsuleGeometry(0.034, 0.11, 5, 8), hairMat, [-0.115, 0.235, 0.095], [0.15, -0.2, 0.28]);
    addPart(head, new THREE.CapsuleGeometry(0.032, 0.09, 5, 8), hairMat, [0.025, 0.30, 0.115], [0.4, 0, 0.95]);
  }
  if (style.hairStyle === 'long-wavy') {
    // Lush layered wavy hair cascading past shoulders + golden hair clip
    addPart(head, new THREE.CapsuleGeometry(0.15, 0.18, 8, 14), hairMat, [0, 0.11, -0.055]).scale.set(1.14, 1, 0.78);
    addPart(head, new THREE.CapsuleGeometry(0.052, 0.22, 6, 10), hairMat, [0.135, 0.08, -0.02], [0.1, 0, -0.14]);
    addPart(head, new THREE.CapsuleGeometry(0.052, 0.22, 6, 10), hairMat, [-0.135, 0.08, -0.02], [0.1, 0, 0.14]);
    if (style.clip) addPart(head, box(0.042, 0.012, 0.014), pMat(style.clip, 0.25, 0.8), [0.11, 0.275, 0.115], [0, 0.3, -0.25], false);
  } else if (style.hairStyle === 'ponytail') {
    addPart(head, new THREE.SphereGeometry(0.165, 14, 12), hairMat, [0, 0.21, -0.035]).scale.set(1.0, 0.9, 0.95);
    addPart(head, new THREE.TorusGeometry(0.042, 0.012, 6, 12), pMat('#5ad1ba', 0.4, 0.1), [0, 0.26, -0.165], [Math.PI / 3, 0, 0]);
    addPart(head, new THREE.CapsuleGeometry(0.056, 0.24, 8, 12), hairMat, [0, 0.14, -0.22], [0.38, 0, 0]);
  } else if (style.hairStyle === 'bun') {
    addPart(head, new THREE.SphereGeometry(0.082, 12, 10), hairMat, [0, 0.375, -0.08]);
    addPart(head, new THREE.TorusGeometry(0.072, 0.015, 6, 14), pMat('#e86884', 0.4, 0.1), [0, 0.355, -0.075], [Math.PI / 2, 0, 0]);
  } else if (style.hairStyle === 'twintails') {
    addPart(head, new THREE.CapsuleGeometry(0.048, 0.20, 6, 10), hairMat, [0.175, 0.14, -0.05], [0.1, 0, -0.28]);
    addPart(head, new THREE.CapsuleGeometry(0.048, 0.20, 6, 10), hairMat, [-0.175, 0.14, -0.05], [0.1, 0, 0.28]);
  } else if (style.hairStyle === 'quiff' || style.hairStyle === 'undercut') {
    addPart(head, new THREE.CapsuleGeometry(0.072, 0.13, 6, 10), hairMat, [0.01, 0.355, 0.035], [0.15, 0, Math.PI / 2 - 0.15]);
    addPart(head, new THREE.CapsuleGeometry(0.055, 0.11, 6, 10), hairMat, [-0.04, 0.34, -0.02], [0, 0, Math.PI / 2 + 0.15]);
  }

  return { scene: rootGroup, animations: buildCharacterAnimations() };
}

// ============================================================================
// 2. CUSTOM OFFICE FURNITURE & INTERACTIVE DISPLAYS (+Z = Front, y = 0 = Floor)
// ============================================================================
function buildFurniture(name) {
  const g = new THREE.Group();
  const wood = pMat('#b68658', 0.52, 0.05, null, 'wood');
  const darkWood = pMat('#5d412c', 0.56, 0.05, null, 'wood');
  const steel = pMat('#25303d', 0.36, 0.62);
  const chrome = pMat('#b9c6d4', 0.24, 0.82);
  const matteWhite = pMat('#edf1f5', 0.42, 0.06);
  const fabric = pMat('#3d5f78', 0.84, 0.02, null, 'fabric');
  const accentMat = pMat('#4f8a9b', 0.78, 0.04, null, 'accent');

  if (name === 'desk' || name === 'deskcorner' || name === 'table') {
    const w = name === 'table' ? 2.6 : 1.82;
    const d = name === 'table' ? 1.12 : 0.76;
    addPart(g, box(w, 0.045, d), wood, [0, 0.745, 0]);
    addPart(g, box(w - 0.16, 0.055, d - 0.16), steel, [0, 0.695, 0]);
    for (const sx of [-1, 1]) {
      const lx = sx * (w / 2 - 0.08);
      addPart(g, box(0.05, 0.72, 0.05), steel, [lx, 0.36, d / 2 - 0.09]);
      addPart(g, box(0.05, 0.72, 0.05), steel, [lx, 0.36, -d / 2 + 0.09]);
      addPart(g, box(0.05, 0.04, d - 0.18), steel, [lx, 0.02, 0]);
    }
    if (name === 'desk') {
      addPart(g, box(w - 0.22, 0.32, 0.025), steel, [0, 0.52, -d / 2 + 0.09]);
      addPart(g, box(0.76, 0.008, 0.34), pMat('#1d2633', 0.82, 0.05), [-0.05, 0.772, 0.12], [0, 0, 0], false);
      addPart(g, box(0.40, 0.56, 0.56), pMat('#2a3646', 0.5, 0.2), [w / 2 - 0.32, 0.32, 0.02]);
      for (const dy of [0.18, 0.34, 0.50]) {
        addPart(g, box(0.20, 0.015, 0.02), chrome, [w / 2 - 0.32, dy, 0.31], [0, 0, 0], false);
      }
    } else if (name === 'deskcorner') {
      addPart(g, box(0.72, 0.045, 1.38), wood, [-0.62, 0.745, 0.32]);
      addPart(g, box(0.05, 0.72, 0.05), steel, [-0.94, 0.36, 0.94]);
      addPart(g, box(0.05, 0.72, 0.05), steel, [-0.30, 0.36, 0.94]);
    }
    return g;
  }

  if (name === 'tableround' || name === 'tablecoffee') {
    const h = name === 'tablecoffee' ? 0.44 : 0.75;
    const r = name === 'tablecoffee' ? 0.52 : 0.59;
    if (name === 'tablecoffee') {
      addPart(g, box(1.20, 0.045, 0.62), wood, [0, h - 0.022, 0]);
      addPart(g, box(1.02, 0.025, 0.48), pMat('#283444', 0.5, 0.3), [0, 0.16, 0]);
      for (const sx of [-0.52, 0.52]) for (const sz of [-0.24, 0.24]) {
        addPart(g, cyl(0.024, 0.018, h - 0.04, 10), steel, [sx, (h - 0.04) / 2, sz]);
      }
    } else {
      addPart(g, cyl(r, r * 0.98, 0.045, 24), wood, [0, h - 0.022, 0]);
      addPart(g, cyl(0.06, 0.08, h - 0.06, 12), steel, [0, (h - 0.06) / 2, 0]);
      addPart(g, cyl(0.32, 0.35, 0.03, 18), steel, [0, 0.015, 0]);
    }
    return g;
  }

  if (name === 'chairdesk' || name === 'chairmoderncushion' || name === 'stoolbar') {
    const seatY = name === 'stoolbar' ? 0.63 : 0.44;
    if (name === 'chairdesk') {
      addPart(g, cyl(0.032, 0.038, 0.34, 10), chrome, [0, 0.23, 0]);
      for (let i = 0; i < 5; i++) {
        const a = (i * Math.PI * 2) / 5;
        addPart(g, box(0.042, 0.03, 0.28), steel, [Math.sin(a) * 0.14, 0.07, Math.cos(a) * 0.14], [0, a, 0]);
        addPart(g, cyl(0.028, 0.028, 0.035, 8), pMat('#161b22', 0.8, 0.1), [Math.sin(a) * 0.26, 0.03, Math.cos(a) * 0.26], [0, 0, Math.PI / 2]);
      }
      addPart(g, box(0.48, 0.07, 0.46), fabric, [0, seatY, 0.02]);
      addPart(g, box(0.46, 0.44, 0.055), pMat('#242f3d', 0.7, 0.2), [0, seatY + 0.26, -0.21], [-0.08, 0, 0]);
      addPart(g, box(0.38, 0.36, 0.062), fabric, [0, seatY + 0.26, -0.205], [-0.08, 0, 0]);
      for (const sx of [-0.26, 0.26]) {
        addPart(g, box(0.035, 0.20, 0.04), steel, [sx, seatY + 0.10, -0.02]);
        addPart(g, box(0.055, 0.028, 0.28), steel, [sx, seatY + 0.20, 0.02]);
      }
    } else if (name === 'stoolbar') {
      addPart(g, cyl(0.19, 0.18, 0.05, 16), wood, [0, seatY, 0]);
      addPart(g, cyl(0.025, 0.03, seatY - 0.04, 10), steel, [0, (seatY - 0.04) / 2, 0]);
      addPart(g, new THREE.TorusGeometry(0.16, 0.012, 8, 18), chrome, [0, 0.22, 0], [Math.PI / 2, 0, 0]);
      addPart(g, cyl(0.20, 0.22, 0.025, 16), steel, [0, 0.012, 0]);
    } else {
      for (const sx of [-0.22, 0.22]) for (const sz of [-0.22, 0.22]) {
        addPart(g, cyl(0.022, 0.016, seatY - 0.02, 8), wood, [sx, (seatY - 0.02) / 2, sz]);
      }
      addPart(g, box(0.48, 0.075, 0.48), fabric, [0, seatY, 0.02]);
      addPart(g, box(0.48, 0.40, 0.075), fabric, [0, seatY + 0.22, -0.21], [-0.1, 0, 0]);
    }
    return g;
  }

  if (name === 'computerscreen') {
    addPart(g, box(0.24, 0.014, 0.16), chrome, [0, 0.007, 0]);
    addPart(g, box(0.055, 0.13, 0.032), chrome, [0, 0.075, -0.035], [-0.12, 0, 0]);
    addPart(g, box(0.54, 0.32, 0.026), steel, [0, 0.24, -0.012]);
    addScreenPlane(g, 0.51, 0.29, [0, 0.24, 0.004]);
    return g;
  }

  if (name === 'televisionmodern') {
    addPart(g, box(1.38, 0.78, 0.045), steel, [0, 0.43, -0.015]);
    addScreenPlane(g, 1.32, 0.72, [0, 0.43, 0.012]);
    for (const sx of [-0.46, 0.46]) {
      addPart(g, box(0.04, 0.05, 0.24), chrome, [sx, 0.025, 0]);
    }
    return g;
  }

  if (name === 'laptop') {
    addPart(g, box(0.36, 0.016, 0.24), chrome, [0, 0.008, 0.02]);
    addPart(g, box(0.30, 0.006, 0.11), pMat('#1b222c', 0.6, 0.2), [0, 0.018, -0.01], [0, 0, 0], false);
    addPart(g, box(0.36, 0.22, 0.012), steel, [0, 0.118, -0.105], [-0.18, 0, 0]);
    addScreenPlane(g, 0.33, 0.195, [0, 0.118, -0.095], [-0.18, 0, 0]);
    return g;
  }

  if (name === 'computerkeyboard') {
    addPart(g, box(0.34, 0.022, 0.13), steel, [-0.04, 0.011, 0]);
    addPart(g, box(0.31, 0.009, 0.10), pMat('#d5dde8', 0.5, 0.1), [-0.04, 0.024, 0], [0, 0, 0], false);
    addPart(g, new THREE.CapsuleGeometry(0.025, 0.038, 4, 8), steel, [0.18, 0.016, 0.01], [Math.PI / 2, 0, 0], false);
    return g;
  }

  if (name === 'loungesofa' || name === 'loungechair' || name === 'benchcushion') {
    const w = name === 'loungesofa' ? 2.30 : name === 'benchcushion' ? 1.38 : 0.90;
    const d = name === 'benchcushion' ? 0.60 : 0.88;
    addPart(g, box(w - 0.06, 0.08, d - 0.08), darkWood, [0, 0.13, 0]);
    for (const sx of [-w / 2 + 0.12, w / 2 - 0.12]) for (const sz of [-d / 2 + 0.12, d / 2 - 0.12]) {
      addPart(g, cyl(0.026, 0.02, 0.12, 8), darkWood, [sx, 0.06, sz]);
    }
    if (name === 'benchcushion') {
      addPart(g, box(w, 0.14, d), fabric, [0, 0.26, 0]);
      return g;
    }
    const cushions = name === 'loungesofa' ? 3 : 1;
    const cw = (w - 0.36) / cushions;
    for (let i = 0; i < cushions; i++) {
      const cx = -((cushions - 1) / 2) * cw + i * cw;
      addPart(g, box(cw - 0.03, 0.21, d - 0.14), fabric, [cx, 0.28, 0.05]);
      addPart(g, box(cw - 0.04, 0.42, 0.18), fabric, [cx, 0.58, -d / 2 + 0.13], [-0.1, 0, 0]);
    }
    addPart(g, box(0.16, 0.38, d), fabric, [-w / 2 + 0.08, 0.38, 0]);
    addPart(g, box(0.16, 0.38, d), fabric, [w / 2 - 0.08, 0.38, 0]);
    if (name === 'loungesofa') {
      addPart(g, box(0.32, 0.28, 0.12), accentMat, [-w / 2 + 0.32, 0.50, -0.15], [0, 0.3, 0.12]);
      addPart(g, box(0.32, 0.28, 0.12), accentMat, [w / 2 - 0.32, 0.50, -0.15], [0, -0.3, -0.12]);
    }
    return g;
  }

  if (name === 'bookcaseopen') {
    addPart(g, box(1.26, 1.74, 0.03), darkWood, [0, 0.87, -0.20]);
    for (const sx of [-0.61, 0.61]) addPart(g, box(0.04, 1.74, 0.42), steel, [sx, 0.87, 0]);
    const bookColors = ['#d9646b', '#5294cf', '#6eb87a', '#e3ba66', '#9b74cf', '#e08955'];
    for (let row = 0; row < 5; row++) {
      const sy = 0.06 + row * 0.41;
      addPart(g, box(1.22, 0.035, 0.40), wood, [0, sy, 0]);
      if (row < 4) {
        for (let b = 0; b < 6; b++) {
          const bh = 0.22 + ((row * 3 + b) % 3) * 0.045;
          addPart(g, box(0.13, bh, 0.24), pMat(bookColors[(row * 2 + b) % bookColors.length], 0.68, 0.04), [-0.45 + b * 0.18, sy + 0.02 + bh / 2, 0.02]);
        }
      }
    }
    return g;
  }

  if (name === 'cabinettelevision' || name === 'kitchenbar' || name === 'kitchencabinet' || name === 'bathroomcabinet') {
    const isLow = name === 'cabinettelevision';
    const w = isLow ? 1.66 : 1.18;
    const h = isLow ? 0.54 : 0.94;
    const d = isLow ? 0.50 : 0.62;
    addPart(g, box(w - 0.06, 0.08, d - 0.08), steel, [0, 0.04, 0]);
    addPart(g, box(w, h - 0.12, d - 0.02), isLow ? darkWood : matteWhite, [0, 0.08 + (h - 0.12) / 2, 0]);
    addPart(g, box(w + 0.04, 0.045, d + 0.04), isLow ? wood : pMat('#e3e8ee', 0.25, 0.1), [0, h - 0.022, 0]);
    for (const sx of [-w * 0.25, w * 0.25]) {
      addPart(g, box(0.16, 0.02, 0.025), chrome, [sx, h * 0.62, d / 2 + 0.01], [0, 0, 0], false);
    }
    return g;
  }

  if (name === 'kitchencoffeemachine') {
    addPart(g, box(0.36, 0.05, 0.38), steel, [0, 0.025, 0]);
    addPart(g, box(0.34, 0.40, 0.22), chrome, [0, 0.25, -0.07]);
    addPart(g, box(0.34, 0.14, 0.34), steel, [0, 0.38, -0.01]);
    addPart(g, cyl(0.038, 0.032, 0.08, 10), matteWhite, [-0.06, 0.09, 0.09]);
    addPart(g, new THREE.SphereGeometry(0.018, 8, 8), glowMat('#6ef0d2', 1.5), [0.11, 0.38, 0.17], [0, 0, 0], false);
    return g;
  }

  if (name === 'kitchenfridgesmall') {
    addPart(g, box(0.70, 1.16, 0.64), pMat('#d4dde6', 0.3, 0.45), [0, 0.58, 0]);
    addPart(g, box(0.68, 0.015, 0.02), steel, [0, 0.78, 0.32], [0, 0, 0], false);
    addPart(g, box(0.03, 0.28, 0.04), chrome, [0.26, 0.56, 0.34]);
    addPart(g, box(0.03, 0.18, 0.04), chrome, [0.26, 0.94, 0.34]);
    return g;
  }

  if (name === 'server-rack') {
    addPart(g, box(0.78, 1.90, 0.84), pMat('#18202b', 0.38, 0.65), [0, 0.95, 0]);
    addPart(g, box(0.70, 1.78, 0.02), glassMat('#4ea5c7', 0.22), [0, 0.95, 0.43], [0, 0, 0], false);
    for (let i = 0; i < 7; i++) {
      const y = 0.24 + i * 0.235;
      addPart(g, box(0.66, 0.18, 0.04), pMat('#222e3d', 0.35, 0.55), [0, y, 0.40]);
      addPart(g, box(0.06, 0.025, 0.02), glowMat(i % 3 === 0 ? '#38bdf8' : '#4ff2c2', 1.6), [-0.24, y, 0.425], [0, 0, 0], false);
      addPart(g, box(0.14, 0.02, 0.02), glowMat('#78d7ff', 0.85), [0.12, y, 0.425], [0, 0, 0], false);
    }
    return g;
  }

  if (name === 'pottedplant' || name === 'plantsmall1' || name === 'plantsmall2') {
    const small = name !== 'pottedplant';
    const s = small ? 0.52 : 1.0;
    addPart(g, cyl(0.22 * s, 0.16 * s, 0.36 * s, 14), pMat('#d8cfc4', 0.58, 0.05), [0, 0.18 * s, 0]);
    addPart(g, cyl(0.19 * s, 0.19 * s, 0.04 * s, 12), pMat('#3d2e22', 0.9, 0), [0, 0.35 * s, 0]);
    const stemMat = pMat('#4a693d', 0.75, 0);
    const leaf1 = pMat('#2d824f', 0.55, 0.04);
    const leaf2 = pMat('#3ea162', 0.52, 0.04);
    for (let i = 0; i < 5; i++) {
      const a = (i * Math.PI * 2) / 5;
      const h = (0.45 + (i % 2) * 0.18) * s;
      addPart(g, cyl(0.015 * s, 0.022 * s, h, 6), stemMat, [Math.sin(a) * 0.06 * s, 0.35 * s + h / 2, Math.cos(a) * 0.06 * s], [Math.cos(a) * 0.2, 0, -Math.sin(a) * 0.2]);
      const leaf = addPart(g, new THREE.SphereGeometry(0.16 * s, 10, 8), i % 2 ? leaf1 : leaf2, [Math.sin(a) * 0.16 * s, 0.35 * s + h, Math.cos(a) * 0.16 * s]);
      leaf.scale.set(1.2, 0.45, 0.9);
      leaf.rotation.set(Math.cos(a) * 0.35, a, -Math.sin(a) * 0.35);
    }
    const topLeaf = addPart(g, new THREE.SphereGeometry(0.18 * s, 10, 8), leaf2, [0, 0.92 * s, 0]);
    topLeaf.scale.set(1.1, 0.55, 1.1);
    return g;
  }

  if (name === 'lamproundfloor') {
    addPart(g, cyl(0.19, 0.21, 0.035, 16), steel, [0, 0.018, 0]);
    addPart(g, cyl(0.02, 0.024, 1.38, 10), pMat('#c7a46b', 0.32, 0.72), [0, 0.71, 0]);
    addPart(g, cyl(0.17, 0.22, 0.30, 18), glowMat('#ffe4b5', 0.85), [0, 1.50, 0]);
    return g;
  }

  if (name === 'rugrectangle') {
    addPart(g, box(3.26, 0.014, 2.40), accentMat, [0, 0.007, 0], [0, 0, 0], false);
    addPart(g, box(2.94, 0.016, 2.08), pMat('#32485c', 0.92, 0, null, 'fabric'), [0, 0.008, 0], [0, 0, 0], false);
    return g;
  }

  if (name === 'toilet') {
    addPart(g, cyl(0.21, 0.16, 0.41, 14), matteWhite, [0, 0.205, 0.10]);
    addPart(g, box(0.42, 0.46, 0.22), matteWhite, [0, 0.52, -0.22]);
    addPart(g, cyl(0.03, 0.03, 0.02, 10), chrome, [0, 0.76, -0.22]);
    return g;
  }

  if (name === 'bathroomsink') {
    addPart(g, box(0.66, 0.14, 0.46), matteWhite, [0, 0.80, 0]);
    addPart(g, cyl(0.09, 0.11, 0.74, 12), matteWhite, [0, 0.37, -0.04]);
    addPart(g, cyl(0.016, 0.016, 0.12, 8), chrome, [0, 0.90, -0.15]);
    return g;
  }

  if (name === 'bedsingle') {
    addPart(g, box(1.48, 0.28, 2.16), darkWood, [0, 0.14, 0]);
    addPart(g, box(1.50, 0.72, 0.10), darkWood, [0, 0.36, -1.04]);
    addPart(g, box(1.38, 0.22, 2.02), matteWhite, [0, 0.38, 0.02]);
    addPart(g, box(1.40, 0.24, 1.32), fabric, [0, 0.39, 0.36]);
    addPart(g, box(0.64, 0.12, 0.34), matteWhite, [0, 0.52, -0.72]);
    return g;
  }

  if (name === 'cardboardboxclosed') {
    addPart(g, box(0.44, 0.36, 0.44), pMat('#c29463', 0.82, 0), [0, 0.18, 0]);
    addPart(g, box(0.45, 0.03, 0.08), pMat('#8c663f', 0.72, 0), [0, 0.365, 0]);
    return g;
  }

  if (name === 'lampsquareceiling' || name === 'lampwall') {
    addPart(g, box(1.24, 0.08, 0.26), steel, [0, 0.05, 0], [0, 0, 0], false);
    addPart(g, box(1.14, 0.03, 0.20), glowMat('#fff2d9', 0.95), [0, 0.015, 0], [0, 0, 0], false);
    return g;
  }

  if (name === 'books') {
    addPart(g, box(0.26, 0.055, 0.18), pMat('#cf5e63', 0.72, 0), [0, 0.028, 0]);
    addPart(g, box(0.24, 0.055, 0.17), pMat('#4d89c4', 0.72, 0), [0.01, 0.083, 0], [0, 0.18, 0]);
    return g;
  }

  if (name === 'pillowblue') {
    addPart(g, box(0.36, 0.13, 0.24), pMat('#548ac2', 0.84, 0), [0, 0.065, 0]);
    return g;
  }

  addPart(g, box(0.55, 0.55, 0.55), pMat('#4e657a', 0.6, 0.1), [0, 0.275, 0]);
  return g;
}

// ============================================================================
// 3. CUSTOM STYLIZED VEHICLES (+Z = Forward Driving Direction)
// ============================================================================
function buildVehicle(kind) {
  const g = new THREE.Group();
  const colors = {
    sedan: '#2b7cd4',
    taxi: '#f2ba2e',
    van: '#e6edf5',
    delivery: '#de7833',
    ambulance: '#f5f8fc',
    'garbage-truck': '#338556',
  };
  const body = pMat(colors[kind] || '#3c78b8', 0.32, 0.35);
  const windowGlass = pMat('#172a40', 0.12, 0.72);
  const bumper = pMat('#1c222c', 0.65, 0.2);
  const wheelMat = pMat('#161a20', 0.85, 0.1);
  const hubMat = pMat('#c2cedb', 0.28, 0.8);
  const tall = ['van', 'delivery', 'ambulance', 'garbage-truck'].includes(kind);

  addPart(g, box(0.92, 0.34, 2.08), body, [0, 0.35, 0]);
  addPart(g, box(0.94, 0.12, 0.14), bumper, [0, 0.22, 1.02]);
  addPart(g, box(0.94, 0.12, 0.14), bumper, [0, 0.22, -1.02]);

  if (tall) {
    addPart(g, box(0.90, 0.56, 1.32), pMat(kind === 'delivery' ? '#efe7dc' : colors[kind], 0.45, 0.15), [0, 0.76, -0.34]);
    addPart(g, box(0.86, 0.42, 0.64), body, [0, 0.70, 0.56]);
    addPart(g, box(0.88, 0.26, 0.54), windowGlass, [0, 0.72, 0.62]);
  } else {
    addPart(g, box(0.82, 0.32, 1.04), body, [0, 0.66, -0.08]);
    addPart(g, box(0.84, 0.22, 0.94), windowGlass, [0, 0.67, -0.06]);
  }

  addPart(g, box(0.20, 0.08, 0.04), glowMat('#fff6d1', 1.6), [0.30, 0.38, 1.05], [0, 0, 0], false);
  addPart(g, box(0.20, 0.08, 0.04), glowMat('#fff6d1', 1.6), [-0.30, 0.38, 1.05], [0, 0, 0], false);
  addPart(g, box(0.22, 0.08, 0.04), glowMat('#ff3b3b', 1.4), [0.30, 0.38, -1.05], [0, 0, 0], false);
  addPart(g, box(0.22, 0.08, 0.04), glowMat('#ff3b3b', 1.4), [-0.30, 0.38, -1.05], [0, 0, 0], false);

  if (kind === 'taxi') {
    addPart(g, box(0.26, 0.09, 0.14), glowMat('#ffe57a', 1.2), [0, 0.86, -0.06], [0, 0, 0], false);
  } else if (kind === 'ambulance') {
    addPart(g, box(0.36, 0.08, 0.12), glowMat('#ff3858', 1.8), [0, 0.96, 0.55], [0, 0, 0], false);
    addPart(g, box(0.92, 0.10, 1.34), pMat('#d93848', 0.4, 0.1), [0, 0.68, -0.34]);
  }

  for (const x of [-0.46, 0.46]) {
    for (const z of [-0.62, 0.62]) {
      addPart(g, cyl(0.19, 0.19, 0.12, 14), wheelMat, [x, 0.19, z], [0, 0, Math.PI / 2]);
      addPart(g, cyl(0.09, 0.09, 0.13, 10), hubMat, [x, 0.19, z], [0, 0, Math.PI / 2], false);
    }
  }
  return g;
}

// ============================================================================
// 4. MULTI-SPECIES TREES (Broad Canopy, Conical Cypress, Layered Park Tree)
// ============================================================================
function buildTree(variant = 'default') {
  const g = new THREE.Group();
  const s = variant === 'small' ? 0.72 : variant === 'tall' ? 1.18 : 1.0;
  const trunk = pMat('#614430', 0.86, 0);
  const c1 = pMat('#296e43', 0.78, 0.02);
  const c2 = pMat('#3c8f56', 0.75, 0.02);
  const c3 = pMat('#54ab6c', 0.72, 0.02);

  if (variant === 'tall') {
    // Layered conical cypress / pine silhouette
    addPart(g, cyl(0.09 * s, 0.16 * s, 1.0 * s, 8), trunk, [0, 0.5 * s, 0]);
    addPart(g, new THREE.ConeGeometry(0.74 * s, 1.2 * s, 10), c1, [0, 1.25 * s, 0]);
    addPart(g, new THREE.ConeGeometry(0.58 * s, 1.05 * s, 10), c2, [0, 1.85 * s, 0]);
    addPart(g, new THREE.ConeGeometry(0.38 * s, 0.85 * s, 10), c3, [0, 2.38 * s, 0]);
    return g;
  }

  addPart(g, cyl(0.10 * s, 0.18 * s, 1.15 * s, 8), trunk, [0, 0.575 * s, 0]);
  addPart(g, new THREE.IcosahedronGeometry(0.72 * s, 1), c1, [0, 1.40 * s, 0]);
  addPart(g, new THREE.IcosahedronGeometry(0.56 * s, 1), c2, [0.30 * s, 1.72 * s, 0.18 * s]);
  addPart(g, new THREE.IcosahedronGeometry(0.52 * s, 1), c2, [-0.28 * s, 1.64 * s, -0.20 * s]);
  addPart(g, new THREE.IcosahedronGeometry(0.46 * s, 1), c3, [0.05 * s, 2.04 * s, -0.05 * s]);
  return g;
}

// ============================================================================
// 5. SERVICE PAVILIONS (Modern Café Kiosk / Community Post)
// ============================================================================
function buildServiceBuilding(variant = 'b') {
  const g = new THREE.Group();
  const accent = variant === 'b' ? '#25808a' : '#3a6eb0';
  addPart(g, box(1.0, 0.86, 0.94), pMat('#ece8df', 0.62, 0.05), [0, 0.43, 0]);
  // Sloped modern architectural roof
  addPart(g, box(1.12, 0.10, 1.12), pMat(accent, 0.42, 0.22), [0, 0.92, 0.04], [0.08, 0, 0]);
  addPart(g, box(0.74, 0.44, 0.04), glowMat('#ffe5b4', 0.55), [0, 0.46, 0.48], [0, 0, 0], false);
  addPart(g, box(0.80, 0.05, 0.22), pMat(accent, 0.45, 0.2), [0, 0.72, 0.56]);
  return g;
}

export function buildProceduralModel(path) {
  let result;
  if (path.startsWith('people/character-')) {
    result = buildProceduralCharacter(path.slice('people/character-'.length));
  } else if (['district/sedan', 'district/taxi', 'district/van', 'district/delivery', 'district/ambulance', 'district/garbage-truck'].includes(path)) {
    result = { scene: buildVehicle(path.slice('district/'.length)), animations: [] };
  } else if (path.startsWith('nature/tree')) {
    const v = path.includes('small') ? 'small' : path.includes('tall') ? 'tall' : 'default';
    result = { scene: buildTree(v), animations: [] };
  } else if (path.startsWith('district/building-type-')) {
    result = { scene: buildServiceBuilding(path.slice('district/building-type-'.length)), animations: [] };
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
