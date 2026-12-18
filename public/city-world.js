import * as THREE from 'three';
import { avenueHalfWidth, avenueOffset, chunkSize, cityBlock, cityChunks, cityEdge, cityRoadRoute, citySidewalkZ,
  localStreetHalfWidth, localStreetOffset, plotBounds, sidewalkWidth, staffPlot, streetSpans } from './city-plan.js';
import { segmentHits } from './navigation.js';
import { fittedModel } from './district-models.js';

const surfaces=['#547456','#283340','#a4aeb2','#dce3da','#446d49','#2d6342','#7c5c43','#3c7fa0'];
const vehicleModels=['sedan','van','taxi','delivery','garbage-truck','ambulance'];

function organicGroundTexture() {
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#4e6f52';
  ctx.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1800; i++) {
    const x = ((Math.sin(i * 19.31) * 43758.5) % 1 + 1) % 1 * 256;
    const y = ((Math.sin(i * 47.17 + 9.2) * 29731.7) % 1 + 1) % 1 * 256;
    const r = 1.5 + (i % 5) * 0.9;
    ctx.fillStyle = i % 3 === 0 ? 'rgba(116,158,108,0.16)' : i % 3 === 1 ? 'rgba(42,68,48,0.14)' : 'rgba(136,168,118,0.10)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(90, 90);
  return tex;
}

export async function streamingCity(scene,loadModel,low=false) {
  const root=new THREE.Group();
  root.name='Kota Anshel';
  scene.add(root);
  const groundTex=organicGroundTexture();
  const ground=new THREE.Mesh(
    new THREE.PlaneGeometry(cityEdge*2,cityEdge*2),
    new THREE.MeshStandardMaterial({color:'#6b8a6b',map:groundTex,roughness:.92})
  );
  ground.rotation.x=-Math.PI/2;
  ground.position.y=-.19;
  ground.receiveShadow=true;
  root.add(ground);

  // Rich non-box architectural geometry library for Cities: Skylines silhouettes
  const cube=new THREE.BoxGeometry(1,1,1);
  const cyl12=new THREE.CylinderGeometry(.5,.5,1,12);
  const hex6=new THREE.CylinderGeometry(.5,.5,1,6);
  const gableRoof=new THREE.CylinderGeometry(.58,.58,1,3,1).rotateY(Math.PI/6).rotateX(Math.PI/2);
  const pineCone=new THREE.ConeGeometry(.55,1,9);
  const leafBall=new THREE.IcosahedronGeometry(.52,1);

  const material=new THREE.MeshStandardMaterial({roughness:.72,metalness:.10});
  const glassMaterial=new THREE.MeshStandardMaterial({color:'#5aa0c4',roughness:.16,metalness:.48});
  const waterMaterial=new THREE.MeshStandardMaterial({color:'#38a3cc',roughness:.12,metalness:.35,emissive:'#1d6580',emissiveIntensity:.22});
  const lampMaterial=new THREE.MeshStandardMaterial({color:'#ffe7b0',emissive:'#ffc56e',emissiveIntensity:.36});

  const dummy=new THREE.Object3D(), tint=new THREE.Color();
  const chunks=new Map();
  const available=new Map();
  await Promise.allSettled(vehicleModels.map(async name=>available.set(name,await loadModel('district/'+name))));

  function batch(parent,items,geometry=cube,finish=material,cast=false) {
    if (!items.length) return;
    const mesh=new THREE.InstancedMesh(geometry,finish,items.length);
    for (const [index,entry] of items.entries()) {
      const [x,y,z,w,h,d,color,rotY=0]=entry;
      dummy.position.set(x,y,z);
      dummy.scale.set(w,h,d);
      dummy.rotation.set(0,rotY,0);
      dummy.updateMatrix();
      mesh.setMatrixAt(index,dummy.matrix);
      mesh.setColorAt(index,tint.set(color));
    }
    mesh.castShadow=cast;
    mesh.receiveShadow=true;
    mesh.computeBoundingSphere();
    parent.add(mesh);
  }

  function populate(block,detail) {
    const {x,z,zone,plots}=block;
    const group=new THREE.Group();
    group.name=block.id;
    root.add(group);
    const roadZ=z+avenueOffset;

    const solids=[], cylinders=[], hexes=[], roofs=[], glassBoxes=[], glassCyls=[], glassHexes=[],
          pines=[], oaks=[], waters=[], lighting=[], litCyls=[], litHexes=[];
    const part=(px,py,pz,w,h,d,color,rot=0)=>solids.push([px,py,pz,w,h,d,color,rot]);
    const cylPart=(px,py,pz,w,h,d,color,rot=0)=>cylinders.push([px,py,pz,w,h,d,color,rot]);
    const hexPart=(px,py,pz,w,h,d,color,rot=0)=>hexes.push([px,py,pz,w,h,d,color,rot]);
    const roofPart=(px,py,pz,w,h,d,color,rot=0)=>roofs.push([px,py,pz,w,h,d,color,rot]);
    const gBox=(px,py,pz,w,h,d,color,rot=0)=>glassBoxes.push([px,py,pz,w,h,d,color,rot]);
    const gCyl=(px,py,pz,w,h,d,color,rot=0)=>glassCyls.push([px,py,pz,w,h,d,color,rot]);
    const gHex=(px,py,pz,w,h,d,color,rot=0)=>glassHexes.push([px,py,pz,w,h,d,color,rot]);
    const lit=(px,py,pz,w,h,d,color,rot=0)=>lighting.push([px,py,pz,w,h,d,color,rot]);
    const litCyl=(px,py,pz,w,h,d,color,rot=0)=>litCyls.push([px,py,pz,w,h,d,color,rot]);
    const litHex=(px,py,pz,w,h,d,color,rot=0)=>litHexes.push([px,py,pz,w,h,d,color,rot]);
    const surface=(px,pz,w,d,color,py=-.055)=>part(px,py,pz,w,.045,d,color);

    const addLayeredTree=(tx,tz,scale=1,type=0)=>{
      cylPart(tx,.95*scale,tz,.28*scale,1.9*scale,.28*scale,'#6e4d37');
      if (type===1) {
        pines.push([tx,2.2*scale,tz,2.3*scale,2.4*scale,2.3*scale,'#266840']);
        pines.push([tx,3.3*scale,tz,1.7*scale,2.0*scale,1.7*scale,'#378452']);
        pines.push([tx,4.2*scale,tz,1.1*scale,1.5*scale,1.1*scale,'#4ca165']);
      } else {
        oaks.push([tx,2.7*scale,tz,2.5*scale,2.2*scale,2.4*scale,'#2d7849']);
        oaks.push([tx+.65*scale,3.4*scale,tz+.35*scale,1.8*scale,1.7*scale,1.8*scale,'#42945c']);
        oaks.push([tx-.55*scale,3.1*scale,tz-.45*scale,1.6*scale,1.5*scale,1.6*scale,'#52ab6a']);
      }
    };

    if (zone!=='campus') {
      const hasLocal=zone==='residential'||zone==='business';
      const crossings=[[avenueOffset,avenueHalfWidth]];
      if (hasLocal) crossings.push([localStreetOffset,localStreetHalfWidth]);
      const horizontal=(at,width,color,py,spans)=>{
        for (const [start,end] of spans) surface(x+(start+end)/2,z+at,end-start,width,color,py);
      };
      const vertical=(at,width,color,py,spans)=>{
        for (const [start,end] of spans) surface(x+at,z+(start+end)/2,width,end-start,color,py);
      };
      const asphalt=streetSpans([[0,avenueHalfWidth]]);
      const sidewalk=streetSpans([[0,avenueHalfWidth+sidewalkWidth]]);
      const crossStreets=streetSpans(crossings);
      // Textured turf block + dark asphalt + light granite sidewalks
      surface(x,z,chunkSize,chunkSize,zone==='business'?'#5c6d63':surfaces[0],-.125);
      surface(x,z,avenueHalfWidth*2,chunkSize,surfaces[1]);
      horizontal(avenueOffset,avenueHalfWidth*2,surfaces[1],-.055,asphalt);
      if (hasLocal) horizontal(localStreetOffset,localStreetHalfWidth*2,surfaces[1],-.055,asphalt);
      for (const side of [-1,1]) {
        const center=side*(avenueHalfWidth+sidewalkWidth/2);
        horizontal(avenueOffset+center,sidewalkWidth,surfaces[2],-.033,sidewalk);
        vertical(center,sidewalkWidth,surfaces[2],-.033,crossStreets);
        if (hasLocal) horizontal(localStreetOffset+side*(localStreetHalfWidth+.55),1.1,surfaces[2],-.033,sidewalk);
      }
      // Subtle landscaped roundabout plaza island at major avenue crossings
      cylPart(x,0,roadZ,2.4,.18,2.4,'#8f9ba0');
      cylPart(x,.14,roadZ,1.7,.12,1.7,'#477a52');
      oaks.push([x,.7,roadZ,1.2,1.1,1.2,'#469c60']);

      for (let i=-56;i<=56;i+=8) {
        if (Math.abs(i)>6) surface(x+i,roadZ,3,.14,surfaces[3],-.024);
        if (crossings.every(([center,half])=>Math.abs(i-center)>half+1.5))
          surface(x,z+i,.14,3,surfaces[3],-.024);
      }
      for (const side of [-1,1]) for (const offset of [-3.4,-2.2,-1,1,2.2,3.4]) {
        surface(x+side*7.1,roadZ+offset,1.65,.48,surfaces[3],-.022);
      }
      for (const offset of [-3.6,-2.4,-1.2,0,1.2,2.4,3.6])
        surface(x+offset,roadZ-avenueHalfWidth-sidewalkWidth/2,.48,1.55,surfaces[3],-.022);

      for (const plot of plots) {
        if (staffPlot(plot)) continue;
        const {x:px,z:pz,width:pw,height:ph,depth:pd,variant,color:ci}=plot;
        const pathZ=(plot.roadZ+pz)/2;
        surface(px,pathZ,1.8,Math.max(1,Math.abs(plot.roadZ-pz)-pd/2-2),surfaces[2],-.028);

        if (zone==='business' && !plot.townhouse) {
          const wallColors=['#2c3c4f','#34495e','#283647','#404f5e'];
          const glassColors=['#3b82a8','#32778c','#497eb0','#2e7385'];
          const accentColors=['#38bdf8','#5cd6c0','#f59e0b','#818cf8'];
          const wall=wallColors[ci];
          const gCol=glassColors[variant%4];
          const acc=accentColors[variant%4];
          const podH=Math.min(4.2,ph*.22);

          if (variant===0) {
            // ARCHETYPE A: Cylindrical Curved-Glass Landmark Skyscraper (100% curved rings & crown)
            const dia=Math.min(pw,pd)*.92;
            cylPart(px,podH/2,pz,dia+1.6,podH,dia+1.6,'#22303f');
            gCyl(px,podH*.48,pz,dia+1.7,podH*.55,dia+1.7,'#7ac4e0');
            const shaftH=ph-podH;
            gCyl(px,podH+shaftH/2,pz,dia,shaftH,dia,gCol);
            // Architectural horizontal floor rings & matching curved window glows
            const step=3.4;
            for (let fy=podH+2.0; fy<ph-1.0; fy+=step) {
              cylPart(px,fy,pz,dia+.35,.42,dia+.35,wall);
              if (detail && (Math.floor(fy)+ci)%2===0) {
                litCyl(px,fy+1.2,pz,dia+.06,1.0,dia+.06,'#ffe5aa');
              }
            }
            // Sculpted round crown & tapered antenna spire
            cylPart(px,ph+.35,pz,dia*.78,.7,dia*.78,wall);
            litCyl(px,ph+.78,pz,dia*.74,.18,dia*.74,acc);
            cylPart(px,ph+3.4,pz,.26,5.2,.26,'#a3b8cc');
            litCyl(px,ph+6.1,pz,.44,.44,.44,'#ff4757');
          } else if (variant===1) {
            // ARCHETYPE B: Asymmetric Twin-Tower with Elevated Glowing Skybridge + Helipad
            part(px,podH/2,pz,pw+.5,podH,pd+.5,'#202d3b');
            lit(px,podH*.46,pz,pw*.78,podH*.58,pd+.56,'#ffe0a3');
            const tw=pw*.42, td=pd*.84;
            const hL=ph, hR=ph*.82;
            const xL=px-pw*.26, xR=px+pw*.26;
            part(xL,podH+(hL-podH)/2,pz,tw,hL-podH,td,wall);
            gBox(xL,podH+(hL-podH)/2,pz,tw+.12,(hL-podH)*.84,td*.82,gCol);
            part(xR,podH+(hR-podH)/2,pz,tw,hR-podH,td,wall);
            gBox(xR,podH+(hR-podH)/2,pz,tw+.12,(hR-podH)*.84,td*.82,gCol);
            // Glowing skybridge connecting the twin towers
            const bridgeY=podH+(hR-podH)*.62;
            part(px,bridgeY,pz,pw*.38,2.2,td*.44,'#1c2a38');
            lit(px,bridgeY,pz,pw*.34,1.3,td*.48,'#9ce8ff');
            // Rooftop circular Helipad on left tower
            cylPart(xL,hL+.15,pz,Math.min(tw,td)*.76,.22,Math.min(tw,td)*.76,'#2d3e4f');
            litCyl(xL,hL+.28,pz,Math.min(tw,td)*.55,.06,Math.min(tw,td)*.55,'#f59e0b');
            lit(xR,hR+.2,pz,tw*.9,.14,td*.9,acc);
          } else if (variant===2) {
            // ARCHETYPE C: Chamfered Hexagonal Eco-Tower with Mid-Tower Sky Garden
            const dia=Math.min(pw,pd)*.96;
            hexPart(px,podH/2,pz,dia+1.2,podH,dia+1.2,'#243242',Math.PI/6);
            const midY=podH+(ph-podH)*.55;
            const lowerH=midY-podH, upperH=ph-midY;
            hexPart(px,podH+lowerH/2,pz,dia,lowerH,dia,wall,Math.PI/6);
            gHex(px,podH+lowerH/2,pz,dia+.16,lowerH*.82,dia+.16,gCol,Math.PI/6);
            // Sky-garden green deck terrace mid-tower!
            hexPart(px,midY+.25,pz,dia*1.04,.5,dia*1.04,'#477c51',Math.PI/6);
            oaks.push([px+dia*.3,midY+1.2,pz+dia*.2,1.6,1.5,1.6,'#4da667']);
            oaks.push([px-dia*.3,midY+1.1,pz-dia*.2,1.4,1.3,1.4,'#3c8f56']);
            // Sleeker upper hex spire with matching hexagonal luminous crown
            hexPart(px,midY+.5+upperH/2,pz,dia*.74,upperH,dia*.74,wall,Math.PI/6);
            gHex(px,midY+.5+upperH/2,pz,dia*.76,upperH*.8,dia*.76,gCol,Math.PI/6);
            litHex(px,ph+.6,pz,dia*.70,.18,dia*.70,acc,Math.PI/6);
          } else {
            // ARCHETYPE D: Sculpted Modern Terraced Limestone & Glass High-Rise
            part(px,podH/2,pz,pw+.5,podH,pd+.5,'#35424f');
            lit(px,podH*.45,pz,pw*.72,podH*.6,pd+.54,'#ffe3a8');
            const sh=ph-podH;
            part(px,podH+sh*.5,pz,pw*.88,sh,pd*.88,'#c8ccd0');
            gBox(px,podH+sh*.5,pz,pw*.92,sh*.86,pd*.72,gCol);
            gBox(px,podH+sh*.5,pz,pw*.72,sh*.86,pd*.92,gCol);
            if (detail) {
              for (let fy=podH+2.6; fy<ph-1.5; fy+=3.6) {
                part(px,fy,pz,pw*.96,.32,pd*.96,'#dde2e6');
                if ((Math.floor(fy)+ci)%2===1) lit(px,fy+1.3,pz,pw*.74,1.2,pd*.94,'#ffe4ad');
              }
            }
            part(px,ph+.6,pz,pw*.62,1.2,pd*.62,'#2a3a4c');
            lit(px,ph+1.25,pz,pw*.56,.14,pd*.56,acc);
          }
        } else if (zone==='market' || zone==='services') {
          // Boutique Commercial Shophouses with Pitched/Sloped Roofs, Glowing Storefronts & Outdoor Umbrellas
          const wall=['#ece4d4','#d9e2e6','#ebd8c6','#d4dce4'][ci];
          const awning=['#0ea5e9','#e0634c','#2c8a7a','#d98e32'][variant%4];
          part(px,ph/2,pz,pw,ph,pd,wall);
          roofPart(px,ph+.85,pz,pw+1.0,1.7,pd+.8,awning,0);
          lit(px,1.5,pz,pw*.80,2.0,pd+.08,'#ffe6b2');
          part(px,2.7,pz+pd/2+.55,pw*.86,.16,1.1,awning);
          part(px,2.7,pz-pd/2-.55,pw*.86,.16,1.1,awning);
          // Café umbrella on the front sidewalk patio
          if (detail) {
            cylPart(px+pw*.32,1.1,pz+pd/2+2.0,.08,2.2,.08,'#3a4654');
            pines.push([px+pw*.32,2.25,pz+pd/2+2.0,2.2,.55,2.2,awning]);
          }
        } else {
          // TRUE Pitched-Roof Tropical/Modern Villas & Townhouses (zero flat boxes!)
          const wall=['#efe6d6','#dfe7da','#f0d6c2','#d6dfe6'][ci];
          const roof=['#8b5240','#36645e','#a85842','#3d5873'][variant%4];
          const bodyH=ph*.82;
          part(px,bodyH/2,pz,pw,bodyH,pd,wall);
          // True triangular gabled roof overhang!
          roofPart(px,bodyH+1.05,pz,pw+1.2,2.1,pd+1.1,roof,variant%2?Math.PI/2:0);
          // Warm glowing framed residential windows + garden bush
          lit(px,bodyH*.52,pz,pw*.62,1.15,pd+.08,'#ffe6b3');
          lit(px,bodyH*.52,pz,pw+.08,1.15,pd*.48,'#ffe6b3');
          // Front garden tree/shrubbery
          if (detail) {
            oaks.push([px-pw*.38,.65,pz+pd/2+1.2,1.1,.95,1.1,'#3e9158']);
            oaks.push([px+pw*.38,.55,pz+pd/2+1.1,.95,.85,.95,'#54ab6c']);
          }
        }
      }
    }

    if (zone==='campus') {
      surface(x,52,9,24,surfaces[1]);
      surface(x,-59,9,10,surfaces[1]);
    } else if (zone==='park') {
      for (const side of [-1,1]) {
        surface(x+side*30,z-10,45,61,surfaces[4]);
        surface(x+side*30,z-10,2.3,60,surfaces[2],-.029);
        surface(x+side*30,z-9,41,2.3,surfaces[2],-.027);
        // Varied mixed-species park forest (conical cypress + broad layered oaks)
        for (const [idx,local] of [-44,-26,-10,8,26,44].entries()) {
          const tx=x+side*(16+(idx*7)%18), tz=z+local;
          addLayeredTree(tx,tz,1.05+(idx%3)*.18,idx%2);
        }
        // Circular Architectural Water Fountain Plaza (non-box!)
        const plazaX=x+side*29, plazaZ=z-21;
        cylPart(plazaX,-.02,plazaZ,15,.08,15,'#b8c0b4');
        cylPart(plazaX,.28,plazaZ,7.4,.56,7.4,'#cfd4cc');
        waters.push([plazaX,.52,plazaZ,6.6,.12,6.6,'#38b2d8']);
        cylPart(plazaX,.85,plazaZ,2.0,.7,2.0,'#dde2dc');
        lit(plazaX,1.55,plazaZ,.85,1.1,.85,'#aef0ff');
        for (const offset of [-8.4,8.4]) {
          part(plazaX+offset,.35,plazaZ,1.9,.35,.58,'#7c5c46');
          part(plazaX+offset,.62,plazaZ+.23,1.9,.40,.11,'#7c5c46');
        }
      }
    } else {
      for (const side of [-1,1]) for (const local of [-51,-29,29,51]) {
        const tx=x+local,tz=roadZ+side*7.15;
        cylPart(tx,1.9,tz,.14,3.8,.14,'#222e3b');
        part(tx,3.82,tz-side*.35,.10,.10,.76,'#222e3b');
        lighting.push([tx,3.76,tz-side*.66,.46,.14,.34,'#ffe5a6']);
      }
      // Lush alternating cypress & oak trees lining the avenues + pocket groves
      for (const [idx,local] of [-46,-30,-14,14,30,46].entries()) {
        addLayeredTree(x+local,roadZ-8.6,.88,idx%2);
        if (zone==='business' && detail && idx%2===0) {
          addLayeredTree(x+local,roadZ+9.2,.82,(idx+1)%2);
        }
      }
      if (zone==='market'||zone==='services') {
        surface(x+43,z-17,28,14,surfaces[1]);
        for (let px=31;px<=54;px+=3) surface(x+px,z-17,.09,5.3,surfaces[3],-.024);
        for (const px of [9,14]) cylPart(x+px,1.1,roadZ-7,.12,2.2,.12,'#283442');
        part(x+11.5,2.25,roadZ-7,5.4,.18,2.1,surfaces[7]);
      }
    }

    batch(group,solids,cube,material,detail);
    batch(group,cylinders,cyl12,material,detail);
    batch(group,hexes,hex6,material,detail);
    batch(group,roofs,gableRoof,material,detail);
    batch(group,glassBoxes,cube,glassMaterial,false);
    batch(group,glassCyls,cyl12,glassMaterial,false);
    batch(group,glassHexes,hex6,glassMaterial,false);
    batch(group,pines,pineCone,material,detail);
    batch(group,oaks,leafBall,material,detail);
    batch(group,waters,cyl12,waterMaterial,false);
    batch(group,lighting,cube,lampMaterial,false);
    batch(group,litCyls,cyl12,lampMaterial,false);
    batch(group,litHexes,hex6,lampMaterial,false);
    group.updateMatrixWorld(true);
    group.traverse(node=>{ node.matrixAutoUpdate=false; });
    return {group,detail,obstacles:plots.filter(plot=>!staffPlot(plot)).map(plotBounds)};
  }

  const cars=Array.from({length:low?8:16},(_,index)=>{
    const group=new THREE.Group();
    const type=index%7===6?'motor':vehicleModels[index%7];
    const asset=available.get(type);
    if (type==='motor') {
      batch(group,[[0,.27,-.7,.16,.52,.52,'#202a32'],[0,.27,.7,.16,.52,.52,'#202a32'],
        [0,.58,-.05,.43,.42,1.61,index%2?'#258480':'#bb7047'],[0,.85,.55,.67,.10,.13,'#202a32'],
        [0,1.02,-.17,.44,.53,.34,'#3d5269'],[0,1.4,-.083,.32,.33,.32,'#dbb17d']],cube);
    } else if (asset) group.add(fittedModel(asset,[1.9,index%4===0?1.44:1.88,4.1],{fit:'contain'}));
    else {
      const substitute=new THREE.Mesh(cube,material);
      substitute.scale.set(1.8,1.4,4);
      substitute.position.y=.7;
      group.add(substitute);
    }
    group.visible=false;
    root.add(group);
    return group;
  });

  // SMOOTH ORGANIC STYLIZED CITY PEDESTRIANS (Capsule torso/legs + Sphere head + Hair — NO cube NPCs!)
  const pedestrianCount=low?12:24;
  const npcTops=['#d95f6e','#2f8f83','#3c7fc4','#d9843b','#7d5ec4','#e3b84f','#3e9462','#c75b90'];
  const npcPants=['#253447','#364557','#4a3b31','#2a2f3b'];
  const npcSkins=['#f2c5a0','#eab68f','#e0a880','#f5cfb0'];
  const npcHairs=['#221b18','#3d271c','#1b1b22','#543825'];

  const pedTorsoGeo=new THREE.CapsuleGeometry(.16,.34,6,10);
  const pedHeadGeo=new THREE.SphereGeometry(.155,12,10);
  const pedHairGeo=new THREE.SphereGeometry(.166,10,8,0,Math.PI*2,0,Math.PI*.56);
  const pedLimbGeo=new THREE.CapsuleGeometry(.055,.42,5,8);

  const pedTorsos=new THREE.InstancedMesh(pedTorsoGeo,material,pedestrianCount);
  const pedHeads=new THREE.InstancedMesh(pedHeadGeo,material,pedestrianCount);
  const pedHairs=new THREE.InstancedMesh(pedHairGeo,material,pedestrianCount);
  const pedLegs=new THREE.InstancedMesh(pedLimbGeo,material,pedestrianCount*2);
  const pedArms=new THREE.InstancedMesh(pedLimbGeo,material,pedestrianCount*2);
  for (const m of [pedTorsos,pedHeads,pedHairs,pedLegs,pedArms]) {
    m.frustumCulled=false;
    m.castShadow=!low;
    m.receiveShadow=true;
    root.add(m);
  }
  for (let i=0;i<pedestrianCount;i++) {
    pedTorsos.setColorAt(i,tint.set(npcTops[i%npcTops.length]));
    pedHeads.setColorAt(i,tint.set(npcSkins[i%npcSkins.length]));
    pedHairs.setColorAt(i,tint.set(npcHairs[i%npcHairs.length]));
    pedLegs.setColorAt(i*2,tint.set(npcPants[i%npcPants.length]));
    pedLegs.setColorAt(i*2+1,tint.set(npcPants[i%npcPants.length]));
    pedArms.setColorAt(i*2,tint.set(npcTops[i%npcTops.length]));
    pedArms.setColorAt(i*2+1,tint.set(npcTops[i%npcTops.length]));
  }
  for (const m of [pedTorsos,pedHeads,pedHairs,pedLegs,pedArms]) {
    if (m.instanceColor) m.instanceColor.needsUpdate=true;
  }

  const routes=new Map();
  const intersections=new Map();
  let districtKey='';
  let anchor=[0,0];
  let lastFrame=0;

  function disposeChunk(chunk) {
    chunk.group.removeFromParent();
    for (const node of chunk.group.children) node.dispose?.();
  }

  function stream(view,zoom) {
    const ix=Math.round(view.x/chunkSize), iz=Math.round(view.z/chunkSize);
    const distance=zoom<.14?3:low?1:2;
    const key=`${ix}:${iz}:${distance}`;
    if (key===districtKey) return;
    districtKey=key;
    anchor=[ix,iz];
    const next=new Set();
    for (const block of cityChunks(view.x,view.z,distance)) {
      next.add(block.id);
      const detail=distance!==3 && Math.max(Math.abs(block.ix-ix),Math.abs(block.iz-iz))<=1;
      const current=chunks.get(block.id);
      if (current?.detail===detail) continue;
      if (current) disposeChunk(current);
      chunks.set(block.id,populate(block,detail));
    }
    for (const [id,chunk] of chunks) if (!next.has(id)) { disposeChunk(chunk); chunks.delete(id); }
    routes.clear();
    intersections.clear();
  }

  function update(target,zoom,at,elapsed,player,employees=[]) {
    stream(target,zoom);
    const [ix,iz]=anchor;
    const hour=new Date(at+7*3600000).getUTCHours();
    const density=hour<6||hour>=22?.32:hour<9||hour>=16&&hour<19?1:.75;
    const time=elapsed*.001;
    const delta=Math.max(0,Math.min(.1,(elapsed-lastFrame)*.001));
    lastFrame=elapsed;
    const crossingPhase=time%23;
    const footCrossing=zoom>=.28 && (ix||iz) && crossingPhase>=5 && crossingPhase<14;

    for (const [index,vehicle] of cars.entries()) {
      if (index>=cars.length*density || zoom<.12) {
        const trip=routes.get(index);
        if (trip?.junction) intersections.delete(trip.junction);
        routes.delete(index);
        vehicle.visible=false;
        continue;
      }
      const east=index%2===0;
      const reverse=Math.floor(index/2)%2===1;
      const row=Math.floor(index/4)%3-1;
      const column=ix+row===0 && Math.abs(iz)<2?1:ix+row;
      const start=east?[ix-1,iz+row]:[column,iz-1];
      const end=east?[ix+2,iz+row]:[column,iz+2];
      const trip=routes.get(index) ?? {path:cityRoadRoute(reverse?end:start,reverse?start:end),distance:index*43%380,junction:null};
      routes.set(index,trip);
      const {path}=trip;
      const length=(path.length-1)*chunkSize;
      const cycle=trip.distance;
      const step=Math.min(path.length-2,Math.floor(cycle/chunkSize));
      const [x,z]=path[step], [ex,ez]=path[step+1];
      const dx=Math.sign(ex-x), dz=Math.sign(ez-z);
      const offset=cycle-step*chunkSize;
      const positionX=x+dx*offset-dz*2.2,positionZ=z+dz*offset+dx*2.2;
      if (trip.junction && offset>11 && offset<chunkSize-8) {
        intersections.delete(trip.junction);
        trip.junction=null;
      }
      vehicle.visible=cycle<length && Math.abs(positionX)<cityEdge && Math.abs(positionZ)<cityEdge &&
        (Math.abs(positionX)>88 || Math.abs(positionZ-avenueOffset)>83);
      if (cycle>=length) {
        if (trip.junction) intersections.delete(trip.junction);
        trip.junction=null;
        trip.distance=cycle>length+40?0:cycle+8*delta;
        continue;
      }
      vehicle.position.set(positionX,0,positionZ);
      vehicle.rotation.y=Math.atan2(dx,dz);
      const junction=`${ex}:${ez}`;
      const holding=offset>chunkSize-8 && intersections.has(junction) && intersections.get(junction)!==index;
      if (offset>chunkSize-8 && !holding && !trip.junction) {
        intersections.set(junction,index);
        trip.junction=junction;
      }
      const queue=cars.some(other=>{
        if (other===vehicle || !other.visible) return false;
        const rx=other.position.x-positionX, rz=other.position.z-positionZ;
        const along=rx*dx+rz*dz;
        return along>0 && along<6 && Math.abs(rx*dz-rz*dx)<1.6;
      });
      const crosswalkX=ix*chunkSize+7.1;
      const approachingCrosswalk=(crosswalkX-positionX)*dx;
      const yields=east && footCrossing && Math.abs(positionZ-(iz*chunkSize+avenueOffset))<4 &&
        approachingCrosswalk>1.9 && approachingCrosswalk<8;
      const distanceToStaffCrossing=(iz*chunkSize+citySidewalkZ-positionZ)*dz;
      const staffCrossing=!east && distanceToStaffCrossing>2.1 && distanceToStaffCrossing<9 &&
        employees.some(({root})=>Math.abs(root.position.x-x)<8 &&
          Math.abs(root.position.z-(iz*chunkSize+citySidewalkZ))<1.35);
      const playerAhead=player && (player.x-positionX)*dx+(player.z-positionZ)*dz>0 &&
        Math.hypot(player.x-positionX,player.z-positionZ)<5.4;
      if (!holding && !queue && !yields && !staffCrossing && !playerAhead) trip.distance+=delta*(east?8.2:7.1);
    }

    const activePeds=zoom>=.25 && (ix||iz)?Math.round(pedestrianCount*density):0;
    pedTorsos.count=pedHeads.count=pedHairs.count=activePeds;
    pedLegs.count=pedArms.count=activePeds*2;
    for (let index=0;index<activePeds;index++) {
      const side=index%2?1:-1;
      const progress=(time*1.05+index*11)%104;
      const forward=progress<=52;
      const local=forward?progress:104-progress;
      const crossing=index<3;
      const crossPosition=THREE.MathUtils.clamp((crossingPhase-5)/9,0,1);
      const direction=Math.floor(time/23)%2?1:-1;
      const px=ix*chunkSize+(crossing?7.1+side*.52:side*(8+local));
      const pz=iz*chunkSize+avenueOffset+(crossing?direction*(5.5-crossPosition*11):side*5.6);
      const moving=!(crossing&&!footCrossing);
      const heading=crossing?(direction>0?Math.PI:0):(side*(forward?1:-1)>0?Math.PI/2:-Math.PI/2);
      const phase=time*7.2+index*1.7;
      const swing=moving?Math.sin(phase)*.48:0;
      const bob=moving?Math.abs(Math.sin(phase))*.04:0;
      const sinH=Math.sin(heading), cosH=Math.cos(heading);

      // Torso
      dummy.position.set(px,1.02+bob,pz);
      dummy.rotation.set(moving?.06:0,heading,0);
      dummy.scale.set(1.05,1,.78);
      dummy.updateMatrix();
      pedTorsos.setMatrixAt(index,dummy.matrix);

      // Head + hair cap
      dummy.position.set(px,1.48+bob,pz);
      dummy.rotation.set(0,heading,0);
      dummy.scale.set(1,1.04,1);
      dummy.updateMatrix();
      pedHeads.setMatrixAt(index,dummy.matrix);

      dummy.position.set(px,1.51+bob,pz);
      dummy.scale.set(1.04,1.05,1.04);
      dummy.updateMatrix();
      pedHairs.setMatrixAt(index,dummy.matrix);

      // Left/Right legs & arms oriented properly along heading
      for (const [li,s] of [-1,1].entries()) {
        const latX=cosH*s*.09, latZ=-sinH*s*.09;
        dummy.position.set(px+latX,.38+bob*.5,pz+latZ);
        dummy.rotation.set(0,heading,0);
        dummy.rotateX(s*swing);
        dummy.scale.set(1,1.15,1);
        dummy.updateMatrix();
        pedLegs.setMatrixAt(index*2+li,dummy.matrix);

        const armX=cosH*s*.21, armZ=-sinH*s*.21;
        dummy.position.set(px+armX,1.02+bob,pz+armZ);
        dummy.rotation.set(0,heading,0);
        dummy.rotateX(-s*swing*.85);
        dummy.scale.set(.78,.85,.78);
        dummy.updateMatrix();
        pedArms.setMatrixAt(index*2+li,dummy.matrix);
      }
    }
    if (activePeds) {
      for (const m of [pedTorsos,pedHeads,pedHairs,pedLegs,pedArms]) m.instanceMatrix.needsUpdate=true;
    }
    return {chunks:chunks.size,vehicles:cars.filter(car=>car.visible).length,pedestrians:activePeds};
  }

  return {update,
    clear(a,b,radius) {
      const inside=point=>point.every(value=>Math.abs(value)+radius<cityEdge);
      if (!inside(a)||!inside(b)) return false;
      const ix=Math.round(a[0]/chunkSize), iz=Math.round(a[1]/chunkSize);
      for (let x=ix-1;x<=ix+1;x++) for (let z=iz-1;z<=iz+1;z++) {
        if (Math.abs(a[0]-x*chunkSize)>chunkSize/2+2 || Math.abs(a[1]-z*chunkSize)>chunkSize/2+2) continue;
        const obstacles=chunks.get(`${x}:${z}`)?.obstacles ?? cityBlock(x,z).plots.filter(plot=>!staffPlot(plot)).map(plotBounds);
        if (obstacles.some(box=>segmentHits(a,b,box,radius))) return false;
      }
      return !cars.some(car=>car.visible && Math.hypot(car.position.x-b[0],car.position.z-b[1])<2.1 &&
        Math.hypot(car.position.x-b[0],car.position.z-b[1])<Math.hypot(car.position.x-a[0],car.position.z-a[1]));
    },
    lighting(night) { lampMaterial.emissiveIntensity=.32+night*1.35; },
    dispose() {
      for (const chunk of chunks.values()) disposeChunk(chunk);
      root.removeFromParent();
      for (const m of [pedTorsos,pedHeads,pedHairs,pedLegs,pedArms]) m.dispose();
      for (const car of cars) car.traverse(node=>{if(node.isInstancedMesh)node.dispose();});
      for (const asset of [ground.geometry,ground.material,groundTex,cube,cyl12,hex6,gableRoof,pineCone,leafBall,
        pedTorsoGeo,pedHeadGeo,pedHairGeo,pedLimbGeo,material,glassMaterial,waterMaterial,lampMaterial]) asset?.dispose?.();
    }};
}
