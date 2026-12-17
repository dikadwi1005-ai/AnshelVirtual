import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { createActors } from './actors.js';
import { createCharacter } from './character-mode.js';
import { createCharacterCamera } from './character-camera.js';
import { homeByEmployee, homes, insideRoom, pedestrianOnlyObstacles, rooms, roomById, point, structureView, withinSite } from './layout.js';
import { furniture } from './furnishings.js';
import { checkLayout } from './layout-editor.js';
import { radialTexture } from './materials.js';
import { navigation } from './navigation.js';
import { createLipTimeline } from './office-lips.js';
import { blendEmployeeMouth } from './employee-mouth.js';
import { createOfficeSpatialAudio } from './office-spatial-audio.js';
import { createOfficeVoice } from './office-voice.js';
import { buildWorld, model } from './world.js';
import { campusTraffic } from './campus-traffic.js';
import { cityDistricts, cityEdge } from './city-plan.js';
import { streamingCity } from './city-world.js';

const overview=new THREE.Vector3(34,44,54);
const center=new THREE.Vector3(0,.35,0);
const day={
  backdrop:'#7cb4d4', key:'#fff2db', sky:'#d8f0ff', ground:'#7f9e7e',
  sun:2.45, ambient:1.42, interior:.42, glow:.22, exposure:1.06,
};
const evening={
  backdrop:'#131d2e', key:'#9db8ff', sky:'#5b76a8', ground:'#42394a',
  sun:.92, ambient:1.15, interior:1.38, glow:.92, exposure:1.12,
};

export function officeScene(host, labels, onSelect, onMessage, onDisplay, requestDialogue, {low=false}={}) {
  const scene=new THREE.Scene();
  scene.matrixAutoUpdate=false;
  scene.background=new THREE.Color(day.backdrop);
  scene.fog=new THREE.FogExp2(day.backdrop,0.0022);
  const renderer=new THREE.WebGLRenderer({antialias:!low,powerPreference:low?'default':'high-performance',stencil:false});
  let compact=low, renderScale=1, averageFrame=.016, qualitySample=0, fastFrames=0;
  const pixelRatio=()=>renderScale*(compact?1:Math.min(devicePixelRatio,1.5));
  renderer.setPixelRatio(pixelRatio());
  renderer.outputColorSpace=THREE.SRGBColorSpace;
  renderer.toneMapping=THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure=day.exposure;
  renderer.shadowMap.enabled=!low;
  renderer.shadowMap.type=THREE.PCFShadowMap;
  renderer.shadowMap.autoUpdate=false;
  host.append(renderer.domElement);
  renderer.domElement.setAttribute('aria-label','Kantor 3D interaktif');

  const camera=new THREE.OrthographicCamera(-32,32,24,-24,.1,3700);
  const exportCamera=new THREE.OrthographicCamera(-32,32,24,-24,.1,3700);
  const chase=createCharacterCamera();
  const controls=new OrbitControls(camera,renderer.domElement);
  controls.enableDamping=true;
  controls.dampingFactor=.10;
  controls.maxZoom=48;
  controls.minZoom=.085;
  controls.minPolarAngle=.29;
  controls.maxPolarAngle=1.18;
  controls.maxTargetRadius=cityEdge*Math.SQRT2;
  controls.zoomToCursor=true;
  controls.touches.ONE=THREE.TOUCH.ROTATE;
  controls.touches.TWO=THREE.TOUCH.DOLLY_PAN;

  const sun=new THREE.DirectionalLight(day.key,day.sun);
  sun.position.set(-24,38,16);
  sun.castShadow=true;
  sun.shadow.mapSize.set(low?512:2048,low?512:2048);
  sun.shadow.normalBias=.048;
  sun.shadow.bias=-.0005;
  sun.shadow.intensity=.65;
  Object.assign(sun.shadow.camera,{left:-35,right:35,top:30,bottom:-30,near:.5,far:95});
  sun.shadow.camera.updateProjectionMatrix();
  const ambient=new THREE.HemisphereLight(day.sky,day.ground,day.ambient);
  const interior=new THREE.DirectionalLight('#ffc89d',day.interior);
  interior.position.set(6,24,18);
  const atrium=new THREE.PointLight('#ffb776',0,12,1.7);
  atrium.position.set(0,5.3,0);
  scene.add(sun,ambient,interior,atrium);

  const shadow=radialTexture();
  const temp=new THREE.Vector3(), offset=new THREE.Vector3(), ray=new THREE.Raycaster();
  const pointer=new THREE.Vector2(), groundPlane=new THREE.Plane(new THREE.Vector3(0,1,0),-.015);
  let world, city, population, character, traffic, state=null, following=null, selected=null, cameraMove=null, drag=null;
  let shared=null, leading=false, displayReturn=null, nav, meeting=null, replay=null, laidOut=false;
  let buildingMode='interior', renderedBuildingMode;
  let simulationState, previousState, previousMeeting, previousLayout;
  let nextRecording=0, chooseFurniture=null;
  const shotTarget=new THREE.Vector3();
  let exportBuffer=null;
  const preview=new THREE.Mesh(new THREE.BoxGeometry(),new THREE.MeshBasicMaterial({
    color:0x47ead0,transparent:true,opacity:.52,wireframe:true,depthWrite:false,
  }));
  preview.visible=false;
  scene.add(preview);
  function restoreOffice(value) {
    if (!population) return;
    population.visible(value.leader || Boolean(value.snapshot));
    population.apply(value.snapshot,value.leader);
    if (value.leader) {
      traffic?.resume(value.snapshot?.traffic);
      population.pickup(traffic?.pickup(),traffic?.handingOff());
    }
    if (!value.leader || state?.phase==='paused') return;
    const seconds=value.snapshot?.traffic?.active?0:value.snapshot?Math.min(75,(value.age??0)/1000):
      state?.phase==='arrival'?0:36+(Math.floor((state?.now??Date.now())/1000)%24);
    population.catchUp(seconds,{...state,dialogueEnabled:false});
  }
  const movement={x:0,y:0};
  const characterActive=()=>character?.root.visible===true;
  const characterView=()=>characterActive() && !displayReturn;
  const viewCamera=()=>characterView()?chase.camera:camera;
  const viewTarget=()=>characterView()?chase.focus:controls.target;
  const viewZoom=()=>characterView()?6:camera.zoom;
  let mode='auto', night=0, press=null, loaded=false, auditCursor=null, suspended=false;
  const roomLabels=[];
  const bubble=document.createElement('div');
  const speakerName=document.createElement('strong'), dialogue=document.createElement('p');
  bubble.className='speech-bubble';
  bubble.setAttribute('role','status');
  bubble.setAttribute('aria-atomic','true');
  bubble.hidden=true;
  bubble.append(speakerName,dialogue);
  labels.append(bubble);
  let shownTurn=null, lips=null;
  const sound=createOfficeSpatialAudio();
  const voice=createOfficeVoice(window,{
    start(turn) {
      if (lips?.turn!==turn) return;
      lips.started=performance.now();
      lips.timeline.align(0,0);
    },
    boundary(turn,index) {
      if (lips?.turn===turn) lips.timeline.align(index,(performance.now()-lips.started)/1000);
    },
    end(turn) {
      if (lips?.turn===turn) lips.finished=true;
    },
  });
  const unlockAudio=()=>{ void sound.unlock(); };
  window.addEventListener('pointerdown',unlockAudio);
  window.addEventListener('keydown',unlockAudio);
  const save=()=>population?.living.persist();
  function clearMouth() {
    lips?.turn.speaker.mouth?.fill(0);
    lips=null;
  }
  const visibility=()=>{
    if (!document.hidden) return;
    save();
    voice.show(null);
    sound.clear();
    clearMouth();
  };
  window.addEventListener('pagehide',save);
  document.addEventListener('visibilitychange',visibility);

  function resize() {
    const width=host.clientWidth, height=host.clientHeight;
    if (!width || !height) return;
    const aspect=width/height;
    const vertical=Math.max(26.4,34.5/aspect);
    Object.assign(camera,{left:-vertical*aspect,right:vertical*aspect,top:vertical,bottom:-vertical});
    camera.updateProjectionMatrix();
    chase.resize(aspect);
    if (!exportBuffer) renderer.setSize(width,height,false);
  }
  const resizeObserver=new ResizeObserver(resize);
  resizeObserver.observe(host);
  camera.position.copy(overview);
  camera.zoom=.72;
  controls.target.copy(center);
  controls.update();
  resize();

  function reset() {
    following=null;
    if (characterActive()) {
      chase.reset(character.root.rotation.y);
      chase.update(character.root,0,host.clientWidth<650);
      return;
    }
    cameraMove={target:center.clone(),position:overview.clone(),zoom:.72};
  }

  function focus(x,z,zoom) {
    offset.copy(camera.position).sub(controls.target);
    offset.setLength(Math.max(overview.length(),54/zoom));
    const target=new THREE.Vector3(x,.48,z);
    cameraMove={target,position:target.clone().add(offset),zoom};
  }

  function focusRoom(id) {
    const room=roomById[id];
    if (!room || characterActive() && !replay) return;
    following=null;
    focus(room.x,room.z,host.clientWidth<650?2.97:3.70);
  }
  function focusDistrict(id) {
    if (characterActive()) return;
    following=null;
    const home=homeByEmployee[id];
    if (home) {
      const target=new THREE.Vector3(home.x,.48,home.z);
      const [frontX,frontZ]=home.point(6,45);
      cameraMove={target,position:new THREE.Vector3(frontX,114,frontZ),zoom:3.4};
      return;
    }
    const district=Object.hasOwn(cityDistricts,id) && cityDistricts[id];
    if (district) return focus(district.x,district.z,.45);
    if (id==='city') return focus(128,36,.10);
    if (id==='gate') return focus(3,27,2.2);
    if (id==='homes') return focus(0,21,.10);
    if (id==='garden') return focus(-18.9,11.8,2.35);
    if (id==='area') cameraMove={target:center.clone(),position:overview.clone(),zoom:.44};
    else reset();
  }

  function focusEmployee(id,follow=false) {
    const actor=population?.actors.find(item=>item.person.id===id);
    if (!actor || characterActive()) return;
    following=follow?id:null;
    focus(actor.root.position.x,actor.root.position.z,host.clientWidth<650?3.7:4.7);
  }

  function prepareShot(width,height) {
    const {id,start,end}=replay.shot;
    const room=roomById[id], home=id.startsWith('home-') && homeByEmployee[id.slice(5)];
    const employee=id.startsWith('employee-')?population?.actors.find(actor=>actor.person.id===id.slice(9)):null;
    const district=Object.hasOwn(cityDistricts,id) && cityDistricts[id];
    const progress=THREE.MathUtils.smoothstep(replay.time,start,end);
    const subject=employee?.root.position || room || home || district || center;
    const zoom=employee?5:room?3.05:home?2.8:district ? .32 : id==='campus' ? .53 : .49;
    const heading=home?home.angle+.31:district ? .7 : .53;
    const sweep=heading+progress*.28;
    const radius=district?180:100;
    shotTarget.set(subject.x+(progress-.5)*(district?15:2),.52,subject.z);
    exportCamera.position.set(shotTarget.x+Math.sin(sweep)*radius,radius*.87,shotTarget.z+Math.cos(sweep)*radius);
    exportCamera.lookAt(shotTarget);
    const vertical=26.4, horizontal=vertical*width/height;
    Object.assign(exportCamera,{left:-horizontal,right:horizontal,top:vertical,bottom:-vertical,zoom});
    exportCamera.updateProjectionMatrix();
    exportCamera.updateMatrixWorld();
    return {view:exportCamera,target:shotTarget,zoom,mode:district||home||id==='campus'?'exterior':
      employee?structureView('auto',shotTarget,zoom,false):'interior'};
  }

  function focusDisplay(room,type) {
    const view=world?.displays.focus(room,type);
    if (!view) return;
    displayReturn ??= {target:controls.target.clone(),position:camera.position.clone(),zoom:camera.zoom,following};
    controls.enabled=false;
    following=null;
    const target=view.center;
    const direction=view.normal.setY(room==='gaming'?1.2:.66).normalize().multiplyScalar(16);
    cameraMove={target,position:target.clone().add(direction),zoom:host.clientWidth<650?40:33};
  }

  function closeDisplay() {
    if (!displayReturn) return;
    const previous=displayReturn;
    displayReturn=null;
    following=previous.following;
    cameraMove=characterActive()?null:previous;
    controls.enabled=!characterActive();
  }

  controls.addEventListener('start',()=>{cameraMove=null;following=null;});
  function updateCamera(delta) {
    const blend=1-Math.exp(-delta*7);
    const root=following && population?.actors.find(item=>item.person.id===following)?.root;
    if (root) {
      temp.copy(root.position).y=.55;
      if (cameraMove) {
        offset.copy(temp).sub(cameraMove.target);
        cameraMove.target.add(offset);
        cameraMove.position.add(offset);
      } else {
        offset.copy(temp).sub(controls.target).multiplyScalar(blend);
        controls.target.add(offset);
        camera.position.add(offset);
      }
    }
    if (cameraMove) {
      controls.target.lerp(cameraMove.target,blend);
      camera.position.lerp(cameraMove.position,blend);
      camera.zoom=THREE.MathUtils.lerp(camera.zoom,cameraMove.zoom,blend);
      camera.updateProjectionMatrix();
      if (controls.target.distanceToSquared(cameraMove.target)<.0001 &&
          camera.position.distanceToSquared(cameraMove.position)<.0001 &&
          Math.abs(camera.zoom-cameraMove.zoom)<.002) cameraMove=null;
    }
    const homeCutaway=camera.zoom>1.3 && buildingMode!=='exterior' && homes.some(home=>
      Math.abs(home.x-controls.target.x)<4.5 && Math.abs(home.z-controls.target.z)<4.5);
    // Keep nearby roofs from hiding the interior when inspecting a city home.
    controls.maxPolarAngle=homeCutaway ? .43 : 1.18;
    controls.update();
    const {x,z}=controls.target;
    controls.target.x=THREE.MathUtils.clamp(x,-cityEdge,cityEdge);
    controls.target.z=THREE.MathUtils.clamp(z,-cityEdge,cityEdge);
    camera.position.x+=controls.target.x-x;
    camera.position.z+=controls.target.z-z;
    if (!cameraMove && !displayReturn) {
      offset.copy(camera.position).sub(controls.target).setLength(Math.max(overview.length(),54/camera.zoom));
      camera.position.copy(controls.target).add(offset);
    }
  }

  function refreshLighting(delta) {
    const hour=new Date((state?.now ?? Date.now())+7*3600_000).getUTCHours();
    const target=mode==='evening' || (mode==='auto' && (hour>=18 || hour<6)) ? 1:0;
    night=THREE.MathUtils.lerp(night,target,1-Math.exp(-delta*4));
    scene.background.set(day.backdrop).lerp(backgroundNight,night);
    if (scene.fog) scene.fog.color.copy(scene.background);
    sun.color.set(day.key).lerp(sunNight,night);
    ambient.color.set(day.sky).lerp(skyNight,night);
    ambient.groundColor.set(day.ground).lerp(groundNight,night);
    sun.intensity=THREE.MathUtils.lerp(day.sun,evening.sun,night);
    ambient.intensity=THREE.MathUtils.lerp(day.ambient,evening.ambient,night);
    interior.intensity=THREE.MathUtils.lerp(day.interior,evening.interior,night);
    atrium.intensity=night*27;
    renderer.toneMappingExposure=THREE.MathUtils.lerp(day.exposure,evening.exposure,night);
    if (world) {
      world.warmGlow.opacity=THREE.MathUtils.lerp(day.glow,evening.glow,night);
      world.fixtureLight(night);
      world.outdoors.lighting(night);
      city?.lighting(night);
    }
  }
  const backgroundNight=new THREE.Color(evening.backdrop), sunNight=new THREE.Color(evening.key);
  const skyNight=new THREE.Color(evening.sky), groundNight=new THREE.Color(evening.ground);

  function updateLabels(width,height) {
    if (renderedBuildingMode==='exterior' || viewZoom()<.25) {
      for (const {element} of roomLabels) element.hidden=true;
      return;
    }
    const view=viewCamera(), zoom=viewZoom(), target=viewTarget();
    const avatar=characterActive()?temp.copy(target).project(view):null;
    const avatarX=avatar && (.5+avatar.x*.5)*width;
    const avatarY=avatar && (.5-avatar.y*.5)*height;
    const boxes=[];
    const narrow=width<700;
    for (const {room,element,anchors} of roomLabels) {
      const focused=selected===room.id;
      const relevant=zoom<18 && (focused || (zoom>=1.18 && !narrow && zoom<1.65) ||
        (zoom>=1.65 && Math.hypot(target.x-room.x,target.z-room.z)<(characterActive()?5.8:9.2)));
      const labelWidth=Math.min(138,44+room.label.length*4.2);
      let position=null;
      if (relevant) {
        for (const anchor of anchors) {
          temp.copy(anchor).project(view);
          if (temp.z<=-1 || temp.z>=1) continue;
          const left=(temp.x*.5+.5)*width, top=(.5-temp.y*.5)*height;
          if (left<labelWidth/2+9 || left>width-labelWidth/2-9 || top<75 || top>height-74) continue;
          if (avatar && Math.abs(left-avatarX)<labelWidth/2+width*.07 && Math.abs(top-avatarY)<height*.16) continue;
          const overlaps=boxes.some(item=>Math.abs(item.left-left)<(labelWidth+item.width)/2+10 && Math.abs(item.top-top)<28);
          if (overlaps && !focused) continue;
          position={left,top,width:labelWidth};
          break;
        }
      }
      element.hidden=!position;
      element.classList.toggle('selected',focused);
      if (!position) continue;
      const {left,top}=position;
      element.style.transform='translate3d('+Math.round(left)+'px,'+Math.round(top)+'px,0) translate(-50%,-50%)';
      boxes.push(position);
    }
  }

  function updateSpeech(width,height) {
    let closest=null, distance=7.5, x, y;
    if (population && viewZoom()>2.15 && state?.phase!=='paused') {
      const view=viewCamera(), target=viewTarget();
      const candidates=shared && !leading?[population.sharedTurn].filter(Boolean):[...population.turns.values()];
      if ((!shared || leading) && population.solo) candidates.push(population.solo);
      candidates.sort((a,b)=>Number(a!==shownTurn)-Number(b!==shownTurn));
      if ((!shared || leading) && population.directTurn) candidates.unshift(population.directTurn);
      for (const turn of candidates) {
        const actor=turn.speaker;
        const position=actor.root.position;
        const range=Math.hypot(position.x-target.x,position.z-target.z);
        if (range>=distance || (turn.solo && closest)) continue;
        temp.copy(position).y+=actor.stature+(actor.stage==='seated'?-.19:.15);
        temp.project(view);
        if (temp.z<=-1 || temp.z>=1) continue;
        const left=(.5+temp.x*.5)*width, top=(.5-temp.y*.5)*height;
        if (left<42 || left>width-42 || top<146 || top>height-84) continue;
        closest=turn;
        distance=range;
        x=left;
        y=top;
        if (turn===shownTurn || turn===population.directTurn) break;
      }
    }
    bubble.hidden=!closest;
    if (lips?.turn!==closest) {
      clearMouth();
      if (closest) lips={turn:closest,timeline:createLipTimeline(closest.text,closest.duration),
        started:performance.now(),sampleAt:null,finished:false};
    }
    voice.show(closest,THREE.MathUtils.clamp(1-distance/10,.30,.92));
    if (!closest) return;
    const mouth=closest.speaker.mouth;
    if (mouth) {
      const sampledAt=performance.now();
      const since=Number.isFinite(lips.sampleAt)?
        Math.min(.08,Math.max(0,(sampledAt-lips.sampleAt)/1000)):0;
      const pose=lips.finished?{open:0,round:0,wide:0}:
        lips.timeline.pose((sampledAt-lips.started)/1000);
      blendEmployeeMouth(mouth,pose,since);
      lips.sampleAt=sampledAt;
    }
    if (shownTurn!==closest) {
      shownTurn=closest;
      speakerName.textContent=closest.speaker.person.employee;
      dialogue.textContent=closest.text;
    }
    const margin=width<560?110:136;
    const left=THREE.MathUtils.clamp(x,margin,width-margin);
    bubble.style.transform='translate3d('+Math.round(left)+'px,'+Math.round(y)+'px,0) translate(-50%,-100%)';
    bubble.style.setProperty('--speech-tail',Math.round(x-left)+'px');
  }

  async function load() {
    if (loaded) return;
    onMessage('Menyiapkan kantor…');
    const existing=new Set(scene.children);
    world=await buildWorld(scene,shadow);
    for (const root of scene.children.filter(child=>!existing.has(child))) {
      root.updateMatrixWorld(true);
      root.traverse(node=>{ node.matrixAutoUpdate=false; });
    }
    city=await streamingCity(scene,model,low);
    renderedBuildingMode=undefined;
    world.displays.sync(state);
    let storage;
    try { storage=window.localStorage; } catch { /* Storage can be denied by browser settings. */ }
    const vehicleNav=navigation(world.obstacles);
    nav=navigation([...world.obstacles,...pedestrianOnlyObstacles]);
    const liveNav={clear:(...args)=>nav.clear(...args),route:(...args)=>nav.route(...args)};
    traffic=await campusTraffic(scene,vehicleNav,(id,asset)=>population?.receiveFood(id,asset));
    population=await createActors(scene,liveNav,shadow,state,requestDialogue,storage);
    population.campus(traffic.obstacles);
    if(shared) restoreOffice(shared);
    else if(!['paused','arrival'].includes(state?.phase)) population.catchUp(42,{...state,dialogueEnabled:false});
    const playerNav={clear(from,to,ignore,radius) {
      return liveNav.clear(from,to,ignore,radius) &&
        (withinSite(from,.30) && withinSite(to,.30) || city.clear(from,to,radius));
    }};
    try { character=await createCharacter(scene,playerNav,shadow); }
    catch (error) { console.error('Avatar Dika gagal dimuat',error); }
    for (const room of rooms) {
      const element=document.createElement('button');
      element.className='room-label';
      element.type='button';
      element.textContent=room.label;
      element.style.setProperty('--room-accent',room.accent);
      element.addEventListener('click',()=>onSelect(null,room.id));
      labels.append(element);
      const front=room.style==='hub'?-.5:-room.depth/2-.34;
      const anchors=[[0,front],[0,-.9],[-room.width*.26,.25],[room.width*.26,.25]].map(([x,depth])=>{
        const [worldX,worldZ]=point(room,x,depth);
        return new THREE.Vector3(worldX,.56,worldZ);
      });
      roomLabels.push({element,room,anchors});
    }
    renderer.shadowMap.needsUpdate=true;
    loaded=true;
    const errors=[...world.errors,...population.errors];
    if (errors.length) console.warn('Aset kantor fallback prosedural:',errors.length);
    onMessage('');
  }

  renderer.domElement.addEventListener('pointerdown',event=>{
    if (displayReturn || replay || event.button!==0 || (characterActive()?drag:!event.isPrimary)) return;
    press=[event.clientX,event.clientY];
    if (characterActive()) {
      drag={id:event.pointerId,x:event.clientX,y:event.clientY,moved:false};
      renderer.domElement.setPointerCapture(event.pointerId);
    }
  });
  renderer.domElement.addEventListener('pointermove',event=>{
    if (drag?.id!==event.pointerId || !press) return;
    if (!drag.moved && Math.hypot(event.clientX-press[0],event.clientY-press[1])<5) return;
    drag.moved=true;
    chase.rotate(event.clientX-drag.x,event.clientY-drag.y);
    drag.x=event.clientX;
    drag.y=event.clientY;
  });
  const cancelPointer=()=>{press=null;drag=null;};
  const cancelCapturedPointer=event=>{
    if (characterActive()?event.pointerId===drag?.id:event.isPrimary) cancelPointer();
  };
  renderer.domElement.addEventListener('pointercancel',cancelCapturedPointer);
  renderer.domElement.addEventListener('lostpointercapture',cancelCapturedPointer);
  renderer.domElement.addEventListener('wheel',event=>{
    if (!characterActive()) return;
    event.preventDefault();
    chase.zoom(event.deltaY<0?1.12:1/1.12);
  },{passive:false});
  renderer.domElement.addEventListener('pointerup',event=>{
    if (!press || (characterActive()?event.pointerId!==drag?.id:!event.isPrimary)) return;
    const moved=drag?.moved || Math.hypot(press[0]-event.clientX,press[1]-event.clientY)>7;
    cancelPointer();
    if (moved) return;
    const bounds=host.getBoundingClientRect();
    pointer.set((event.clientX-bounds.left)/bounds.width*2-1,1-(event.clientY-bounds.top)/bounds.height*2);
    ray.setFromCamera(pointer,viewCamera());
    if (chooseFurniture) {
      const id=world?.pickFurniture(ray);
      if (id) chooseFurniture(id);
      return;
    }
    const device=renderedBuildingMode==='interior'?world?.displays.pick(ray,scene.children.filter(child=>child.visible)):null;
    if (device) { onDisplay(device); return; }
    const candidate=population?.actors.map(actor=>{
      temp.copy(actor.root.position).y+=actor.stage==='seated'?.45:.8;
      return {actor,distance:ray.ray.distanceSqToPoint(temp)};
    }).filter(item=>item.distance<.51**2).sort((a,b)=>a.distance-b.distance)[0];
    if (candidate) { onSelect(candidate.actor.person.id,null); return; }
    if (!ray.ray.intersectPlane(groundPlane,temp)) return;
    const room=rooms.find(item=>insideRoom(item,[temp.x,temp.z]));
    if (room) onSelect(null,room.id);
  });

  let lastFrame=performance.now(), lastLabelUpdate=-Infinity;
  renderer.setAnimationLoop(now=>{
    const delta=Math.min((now-lastFrame)/1000,.65);
    lastFrame=now;
    if (suspended || document.hidden) return;
    const width=host.clientWidth, height=host.clientHeight;
    if (!width || !height) return;
    if (population && replay) {
      const {frames}=replay;
      if (replay.playing) replay.time=Math.min(replay.end,replay.time+delta*replay.speed*1000);
      if (replay.time>=replay.end) replay.playing=false;
      while (replay.index<frames.length-2 && frames[replay.index+1].at<=replay.time) replay.index++;
      while (replay.index>0 && frames[replay.index].at>replay.time) replay.index--;
      const frame=frames[replay.index], next=frames[replay.index+1];
      const fraction=THREE.MathUtils.clamp((replay.time-frame.at)/(next.at-frame.at),0,1);
      population.replayPose(fraction===1?next:frame,next,fraction);
      const current=fraction===1?next:frame;
      replay.turn=current.turn;
      world.displays.agenda(current.agenda ?? '');
    } else if (population) {
      if (state!==previousState || meeting!==previousMeeting || laidOut!==previousLayout) {
        simulationState=meeting||laidOut?{...state,meeting,dialogueEnabled:false}:state;
        previousState=state;
        previousMeeting=meeting;
        previousLayout=laidOut;
      }
      const steps=Math.max(1,Math.ceil(delta/.05));
      const speechFocus=viewZoom()>2.15 ? viewTarget() : null;
      for (let step=0;step<steps;step++) {
        if (characterView()) character.update(delta/steps,movement,chase.forward,
          traffic?population.actors.concat(traffic.obstacles.filter(item=>item.root.visible)):population.actors);
        if (!shared || leading) population.update(delta/steps,simulationState,
          speechFocus,viewZoom()<1.6,characterActive()?character.root:null);
        else population.followSnapshot(delta/steps);
      }
      world?.showDockedControllers(population.game.players);
      if (!shared || leading) traffic?.update(Math.min(delta,.06),state,
        [...population.actors.map(actor=>actor.root),...(character?[character.root]:[])],population.actors,
        id=>population.living.needs(id));
      else traffic?.follow(shared.snapshot?.traffic,delta);
      population.pickup(traffic?.pickup(),traffic?.handingOff());
      if (traffic) {
        host.dataset.campusActors=String(traffic.roots.filter(root=>root.visible).length);
        host.dataset.foodCourier=String(traffic.courierActive());
      }
      if (population.actors.length===12 && population.actors[0].root.visible && now>=nextRecording) {
        nextRecording=now+400;
        host.dispatchEvent(new CustomEvent('office-frame',{detail:{...population.replayFrame(),agenda:meeting?.agenda}}));
      }
    }
    if (characterView()) chase.update(character.root,delta,width<650);
    else {
      updateCamera(delta);
      camera.updateMatrixWorld();
    }
    const size=replay?.exportSize;
    if (size && (!exportBuffer || size[0]!==exportBuffer[0] || size[1]!==exportBuffer[1])) {
      exportBuffer=size;
      renderer.setPixelRatio(1);
      renderer.setSize(...size,false);
    } else if (!size && exportBuffer) {
      exportBuffer=null;
      renderer.setPixelRatio(pixelRatio());
      resize();
    }
    if (!replay && loaded) {
      averageFrame+=.04*(delta-averageFrame);
      fastFrames=averageFrame<.019?fastFrames+1:0;
      if (now-qualitySample>2500) {
        qualitySample=now;
        const floor=compact ? .65 : .72;
        const next=averageFrame>.029?Math.max(floor,renderScale-.12):
          fastFrames>360?Math.min(1,renderScale+.10):renderScale;
        if (next!==renderScale) {
          renderScale=next;
          renderer.setPixelRatio(pixelRatio());
          host.dataset.renderScale=renderScale.toFixed(2);
        }
      }
    }
    const shot=replay?.shot && prepareShot(...(size ?? [width,height]));
    const view=shot?.view ?? viewCamera(), target=shot?.target ?? viewTarget(), zoom=shot?.zoom ?? viewZoom();
    const cityState=city?.update(target,zoom,state?.now ?? Date.now(),now,
      characterView()?character.root.position:null,population?.actors);
    if (cityState && now-lastLabelUpdate>=45) {
      host.dataset.cityChunks=String(cityState.chunks);
      host.dataset.cityVehicles=String(cityState.vehicles);
      host.dataset.cityPedestrians=String(cityState.pedestrians);
    }
    const siteMode=shot?.mode ?? (displayReturn || replay?'interior':
      structureView(buildingMode,target,zoom,characterView()));
    if (siteMode!==renderedBuildingMode) {
      renderedBuildingMode=siteMode;
      world?.buildings.setMode(siteMode);
      renderer.shadowMap.needsUpdate=true;
      host.dataset.buildings=siteMode;
    }
    world?.walls(siteMode,view.position,target,zoom>1.5 && zoom<10 && (!replay || Boolean(shot)),characterView());
    refreshLighting(delta);
    const lounge=roomById.gaming;
    const gameVisible=zoom>=2 && Math.hypot(target.x-lounge.x,target.z-lounge.z)<10;
    world?.displays.update(now,zoom,population?.game,gameVisible);
    if (!replay) updateSpeech(width,height);
    if (!replay && population && zoom>2.15 && state?.phase!=='paused') sound.update(population.actors,target,view.position);
    else sound.clear();
    renderer.render(scene,view);
    replay?.onFrame?.(renderer.domElement,replay.turn,replay.time,replay.playing);
    if (now-lastLabelUpdate>=45) {
      updateLabels(width,height);
      lastLabelUpdate=now;
      host.dataset.drawCalls=String(renderer.info.render.calls);
      host.dataset.activeEmployees=String(population?.actors.filter(actor=>actor.root.visible).length ?? 0);
    }
  });

  return {
    load,reset,focusRoom,focusEmployee,focusDisplay,closeDisplay,focusDistrict,
    buildings(value) { buildingMode=value; },
    deliveryStatus() { return traffic?.status() ?? ''; },
    orderFood(id,food) {
      if (!traffic || !population || replay || shared && !leading && !laidOut) return 'Gunakan sesi kantor yang sedang memimpin simulasi.';
      return traffic.request(id,food,state,population.actors);
    },
    meeting(value) {
      meeting=value;
      world?.displays.agenda(value?.agenda ?? '');
      return true;
    },
    chooseFurniture(callback) { chooseFurniture=callback; },
    previewLayout(prop) {
      preview.visible=Boolean(prop);
      if (!prop) return;
      const [width,depth,height]=prop.size ?? furniture[prop.type].slice(1);
      preview.scale.set(width,height,depth);
      preview.position.set(prop.at[0],height/2+.03,prop.at[1]);
      preview.rotation.y=prop.angle;
    },
    layout(edits) {
      if (!loaded || replay || characterActive() || meeting) return false;
      const result=checkLayout(edits);
      if (!result) return false;
      for (const actor of population.actors) {
        let from=[actor.root.position.x,actor.root.position.z];
        const support=actor.anchor.support;
        if (nav.clear(from,from,support,.1) && !result.nav.clear(from,from,support,.1)) return false;
        for (const to of actor.path) {
          if (nav.clear(from,to) && !result.nav.clear(from,to)) return false;
          from=to;
        }
      }
      world.layout(result.props);
      nav=result.nav;
      laidOut=result.props.size>0;
      if (laidOut) {
        shared=null;
        leading=false;
      }
      renderer.shadowMap.needsUpdate=true;
      return true;
    },
    layoutActive() { return laidOut; },
    startReplay(frames) {
      if (!loaded || frames.length<2 || replay || meeting) return false;
      closeDisplay();
      const saved=population.replayFrame();
      const visible=population.actors[0].root.visible;
      population.visible(true);
      const playerVisible=characterActive();
      if (playerVisible) character.root.visible=false;
      replay={frames,time:frames[0].at,end:frames.at(-1).at,index:0,speed:1,playing:false,saved,visible,playerVisible,
        camera:{position:camera.position.clone(),target:controls.target.clone(),zoom:camera.zoom},following};
      following=null;
      voice.show(null);
      clearMouth();
      bubble.hidden=true;
      return true;
    },
    replayOptions(values) { if (replay) Object.assign(replay,values); },
    stopReplay() {
      if (!replay) return;
      population.replayPose(replay.saved,replay.saved,0);
      population.visible(replay.visible);
      if (replay.playerVisible) character.root.visible=true;
      following=replay.following;
      cameraMove=replay.camera;
      world.displays.agenda(meeting?.agenda ?? '');
      replay=null;
    },
    dispose() {
      save();
      voice.stop();
      sound.dispose();
      clearMouth();
      window.removeEventListener('pagehide',save);
      window.removeEventListener('pointerdown',unlockAudio);
      window.removeEventListener('keydown',unlockAudio);
      document.removeEventListener('visibilitychange',visibility);
      renderer.setAnimationLoop(null);
      resizeObserver.disconnect();
      controls.dispose();
      world?.outdoors.dispose();
      world?.buildings.dispose();
      world?.disposeFixtures();
      city?.dispose();
      traffic?.dispose();
      renderer.dispose();
      preview.geometry.dispose();
      preview.material.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
      bubble.remove();
      for (const {element} of roomLabels) element.remove();
    },
    displayTypes(room) { return world?.displays.types(room) ?? []; },
    gamePlayers() { return population?.game.players.size ?? 0; },
    employeeLife(id) {
      if(shared && !leading) return shared.snapshot?.actors.find(actor=>actor.id===id)?.life;
      return population?.living.snapshot(id);
    },
    sharedSnapshot() {
      if (!replay && leading && population?.actors.length===12) return {...population.capture(),traffic:traffic?.snapshot()};
    },
    sharedOffice(value) {
      if(!value || replay || laidOut)return;
      if(!value.leader || !leading || value.resume) restoreOffice(value);
      leading=value.leader;
      shared=value;
    },
    nearbyEmployee() {
      if (!characterActive()) return null;
      const from=character.root.position;
      let closest=null, distance=3;
      for (const actor of population.actors) {
        const to=actor.root.position;
        const range=Math.hypot(to.x-from.x,to.z-from.z);
        if (range>=distance || !character.canInteract(to)) continue;
        closest=actor.person.id;
        distance=range;
      }
      return closest;
    },
    interact(id,action) {
      if (!characterActive()) return 'Masuk ke mode Dika dulu.';
      if (shared && !leading) return 'Pegawai sedang dikendalikan oleh sesi Anshel lain. Gunakan sesi itu untuk interaksi.';
      const actor=population.actors.find(item=>item.person.id===id);
      if (!actor) return 'Pegawai belum tersedia.';
      if (action==='invite') return population.invite(actor,state);
      if (actor.root.position.distanceTo(character.root.position)>3.1 || !character.canInteract(actor.root.position))
        return 'Dekati '+actor.person.employee+' untuk mengobrol.';
      return population.chat(actor,state);
    },
    hasCharacter() { return Boolean(character); },
    partner(id) {
      const actor=population?.actors.find(item=>item.person.id===id);
      character?.setPartner(actor?.figure.getObjectByName('body-mesh') ?? null);
    },
    characterMode(enabled) {
      if (replay) return replay.playerVisible;
      closeDisplay();
      if (!character || enabled===characterActive()) return characterActive();
      if (enabled) {
        if (!character.enable(true,population.actors)) return false;
        following=null;
        cameraMove=null;
        controls.enabled=false;
        reset();
      } else {
        character.enable(false,population.actors);
        population.clearInteraction();
        controls.enabled=true;
        cancelPointer();
        movement.x=movement.y=0;
      }
      return enabled;
    },
    moveCharacter(x,y) { movement.x=x; movement.y=y; },
    voice(enabled) { voice.enable(enabled); },
    spatialAudio(enabled) {
      sound.enable(enabled);
      if (enabled) unlockAudio();
    },
    suspend(value) {
      suspended=value;
      if (value) {
        save();
        voice.show(null);
        sound.clear();
        clearMouth();
      }
    },
    state(value) {
      if (!value) return;
      if (!replay && auditCursor!==null) {
        for (const entry of value.audit) {
          if (entry.id<=auditCursor || entry.action!=='completed') continue;
          const task=value.tasks.find(item=>item.id===entry.task);
          if (task) population?.celebrate(task.division);
        }
      }
      auditCursor=value.audit[0]?.id ?? 0;
      state=value;
      world?.displays.sync(value);
    },
    select(id) { selected=id; },
    actorState(id) {
      const actor=population?.actors.find(item=>item.person.id===id);
      if (!actor) return null;
      return {stage:actor.stage,animation:actor.animation,activity:actor.actual,
        x:actor.root.position.x,z:actor.root.position.z,y:actor.root.position.y};
    },
    follow(id) {
      if (characterActive()) return false;
      if (following===id) { following=null; return false; }
      focusEmployee(id,true);
      return true;
    },
    isFollowing(id) { return following===id; },
    zoom(factor) {
      if (characterActive()) { chase.zoom(factor); return; }
      cameraMove=null;
      camera.zoom=THREE.MathUtils.clamp(camera.zoom*factor,controls.minZoom,controls.maxZoom);
      camera.updateProjectionMatrix();
    },
    lighting(value) { mode=value; },
    quality(low) {
      compact=low;
      renderScale=1;
      renderer.setPixelRatio(pixelRatio());
      renderer.shadowMap.enabled=!compact;
      renderer.shadowMap.needsUpdate=true;
      resize();
    },
  };
}
