/**
 * Viral 2D-in-3D Cartoon Character Card Engine for Three.js
 * Style: Crisp hand-drawn 2D outlined cartoon characters (plum-dark ink #201628,
 * bean head, expressive cartoon faces, stick limbs, illustrated props) standing in
 * a real 3D toon-outlined Three.js world — inspired by viral 2D-in-3D YouTube Shorts.
 */

export const INK = '#201628';

function drawBeanHeadPath(ctx, cx, cy, rw, rh) {
  ctx.beginPath();
  ctx.moveTo(cx, cy - rh);
  ctx.bezierCurveTo(cx + rw * 0.85, cy - rh, cx + rw, cy - rh * 0.35, cx + rw * 0.96, cy + rh * 0.18);
  ctx.bezierCurveTo(cx + rw * 0.92, cy + rh * 0.78, cx + rw * 0.48, cy + rh, cx, cy + rh);
  ctx.bezierCurveTo(cx - rw * 0.48, cy + rh, cx - rw * 0.92, cy + rh * 0.78, cx - rw * 0.96, cy + rh * 0.18);
  ctx.bezierCurveTo(cx - rw, cy - rh * 0.35, cx - rw * 0.85, cy - rh, cx, cy - rh);
  ctx.closePath();
}

function strokePolyline(ctx, pts, width = 12, color = INK) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.beginPath();
  pts.forEach(([x, y], i) => (i === 0 ? ctx.moveTo(x, y) : ctx.lineTo(x, y)));
  ctx.stroke();
  ctx.restore();
}

function fillDot(ctx, x, y, r, color = INK) {
  ctx.save();
  ctx.fillStyle = color;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function drawProp(ctx, prop, hx, hy) {
  ctx.save();
  ctx.translate(hx, hy);
  ctx.strokeStyle = INK;
  ctx.lineWidth = 7;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';

  if (prop === 'phone') {
    ctx.rotate(-0.18);
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.roundRect(-24, -68, 48, 82, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(-17, -58, 34, 58);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(-12, -52, 10, 14);
  } else if (prop === 'coffee') {
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(-24, -46);
    ctx.lineTo(24, -46);
    ctx.lineTo(18, 10);
    ctx.lineTo(-18, 10);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#b45309';
    ctx.fillRect(-21, -28, 42, 18);
    ctx.strokeRect(-21, -28, 42, 18);
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.roundRect(-28, -56, 56, 12, 5);
    ctx.fill();
    ctx.stroke();
    // Cute rising steam curl
    ctx.strokeStyle = 'rgba(255,255,255,0.85)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(-6, -64);
    ctx.quadraticCurveTo(-14, -80, -4, -92);
    ctx.moveTo(8, -66);
    ctx.quadraticCurveTo(16, -82, 6, -94);
    ctx.stroke();
  } else if (prop === 'package') {
    ctx.fillStyle = '#d9822b';
    ctx.beginPath();
    ctx.roundRect(-72, -62, 144, 108, 10);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fde68a';
    ctx.fillRect(-18, -62, 36, 108);
    ctx.strokeRect(-18, -62, 36, 108);
    ctx.fillStyle = '#fef3c7';
    ctx.fillRect(26, -34, 34, 24);
    ctx.strokeRect(26, -34, 34, 24);
  } else if (prop === 'money') {
    ctx.rotate(-0.15);
    for (let i = 0; i < 3; i++) {
      ctx.fillStyle = '#fb7185';
      ctx.fillRect(-16 + i * 6, -54 - i * 12, 92, 42);
      ctx.strokeRect(-16 + i * 6, -54 - i * 12, 92, 42);
    }
    ctx.fillStyle = '#fff1f2';
    ctx.beginPath();
    ctx.arc(42, -57, 11, 0, Math.PI * 2);
    ctx.fill();
  } else if (prop === 'broom') {
    ctx.rotate(0.28);
    ctx.strokeStyle = '#92400e';
    ctx.lineWidth = 12;
    ctx.beginPath();
    ctx.moveTo(0, -150);
    ctx.lineTo(0, 120);
    ctx.stroke();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.strokeRect(-6, -150, 12, 270);
    ctx.fillStyle = '#334155';
    ctx.beginPath();
    ctx.moveTo(-14, 110);
    ctx.lineTo(14, 110);
    ctx.lineTo(44, 185);
    ctx.lineTo(-44, 185);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else if (prop === 'pan') {
    ctx.rotate(-0.25);
    ctx.fillStyle = '#334155';
    ctx.fillRect(-8, -95, 16, 100);
    ctx.strokeRect(-8, -95, 16, 100);
    ctx.beginPath();
    ctx.arc(0, -135, 48, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#64748b';
    ctx.beginPath();
    ctx.arc(0, -135, 34, 0, Math.PI * 2);
    ctx.fill();
  } else if (prop === 'paper') {
    ctx.rotate(-0.12);
    ctx.fillStyle = '#fdfbf2';
    ctx.fillRect(-12, -110, 92, 116);
    ctx.strokeRect(-12, -110, 92, 116);
    ctx.fillStyle = '#dc2626';
    ctx.fillRect(4, -92, 60, 14);
    ctx.fillStyle = '#64748b';
    for (let i = 0; i < 4; i++) ctx.fillRect(4, -64 + i * 16, 56, 5);
  }
  ctx.restore();
}

export function drawCartoonPerson(canvas, spec, state = {}) {
  const ctx = canvas.getContext('2d');
  const W = canvas.width;
  const H = canvas.height;
  ctx.clearRect(0, 0, W, H);

  const cx = W * 0.5;
  const isKid = spec.bodyBuild === 'kid';
  const isFemale = spec.gender === 'female';
  const chubby = spec.bodyBuild === 'chubby';
  const walk = state.walkPhase || 0;
  const pose = state.pose || 'idle';
  const expr = state.expr || 'neutral';
  const mouthOpen = state.mouth || 0;
  const gaze = state.gaze || 0; // -1 left, 0 center, +1 right

  const skin = spec.skinHex || '#f6d5b8';
  const outfit = spec.outfitHex || (isFemale ? '#e11d48' : '#2563eb');
  const accent = spec.outfitAccent || '#fef08a';
  const pants = spec.pantsHex || '#1e293b';
  const hair = spec.hairHex || '#1e1620';
  const hijab = spec.hijabHex || null;

  ctx.save();
  if (isKid) {
    ctx.translate(cx, H);
    ctx.scale(0.80, 0.80);
    ctx.translate(-cx, -H);
  }

  // Coordinates inside 600x1000 canvas (feet sit cleanly near y = 965)
  const footY = 955;
  const hipY = 695;
  const topY = 445;
  const headY = 305;
  const sw = chubby ? 104 : isFemale ? 74 : 88;
  const hw = chubby ? 108 : isFemale ? 94 : 82;

  // === 1. LEGS & SHOES (Crisp expressive cartoon stick legs!) ===
  const stride = Math.sin(walk) * (pose === 'run' ? 88 : 54);
  const liftL = Math.max(0, Math.cos(walk)) * (pose === 'run' ? 38 : 18);
  const liftR = Math.max(0, -Math.cos(walk)) * (pose === 'run' ? 38 : 18);
  const hipL = [cx - 34, hipY - 8];
  const hipR = [cx + 34, hipY - 8];
  const kneeL = [cx - 38 - stride * 0.45, (hipY + footY) * 0.5 - liftL * 0.4];
  const kneeR = [cx + 38 + stride * 0.45, (hipY + footY) * 0.5 - liftR * 0.4];
  const footL = [cx - 42 - stride, footY - liftL];
  const footR = [cx + 42 + stride, footY - liftR];

  strokePolyline(ctx, [hipL, kneeL, footL], 18, INK);
  strokePolyline(ctx, [hipR, kneeR, footR], 18, INK);

  // Cute outlined cartoon shoes
  for (const [fx, fy, dir] of [[footL[0], footL[1], -1], [footR[0], footR[1], 1]]) {
    ctx.fillStyle = spec.shoeHex || '#ffffff';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;
    ctx.beginPath();
    ctx.ellipse(fx + dir * 14, fy, 30, 15, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  // === 2. BACK HAIR (For long female hair, drawn behind torso & head) ===
  if (!hijab && isFemale && (spec.hairStyle === 'long_wave' || spec.hairStyle === 'bob_cut')) {
    const hBot = spec.hairStyle === 'bob_cut' ? headY + 135 : headY + 235;
    ctx.fillStyle = hair;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.moveTo(cx - 124, headY - 20);
    ctx.quadraticCurveTo(cx - 148, (headY + hBot) * 0.5, cx - 118, hBot);
    ctx.quadraticCurveTo(cx, hBot + 36, cx + 118, hBot);
    ctx.quadraticCurveTo(cx + 148, (headY + hBot) * 0.5, cx + 124, headY - 20);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // === 3. TORSO / CLOTHING (Crisp cartoon bean/A-line body with rich patterns!) ===
  ctx.save();
  ctx.fillStyle = outfit;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 9;
  ctx.beginPath();
  if (isFemale) {
    // Stylized feminine A-line dress / tunic / blazer
    ctx.moveTo(cx - sw, topY + 14);
    ctx.quadraticCurveTo(cx - sw + 10, (topY + hipY) * 0.48, cx - hw, hipY + 16);
    ctx.quadraticCurveTo(cx, hipY + 34, cx + hw, hipY + 16);
    ctx.quadraticCurveTo(cx + sw - 10, (topY + hipY) * 0.48, cx + sw, topY + 14);
    ctx.quadraticCurveTo(cx, topY - 24, cx - sw, topY + 14);
  } else {
    // Classic rounded cartoon torso (wider if chubby)
    ctx.moveTo(cx - sw, topY + 14);
    ctx.quadraticCurveTo(cx - hw - 10, (topY + hipY) * 0.55, cx - hw + 10, hipY + 12);
    ctx.quadraticCurveTo(cx, hipY + 26, cx + hw - 10, hipY + 12);
    ctx.quadraticCurveTo(cx + hw + 10, (topY + hipY) * 0.55, cx + sw, topY + 14);
    ctx.quadraticCurveTo(cx, topY - 24, cx - sw, topY + 14);
  }
  ctx.closePath();
  ctx.fill();

  // Clip patterns neatly inside torso!
  ctx.save();
  ctx.clip();
  const pat = spec.outfitPattern || 'solid';
  if (pat === 'jacket') {
    ctx.fillStyle = accent;
    ctx.fillRect(cx - 140, topY + 110, 280, 32);
    ctx.strokeStyle = INK;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.moveTo(cx, topY - 20);
    ctx.lineTo(cx, hipY + 35);
    ctx.stroke();
  } else if (pat === 'blazer') {
    ctx.fillStyle = accent;
    ctx.beginPath();
    ctx.moveTo(cx - 34, topY - 6);
    ctx.lineTo(cx, topY + 115);
    ctx.lineTo(cx + 34, topY - 6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.stroke();
  } else if (pat === 'batik') {
    ctx.strokeStyle = accent;
    ctx.lineWidth = 5;
    for (let y = topY + 30; y < hipY + 20; y += 54) {
      for (let x = cx - 90; x <= cx + 90; x += 60) {
        ctx.beginPath();
        ctx.moveTo(x, y - 18);
        ctx.lineTo(x + 20, y);
        ctx.lineTo(x, y + 18);
        ctx.lineTo(x - 20, y);
        ctx.closePath();
        ctx.stroke();
        fillDot(ctx, x, y, 5, '#fef3c7');
      }
    }
  } else if (pat === 'floral') {
    for (const [ox, oy] of [[-46, 70], [42, 95], [-24, 165], [52, 195], [-58, 225]]) {
      ctx.fillStyle = accent;
      for (let k = 0; k < 5; k++) {
        const a = (k / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(cx + ox + Math.cos(a) * 11, topY + oy + Math.sin(a) * 11, 7, 0, Math.PI * 2);
        ctx.fill();
      }
      fillDot(ctx, cx + ox, topY + oy, 5, '#fffbeb');
    }
  } else if (pat === 'striped') {
    ctx.fillStyle = accent;
    for (let y = topY + 26; y < hipY + 20; y += 44) {
      ctx.fillRect(cx - 140, y, 280, 16);
    }
  } else if (pat === 'hoodie') {
    strokePolyline(ctx, [[cx - 22, topY + 12], [cx - 24, topY + 95]], 6, accent);
    strokePolyline(ctx, [[cx + 22, topY + 12], [cx + 24, topY + 95]], 6, accent);
  }
  // Subtle lower cel-shadow inside clothes for depth!
  ctx.fillStyle = 'rgba(20, 12, 36, 0.14)';
  ctx.fillRect(cx - 150, hipY - 36, 300, 80);
  ctx.restore();

  // Crisp outer ink outline on torso
  ctx.stroke();
  ctx.restore();

  // === 4. EXPRESSIVE 2D ARMS & ILLUSTRATED PROPS ===
  const sL = [cx - sw + 6, topY + 34];
  const sR = [cx + sw - 6, topY + 34];
  const armSwing = Math.sin(walk) * 42;
  const at = (dx, dy) => [cx + dx, topY + dy];
  let hl, hr, el, er;

  switch (pose) {
    case 'point':
      hl = at(-sw - 14, 185);
      hr = at(sw + 125, 20);
      break;
    case 'cheer':
    case 'hands_up':
      hl = at(-sw - 85, -105);
      hr = at(sw + 85, -105);
      break;
    case 'akimbo':
      hl = at(-hw + 14, 155);
      hr = at(hw - 14, 155);
      el = at(-sw - 68, 95);
      er = at(sw + 68, 95);
      break;
    case 'explain':
      hl = at(-sw - 65, 65 + Math.sin(walk * 2) * 20);
      hr = at(sw + 75, 45 - Math.sin(walk * 2) * 20);
      break;
    case 'phone':
    case 'check_phone':
      hl = at(-sw - 12, 185);
      hr = at(58, -10);
      break;
    case 'coffee':
    case 'hold_item':
    case 'pan':
    case 'money':
    case 'broom':
    case 'paper':
      hl = at(-sw - 16, 180);
      hr = at(sw + 88, 65);
      break;
    case 'package':
    case 'hold_box':
      hl = at(-64, 92);
      hr = at(64, 92);
      break;
    case 'wave':
      hl = at(-sw - 95, -95);
      hr = at(sw + 22, 185);
      break;
    case 'hide_face':
      hl = at(-46, -120);
      hr = at(46, -120);
      break;
    case 'run':
      hl = at(-sw - 45 - armSwing, 120);
      hr = at(sw + 45 + armSwing, 120);
      break;
    default:
      hl = at(-sw - 22 - armSwing * 0.4, 195);
      hr = at(sw + 22 + armSwing * 0.4, 195);
  }
  if (!el) el = [(sL[0] + hl[0]) * 0.5 - 24, (sL[1] + hl[1]) * 0.5 + 16];
  if (!er) er = [(sR[0] + hr[0]) * 0.5 + 24, (sR[1] + hr[1]) * 0.5 + 16];

  const activeProp = state.prop && state.prop !== 'none' ? state.prop : null;
  if (activeProp === 'package') {
    drawProp(ctx, 'package', cx, topY + 95);
  }

  strokePolyline(ctx, [sL, el, hl], 14, INK);
  strokePolyline(ctx, [sR, er, hr], 14, INK);
  fillDot(ctx, hl[0], hl[1], 13, INK);
  fillDot(ctx, hr[0], hr[1], 13, INK);

  if (activeProp && activeProp !== 'package') {
    drawProp(ctx, activeProp, hr[0], hr[1]);
  }

  // === 5. BEAN HEAD + HIJAB / HAIRSTYLES (CRISP 2D INK ILLUSTRATION!) ===
  const rw = 122;
  const rh = 114;
  const hcx = cx + (state.headTilt || 0) * 14;
  const hcy = headY;

  if (hijab) {
    // Outer soft hijab hood + shoulder drape (super cute Indonesian cartoon hijab!)
    ctx.fillStyle = hijab;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 9;
    // Shoulder shawl drape
    ctx.beginPath();
    ctx.moveTo(hcx - 108, hcy + 65);
    ctx.quadraticCurveTo(hcx - 122, topY + 75, hcx - 88, topY + 108);
    ctx.quadraticCurveTo(hcx, topY + 132, hcx + 88, topY + 108);
    ctx.quadraticCurveTo(hcx + 122, topY + 75, hcx + 108, hcy + 65);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Rounded hijab head wrap
    drawBeanHeadPath(ctx, hcx, hcy - 2, rw + 22, rh + 20);
    ctx.fill();
    ctx.stroke();
  }

  // Face bean
  ctx.fillStyle = skin;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 9;
  drawBeanHeadPath(ctx, hcx, hcy, rw, rh);
  ctx.fill();
  ctx.stroke();

  // Hair / Hat on top of bean head (ZERO awkward 3D clipping — crisp cartoon silhouette!)
  if (!hijab) {
    const hs = spec.hairStyle || (isFemale ? 'long_wave' : 'comma_hair');
    ctx.fillStyle = hair;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 8;

    if (hs === 'bun') {
      ctx.beginPath();
      ctx.arc(hcx, hcy - rh - 22, 42, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    if (hs === 'high_ponytail') {
      ctx.beginPath();
      ctx.moveTo(hcx + 55, hcy - rh + 12);
      ctx.quadraticCurveTo(hcx + 150, hcy - 90, hcx + 148, hcy + 55);
      ctx.quadraticCurveTo(hcx + 115, hcy + 85, hcx + 105, hcy - 10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }

    // Main top hair bangs / crown cap
    ctx.beginPath();
    if (hs === 'bapak_part' || hs === 'short_neat') {
      ctx.moveTo(hcx - rw + 4, hcy - 22);
      ctx.bezierCurveTo(hcx - rw - 6, hcy - rh - 18, hcx + rw + 6, hcy - rh - 18, hcx + rw - 4, hcy - 22);
      ctx.quadraticCurveTo(hcx + 42, hcy - 78, hcx - 25, hcy - 52);
      ctx.quadraticCurveTo(hcx - 75, hcy - 65, hcx - rw + 4, hcy - 22);
    } else if (hs === 'long_wave' || hs === 'bob_cut' || hs === 'high_ponytail' || hs === 'bun') {
      ctx.moveTo(hcx - rw - 4, hcy + 6);
      ctx.bezierCurveTo(hcx - rw - 14, hcy - rh - 24, hcx + rw + 14, hcy - rh - 24, hcx + rw + 4, hcy + 6);
      ctx.quadraticCurveTo(hcx + 52, hcy - 68, hcx - 10, hcy - 44);
      ctx.quadraticCurveTo(hcx - 78, hcy - 66, hcx - rw - 4, hcy + 6);
    } else {
      // 'comma_hair' / 'modern_quiff' — fluffy cute cartoon tuft!
      ctx.moveTo(hcx - rw, hcy - 10);
      ctx.bezierCurveTo(hcx - rw - 18, hcy - rh - 32, hcx + 20, hcy - rh - 42, hcx + rw + 14, hcy - rh + 10);
      ctx.quadraticCurveTo(hcx + rw + 6, hcy - 18, hcx + rw - 2, hcy - 10);
      ctx.quadraticCurveTo(hcx + 48, hcy - 62, hcx + 6, hcy - 36);
      ctx.quadraticCurveTo(hcx - 48, hcy - 72, hcx - rw, hcy - 10);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Optional Baseball Cap / Peci
    if (spec.capHex) {
      ctx.fillStyle = spec.capHex;
      ctx.beginPath();
      ctx.arc(hcx, hcy - 44, rw + 6, Math.PI, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(hcx + 45, hcy - 44, 92, 18, 0.06, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
  }

  // === 6. SUPER EXPRESSIVE VIRAL CARTOON FACE (EYES, BROWS, GLASSES, MUSTACHE, MOUTH) ===
  const ex = 36;
  const ey = hcy - 2;
  const blink = Boolean(state.blink);
  const gazePx = gaze * 10;

  for (const side of [-1, 1]) {
    const px = hcx + side * ex + gazePx;
    if (blink || expr === 'happy' || expr === 'grin') {
      strokePolyline(
        ctx,
        expr === 'happy' || expr === 'grin'
          ? [[px - 16, ey + 5], [px, ey - 10], [px + 16, ey + 5]]
          : [[px - 15, ey], [px + 15, ey]],
        7
      );
    } else if (expr === 'shocked' || expr === 'wow') {
      ctx.fillStyle = '#ffffff';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.arc(px, ey, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      fillDot(ctx, px + gazePx * 0.25, ey, 8, INK);
    } else if (expr === 'suspicious') {
      fillDot(ctx, px, ey + 4, 10, INK);
      strokePolyline(ctx, [[px - 20, ey - 8], [px + 20, ey - 8]], 7);
    } else if (expr === 'embarrassed') {
      strokePolyline(ctx, [[px - 15, ey + 6], [px + 15, ey - 2]], 7);
    } else {
      // Classic clean expressive cartoon dot eyes (zero uncanny creepiness!)
      fillDot(ctx, px, ey, 12, INK);
    }
  }

  // Eyebrows
  const by = ey - 38;
  if (expr === 'angry') {
    strokePolyline(ctx, [[hcx - 56, by - 6], [hcx - 16, by + 12]], 8);
    strokePolyline(ctx, [[hcx + 16, by + 12], [hcx + 56, by - 6]], 8);
  } else if (expr === 'shocked' || expr === 'wow') {
    strokePolyline(ctx, [[hcx - 54, by - 14], [hcx - 18, by - 22]], 7);
    strokePolyline(ctx, [[hcx + 18, by - 22], [hcx + 54, by - 14]], 7);
  } else if (expr === 'smug' || expr === 'suspicious') {
    strokePolyline(ctx, [[hcx - 54, by + 4], [hcx - 18, by - 4]], 7);
    strokePolyline(ctx, [[hcx + 18, by - 14], [hcx + 54, by - 4]], 7);
  } else if (expr === 'worried' || expr === 'embarrassed') {
    strokePolyline(ctx, [[hcx - 54, by + 6], [hcx - 18, by - 8]], 7);
    strokePolyline(ctx, [[hcx + 18, by - 8], [hcx + 54, by + 6]], 7);
  } else {
    strokePolyline(ctx, [[hcx - 52, by], [hcx - 20, by - 4]], 7);
    strokePolyline(ctx, [[hcx + 20, by - 4], [hcx + 52, by]], 7);
  }

  // Optional Glasses (crisp cartoon round frames!)
  if (spec.glasses) {
    ctx.strokeStyle = INK;
    ctx.lineWidth = 7;
    ctx.fillStyle = 'rgba(224, 242, 254, 0.25)';
    for (const side of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(hcx + side * ex, ey, 28, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }
    strokePolyline(ctx, [[hcx - 8, ey], [hcx + 8, ey]], 6);
  }

  // Optional Mustache (Bapak-bapak / Pak RT!)
  if (spec.mustache) {
    ctx.fillStyle = hair;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(hcx, ey + 28);
    ctx.quadraticCurveTo(hcx - 24, ey + 22, hcx - 38, ey + 42);
    ctx.quadraticCurveTo(hcx - 16, ey + 44, hcx, ey + 37);
    ctx.quadraticCurveTo(hcx + 16, ey + 44, hcx + 38, ey + 42);
    ctx.quadraticCurveTo(hcx + 24, ey + 22, hcx, ey + 28);
    ctx.fill();
    ctx.stroke();
  }

  // Anime sweat drop / embarrassment blush when shocked or embarrassed
  if (expr === 'embarrassed' || expr === 'worried') {
    ctx.fillStyle = '#7dd3fc';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(hcx + 96, ey - 50);
    ctx.quadraticCurveTo(hcx + 114, ey - 18, hcx + 96, ey - 10);
    ctx.quadraticCurveTo(hcx + 78, ey - 18, hcx + 96, ey - 50);
    ctx.fill();
    ctx.stroke();
  }

  // Expressive Cartoon Mouth (synced to REAL audio waveform!)
  const my = ey + 56;
  if (mouthOpen > 0.16 || expr === 'shocked' || expr === 'wow') {
    const mh = expr === 'shocked' || expr === 'wow' ? 28 : 12 + mouthOpen * 24;
    const mw = expr === 'shocked' ? 20 : 26;
    ctx.fillStyle = '#7f1d1d';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.ellipse(hcx, my, mw, mh, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#fb7185';
    ctx.beginPath();
    ctx.ellipse(hcx, my + mh * 0.45, mw * 0.55, mh * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (expr === 'angry' || expr === 'worried') {
    strokePolyline(ctx, [[hcx - 24, my + 8], [hcx, my - 4], [hcx + 24, my + 8]], 7);
  } else if (expr === 'happy' || expr === 'grin' || expr === 'smug') {
    strokePolyline(ctx, [[hcx - 28, my - 4], [hcx, my + 16], [hcx + 28, my - 4]], 7);
  } else {
    strokePolyline(ctx, [[hcx - 18, my + 2], [hcx + 18, my + 2]], 7);
  }

  ctx.restore();
}

export class CartoonCharacterCard {
  constructor(THREE, scene, spec) {
    this.THREE = THREE;
    this.spec = spec;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 600;
    this.canvas.height = 1000;
    this.tex = new THREE.CanvasTexture(this.canvas);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.minFilter = THREE.LinearFilter;

    // 2D character card stands at 1.92m tall, receives scene light tint & skips 3D ink pass via layer 1
    this.mat = new THREE.MeshBasicMaterial({
      map: this.tex,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      color: new THREE.Color('#ffffff'),
    });
    this.maskMat = new THREE.MeshBasicMaterial({
      map: this.tex,
      alphaTest: 0.35,
      color: 0x000000,
      side: THREE.DoubleSide,
    });

    const geo = new THREE.PlaneGeometry(1.18, 1.96);
    geo.translate(0, 0.98, 0);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.layers.set(1);
    this.mesh.userData.mask = this.maskMat;

    // Soft grounded shadow oval beneath feet
    const shCanvas = document.createElement('canvas');
    shCanvas.width = 128;
    shCanvas.height = 128;
    const sctx = shCanvas.getContext('2d');
    const sg = sctx.createRadialGradient(64, 64, 6, 64, 64, 58);
    sg.addColorStop(0, 'rgba(20, 14, 42, 0.45)');
    sg.addColorStop(1, 'rgba(20, 14, 42, 0)');
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 128, 128);
    const shTex = new THREE.CanvasTexture(shCanvas);
    this.blob = new THREE.Mesh(
      new THREE.PlaneGeometry(0.92, 0.52),
      new THREE.MeshBasicMaterial({ map: shTex, transparent: true, depthWrite: false })
    );
    this.blob.rotation.x = -Math.PI / 2;
    this.blob.position.y = 0.015;
    this.blob.layers.set(1);
    this.blob.userData.mask = new THREE.MeshBasicMaterial({ visible: false });

    this.group = new THREE.Group();
    this.group.add(this.mesh, this.blob);
    scene.add(this.group);
    this._lastKey = '';
  }

  update(t, camera, state = {}, tintColor = null) {
    if (tintColor) this.mat.color.copy(tintColor);
    const blink = (t + (this.spec._seed || 0)) % 3.8 > 3.66;
    const qMouth = Math.round((state.mouth || 0) * 5) / 5;
    const qWalk = Math.round((state.walkPhase || 0) * 4) / 4;
    const key = `${state.expr}|${state.pose}|${state.prop}|${qMouth}|${qWalk}|${blink}|${state.gaze || 0}`;
    if (key !== this._lastKey) {
      drawCartoonPerson(this.canvas, this.spec, { ...state, blink, mouth: qMouth, walkPhase: qWalk });
      this.tex.needsUpdate = true;
      this._lastKey = key;
    }

    const pos = state.pos || [0, 0, 0];
    const bob = state.walking ? Math.abs(Math.sin(t * 9.5)) * 0.07 : 0;
    this.group.position.set(pos[0], (pos[1] || 0) + bob, pos[2]);
    // Billboard cleanly toward camera (signature 2D-in-3D cartoon look!)
    this.mesh.rotation.y = Math.atan2(camera.position.x - pos[0], camera.position.z - pos[2]);
    this.mesh.rotation.z = (state.lean || 0) + (state.walking ? Math.sin(t * 9.5) * 0.04 : 0);
    const flip = state.flip ? -1 : 1;
    const sc = state.scale || 1;
    this.mesh.scale.set(flip * sc, sc, sc);
  }
}
