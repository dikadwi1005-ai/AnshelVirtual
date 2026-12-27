/**
 * Modular Pixar-Style 3D Character Cast Rig for Three.js (v5)
 * - Sculpted tapered hair strands (custom tapered elliptical ribbon geometry — ZERO blunt tube ends!)
 * - Full modular cast builder supporting ANY story character:
 *   - Hairstyles: comma_hair, modern_quiff, short_neat, bapak_part, long_wave, bob_cut, high_ponytail, hijab_modern
 *   - Accessories: glasses, mustache, cap, tie
 *   - Outfits: jacket, blazer, batik, floral, hoodie, tshirt, shirt
 *   - Body builds: slim, average, chubby, kid
 * - Gender-sculpted torso contours, seamless tapered sleeves, friendly round Pixar eyes
 */

function createEyeTexture(THREE, irisColor = '#4a2c1a', rimColor = '#2c1810') {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, 256, 256);

  const cx = 128;
  const cy = 126;

  // Compensate for SphereGeometry 2:1 equirectangular UV ratio so iris & catchlights are perfectly round
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(0.54, 1.0);

  const grad = ctx.createRadialGradient(0, 14, 6, 0, 0, 56);
  grad.addColorStop(0, '#a86434');
  grad.addColorStop(0.62, irisColor);
  grad.addColorStop(1, rimColor);
  ctx.beginPath();
  ctx.arc(0, 0, 56, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  ctx.beginPath();
  ctx.arc(0, 0, 29, 0, Math.PI * 2);
  ctx.fillStyle = '#140c08';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(-16, -16, 13, 0, Math.PI * 2);
  ctx.fillStyle = '#ffffff';
  ctx.fill();

  ctx.beginPath();
  ctx.arc(14, 13, 5.5, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.fill();

  ctx.restore();

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createClothTexture(THREE, baseHex, pattern = 'solid', accentHex = '#ffffff') {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 512;
  const ctx = c.getContext('2d');

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, 512, 512);

  // Subtle woven fabric texture
  ctx.fillStyle = 'rgba(255,255,255,0.03)';
  for (let y = 0; y < 512; y += 6) ctx.fillRect(0, y, 512, 1);

  if (pattern === 'floral') {
    for (let i = 0; i < 40; i++) {
      const fx = ((i * 97) % 470) + 21;
      const fy = ((i * 137) % 470) + 21;
      ctx.fillStyle = i % 2 === 0 ? accentHex : '#fde68a';
      for (let p = 0; p < 5; p++) {
        const a = (p / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(fx + Math.cos(a) * 9.5, fy + Math.sin(a) * 9.5, 5.5, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.fillStyle = '#fffbeb';
      ctx.beginPath();
      ctx.arc(fx, fy, 4.0, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (pattern === 'batik') {
    // Classic Indonesian geometric batik diamond & parang motifs
    ctx.strokeStyle = accentHex;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.45;
    for (let y = 0; y < 512; y += 64) {
      for (let x = 0; x < 512; x += 64) {
        const ox = (y / 64) % 2 === 0 ? 0 : 32;
        ctx.beginPath();
        ctx.moveTo(x + ox, y + 8);
        ctx.lineTo(x + ox + 24, y + 32);
        ctx.lineTo(x + ox, y + 56);
        ctx.lineTo(x + ox - 24, y + 32);
        ctx.closePath();
        ctx.stroke();
        ctx.fillStyle = '#fef3c7';
        ctx.beginPath();
        ctx.arc(x + ox, y + 32, 5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.globalAlpha = 1.0;
  } else if (pattern === 'jacket') {
    ctx.fillStyle = accentHex;
    ctx.fillRect(0, 295, 512, 24);
  } else if (pattern === 'striped') {
    ctx.fillStyle = accentHex;
    for (let y = 24; y < 512; y += 64) {
      ctx.fillRect(0, y, 512, 18);
    }
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Creates a natural sculpted Pixar hair lock that tapers smoothly to a soft feathered tip!
 * Eliminates blunt cylindrical tube ends completely.
 */
function addTaperedHairLock(
  THREE,
  parent,
  points,
  mat,
  { radiusRoot = 0.04, radiusMid = 0.062, radiusTip = 0.003, flatRatio = 0.56, segments = 22, radial = 10 } = {}
) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const positions = [];
  const indices = [];

  const up = new THREE.Vector3(0, 0, 1);
  const altUp = new THREE.Vector3(1, 0, 0);

  for (let i = 0; i <= segments; i++) {
    const u = i / segments;
    const pt = curve.getPoint(u);
    const tangent = curve.getTangent(u).normalize();

    // Smooth profile: root -> fuller mid-lock -> feathered pointed tip
    let r;
    if (u < 0.35) {
      const k = u / 0.35;
      r = radiusRoot + (radiusMid - radiusRoot) * Math.sin(k * Math.PI * 0.5);
    } else {
      const k = (u - 0.35) / 0.65;
      r = radiusTip + (radiusMid - radiusTip) * Math.pow(Math.cos(k * Math.PI * 0.5), 1.15);
    }

    const ref = Math.abs(tangent.dot(up)) > 0.9 ? altUp : up;
    const binormal = new THREE.Vector3().crossVectors(tangent, ref).normalize();
    const normal = new THREE.Vector3().crossVectors(binormal, tangent).normalize();

    for (let j = 0; j <= radial; j++) {
      const a = (j / radial) * Math.PI * 2;
      const cosA = Math.cos(a);
      const sinA = Math.sin(a);
      const rx = r * cosA;
      const ry = r * flatRatio * sinA;
      const vx = pt.x + binormal.x * rx + normal.x * ry;
      const vy = pt.y + binormal.y * rx + normal.y * ry;
      const vz = pt.z + binormal.z * rx + normal.z * ry;
      positions.push(vx, vy, vz);
    }
  }

  const ring = radial + 1;
  for (let i = 0; i < segments; i++) {
    for (let j = 0; j < radial; j++) {
      const a = i * ring + j;
      const b = (i + 1) * ring + j;
      const c = (i + 1) * ring + (j + 1);
      const d = i * ring + (j + 1);
      indices.push(a, b, d, b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();

  const mesh = new THREE.Mesh(geo, mat);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function addCurvedTube(THREE, parent, points, radius, mat, tubularSegments = 20) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y, z]) => new THREE.Vector3(x, y, z)));
  const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, tubularSegments, radius, 12, false), mat);
  mesh.castShadow = true;
  parent.add(mesh);
  return mesh;
}

function createSculptedHeadGeometry(THREE) {
  const pts = [
    new THREE.Vector2(0.0, -0.35),
    new THREE.Vector2(0.11, -0.335),
    new THREE.Vector2(0.22, -0.275),
    new THREE.Vector2(0.31, -0.16),
    new THREE.Vector2(0.355, -0.02),
    new THREE.Vector2(0.365, 0.11),
    new THREE.Vector2(0.34, 0.23),
    new THREE.Vector2(0.265, 0.335),
    new THREE.Vector2(0.145, 0.39),
    new THREE.Vector2(0.0, 0.405),
  ];
  const geo = new THREE.LatheGeometry(pts, 48);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let nz = z * 0.93;
    if (y < -0.15 && z > 0) nz += 0.024 * Math.max(0, 1 - Math.abs(x) * 3.8);
    if (y > -0.16 && y < 0.04 && z > 0) {
      nz += 0.018 * Math.exp(-Math.pow((Math.abs(x) - 0.17) * 6.5, 2));
    }
    pos.setZ(i, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

function createTorsoGeometry(THREE, gender, bodyBuild = 'average') {
  const chubby = bodyBuild === 'chubby' ? 1.18 : bodyBuild === 'slim' ? 0.92 : 1.0;
  const pts =
    gender === 'female'
      ? [
          new THREE.Vector2(0.0, 0.0),
          new THREE.Vector2(0.285 * chubby, 0.02),
          new THREE.Vector2(0.275 * chubby, 0.16),
          new THREE.Vector2(0.185 * chubby, 0.38),
          new THREE.Vector2(0.225 * chubby, 0.62),
          new THREE.Vector2(0.235 * chubby, 0.80),
          new THREE.Vector2(0.175 * chubby, 0.94),
          new THREE.Vector2(0.095, 0.99),
          new THREE.Vector2(0.0, 0.99),
        ]
      : [
          new THREE.Vector2(0.0, 0.0),
          new THREE.Vector2(0.245 * chubby, 0.02),
          new THREE.Vector2(0.265 * chubby, 0.24),
          new THREE.Vector2(0.295 * chubby, 0.56),
          new THREE.Vector2(0.34 * (bodyBuild === 'chubby' ? 1.08 : chubby), 0.82),
          new THREE.Vector2(0.25, 0.97),
          new THREE.Vector2(0.115, 1.02),
          new THREE.Vector2(0.0, 1.02),
        ];
  const geo = new THREE.LatheGeometry(pts, 48);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const z = pos.getZ(i);
    let nz = z * (gender === 'female' ? 0.68 : 0.72);

    if (gender === 'female' && bodyBuild !== 'kid') {
      if (z > 0 && y > 0.45 && y < 0.88) {
        const yBell = Math.exp(-Math.pow((y - 0.67) / 0.105, 2));
        const bustL = Math.exp(-Math.pow((x + 0.092) / 0.088, 2));
        const bustR = Math.exp(-Math.pow((x - 0.092) / 0.088, 2));
        const bridge = 0.22 * Math.exp(-Math.pow(x / 0.14, 2));
        nz += 0.088 * yBell * Math.min(1.0, bustL + bustR + bridge);
      }
      if (z < 0 && y > 0.04 && y < 0.34) {
        const hipBell = Math.exp(-Math.pow((y - 0.16) / 0.11, 2));
        nz -= 0.032 * hipBell;
      }
    } else if (gender === 'male' && bodyBuild !== 'kid') {
      if (z > 0 && y > 0.52 && y < 0.92) {
        const chestBell = Math.exp(-Math.pow((y - 0.73) / 0.14, 2));
        const chestWidth = Math.exp(-Math.pow(x / 0.24, 2));
        nz += 0.036 * chestBell * chestWidth;
      }
      if (bodyBuild === 'chubby' && z > 0 && y > 0.06 && y < 0.56) {
        const belly = Math.exp(-Math.pow((y - 0.30) / 0.18, 2)) * Math.exp(-Math.pow(x / 0.26, 2));
        nz += 0.095 * belly;
      }
    }

    pos.setZ(i, nz);
  }
  geo.computeVertexNormals();
  return geo;
}

function createSneaker(THREE, upperMat, soleMat) {
  const g = new THREE.Group();
  const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.084, 0.135, 14, 24), upperMat);
  body.rotation.x = Math.PI / 2;
  body.scale.set(1.02, 1.0, 0.78);
  body.position.set(0, 0.02, 0.04);
  body.castShadow = true;
  g.add(body);

  const sole = new THREE.Mesh(new THREE.CapsuleGeometry(0.09, 0.14, 12, 24), soleMat);
  sole.rotation.x = Math.PI / 2;
  sole.scale.set(1.04, 1.02, 0.30);
  sole.position.set(0, -0.03, 0.04);
  sole.castShadow = true;
  g.add(sole);

  return g;
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function createSculptedMaleHairGeo(THREE, style) {
  const geo = new THREE.SphereGeometry(0.402, 72, 54);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    const ang = Math.atan2(x, z);

    // Organic curved hairline across forehead
    let hLine = 0.19;
    if (style === 'comma_hair') {
      // Soft natural side-parted curtain dip
      hLine = 0.165 + 0.055 * Math.exp(-Math.pow((x + 0.05) / 0.10, 2)) + 0.02 * Math.sin(x * 7.0);
    } else if (style === 'modern_quiff') {
      hLine = 0.195 + 0.025 * Math.sin(x * 5.0 + 0.6);
    } else {
      // short_neat / bapak_part
      hLine = 0.205 + 0.028 * Math.exp(-Math.pow((x - 0.13) / 0.075, 2));
    }

    // Face & lower-jaw opening mask (tucked smoothly inside skull so hairline is crisp & clean)
    const frontFace = smoothstep(-0.04, 0.08, z) * smoothstep(hLine + 0.045, hLine - 0.035, y);
    const lowerChin = smoothstep(-0.14, -0.24, y) * smoothstep(-0.18, 0.05, z);
    const earCut = smoothstep(0.28, 0.36, Math.abs(x)) * smoothstep(0.05, -0.08, y) * smoothstep(-0.12, 0.04, z);
    const openMask = Math.max(frontFace, lowerChin, earCut);

    // Sculpt natural crown & top hairstyle volume (where hair is visible)
    const hairVis = 1.0 - openMask;
    if (hairVis > 0.01) {
      if (style === 'comma_hair') {
        const crown = smoothstep(0.12, 0.38, y);
        const fluff = 0.045 * crown + 0.018 * smoothstep(-0.05, 0.25, y);
        const softWave = 0.009 * Math.sin(ang * 8.0 + y * 5.0) * crown;
        const partGroove = -0.014 * Math.exp(-Math.pow((x + 0.05) / 0.055, 2)) * smoothstep(0.14, 0.36, y) * smoothstep(-0.05, 0.25, z);
        const r = Math.hypot(x, y, z) || 1;
        const delta = (fluff + softWave + partGroove) * hairVis;
        x += (x / r) * delta;
        y += (y / r) * delta + 0.022 * crown * hairVis;
        z += (z / r) * delta;
      } else if (style === 'modern_quiff') {
        const frontTop = smoothstep(0.16, 0.38, y) * smoothstep(-0.05, 0.25, z);
        const crown = smoothstep(0.10, 0.38, y);
        y += (0.068 * frontTop + 0.03 * crown) * hairVis;
        z += 0.035 * frontTop * hairVis;
      } else {
        // Neat classic bapak / office cut with sleek side-part
        const crown = smoothstep(0.15, 0.38, y);
        const partGroove = -0.012 * Math.exp(-Math.pow((x - 0.13) / 0.045, 2)) * crown;
        y += (0.022 * crown + partGroove) * hairVis;
      }
    }

    // Smoothly tuck opening vertices inside the skull (zero gaps, zero jagged edges!)
    const tuck = 1.0 - openMask * 0.26;
    pos.setXYZ(i, x * tuck, y * tuck + 0.035, z * tuck * 0.96 - 0.01);
  }

  geo.computeVertexNormals();
  return geo;
}

function createSculptedFemaleHairGeo(THREE, style) {
  const isBob = style === 'bob_cut';
  const pts = isBob
    ? [
        new THREE.Vector2(0.0, -0.33),
        new THREE.Vector2(0.24, -0.32),
        new THREE.Vector2(0.37, -0.26),
        new THREE.Vector2(0.425, -0.14),
        new THREE.Vector2(0.435, 0.02),
        new THREE.Vector2(0.42, 0.18),
        new THREE.Vector2(0.36, 0.32),
        new THREE.Vector2(0.22, 0.415),
        new THREE.Vector2(0.0, 0.445),
      ]
    : [
        // Smooth flowing shoulder-length silhouette tapering gracefully at the ends!
        new THREE.Vector2(0.0, -0.60),
        new THREE.Vector2(0.22, -0.58),
        new THREE.Vector2(0.35, -0.48),
        new THREE.Vector2(0.405, -0.32),
        new THREE.Vector2(0.43, -0.12),
        new THREE.Vector2(0.43, 0.08),
        new THREE.Vector2(0.41, 0.22),
        new THREE.Vector2(0.35, 0.34),
        new THREE.Vector2(0.22, 0.42),
        new THREE.Vector2(0.0, 0.448),
      ];

  const geo = new THREE.LatheGeometry(pts, 72);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    let x = pos.getX(i);
    let y = pos.getY(i);
    let z = pos.getZ(i);

    z *= 0.92;

    // Gentle silky wave along the hair length
    if (!isBob && y < 0.08) {
      const waveAmp = 0.016 * smoothstep(0.08, -0.45, y);
      x += Math.sign(x || 1) * waveAmp * Math.sin(y * 11.0);
    }

    // Subtle natural side-part groove at top crown
    const partGroove = -0.014 * Math.exp(-Math.pow((x + 0.06) / 0.05, 2)) * smoothstep(0.18, 0.42, y) * smoothstep(-0.10, 0.20, z);
    y += partGroove;

    // Smooth organic face & neck opening window on front (+Z)
    // Soft side-parted curtain bang curve across forehead
    const bangY = 0.175 + 0.058 * Math.exp(-Math.pow((x + 0.06) / 0.11, 2));
    // Face-framing width narrows softly around cheeks & opens cleanly around neck/chest
    const openHalfW = y > -0.18 ? 0.315 : 0.285 - 0.03 * smoothstep(-0.18, -0.55, y);

    const isFront = smoothstep(-0.02, 0.10, z);
    const belowBang = smoothstep(bangY + 0.04, bangY - 0.04, y);
    const insideWidth = smoothstep(openHalfW + 0.055, openHalfW - 0.045, Math.abs(x));
    const faceWindow = isFront * belowBang * insideWidth;

    if (faceWindow > 0.001) {
      // Smoothly sweep front-window vertices behind the face/neck so hair drapes cleanly on left, right, and back!
      const targetZ = y > -0.26 ? -0.14 : -0.20;
      z = z * (1.0 - faceWindow) + targetZ * faceWindow;
      // Keep neck/chest completely unobstructed
      if (y < -0.22) {
        x *= 1.0 - faceWindow * 0.15;
      }
    }

    pos.setXYZ(i, x, y + 0.025, z - 0.015);
  }

  geo.computeVertexNormals();
  return geo;
}

function buildHairOrHijab(THREE, headGroup, opts) {
  const { gender, hairStyle, hairHex, hijabHex, accentMat } = opts;
  const style = hijabHex ? 'hijab_modern' : hairStyle || (gender === 'female' ? 'long_wave' : 'comma_hair');

  if (style === 'hijab_modern' || hijabHex) {
    const hijabMat = new THREE.MeshStandardMaterial({
      color: hijabHex || '#f5f5f4',
      roughness: 0.68,
      side: THREE.DoubleSide,
    });
    const hoodGeo = new THREE.SphereGeometry(0.415, 44, 32, 0, Math.PI * 2, 0, Math.PI * 0.68);
    const hood = new THREE.Mesh(hoodGeo, hijabMat);
    hood.rotation.x = -Math.PI / 2;
    hood.position.set(0, 0.02, -0.02);
    hood.scale.set(1.01, 1.04, 1.02);
    hood.castShadow = true;
    headGroup.add(hood);

    const faceFrame = new THREE.Mesh(new THREE.TorusGeometry(0.345, 0.046, 16, 40), hijabMat);
    faceFrame.position.set(0, 0.02, 0.16);
    faceFrame.scale.set(0.99, 1.09, 0.72);
    faceFrame.castShadow = true;
    headGroup.add(faceFrame);

    const drapePts = [
      new THREE.Vector2(0.0, -0.76),
      new THREE.Vector2(0.32, -0.72),
      new THREE.Vector2(0.34, -0.58),
      new THREE.Vector2(0.31, -0.44),
      new THREE.Vector2(0.24, -0.34),
      new THREE.Vector2(0.19, -0.27),
    ];
    const drape = new THREE.Mesh(new THREE.LatheGeometry(drapePts, 36), hijabMat);
    drape.position.set(0, 0.0, 0.015);
    drape.scale.set(1.0, 1.0, 0.88);
    drape.castShadow = true;
    headGroup.add(drape);
    return;
  }

  const hairMat = new THREE.MeshStandardMaterial({
    color: hairHex,
    roughness: gender === 'female' ? 0.44 : 0.56,
    metalness: 0.04,
  });

  if (style === 'long_wave' || style === 'bob_cut') {
    const hairMesh = new THREE.Mesh(createSculptedFemaleHairGeo(THREE, style), hairMat);
    hairMesh.castShadow = true;
    hairMesh.receiveShadow = true;
    headGroup.add(hairMesh);
  } else if (style === 'high_ponytail') {
    const crownMesh = new THREE.Mesh(createSculptedMaleHairGeo(THREE, 'comma_hair'), hairMat);
    crownMesh.castShadow = true;
    headGroup.add(crownMesh);

    const scrunchie = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.026, 12, 24), accentMat);
    scrunchie.position.set(0.08, 0.28, -0.33);
    scrunchie.rotation.y = 0.35;
    headGroup.add(scrunchie);

    addTaperedHairLock(
      THREE,
      headGroup,
      [
        [0.08, 0.28, -0.33],
        [0.24, 0.22, -0.36],
        [0.35, -0.04, -0.28],
        [0.33, -0.36, -0.14],
        [0.25, -0.56, -0.04],
      ],
      hairMat,
      { radiusRoot: 0.065, radiusMid: 0.105, radiusTip: 0.008, flatRatio: 0.72 }
    );
  } else {
    const maleHairMesh = new THREE.Mesh(createSculptedMaleHairGeo(THREE, style), hairMat);
    maleHairMesh.castShadow = true;
    maleHairMesh.receiveShadow = true;
    headGroup.add(maleHairMesh);
  }
}

export function createPixarCharacter(THREE, opts = {}) {
  const {
    gender = 'male',
    bodyBuild = 'average', // 'slim' | 'average' | 'chubby' | 'kid'
    heightScale = bodyBuild === 'kid' ? 0.78 : 1.0,
    skinHex = '#eab690',
    outfitHex = gender === 'female' ? '#e11d48' : '#f97316',
    outfitPattern = gender === 'female' ? 'blazer' : 'jacket',
    outfitAccent = gender === 'female' ? '#fff1f2' : '#fef08a',
    pantsHex = gender === 'female' ? '#1e293b' : '#334155',
    shoeHex = '#ffffff',
    hairHex = '#231712',
    hairStyle = null,
    hijabHex = null,
    irisHex = '#4a2c1a',
    glasses = false,
    mustache = false,
    capHex = null,
  } = opts;

  const root = new THREE.Group();
  root.scale.setScalar(heightScale);

  const skinMat = new THREE.MeshStandardMaterial({ color: skinHex, roughness: 0.56, metalness: 0.0 });
  const blushMat = new THREE.MeshStandardMaterial({
    color: '#f472b6',
    roughness: 0.85,
    transparent: true,
    opacity: gender === 'female' || bodyBuild === 'kid' ? 0.24 : 0.10,
  });
  const hairMat = new THREE.MeshStandardMaterial({ color: hairHex, roughness: 0.54, metalness: 0.02 });
  const outfitTex = createClothTexture(THREE, outfitHex, outfitPattern, outfitAccent);
  const outfitMat = new THREE.MeshStandardMaterial({ map: outfitTex, roughness: 0.72, metalness: 0.02 });
  const sleeveMat =
    outfitPattern === 'floral' || outfitPattern === 'batik' || outfitPattern === 'striped'
      ? outfitMat
      : new THREE.MeshStandardMaterial({ color: outfitHex, roughness: 0.72, metalness: 0.02 });
  const accentMat = new THREE.MeshStandardMaterial({ color: outfitAccent, roughness: 0.58 });
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsHex, roughness: 0.76 });
  const beltMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.55 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: shoeHex, roughness: 0.36 });
  const soleMat = new THREE.MeshStandardMaterial({ color: '#334155', roughness: 0.65 });
  const lipMat = new THREE.MeshStandardMaterial({
    color: gender === 'female' ? '#cc6666' : '#b5675a',
    roughness: 0.48,
  });
  const mouthInsideMat = new THREE.MeshStandardMaterial({ color: '#5c141d', roughness: 0.75 });
  const tongueMat = new THREE.MeshStandardMaterial({ color: '#e07a7a', roughness: 0.6 });
  const teethMat = new THREE.MeshStandardMaterial({ color: '#f8fafc', roughness: 0.25 });

  // === SEAMLESS TAILORED LEGS & ROUNDED SNEAKERS ===
  const legSpread = gender === 'female' ? 0.125 : bodyBuild === 'chubby' ? 0.155 : 0.14;
  const legs = [];
  for (const side of [-1, 1]) {
    const legGroup = new THREE.Group();
    legGroup.position.set(side * legSpread, 0.88, 0);
    root.add(legGroup);

    const legScale = bodyBuild === 'chubby' ? 1.12 : 1.0;
    const legPts = [
      new THREE.Vector2(0.064 * legScale, -0.78),
      new THREE.Vector2(0.078 * legScale, -0.52),
      new THREE.Vector2(0.092 * legScale, -0.26),
      new THREE.Vector2(0.105 * legScale, 0.02),
    ];
    const legMesh = new THREE.Mesh(new THREE.LatheGeometry(legPts, 24), pantsMat);
    legMesh.castShadow = true;
    legGroup.add(legMesh);

    const shoe = createSneaker(THREE, shoeMat, soleMat);
    shoe.position.set(0, -0.81, 0.03);
    legGroup.add(shoe);

    legs.push(legGroup);
  }

  // === UPPER BODY ===
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = 0.84;
  root.add(bodyGroup);

  const torso = new THREE.Mesh(createTorsoGeometry(THREE, gender, bodyBuild), outfitMat);
  torso.castShadow = true;
  torso.receiveShadow = true;
  bodyGroup.add(torso);

  if (outfitPattern === 'blazer') {
    const vShape = new THREE.Shape();
    vShape.moveTo(-0.084, 0.14);
    vShape.lineTo(0.084, 0.14);
    vShape.lineTo(0.0, -0.13);
    vShape.closePath();
    const vGeo = new THREE.ExtrudeGeometry(vShape, { depth: 0.024, bevelEnabled: false });
    const innerV = new THREE.Mesh(vGeo, accentMat);
    innerV.position.set(0, 0.845, 0.178);
    innerV.rotation.x = -0.22;
    bodyGroup.add(innerV);
  } else if (outfitPattern === 'jacket') {
    addCurvedTube(
      THREE,
      bodyGroup,
      [
        [0, 0.04, 0.184],
        [0, 0.30, 0.198],
        [0, 0.62, 0.244],
        [0, 0.82, 0.264],
        [0, 0.98, 0.180],
      ],
      0.008,
      beltMat
    );
  } else if (outfitPattern === 'hoodie') {
    // Cute hoodie drawstrings
    for (const side of [-1, 1]) {
      addCurvedTube(
        THREE,
        bodyGroup,
        [
          [side * 0.055, 0.95, 0.165],
          [side * 0.062, 0.80, 0.225],
          [side * 0.060, 0.68, 0.242],
        ],
        0.008,
        accentMat
      );
    }
  }

  const collar = new THREE.Mesh(
    new THREE.TorusGeometry(gender === 'female' ? 0.102 : 0.115, 0.022, 14, 32),
    accentMat
  );
  collar.rotation.x = Math.PI / 2;
  collar.position.y = gender === 'female' ? 0.985 : 1.015;
  bodyGroup.add(collar);

  const neck = new THREE.Mesh(
    new THREE.CylinderGeometry(gender === 'female' ? 0.064 : 0.076, gender === 'female' ? 0.078 : 0.092, 0.22, 24),
    skinMat
  );
  neck.position.y = 1.09;
  bodyGroup.add(neck);

  // === SEAMLESS TAPERED GENDER-PROPORTIONED ARMS & HANDS ===
  function createArm(side) {
    const isFemale = gender === 'female';
    const rShoulder = isFemale ? 0.056 : 0.072;
    const rElbow = isFemale ? 0.048 : 0.060;
    const rWrist = isFemale ? 0.038 : 0.047;
    const upperLen = isFemale ? 0.28 : 0.30;
    const foreLen = isFemale ? 0.26 : 0.28;
    const shX = isFemale ? 0.215 : bodyBuild === 'chubby' ? 0.315 : 0.288;

    const shoulder = new THREE.Group();
    shoulder.position.set(side * shX, isFemale ? 0.83 : 0.845, 0);
    bodyGroup.add(shoulder);

    const deltoid = new THREE.Mesh(new THREE.SphereGeometry(rShoulder, 20, 16), sleeveMat);
    deltoid.scale.set(1.0, 0.96, 0.94);
    deltoid.castShadow = true;
    shoulder.add(deltoid);

    const upperPts = [
      new THREE.Vector2(rElbow, -upperLen),
      new THREE.Vector2((rElbow + rShoulder) * 0.5, -upperLen * 0.5),
      new THREE.Vector2(rShoulder, 0),
    ];
    const upperArm = new THREE.Mesh(new THREE.LatheGeometry(upperPts, 24), sleeveMat);
    upperArm.castShadow = true;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.y = -upperLen;
    shoulder.add(elbow);

    const elbowBlend = new THREE.Mesh(new THREE.SphereGeometry(rElbow, 18, 14), sleeveMat);
    elbow.add(elbowBlend);

    const forePts = [
      new THREE.Vector2(rWrist, -foreLen),
      new THREE.Vector2((rWrist + rElbow) * 0.52, -foreLen * 0.5),
      new THREE.Vector2(rElbow, 0),
    ];
    const forearm = new THREE.Mesh(new THREE.LatheGeometry(forePts, 24), sleeveMat);
    forearm.castShadow = true;
    elbow.add(forearm);

    const cuff = new THREE.Mesh(new THREE.TorusGeometry(rWrist + 0.002, 0.011, 10, 24), accentMat);
    cuff.rotation.x = Math.PI / 2;
    cuff.position.y = -foreLen + 0.008;
    elbow.add(cuff);

    const hand = new THREE.Group();
    hand.position.y = -foreLen - 0.012;
    const hScale = isFemale ? 0.86 : 1.02;

    const wrist = new THREE.Mesh(new THREE.CylinderGeometry(rWrist * 0.78, rWrist * 0.84, 0.032, 14), skinMat);
    wrist.position.y = -0.008;
    hand.add(wrist);

    const palm = new THREE.Mesh(new THREE.SphereGeometry(0.056 * hScale, 18, 16), skinMat);
    palm.scale.set(0.86, 1.16, 0.58);
    palm.position.y = -0.056 * hScale;
    palm.castShadow = true;
    hand.add(palm);

    const fingers = new THREE.Mesh(new THREE.CapsuleGeometry(0.034 * hScale, 0.048 * hScale, 10, 16), skinMat);
    fingers.scale.set(1.08, 1.0, 0.56);
    fingers.position.set(0, -0.105 * hScale, 0.006);
    fingers.castShadow = true;
    hand.add(fingers);

    const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.016 * hScale, 0.038 * hScale, 8, 12), skinMat);
    thumb.position.set(-side * 0.044 * hScale, -0.058 * hScale, 0.018);
    thumb.rotation.z = side * 0.48;
    hand.add(thumb);

    elbow.add(hand);
    return { shoulder, elbow, hand };
  }

  const leftArm = createArm(-1);
  const rightArm = createArm(1);

  // === SCULPTED PIXAR HEAD ===
  const headGroup = new THREE.Group();
  headGroup.position.set(0, 1.46, 0.02);
  bodyGroup.add(headGroup);

  const headMesh = new THREE.Mesh(createSculptedHeadGeometry(THREE), skinMat);
  headMesh.castShadow = true;
  headMesh.receiveShadow = true;
  headGroup.add(headMesh);

  if (!hijabHex) {
    for (const side of [-1, 1]) {
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.066, 18, 18), skinMat);
      ear.scale.set(0.50, 1.12, 0.80);
      ear.position.set(side * 0.352, -0.02, -0.02);
      headGroup.add(ear);
    }
  }

  const nose = new THREE.Mesh(new THREE.SphereGeometry(0.038, 18, 16), skinMat);
  nose.scale.set(1.0, 0.78, 1.18);
  nose.position.set(0, -0.052, 0.345);
  headGroup.add(nose);

  for (const side of [-1, 1]) {
    const blush = new THREE.Mesh(new THREE.SphereGeometry(0.062, 16, 12), blushMat);
    blush.scale.set(1.25, 0.62, 0.16);
    blush.position.set(side * 0.195, -0.088, 0.298);
    headGroup.add(blush);
  }

  // Friendly Recessed Stylized Eyes
  const eyeTex = createEyeTexture(THREE, irisHex);
  const eyeMat = new THREE.MeshStandardMaterial({ map: eyeTex, roughness: 0.16, metalness: 0.0 });
  const lashMat = new THREE.MeshStandardMaterial({ color: '#2b1b14', roughness: 0.6 });
  for (const side of [-1, 1]) {
    const eyePivot = new THREE.Group();
    eyePivot.position.set(side * 0.122, 0.025, 0.305);

    const eyeball = new THREE.Mesh(new THREE.SphereGeometry(0.068, 28, 28), eyeMat);
    eyeball.rotation.y = -Math.PI / 2;
    eyeball.scale.set(0.55, 1.06, 0.96);
    eyePivot.add(eyeball);

    const upperLidGeo = new THREE.SphereGeometry(0.072, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.34);
    const upperLid = new THREE.Mesh(upperLidGeo, skinMat);
    upperLid.scale.set(1.0, 1.06, 0.60);
    upperLid.rotation.x = -0.24;
    eyePivot.add(upperLid);

    addCurvedTube(
      THREE,
      eyePivot,
      [
        [-0.058, 0.036, 0.022],
        [0.0, 0.062, 0.038],
        [0.058, 0.036, 0.022],
      ],
      gender === 'female' ? 0.0075 : 0.0055,
      lashMat
    );
    headGroup.add(eyePivot);
  }

  // Soft Expressive Eyebrows
  const leftBrow = new THREE.Group();
  leftBrow.position.set(-0.122, 0.138, 0.312);
  addCurvedTube(
    THREE,
    leftBrow,
    [[-0.056, -0.008, -0.012], [0.0, 0.012, 0.008], [0.054, -0.003, 0.003]],
    gender === 'female' ? 0.009 : 0.014,
    hairMat
  );
  headGroup.add(leftBrow);

  const rightBrow = new THREE.Group();
  rightBrow.position.set(0.122, 0.138, 0.312);
  addCurvedTube(
    THREE,
    rightBrow,
    [[-0.054, -0.003, 0.003], [0.0, 0.012, 0.008], [0.056, -0.008, -0.012]],
    gender === 'female' ? 0.009 : 0.014,
    hairMat
  );
  headGroup.add(rightBrow);

  // Optional Mustache (Pak RT / Bapak-bapak!)
  if (mustache) {
    addTaperedHairLock(
      THREE,
      headGroup,
      [
        [-0.10, -0.125, 0.335],
        [-0.04, -0.108, 0.356],
        [0.0, -0.112, 0.362],
        [0.04, -0.108, 0.356],
        [0.10, -0.125, 0.335],
      ],
      hairMat,
      { radiusRoot: 0.010, radiusMid: 0.024, radiusTip: 0.010, flatRatio: 0.65 }
    );
  }

  // Optional Stylish Glasses
  if (glasses) {
    const frameMat = new THREE.MeshStandardMaterial({ color: '#1e293b', roughness: 0.32, metalness: 0.4 });
    const lensMat = new THREE.MeshStandardMaterial({
      color: '#e0f2fe',
      roughness: 0.05,
      transparent: true,
      opacity: 0.25,
    });
    for (const side of [-1, 1]) {
      const rim = new THREE.Mesh(new THREE.TorusGeometry(0.088, 0.010, 10, 28), frameMat);
      rim.position.set(side * 0.122, 0.026, 0.362);
      headGroup.add(rim);
      const lens = new THREE.Mesh(new THREE.CircleGeometry(0.084, 24), lensMat);
      lens.position.set(side * 0.122, 0.026, 0.360);
      headGroup.add(lens);
    }
    const bridge = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.072, 10), frameMat);
    bridge.rotation.z = Math.PI / 2;
    bridge.position.set(0, 0.032, 0.364);
    headGroup.add(bridge);
  }

  // Mouth
  const mouthGroup = new THREE.Group();
  mouthGroup.position.set(0, -0.172, 0.312);
  headGroup.add(mouthGroup);

  const smileArc = addCurvedTube(
    THREE,
    mouthGroup,
    [[-0.074, 0.016, -0.018], [-0.03, -0.012, 0.008], [0.03, -0.012, 0.008], [0.074, 0.016, -0.018]],
    0.010,
    lipMat
  );

  const openMouth = new THREE.Group();
  openMouth.visible = false;
  const cavity = new THREE.Mesh(new THREE.SphereGeometry(0.052, 18, 14), mouthInsideMat);
  cavity.scale.set(1.12, 0.76, 0.32);
  openMouth.add(cavity);
  const tongue = new THREE.Mesh(new THREE.SphereGeometry(0.028, 12, 10), tongueMat);
  tongue.scale.set(1.15, 0.55, 0.4);
  tongue.position.set(0, -0.018, 0.009);
  openMouth.add(tongue);
  const teeth = new THREE.Mesh(new THREE.CapsuleGeometry(0.009, 0.046, 6, 10), teethMat);
  teeth.rotation.z = Math.PI / 2;
  teeth.position.set(0, 0.020, 0.008);
  openMouth.add(teeth);
  const lipRing = new THREE.Mesh(new THREE.TorusGeometry(0.049, 0.006, 10, 24), lipMat);
  lipRing.scale.set(1.12, 0.76, 0.38);
  lipRing.position.z = 0.010;
  openMouth.add(lipRing);
  mouthGroup.add(openMouth);

  // Build modular hair or hijab (use neat short hair under baseball cap so nothing pokes through!)
  buildHairOrHijab(THREE, headGroup, {
    gender,
    hairStyle: capHex ? 'short_neat' : hairStyle,
    hairHex,
    hijabHex,
    accentMat,
  });

  // Optional Baseball Cap (for kurir / bocil / satpam!)
  if (capHex) {
    const capMat = new THREE.MeshStandardMaterial({ color: capHex, roughness: 0.62 });
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.435, 36, 22, 0, Math.PI * 2, 0, Math.PI * 0.50), capMat);
    dome.position.set(0, 0.09, -0.01);
    dome.rotation.x = -0.18;
    dome.scale.set(1.02, 1.06, 1.02);
    dome.castShadow = true;
    headGroup.add(dome);

    const visor = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.36, 0.026, 28, 1, false, -0.95, 1.9), capMat);
    visor.position.set(0, 0.165, 0.25);
    visor.rotation.x = 0.08;
    visor.scale.set(1.0, 1.0, 0.88);
    visor.castShadow = true;
    headGroup.add(visor);
  }

  // === FLOATING 3D COMIC EMOTION ICONS ABOVE HEAD ===
  const iconGroup = new THREE.Group();
  iconGroup.position.set(0, 0.68, 0.05);
  headGroup.add(iconGroup);

  const exclMat = new THREE.MeshStandardMaterial({ color: '#ef4444', emissive: '#b91c1c', emissiveIntensity: 0.25, roughness: 0.3 });
  const iconExcl = new THREE.Group();
  const exclBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.14, 8, 12), exclMat);
  exclBar.position.y = 0.09;
  const exclDot = new THREE.Mesh(new THREE.SphereGeometry(0.038, 12, 12), exclMat);
  exclDot.position.y = -0.05;
  iconExcl.add(exclBar, exclDot);
  iconExcl.visible = false;
  iconGroup.add(iconExcl);

  const questMat = new THREE.MeshStandardMaterial({ color: '#0ea5e9', emissive: '#0284c7', emissiveIntensity: 0.25, roughness: 0.3 });
  const iconQuest = new THREE.Group();
  const qArc = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.026, 10, 20, Math.PI * 1.35), questMat);
  qArc.position.y = 0.13;
  qArc.rotation.z = -0.35;
  const qDot = new THREE.Mesh(new THREE.SphereGeometry(0.032, 12, 12), questMat);
  qDot.position.y = -0.03;
  iconQuest.add(qArc, qDot);
  iconQuest.visible = false;
  iconGroup.add(iconQuest);

  const iconAngry = new THREE.Group();
  const angMat = new THREE.MeshStandardMaterial({ color: '#dc2626', emissive: '#991b1b', emissiveIntensity: 0.3, roughness: 0.3 });
  for (let a = 0; a < 4; a++) {
    const spike = new THREE.Mesh(new THREE.CapsuleGeometry(0.02, 0.08, 6, 10), angMat);
    const angle = (a / 4) * Math.PI * 2 + Math.PI / 4;
    spike.position.set(Math.cos(angle) * 0.06, 0.06 + Math.sin(angle) * 0.06, 0);
    spike.rotation.z = angle;
    iconAngry.add(spike);
  }
  iconAngry.visible = false;
  iconGroup.add(iconAngry);

  function setPose({
    expression = 'happy',
    talking = 0,
    wave = false,
    armPose = 'idle',
    walkSpeed = 0,
    bodyLean = 0,
    headShake = false,
    headNod = false,
    emotionIcon = 'none',
    t = 0,
  } = {}) {
    headGroup.rotation.y = Math.sin(t * 1.1) * 0.05;
    headGroup.rotation.z = Math.cos(t * 0.9) * 0.022;

    if (expression === 'shock') {
      leftBrow.position.y = 0.168;
      rightBrow.position.y = 0.168;
      leftBrow.rotation.z = 0.14;
      rightBrow.rotation.z = -0.14;
    } else if (expression === 'annoyed') {
      leftBrow.position.y = 0.125;
      rightBrow.position.y = 0.125;
      leftBrow.rotation.z = -0.22;
      rightBrow.rotation.z = 0.22;
    } else {
      leftBrow.position.y = 0.144;
      rightBrow.position.y = 0.144;
      leftBrow.rotation.z = 0.04;
      rightBrow.rotation.z = -0.04;
    }

    if (talking > 0.15 || expression === 'shock') {
      smileArc.visible = false;
      openMouth.visible = true;
      const openScale = expression === 'shock' ? 0.92 : 0.42 + talking * 0.52;
      openMouth.scale.set(expression === 'shock' ? 0.78 : 1.0, openScale, 1);
    } else {
      smileArc.visible = true;
      openMouth.visible = false;
    }

    // Body lean & head acting
    bodyGroup.rotation.x = bodyLean;
    if (headShake) {
      headGroup.rotation.y = Math.sin(t * 14) * 0.28;
    } else if (headNod) {
      headGroup.rotation.x = Math.sin(t * 10) * 0.16;
    } else {
      headGroup.rotation.x = -bodyLean * 0.4;
    }

    // Leg walk / run cycle
    if (walkSpeed > 0.05) {
      const stride = Math.sin(t * (6.5 + walkSpeed * 3.5)) * Math.min(0.65, 0.35 + walkSpeed * 0.25);
      legs[0].rotation.x = stride;
      legs[1].rotation.x = -stride;
      bodyGroup.position.y = 0.84 + Math.abs(Math.sin(t * (6.5 + walkSpeed * 3.5))) * 0.045;
    } else {
      legs[0].rotation.x = 0;
      legs[1].rotation.x = 0;
      bodyGroup.position.y = 0.84 + Math.sin(t * 2.4) * 0.012;
    }

    // Expressive arm poses!
    const pose = wave ? 'wave' : armPose;
    if (pose === 'wave') {
      leftArm.shoulder.rotation.set(-0.22, 0, -2.18);
      leftArm.elbow.rotation.set(-0.35, 0, -0.22 + Math.sin(t * 9) * 0.24);
      rightArm.shoulder.rotation.set(-0.18, 0, 0.16);
      rightArm.elbow.rotation.set(-0.48, 0, -0.08);
    } else if (pose === 'hold_box') {
      // Both arms bent forward holding a 3D package/prop
      leftArm.shoulder.rotation.set(-0.78, 0.24, -0.10);
      leftArm.elbow.rotation.set(-0.72, 0, 0.20);
      rightArm.shoulder.rotation.set(-0.78, -0.24, 0.10);
      rightArm.elbow.rotation.set(-0.72, 0, -0.20);
    } else if (pose === 'hands_up') {
      // Shocked / panicked hands raised high!
      const jitter = Math.sin(t * 16) * 0.10;
      leftArm.shoulder.rotation.set(-0.4, 0, -2.35 + jitter);
      leftArm.elbow.rotation.set(-0.45, 0, -0.25);
      rightArm.shoulder.rotation.set(-0.4, 0, 2.35 - jitter);
      rightArm.elbow.rotation.set(-0.45, 0, 0.25);
    } else if (pose === 'point') {
      // Expressive pointing/arguing gesture
      const jab = Math.sin(t * 11) * 0.16;
      leftArm.shoulder.rotation.set(-1.15 + jab, 0.18, -0.15);
      leftArm.elbow.rotation.set(-0.22, 0, 0.05);
      rightArm.shoulder.rotation.set(0.10, 0, 0.42);
      rightArm.elbow.rotation.set(-0.95, 0, -0.35);
    } else if (pose === 'akimbo') {
      // Hands on hips (annoyed / sassy / bossy!)
      leftArm.shoulder.rotation.set(0.08, 0, -0.48);
      leftArm.elbow.rotation.set(-0.18, 0, 0.92);
      rightArm.shoulder.rotation.set(0.08, 0, 0.48);
      rightArm.elbow.rotation.set(-0.18, 0, -0.92);
    } else if (pose === 'check_phone') {
      // Looking down at smartphone held in front
      rightArm.shoulder.rotation.set(-0.82, -0.25, 0.14);
      rightArm.elbow.rotation.set(-0.98, 0, -0.20);
      leftArm.shoulder.rotation.set(-0.22, 0.1, -0.14);
      leftArm.elbow.rotation.set(-0.45, 0, 0.08);
      headGroup.rotation.x = 0.22;
    } else if (pose === 'hold_item') {
      // Right hand raised holding coffee / money / pan / broom
      rightArm.shoulder.rotation.set(-0.95 + Math.sin(t * 5) * 0.1, -0.12, 0.12);
      rightArm.elbow.rotation.set(-0.65, 0, -0.10);
      leftArm.shoulder.rotation.set(0.05, 0, -0.18);
      leftArm.elbow.rotation.set(-0.25, 0, 0.08);
    } else if (pose === 'explain') {
      // Animated storytelling hand gestures
      const g1 = Math.sin(t * 6.5) * 0.24;
      const g2 = Math.cos(t * 6.5) * 0.24;
      leftArm.shoulder.rotation.set(-0.62 + g1, 0.20, -0.26);
      leftArm.elbow.rotation.set(-0.78, 0, 0.12);
      rightArm.shoulder.rotation.set(-0.62 + g2, -0.20, 0.26);
      rightArm.elbow.rotation.set(-0.78, 0, -0.12);
    } else if (walkSpeed > 0.05) {
      const swing = Math.sin(t * (6.5 + walkSpeed * 3.5)) * 0.45;
      leftArm.shoulder.rotation.set(-swing, 0, -0.14);
      leftArm.elbow.rotation.set(-0.35, 0, 0.04);
      rightArm.shoulder.rotation.set(swing, 0, 0.14);
      rightArm.elbow.rotation.set(-0.35, 0, -0.04);
    } else {
      leftArm.shoulder.rotation.set(0.05, 0, -0.14);
      leftArm.elbow.rotation.set(-0.18, 0, 0.06);
      rightArm.shoulder.rotation.set(0.05, 0, 0.14);
      rightArm.elbow.rotation.set(-0.18, 0, -0.06);
    }

    // Floating 3D comic emotion icons above head!
    iconExcl.visible = emotionIcon === 'exclamation';
    iconQuest.visible = emotionIcon === 'question';
    iconAngry.visible = emotionIcon === 'angry';
    if (emotionIcon !== 'none') {
      iconGroup.position.y = 0.68 + Math.abs(Math.sin(t * 7)) * 0.09;
      iconGroup.rotation.y = Math.sin(t * 3.5) * 0.22;
    }
  }

  return { root, bodyGroup, headGroup, leftArm, rightArm, legs, setPose };
}
