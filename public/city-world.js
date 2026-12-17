import * as THREE from 'three';
import { avenueHalfWidth, avenueOffset, chunkSize, cityBlock, cityChunks, cityEdge, cityRoadRoute, citySidewalkZ,
  localStreetHalfWidth, localStreetOffset, plotBounds, sidewalkWidth, staffPlot, streetSpans } from './city-plan.js';
import { segmentHits } from './navigation.js';
import { batchDistrictModels, fittedModel } from './district-models.js';

const surfaces=['#5c785c','#293543','#9da7a9','#d8dfd4','#496e4b','#2f6344','#8a6c52','#4d8299'];
const vehicleModels=['sedan','van','taxi','delivery','garbage-truck','ambulance'];

export async function streamingCity(scene,loadModel,low=false) {
  const root=new THREE.Group();
  root.name='Kota Anshel';
  scene.add(root);
  const ground=new THREE.Mesh(new THREE.PlaneGeometry(cityEdge*2,cityEdge*2),new THREE.MeshStandardMaterial({color:'#4f6b53',roughness:.92}));
  ground.rotation.x=-Math.PI/2;
  ground.position.y=-.19;
  root.add(ground);
  const cube=new THREE.BoxGeometry(), treeGeometry=new THREE.DodecahedronGeometry(1,1);
  const material=new THREE.MeshStandardMaterial({roughness:.76,metalness:.08});
  const glassMaterial=new THREE.MeshStandardMaterial({color:'#568ca8',roughness:.18,metalness:.42});
  const lampMaterial=new THREE.MeshStandardMaterial({color:'#ffe3a6',emissive:'#ffbe6b',emissiveIntensity:.32});
  const dummy=new THREE.Object3D(), tint=new THREE.Color();
  const chunks=new Map();
  const available=new Map();
  await Promise.allSettled(vehicleModels.map(async name=>available.set(name,await loadModel('district/'+name))));

  function batch(parent,positions,geometry=cube,finish=material,cast=false) {
    if (!positions.length) return;
    const mesh=new THREE.InstancedMesh(geometry,finish,positions.length);
    for (const [index,[x,y,z,w,h,d,color]] of positions.entries()) {
      dummy.position.set(x,y,z);
      dummy.scale.set(w,h,d);
      dummy.rotation.y=0;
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
    const solids=[], glassParts=[], crowns=[], lighting=[];
    const part=(px,py,pz,w,h,d,color)=>solids.push([px,py,pz,w,h,d,color]);
    const glass=(px,py,pz,w,h,d,color)=>glassParts.push([px,py,pz,w,h,d,color]);
    const lit=(px,py,pz,w,h,d,color)=>lighting.push([px,py,pz,w,h,d,color]);
    const surface=(px,pz,w,d,color,py=-.055)=>part(px,py,pz,w,.045,d,color);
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
      surface(x,z,chunkSize,chunkSize,surfaces[0],-.125);
      surface(x,z,avenueHalfWidth*2,chunkSize,surfaces[1]);
      horizontal(avenueOffset,avenueHalfWidth*2,surfaces[1],-.055,asphalt);
      if (hasLocal) horizontal(localStreetOffset,localStreetHalfWidth*2,surfaces[1],-.055,asphalt);
      for (const side of [-1,1]) {
        const center=side*(avenueHalfWidth+sidewalkWidth/2);
        horizontal(avenueOffset+center,sidewalkWidth,surfaces[2],-.033,sidewalk);
        vertical(center,sidewalkWidth,surfaces[2],-.033,crossStreets);
        if (hasLocal) horizontal(localStreetOffset+side*(localStreetHalfWidth+.55),1.1,surfaces[2],-.033,sidewalk);
      }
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
          // True scale-accurate Cities: Skylines skyscraper (zero model stretching!)
          const wallColors=['#2d3e50','#34475a','#293747','#3a4a58'];
          const glassColors=['#3d7699','#356e85','#4b75a3','#2e6b7c'];
          const trimColors=['#5cd6c0','#7ec4ff','#f2c879','#a4b8cc'];
          const wall=wallColors[ci];
          const gCol=glassColors[variant%glassColors.length];
          const podiumH=Math.min(4.2,ph*.22);
          // Ground granite podium + warm glowing lobby
          part(px,podiumH/2,pz,pw+.5,podiumH,pd+.5,'#23303e');
          lit(px,podiumH*.45,pz,pw*.72,podiumH*.62,pd+.56,'#ffe1a6');
          // Main tower shaft
          const shaftH=ph-podiumH;
          const mainH=variant===0?shaftH*.74:shaftH;
          const mainW=pw*.92, mainD=pd*.92;
          part(px,podiumH+mainH/2,pz,mainW,mainH,mainD,wall);
          // Glass curtain-wall strips & real per-floor spandrel slabs (never stretched!)
          const floorStep=3.2;
          if (detail) {
            for (let fy=podiumH+1.6; fy<podiumH+mainH-1.0; fy+=floorStep) {
              const isLit=((Math.floor(fy)+variant+ci)%3)!==0;
              const target=isLit?lit:glass;
              const winCol=isLit?(((Math.floor(fy)+ci)%2)?'#ffe2a3':'#a8e4ff'):gCol;
              target(px,fy,pz,mainW+.08,1.55,mainD*.84,winCol);
              target(px,fy,pz,mainW*.84,1.55,mainD+.08,winCol);
            }
          } else {
            glass(px,podiumH+mainH/2,pz,mainW+.06,mainH*.86,mainD*.82,gCol);
            glass(px,podiumH+mainH/2,pz,mainW*.82,mainH*.86,mainD+.06,gCol);
          }
          // Upper setback / architectural crown
          let roofY=podiumH+mainH;
          if (variant===0 && shaftH>8) {
            const topH=shaftH*.26;
            part(px,roofY+topH/2,pz,mainW*.70,topH,mainD*.70,wall);
            glass(px,roofY+topH/2,pz,mainW*.72,topH*.72,mainD*.56,gCol);
            roofY+=topH;
          }
          // Roof parapet + glowing sky-crown trim + mechanical penthouse + spire beacon
          part(px,roofY+.22,pz,mainW*(variant===0?.74:1.02),.44,mainD*(variant===0?.74:1.02),'#1e2a36');
          lit(px,roofY+.42,pz,mainW*(variant===0?.70:.96),.14,mainD*(variant===0?.70:.96),trimColors[variant%trimColors.length]);
          part(px+mainW*.14,roofY+1.0,pz-mainD*.1,Math.min(4.2,mainW*.34),1.4,Math.min(3.8,mainD*.34),'#3a4c5e');
          if (ph>=22) {
            part(px-mainW*.15,roofY+3.2,pz+mainD*.12,.22,5.6,.22,'#9db3c9');
            lit(px-mainW*.15,roofY+6.1,pz+mainD*.12,.45,.45,.45,'#ff4d5a');
          }
        } else if (zone==='market' || zone==='services') {
          // Modern commercial block with glowing retail frontage + awning
          const wall=['#d6cfc2','#c8d1d4','#d8c8b6','#c4cdd6'][ci];
          const awning=['#2c7c75','#c4634b','#3b6fa3','#b8843f'][variant%4];
          part(px,ph/2,pz,pw,ph,pd,wall);
          part(px,ph+.18,pz,pw+.5,.36,pd+.5,'#354554');
          lit(px,1.45,pz,pw*.78,1.9,pd+.08,'#ffe3a8');
          part(px,2.6,pz+pd/2+.45,pw*.84,.18,1.0,awning);
          part(px,2.6,pz-pd/2-.45,pw*.84,.18,1.0,awning);
          if (detail && ph>5.2) {
            glass(px,ph-1.5,pz,pw*.82,1.4,pd+.06,'#4d7e99');
          }
        } else {
          // Clean tropical-modern townhouse / residence
          const wall=['#e6dcc8','#d6dfd0','#e8cab4','#cdd6dc'][ci];
          const roof=['#6b5548','#385c57','#8c4d3e','#3d5266'][variant%4];
          part(px,ph/2,pz,pw,ph,pd,wall);
          part(px,ph+.22,pz,pw+.85,.44,pd+.85,roof);
          if (variant%2===0) {
            part(px,ph+.75,pz,pw*.72,.78,pd*.72,roof);
          }
          // Glowing residential windows
          lit(px,Math.min(2.1,ph*.48),pz,pw*.66,1.15,pd+.07,'#ffe4b0');
          lit(px,Math.min(2.1,ph*.48),pz,pw+.07,1.15,pd*.52,'#ffe4b0');
        }
      }
    }
    if (zone==='campus') {
      // Continue the legacy north/south avenue beyond its terminal sidewalk.
      surface(x,52,9,24,surfaces[1]);
      surface(x,-59,9,10,surfaces[1]);
    } else if (zone==='park') {
      for (const side of [-1,1]) {
        surface(x+side*30,z-10,45,61,surfaces[4]);
        surface(x+side*30,z-10,2.3,60,surfaces[2],-.029);
        surface(x+side*30,z-9,41,2.3,surfaces[2],-.027);
        for (const local of [-45,-28,-14,4,22,42]) {
          const tx=x+side*(17+Math.abs(local)%11),tz=z+local;
          part(tx,1.05,tz,.30,2.1,.30,surfaces[6]);
          crowns.push([tx,3.2,tz,2.3,2.5,2.2,'#2f7a49']);
          crowns.push([tx+.7,4.2,tz+.4,1.6,1.8,1.6,'#469c60']);
        }
        const plazaX=x+side*29, plazaZ=z-21;
        surface(plazaX,plazaZ,14,12,'#adb3a6',-.027);
        part(plazaX,.22,plazaZ,6.4,.44,5.2,'#c5cac0');
        part(plazaX,.46,plazaZ,5.8,.06,4.6,'#4299bd');
        lit(plazaX,.85,plazaZ,1.1,.8,1.1,'#9de8ff');
        for (const offset of [-8.0,8.0]) {
          part(plazaX+offset,.35,plazaZ,1.8,.35,.58,'#765746');
          part(plazaX+offset,.62,plazaZ+.23,1.8,.40,.11,'#765746');
        }
      }
    } else {
      for (const side of [-1,1]) for (const local of [-51,-29,29,51]) {
        const tx=x+local,tz=roadZ+side*7.15;
        part(tx,1.9,tz,.14,3.8,.14,'#222e3b');
        part(tx,3.82,tz-side*.32,.12,.12,.72,'#222e3b');
        lighting.push([tx,3.76,tz-side*.62,.45,.14,.34,'#ffe4a3']);
      }
      // Roadside trees along avenues for rich Cities: Skylines greenery
      for (const local of [-40,-18,18,40]) {
        const tx=x+local, tz=roadZ-8.2;
        part(tx,.95,tz,.24,1.9,.24,surfaces[6]);
        crowns.push([tx,2.9,tz,1.75,2.0,1.75,'#358550']);
      }
      if (zone==='market'||zone==='services') {
        surface(x+43,z-17,28,14,surfaces[1]);
        for (let px=31;px<=54;px+=3) surface(x+px,z-17,.09,5.3,surfaces[3],-.024);
        for (const px of [9,14]) part(x+px,1.1,roadZ-7,.10,2.2,.10,surfaces[1]);
        part(x+11.5,2.25,roadZ-7,5.4,.18,2.1,surfaces[7]);
      }
    }
    batch(group,solids,cube,material,detail);
    batch(group,glassParts,cube,glassMaterial,false);
    batch(group,crowns,treeGeometry,material,detail);
    batch(group,lighting,cube,lampMaterial,false);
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
  const pedestrianCount=low?12:25;
  const people=new THREE.InstancedMesh(cube,material,pedestrianCount*4);
  people.frustumCulled=false;
  root.add(people);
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
    people.count=zoom>=.28 && (ix||iz)?Math.round(pedestrianCount*density)*4:0;
    for (let index=0;index<people.count/4;index++) {
      const side=index%2?1:-1, progress=(time*.86+index*9)%103;
      const local=progress>51?103-progress:progress;
      const crossing=index<2;
      const crossPosition=THREE.MathUtils.clamp((crossingPhase-5)/9,0,1);
      const direction=Math.floor(time/23)%2?1:-1;
      const x=ix*chunkSize+(crossing?7.1+side*.47:side*(8+local));
      const z=iz*chunkSize+avenueOffset+(crossing?direction*(5.5-crossPosition*11):side*5.5);
      const stride=crossing&&!footCrossing?0:Math.sin(time*8+index)*.11;
      const parts=[[0,.95,0,.40,.67,.27,['#6e4254','#26766d','#4279a2','#955e37'][index%4]],
        [0,1.46,0,.37,.33,.32,'#b48766'],[stride,.35,.105,.16,.54,.14,'#3f4e60'],[-stride,.35,-.105,.16,.54,.14,'#3f4e60']];
      for (const [part,[dx,y,dz,w,h,d,color]] of parts.entries()) {
        dummy.position.set(x+dx,y,z+dz);
        dummy.scale.set(w,h,d);
        dummy.updateMatrix();
        people.setMatrixAt(index*4+part,dummy.matrix);
        people.setColorAt(index*4+part,tint.set(color));
      }
    }
    if (people.count) { people.instanceMatrix.needsUpdate=true; people.instanceColor.needsUpdate=true; }
    return {chunks:chunks.size,vehicles:cars.filter(car=>car.visible).length,pedestrians:people.count/4};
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
    lighting(night) { lampMaterial.emissiveIntensity=.28+night*1.25; },dispose() {
    for (const chunk of chunks.values()) disposeChunk(chunk);
    root.removeFromParent();
    people.dispose();
    for (const car of cars) car.traverse(node=>{if(node.isInstancedMesh)node.dispose();});
    for (const asset of [ground.geometry,ground.material,cube,treeGeometry,material,glassMaterial,lampMaterial]) asset.dispose();
  }};
}
