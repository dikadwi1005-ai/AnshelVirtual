import { activities, divisions, timezone } from './catalog.js';
import { createCharacterStick } from './character-input.js';
import { cityDistricts } from './city-plan.js';
import { displayModes, displayState, workstationTask } from './display-state.js';
import { employeeProfile } from './employee-profiles.js';
import { foodMenu, rooms, roomById, wings } from './layout.js';
import { officeStudio } from './office-studio.js';
import { loadSceneModule, lowGraphics, SceneModuleError, sceneFailureMessage } from './scene-support.js';

const $ = id => document.getElementById(id);
const buttons = query => [...document.querySelectorAll(query)];
const phaseNames = {closed:'Kantor tutup', arrival:'Karyawan tiba', briefing:'Briefing pagi',
  work:'Jam kerja', lunch:'Istirahat siang', review:'Evaluasi harian', paused:'Dijeda', open:'Kantor buka', overtime:'Lembur'};
const statusNames = {queued:'Dalam antrean',running:'Berjalan',paused:'Dijeda',blocked:'Terhambat',
  awaiting_approval:'Menunggu persetujuan',completed:'Selesai',failed:'Gagal',cancelled:'Dibatalkan'};
const modeNames = {auto:'Ikuti jadwal',open:'Buka kantor',closed:'Tutup kantor',paused:'Jeda simulasi',overtime:'Mulai lembur'};
const dialogueNames = {disabled:'Bawaan',ready:'Groq · Menunggu percakapan',active:'Groq · Aktif',
  fallback:'Bawaan · Groq belum merespons',limit:'Bawaan · Batas harian tercapai'};
const scheduleFields = {arrival:'Kedatangan',open:'Buka',briefingEnd:'Akhir briefing',lunch:'Makan siang',
  lunchEnd:'Akhir makan siang',review:'Mulai evaluasi',close:'Tutup'};
const actionNames = {created:'Dibuat',queued:'Masuk antrean',assigned:'Ditugaskan',running:'Mulai eksekusi',
  completed:'Artefak tersimpan',failed:'Gagal',blocked:'Terhambat',mode:'Mode kantor diubah',
  schedule:'Jadwal diubah',cancel:'Dibatalkan',pause:'Dijeda',resume:'Dilanjutkan',retry:'Diantrekan ulang',
  approve:'Disetujui',reject:'Ditolak',review:'Persetujuan diminta'};
const actionLabels = {pause:'Jeda',resume:'Lanjut',cancel:'Batalkan',retry:'Ulangi',review:'Minta tinjauan',approve:'Setujui',reject:'Tolak'};
const available = {queued:['pause','cancel','review'],running:['pause','cancel'],paused:['resume','cancel'],
  blocked:['retry','cancel'],failed:['retry'],awaiting_approval:['approve','reject','cancel']};
const clockFormat = new Intl.DateTimeFormat('id-ID',{timeZone:timezone,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const dateFormat = new Intl.DateTimeFormat('id-ID',{timeZone:timezone,day:'numeric',month:'short',hour:'2-digit',minute:'2-digit'});
const team = id => divisions.find(person=>person.id===id);

let panel = null, selected = null, selectedRoom = null, taskTab = 'queue';
let workstation = null;
let workstationPreview = null;
let scene, office, poller, refreshing, toastTimer, clockOffset = 0;
let openingScene=false;
const presenceClient=crypto.randomUUID();
let presenceTimer, presenceBusy=false, claimPresence=false;

function releasePresence() {
  const snapshot=scene?.sharedSnapshot();
  if(!snapshot || $('workspace').hidden)return;
  const body=JSON.stringify({client:presenceClient,snapshot,release:true});
  void fetch('/api/office-presence',{method:'POST',headers:{'Content-Type':'application/json'},body,keepalive:true}).catch(()=>{});
}
window.addEventListener('pagehide',releasePresence);
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)releasePresence();
  else void syncPresence();
});

async function syncPresence() {
  if (!scene || presenceBusy || studio.replaying || scene.layoutActive() || document.hidden || $('workspace').hidden) return;
  presenceBusy=true;
  const takeOver=claimPresence;
  claimPresence=false;
  try {
    const snapshot=scene.sharedSnapshot();
    const value=await api('office-presence',{client:presenceClient,snapshot,takeOver});
    if (!$('workspace').hidden) scene.sharedOffice(value);
  } catch {
    // Keep the most recent office state during a temporary connection failure.
  } finally { presenceBusy=false; }
}
let taskKey = null;
let lighting = localStorage.getItem('anshel-lighting') ?? 'auto';
let voiceEnabled = localStorage.getItem('anshel-office-voice')==='on';
let spatialAudio = localStorage.getItem('anshel-office-spatial-audio')==='on';
const partnerChoices=divisions.filter(person=>employeeProfile(person.id).presentation==='perempuan');
let partner=partnerChoices.find(person=>person.id===localStorage.getItem('anshel-partner'))?.id ?? '';
let characterActive=false;
const movementKeys=new Map();
const analog={x:0,y:0};
const keyDirections={KeyW:'up',ArrowUp:'up',KeyS:'down',ArrowDown:'down',
  KeyA:'left',ArrowLeft:'left',KeyD:'right',ArrowRight:'right'};

function updateMovement() {
  const directions=new Set(movementKeys.values());
  scene?.moveCharacter(Number(directions.has('right'))-Number(directions.has('left'))+analog.x,
    Number(directions.has('up'))-Number(directions.has('down'))+analog.y);
}

const stick=createCharacterStick($('character-stick'),(x,y)=>{
  analog.x=x;
  analog.y=y;
  updateMovement();
});

function clearMovement() {
  movementKeys.clear();
  stick.reset();
}

function setCharacterMode(enabled) {
  characterActive=scene?.characterMode(enabled) ?? false;
  clearMovement();
  const button=$('character-mode');
  button.classList.toggle('active',characterActive);
  button.setAttribute('aria-pressed',String(characterActive));
  button.title=characterActive?'Kembali ke mode pengamat':'Main sebagai Dika';
  button.setAttribute('aria-label',button.title);
  $('character-controls').hidden=!characterActive;
}
let latestAudit = null;
let pendingPanelRefresh = false;

const graphicsPreference = () => lowGraphics(localStorage.getItem('anshel-quality'),{
  compact:matchMedia('(max-width: 800px)').matches,
  coarse:matchMedia('(pointer: coarse)').matches,
  memory:navigator.deviceMemory,
});

const escape = value => String(value ?? '').replace(/[&<>"']/g, char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const optionList = (list,current) => list.map(([value,label])=>'<option value="'+escape(value)+'"'+
  (current===value?' selected':'')+'>'+escape(label)+'</option>').join('');
const teamOptions = current => optionList(divisions.map(person=>[person.id,person.name]),current);
const stats = rows => '<dl class="stats">'+rows.map(([key,value])=>'<div><dt>'+escape(key)+'</dt><dd>'+escape(value)+'</dd></div>').join('')+'</dl>';

async function api(path,body,headers={}) {
  const response = await fetch('/api/'+path,body === undefined ? undefined : {
    method:'POST',headers:{'Content-Type':'application/json',...headers},body:JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    if (response.status === 401 && path !== 'login') showLogin();
    throw new Error(data.error ?? 'Permintaan gagal.');
  }
  return data;
}

function notice(message) {
  $('toast').textContent = message;
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(()=>$('toast').hidden=true,4200);
}

function showLogin() {
  clearInterval(poller);
  clearInterval(presenceTimer);
  claimPresence=false;
  $('workspace').hidden = true;
  studio.signOut();
  setCharacterMode(false);
  scene?.suspend(true);
  $('workspace').hidden = true;
  $('auth').hidden = false;
  if ($('task-dialog').open) $('task-dialog').close();
  setPanel(null);
}

async function enter() {
  $('workspace').hidden = false;
  $('auth').hidden = true;
  await refresh(true);
  scene?.suspend(false);
  clearInterval(poller);
  poller = setInterval(()=>refresh().catch(error=>notice(error.message)),1500);
  clearInterval(presenceTimer);
  presenceTimer=setInterval(syncPresence,1500);
  if (scene || openingScene) return;
  openingScene=true;
  try {
    const officeScene=await loadSceneModule(()=>import('./scene.js'));
    scene = officeScene($('scene'),$('room-labels'),select,(message)=>{
      $('scene-message').textContent = message;
      $('scene-message').hidden = !message;
    },openWorkstation,input=>api('dialogue',input).then(result=>result.lines).catch(()=>[]),
    {low:graphicsPreference()});
    scene.state(office);
    scene.buildings(buildingMode);
    void studio.syncMeeting();
    await syncPresence();
    scene.voice(voiceEnabled);
    scene.spatialAudio(spatialAudio);
    setLighting(lighting);
    await scene.load();
    void syncPresence();
    scene.partner(partner);
    $('character-mode').disabled=!scene.hasCharacter();
    if (panel==='office') render();
  } catch(error) {
    console.error('Gagal membuka kantor 3D',error);
    try { scene?.dispose(); } catch(cleanupError) { console.error('Gagal membersihkan renderer 3D',cleanupError); }
    scene = null;
    const message=document.createElement('span');
    message.textContent=sceneFailureMessage(error);
    const retry=document.createElement('button');
    retry.type='button';
    retry.className='scene-retry';
    const reload=error instanceof SceneModuleError;
    retry.textContent=reload?'Muat ulang halaman':'Coba lagi';
    retry.addEventListener('click',()=>{
      if (reload) { window.location.reload(); return; }
      $('scene-message').textContent='Memuat ulang kantor 3D…';
      enter().catch(failure=>notice(failure.message));
    });
    $('scene-message').replaceChildren(message,retry);
    $('scene-message').hidden=false;
  } finally { openingScene=false; }
}

async function refresh(force = false) {
  if (refreshing) {
    await refreshing;
    if (!force) return;
  }
  refreshing = api('state').then(value=>{
    const signature = JSON.stringify([value.phase,value.mode,value.schedule,value.worker,value.workerLastSeenAt,
      value.capabilities,value.people,value.tasks,value.audit,value.counts,value.projects,value.overdueQueueByDivision]);
    const changes = office?.signature !== signature;
    clockOffset = value.now-Date.now();
    clock();
    office = {...value, signature};
    const dialogueStatus=$('dialogue-status');
    if (dialogueStatus) dialogueStatus.textContent=dialogueNames[value.dialogueStatus] ?? dialogueNames.disabled;
    scene?.state(office);
    const completed = latestAudit===null ? null : value.audit.find(item=>item.id>latestAudit && item.action==='completed');
    if (completed) {
      const task=value.tasks.find(item=>item.id===completed.task);
      if (task) notice('Hasil siap · '+team(task.division)?.name);
    }
    latestAudit=value.audit[0]?.id ?? 0;
    $('phase').classList.toggle('live',!['closed','paused'].includes(value.phase));
    $('phase').lastElementChild.textContent = phaseNames[value.phase] ?? value.phase;
    $('worker-light').classList.toggle('online',value.worker);
    $('worker-status').textContent = value.worker ? 'Worker baru aktif' : 'Menunggu sinyal worker';
    const queued = value.counts.queued ?? 0;
    $('queue-badge').hidden = queued === 0;
    $('queue-badge').textContent = queued;
    pendingPanelRefresh ||= changes;
    const editing = document.activeElement?.matches('#panel-content :is(input,textarea,select)');
    if (force || (pendingPanelRefresh && panel !== 'settings' && !editing)) {
      pendingPanelRefresh=false;
      render();
    }
    else if (panel==='office' && selected) updateEmployee();
  });
  try { await refreshing; } finally { refreshing = null; }
}

function setPanel(name) {
  if (panel==='studio' && name!=='studio') studio.close();
  if (panel==='workstation' && name!=='workstation') scene?.closeDisplay();
  panel = name;
  document.querySelector('.inspector').hidden=!name;
  $('panel-content').scrollTop = 0;
  buttons('[data-panel]').forEach(button=>{
    button.classList.toggle('active',button.dataset.panel===name);
    button.setAttribute('aria-pressed',String(button.dataset.panel===name));
  });
  if (name==='studio') {
    title('Anshel Virtual Tech','Studio kantor');
    studio.open();
  } else render();
}

function select(id,room = null) {
  selected = id;
  selectedRoom = room;
  scene?.select(room ?? id);
  if (room) scene?.focusRoom(room);
  setPanel('office');
}

function openWorkstation({room,type}) {
  workstation={room,type:type ?? scene?.displayTypes(room)[0]};
  workstationPreview=null;
  setPanel('workstation');
  if (type) scene?.focusDisplay(room,type);
}

function title(kicker,title) {
  $('panel-kicker').textContent=kicker;
  $('panel-title').textContent=title;
}

function statBar(label,value) {
  const v=Math.max(0,Math.min(100,Math.round(Number(value)||0)));
  const tone=v>=70?'high':v>=40?'mid':'low';
  return '<div class="meter-row"><span>'+label+'</span><div class="meter-track"><i class="meter-fill '+tone+'" style="width:'+v+'%"></i></div><b>'+v+'%</b></div>';
}

function updateEmployee() {
  const plan = office?.people[selected];
  const element=$('employee-status');
  if (!element || !plan) return;
  const actor=scene?.actorState(selected);
  const life=scene?.employeeLife(selected);
  if (actor) {
    element.dataset.stage=actor.stage;
    element.dataset.animation=actor.animation;
  }
  const moving=['walking','aligning','sitting','departing'].includes(actor?.stage);
  const workStatus=plan.executing?'Eksekusi berjalan':plan.task?.status==='blocked'?'Tugas terhambat':
    plan.task ? (!office.worker || !office.capabilities.includes(plan.task.kind) ? 'Menunggu worker' : 'Dalam antrean') : 'Siap';
  const activity=moving ? (plan.executing?'Menuju meja kerja':actor?.activity==='home'?'Pulang ke rumah':
    actor?.activity==='pickup'?'Ambil pesanan':actor && (Math.abs(actor.x)>34 || actor.z<-29 || actor.z>29)?
      'Menuju kantor':'Berjalan') :
    actor?.animation?.endsWith('speak')?'Sedang berbicara':activities[actor?.activity ?? plan.activity];
  const mood=life?.mood ?? plan.mood;
  const meters=life
    ? [['Energi',life.needs.energy],['Fokus',life.needs.focus],['Sosial',life.needs.social],['Istirahat',life.needs.rest],['Hiburan',life.needs.fun]].map(([l,v])=>statBar(l,v)).join('')
    : statBar('Energi',plan.energy);
  const markup='<div class="chip-row">'+
    '<span class="chip accent">'+escape(activity||'Aktif')+'</span>'+
    '<span class="chip">'+escape(workStatus)+'</span>'+
    '<span class="chip">'+escape(mood||'Tenang')+'</span>'+
  '</div><div class="meter-group">'+meters+'</div>'+
  (plan.task?'<p class="status-text">'+escape(plan.task.description)+'</p>':'');
  if (element.innerHTML!==markup) element.innerHTML=markup;
  const social=$('employee-social');
  if (!social) return;
  const details=(life?.relations.length?'<p class="section-label">Rekan akrab</p><div class="meter-group">'+
    life.relations.map(({id,value})=>statBar(team(id).employee,value)).join('')+'</div>':'')+
    '<p class="section-label">Obrolan terakhir</p>'+
    (life?.history.length?'<ul class="task-list">'+life.history.map(item=>'<li class="task-card"><strong>'+
      escape(team(item.speaker).employee)+' · '+escape(item.room==='dika'?'Obrolan dengan Dika':roomById[item.room]?.label ?? activities[item.room] ?? 'Kantor')+
      '</strong><p>'+escape(item.text)+'</p></li>').join('')+'</ul>':'<p class="status-text">Belum ada obrolan tercatat.</p>');
  if (social.innerHTML!==details) social.innerHTML=details;
}

let officeTab='staff';
function renderOffice() {
  const person = team(selected);
  if (person) {
    const profile=employeeProfile(person.id);
    const room=roomById[person.id];
    const hasDisplay=scene?.displayTypes(person.id).length;
    title(person.name,person.employee);
    $('panel-content').innerHTML =
      '<div class="profile-hero">'+
        '<span class="hero-avatar" style="--swatch:'+(room?.accent||'#52b8a5')+'">'+escape(person.employee[0])+'</span>'+
        '<div><strong>'+escape(person.role)+'</strong><small>'+escape(person.specialty)+' · '+escape(person.personality)+'</small></div>'+
      '</div>'+
      '<div id="employee-status"></div>'+
      '<div class="context-actions">'+(characterActive?
        '<button id="chat-employee" type="button">Ajak ngobrol</button><button id="invite-employee" type="button">Panggil ke Atrium</button>':
        '<button id="focus-employee" type="button">Fokus kamera</button><button id="follow" type="button">'+
        (scene?.isFollowing(selected)?'Berhenti ikuti':'Ikuti staf')+'</button>')+
        (hasDisplay?'<button type="button" data-workstation="'+person.id+'">Lihat layar</button>':'')+
        '<button type="button" data-directory>Daftar tim</button>'+
      '</div>'+
      '<div id="employee-social"></div>'+
      '<p class="section-label">Tugas terbaru</p>'+renderTasks(office.tasks.filter(task=>task.division===person.id).slice(0,3),false);
    updateEmployee();
    return;
  }
  const room=roomById[selectedRoom];
  if (room) {
    title(wings[room.wing],room.label);
    const personButton=room.person ? '<button type="button" class="person" data-employee="'+room.person.id+
      '"><span class="initial" style="--swatch:'+room.accent+'">'+room.person.employee[0]+'</span>'+
      '<span><strong>'+room.person.employee+'</strong><small>'+room.person.role+'</small></span><span>›</span></button>' : '';
    const hasDisplay=scene?.displayTypes(room.id).length;
    $('panel-content').innerHTML=(personButton?'<div class="roster">'+personButton+'</div>':'')+
      '<div class="context-actions">'+(hasDisplay?'<button type="button" data-workstation="'+room.id+'">Periksa layar</button>':'')+
      '<button type="button" data-directory>Semua ruang</button></div>';
    return;
  }
  title('Anshel HQ','Kantor & Tim');
  const tabs='<div class="panel-tabs two" role="tablist">'+
    [['staff','Tim (12)'],['rooms','Denah Ruang']].map(([id,label])=>
      '<button type="button" role="tab" class="panel-tab'+(officeTab===id?' active':'')+'" data-office-tab="'+id+'" aria-selected="'+String(officeTab===id)+'">'+label+'</button>'
    ).join('')+'</div>';
  if (officeTab==='staff') {
    $('panel-content').innerHTML=tabs+'<div class="roster">'+divisions.map(p=>{
      const r=roomById[p.id];
      const act=activities[office.people?.[p.id]?.activity]||'Aktif';
      return '<button type="button" class="person" data-employee="'+p.id+'">'+
        '<span class="initial" style="--swatch:'+(r?.accent||'#52b8a5')+'">'+escape(p.employee[0])+'</span>'+
        '<span><strong>'+escape(p.employee)+'</strong><small>'+escape(p.name)+' · '+escape(act)+'</small></span><span>›</span></button>';
    }).join('')+'</div>';
    return;
  }
  $('panel-content').innerHTML=tabs+Object.entries(wings).map(([key,label])=>
    '<p class="section-label">'+label+'</p><div class="quick-rooms">'+rooms.filter(item=>item.wing===key).map(item=>
      '<button type="button" data-room="'+item.id+'">'+item.label+'</button>').join('')+'</div>').join('');
}

const deviceLabels={monitor:'monitor',laptop:'laptop',tv:'TV'};
const gameLabel=()=>{
  const players=scene?.gamePlayers() ?? 0;
  return players ? players+' pemain' : 'Mode demo';
};

function renderWorkstation() {
  const {room:id,type}=workstation;
  const room=roomById[id];
  const snapshot=displayState(office,id);
  const task=workstationTask(office,id);
  title(room.label,id==='gaming'?'Anshel Circuit':'Layar workstation');
  const focusButtons=(scene?.displayTypes(id) ?? []).map(device=>
    '<button type="button" data-focus-display="'+device+'" aria-pressed="'+(device===type)+'">Fokus '+deviceLabels[device]+'</button>');
  const controls='<div class="context-actions">'+focusButtons.join('')+
    '<button type="button" id="minimize-display">Kecilkan layar</button></div>';
  const content=$('panel-content');
  if (id==='gaming') {
    content.innerHTML=controls+'<dl class="stats"><div><dt>Permainan</dt><dd id="game-status">'+gameLabel()+'</dd></div></dl>';
    return;
  }
  const related=office.tasks.filter(item=>item.division===id);
  const queued=related.filter(item=>item.status==='queued');
  const completed=related.filter(item=>item.status==='completed');
  const person=team(id);
  const context=stats([['Pegawai',person?.employee ?? 'Area bersama'],['Antrean',queued.length],
    ['Proyek',[...new Set(related.map(item=>item.project).filter(Boolean))].join(', ') || '—']])+
    '<p class="section-label">Antrean</p>'+renderTasks(queued,false)+
    '<p class="section-label">Hasil terbaru</p>'+renderTasks(completed.slice(0,5),false);
  if (!task) {
    content.innerHTML=controls+stats([['Layar',displayModes[snapshot.mode]]])+context;
    return;
  }
  const logs=office.audit.filter(event=>event.task===task.id).slice(0,8);
  const preview=workstationPreview?.id===task.id
    ? '<pre class="workstation-result">'+escape(workstationPreview.text)+'</pre>' : '';
  const result=task.status==='completed' ? '<div class="task-actions"><button type="button" data-result="'+task.id+
    '">Lihat cuplikan hasil</button><a href="/api/tasks/'+task.id+'/artifact">Unduh hasil</a></div>'+preview : '';
  const rows=[
    ['Layar',displayModes[snapshot.mode]],['Status tugas',statusNames[task.status]??task.status],
    ['Mulai',task.started==null?'—':dateFormat.format(task.started)+' WIB'],
    ['Selesai',task.ended==null?'—':dateFormat.format(task.ended)+' WIB'],
  ];
  if (task.status==='running') rows.push(['Progres',Number.isFinite(task.progress)?task.progress+'%':'Belum dilaporkan']);
  content.innerHTML=controls+'<article class="task-card"><p>'+escape(task.description)+'</p>'+
    (task.project?'<small>'+escape(task.project)+'</small>':'')+stats(rows)+
    (task.error?'<p class="error">'+escape(task.error)+'</p>':'')+
    (task.sha256?'<small class="hash">SHA-256 '+escape(task.sha256)+'</small>':'')+result+'</article>'+
    '<p class="section-label">Log terbaru</p>'+renderAudit(logs)+context;
}

function renderAudit(items) {
  return items.length?'<ul class="audit-list">'+items.map(item=>
    '<li><strong>'+escape(actionNames[item.action]??item.action)+'</strong><br><small>'+
    dateFormat.format(item.at)+' · '+escape(item.actor)+'</small>'+
    (item.detail?'<p>'+escape(item.detail)+'</p>':'')+'</li>').join('')+'</ul>':
    '<p class="status-text">Belum ada aktivitas tercatat.</p>';
}

function renderTasks(tasks,interactive=true) {
  if (!tasks.length) return '<p class="status-text">Belum ada tugas.</p>';
  return '<ul class="task-list">'+tasks.map(task=>{
    const actions = interactive ? (available[task.status] ?? []).map(action=>
      '<button data-action="'+action+'" data-task="'+task.id+'" type="button">'+actionLabels[action]+'</button>').join('') : '';
    const result = task.status==='completed'?'<a href="/api/tasks/'+task.id+'/artifact">Unduh hasil</a>':'';
    const assign = interactive && ['queued','paused','blocked'].includes(task.status)?
      '<select aria-label="Alihkan divisi" data-assign="'+task.id+'">'+teamOptions(task.division)+'</select>':'';
    return '<li class="task-card"><span class="task-state">'+statusNames[task.status]+'</span>'+
      '<p>'+escape(task.description)+'</p><small>'+escape(team(task.division)?.name)+
      (task.project?' · '+escape(task.project):'')+' · '+dateFormat.format(task.created)+'</small>'+
      (interactive && task.status==='queued' && office.now-task.created>=7_200_000?
        '<p class="status-text">Antre ≥2 jam. Periksa eksekusi worker sebelum menjadwalkan ulang.</p>':'')+
      (task.error?'<p class="error">'+escape(task.error)+'</p>':'')+
      (task.sha256?'<small class="hash">SHA-256 '+escape(task.sha256)+'</small>':'')+
      (actions||result||assign?'<div class="task-actions">'+actions+result+assign+'</div>':'')+'</li>';
  }).join('')+'</ul>';
}

function renderSettings() {
  title('Kantor privat','Pengaturan');
  const {schedule,mode} = office;
  $('panel-content').innerHTML = '<form class="settings-form" id="settings-form">'+
    '<section class="settings-card"><h3>Simulasi Kantor</h3>'+
      '<label>Mode kantor<select name="mode">'+optionList(Object.entries(modeNames),mode)+'</select></label>'+
      '<label>Pasangan Dika<select id="character-partner">'+optionList([['','Belum dipilih'],...partnerChoices.map(person=>[person.id,person.employee])],partner)+'</select></label>'+
      '<div class="chip-row"><span class="chip accent" id="dialogue-status">'+(dialogueNames[office.dialogueStatus] ?? dialogueNames.disabled)+'</span></div>'+
    '</section>'+
    '<section class="settings-card"><h3>Grafis & Audio</h3>'+
      '<div class="form-grid">'+
        '<label>Pencahayaan<select id="lighting">'+optionList([['auto','Otomatis · WIB'],['day','Siang'],['evening','Malam']],lighting)+'</select></label>'+
        '<label>Grafis<select id="quality">'+optionList([['auto','Otomatis'],['normal','Standar'],['low','Ringan']],localStorage.getItem('anshel-quality')??'auto')+'</select></label>'+
      '</div>'+
      '<div class="form-grid">'+
        '<label>Suara dialog<select id="office-voice">'+optionList([['off','Subtitle'],['on','Suara ID']],voiceEnabled?'on':'off')+'</select></label>'+
        '<label>Suara langkah<select id="office-spatial-audio">'+optionList([['off','Mati'],['on','Aktif']],spatialAudio?'on':'off')+'</select></label>'+
      '</div>'+
    '</section>'+
    '<section class="settings-card"><h3>Jadwal Kerja · WIB</h3>'+
      '<div class="form-grid">'+Object.entries(scheduleFields).map(([key,label])=>
        '<label>'+label+'<input type="time" name="'+key+'" required value="'+escape(schedule[key])+'"></label>').join('')+'</div>'+
      '<div class="days" aria-label="Hari kerja">'+['Min','Sen','Sel','Rab','Kam','Jum','Sab'].map((day,i)=>
        '<label><input type="checkbox" name="day" value="'+i+'"'+(schedule.days.includes(i)?' checked':'')+'> '+day+'</label>').join('')+'</div>'+
      '<label>Tanggal libur <span>YYYY-MM-DD, pisahkan koma</span><textarea name="holidays" rows="2">'+escape(schedule.holidays.join(', '))+'</textarea></label>'+
      '<button type="submit" class="primary">Simpan pengaturan</button>'+
    '</section>'+
    '<section class="settings-card"><h3>Integrasi Telegram Native</h3>'+
      '<p class="status-text">Aktifkan webhook semua bot divisi yang sudah memiliki token di server.</p>'+
      '<button type="button" id="setup-telegram-bots">Aktifkan Semua Bot Telegram</button>'+
      '<p class="status-text" id="setup-telegram-status" hidden></p>'+
    '</section>'+
    '<button type="button" id="logout">Keluar dari kantor</button></form>';
  $('setup-telegram-bots')?.addEventListener('click',async()=>{
    const btn=$('setup-telegram-bots'), out=$('setup-telegram-status');
    btn.disabled=true; out.hidden=false; out.textContent='Mendaftarkan webhook semua bot…';
    try {
      const res=await api('automation/native-setup',{});
      out.textContent='Berhasil! '+(res.totalConfigured ?? 1)+' bot Telegram aktif.';
    } catch (error) {
      out.textContent='Gagal: '+(error.message||'Coba lagi.');
    } finally { btn.disabled=false; }
  });
}

function renderMonitoring() {
  title('Data aktual · 12 divisi','Monitor kantor');
  const watched=divisions.map(d=>d.id);
  const names=watched.map(id=>team(id)).filter(Boolean);
  const snapshot=office;
  const workerChip='<div class="chip-row"><span class="chip '+(snapshot.worker?'live':'')+'">'+
    (snapshot.worker?'Worker aktif':'Worker idle')+'</span><span class="chip accent">12 Divisi Telegram</span></div>';
  const kpis='<div class="kpi-grid">'+
    '<div class="kpi"><b>'+(snapshot.counts?.queued??0)+'</b><span>Antre</span></div>'+
    '<div class="kpi"><b>'+(snapshot.counts?.running??0)+'</b><span>Jalan</span></div>'+
    '<div class="kpi"><b>'+(snapshot.counts?.awaiting_approval??0)+'</b><span>Review</span></div>'+
    '<div class="kpi"><b>'+((snapshot.counts?.blocked??0)+(snapshot.counts?.failed??0))+'</b><span>Kendala</span></div>'+
  '</div>';
  const matrix='<p class="section-label">Matriks Pegawai</p><div class="matrix-grid">'+
    names.map(p=>{
      const avatar=snapshot.people?.[p.id]||{};
      const jobs=snapshot.tasks.filter(t=>t.division===p.id);
      const current=jobs.find(t=>t.status==='running')||jobs.find(t=>t.status==='queued')||jobs[0];
      const inProgress=avatar.executing===true||jobs.some(t=>t.status==='running');
      const activity=activities[avatar.activity]||'Siap';
      return '<button type="button" class="matrix-card" data-employee="'+escape(p.id)+'">'+
        '<div class="matrix-head"><strong>'+escape(p.employee)+'</strong><i class="'+(inProgress?'busy':'')+'"></i></div>'+
        '<small>'+escape(activity)+'</small>'+
        '<small>'+escape(current?(current.project||statusNames[current.status]||current.status):'Belum ada tugas')+'</small>'+
      '</button>';
    }).join('')+'</div>';
  const results=snapshot.tasks.filter(t=>watched.includes(t.division)&&t.status==='completed').slice(0,4);
  $('panel-content').innerHTML=workerChip+kpis+matrix+'<p class="section-label">Hasil draf terbaru</p>'+renderTasks(results,false);
}
let automationData=null;
async function renderAutomation(force=false) {
  title('Lead Hunter · Jihan','Leads & Prospek');
  if (!automationData || force) {
    $('panel-content').innerHTML='<p class="status-text">Memuat data Lead Hunter…</p>';
    try { automationData=await api('automation'); }
    catch (error) {
      $('panel-content').innerHTML='<p class="status-text">'+escape(error.message||'Gagal memuat Lead Hunter.')+'</p>';
      return;
    }
  }
  if (panel!=='automation') return;
  const d=automationData;
  const st=d.stats||{};
  const cfg=d.leadSettings||{};
  const leads=(d.leads||[]).slice(0,12);
  const leadCards=leads.length?'<ul class="task-list">'+leads.map(lead=>
    '<li class="task-card"><span class="task-state">'+escape(lead.platform||'web')+' · '+escape(lead.status||'new')+'</span>'+
    '<strong>'+escape(lead.analysis?.summary||lead.title||'Lead baru')+'</strong>'+
    stats([['Skor AI',String(lead.analysis?.score??'-')]])+
    (lead.url?'<p><a href="'+escape(lead.url)+'" target="_blank" rel="noopener noreferrer">Buka sumber ↗</a></p>':'')+
    '<div class="context-actions">'+
    ['commented','negotiating','deal','skipped'].map(next=>
      '<button type="button" data-lead-id="'+escape(lead.id)+'" data-lead-status="'+next+'">'+next+'</button>'
    ).join('')+'</div></li>').join('')+'</ul>':
    '<p class="status-text">Belum ada lead baru yang ditemukan Jihan.</p>';
  $('panel-content').innerHTML=
    '<div class="chip-row"><span class="chip '+(cfg.enabled?'live':'')+'">Lead Hunter '+(cfg.enabled?'Aktif':'Nonaktif')+'</span></div>'+
    '<div class="kpi-grid">'+
      '<div class="kpi"><b>'+(st.total??0)+'</b><span>Total</span></div>'+
      '<div class="kpi"><b>'+(st.today??0)+'</b><span>Hari ini</span></div>'+
      '<div class="kpi"><b>'+(st.new??0)+'</b><span>Baru</span></div>'+
      '<div class="kpi"><b>'+(st.deal??0)+'</b><span>Deal</span></div>'+
    '</div>'+
    '<div class="context-actions"><button type="button" class="primary" id="toggle-lead-hunter">'+(cfg.enabled?'Nonaktifkan':'Aktifkan Lead Hunter')+'</button>'+
    '<button type="button" id="refresh-lead-hunter">Segarkan</button></div>'+
    '<p class="section-label">Daftar Lead Terbaru</p>'+leadCards;
  $('toggle-lead-hunter')?.addEventListener('click',async()=>{
    await api('automation',{action:'lead-config',config:{...cfg,enabled:!cfg.enabled}});
    renderAutomation(true);
  });
  $('refresh-lead-hunter')?.addEventListener('click',()=>renderAutomation(true));
  $('panel-content').querySelectorAll('[data-lead-id]').forEach(btn=>btn.addEventListener('click',async()=>{
    await api('automation',{action:'lead-status',id:btn.dataset.leadId,status:btn.dataset.leadStatus});
    renderAutomation(true);
  }));
}
function render() {
  if (!office || !panel) return;
  if (panel==='district') {
    title('Anshel City','Peta & Kawasan');
    const zoneColors={city:'#38bdf8',office:'#10b981',area:'#06b6d4',homes:'#f59e0b',garden:'#34d399',gate:'#94a3b8',downtown:'#6366f1',park:'#22c55e',market:'#fb923c',harbor:'#0ea5e9',civic:'#a78bfa'};
    const zones=[['city','Jelajah Kota'],['office','Anshel HQ'],['area','Kompleks'],['homes','Perumahan'],['garden','Teras'],['gate','Gerbang'],
      ...Object.entries(cityDistricts).map(([id,district])=>[id,district.label])];
    const modeTabs='<div class="panel-tabs" role="tablist" aria-label="Tampilan bangunan">'+
      [['interior','Interior'],['exterior','Gedung Utuh'],['auto','Otomatis']].map(([id,label])=>
        '<button type="button" role="tab" class="panel-tab'+(buildingMode===id?' active':'')+'" data-bmode="'+id+'" aria-selected="'+String(buildingMode===id)+'">'+label+'</button>'
      ).join('')+'</div>';
    $('panel-content').innerHTML=
      '<p class="section-label">Mode Tampilan Bangunan</p>'+modeTabs+
      '<p class="section-label">Distrik & Lokasi Kota</p><div class="zone-grid">'+
      zones.map(([id,label])=>'<button type="button" class="zone-card" data-district="'+id+'" style="--dot:'+(zoneColors[id]||'#38bdf8')+'"><i></i><span>'+escape(label)+'</span></button>').join('')+
      '</div>'+
      '<p class="section-label">Rumah Pegawai</p><div class="quick-rooms">'+divisions.map(person=>
        '<button type="button" data-district="'+person.id+'">'+escape(person.employee)+'</button>').join('')+'</div>'+
      '<p id="district-delivery" class="status-text" role="status"></p>'+
      (office.phase==='lunch'?'<form id="district-food" class="settings-card"><h3>Pesan Makan · Simulasi</h3>'+
        '<div class="form-grid"><label>Pegawai<select name="employee">'+
        optionList(divisions.map(person=>[person.id,person.employee]),'')+'</select></label>'+
        '<label>Menu<select name="food">'+optionList(foodMenu.map(food=>[food,food]),'')+
        '</select></label></div><button type="submit" class="primary">Panggil kurir</button></form>':'');
    updateDelivery();
    return;
  }
  if (panel==='studio') return;
  if (panel==='office') return renderOffice();
  if (panel==='monitor') return renderMonitoring();
  if (panel==='automation') return renderAutomation();
  if (panel==='workstation') return renderWorkstation();
  if (panel==='settings') return renderSettings();
  if (panel==='projects') {
    const projects = new Map();
    for (const row of office.projects) {
      if (!projects.has(row.project)) projects.set(row.project,[]);
      projects.get(row.project).push([statusNames[row.status],row.count]);
    }
    title(projects.size+' proyek','Proyek');
    $('panel-content').innerHTML = projects.size ?
      '<ul class="task-list">'+[...projects].map(([name,rows])=>
        '<li class="task-card"><strong>'+escape(name)+'</strong>'+stats(rows)+'</li>').join('')+'</ul>' :
      '<p class="status-text">Isi nama proyek saat membuat tugas untuk melihat ringkasannya di sini.</p>';
    return;
  }
  if (panel==='tasks') {
    const queued = office.counts.queued ?? 0;
    const running = office.counts.running ?? 0;
    const completed = office.counts.completed ?? 0;
    const blocked = (office.counts.blocked ?? 0) + (office.counts.failed ?? 0);
    title(queued+' antre · '+running+' berjalan','Pusat Tugas');
    const tabBar='<div class="panel-tabs" role="tablist">'+
      [['queue','Antrean & Daftar'],['projects','Proyek'],['audit','Aktivitas']].map(([id,label])=>
        '<button type="button" role="tab" class="panel-tab'+(taskTab===id?' active':'')+'" data-task-tab="'+id+'" aria-selected="'+String(taskTab===id)+'">'+label+'</button>'
      ).join('')+'</div>';
    if (taskTab==='projects') {
      const projects = new Map();
      for (const row of office.projects) {
        if (!projects.has(row.project)) projects.set(row.project,[]);
        projects.get(row.project).push([statusNames[row.status],row.count]);
      }
      $('panel-content').innerHTML = tabBar + (projects.size ?
        '<ul class="task-list">'+[...projects].map(([name,rows])=>
          '<li class="task-card"><strong>'+escape(name)+'</strong>'+stats(rows)+'</li>').join('')+'</ul>' :
        '<p class="status-text">Isi nama proyek saat membuat tugas untuk melihat ringkasannya di sini.</p>');
      return;
    }
    if (taskTab==='audit') {
      $('panel-content').innerHTML = tabBar + renderAudit(office.audit);
      return;
    }
    const summary='<div class="kpi-grid">'+
      '<div class="kpi"><b>'+queued+'</b><span>Antre</span></div>'+
      '<div class="kpi"><b>'+running+'</b><span>Jalan</span></div>'+
      '<div class="kpi"><b>'+completed+'</b><span>Selesai</span></div>'+
      '<div class="kpi"><b>'+blocked+'</b><span>Kendala</span></div>'+
    '</div>';
    const supported = [['diagnostic','diagnostik'],['draft','draf AI']]
      .filter(([kind])=>office.capabilities.includes(kind)).map(([,label])=>label);
    const worker = !office.worker ? 'Worker sedang idle / menunggu jadwal otomatis.' : supported.length ?
      'Worker aktif ('+supported.join(' & ')+').' : 'Worker terhubung.';
    $('panel-content').innerHTML=tabBar+summary+'<p class="status-text">'+worker+'</p>'+renderTasks(office.tasks);
    return;
  }
  title('Log audit','Aktivitas');
  $('panel-content').innerHTML=renderAudit(office.audit);
}

$('panel-content').addEventListener('click',async event=>{
  const button=event.target.closest('button');
  if (!button) return;
  if (button.dataset.taskTab) { taskTab=button.dataset.taskTab; return render(); }
  if (button.dataset.officeTab) { officeTab=button.dataset.officeTab; return render(); }
  if (button.dataset.bmode) { setBuildingMode(button.dataset.bmode); return render(); }
  if (button.dataset.district) return scene?.focusDistrict(button.dataset.district);
  if (button.id==='minimize-display') return scene?.closeDisplay();
  if (button.dataset.workstation) return openWorkstation({room:button.dataset.workstation});
  if (button.dataset.focusDisplay) {
    workstation.type=button.dataset.focusDisplay;
    scene?.focusDisplay(workstation.room,workstation.type);
    for (const control of $('panel-content').querySelectorAll('[data-focus-display]')) {
      control.setAttribute('aria-pressed',String(control===button));
    }
    return;
  }
  if (button.dataset.result) {
    const id=button.dataset.result;
    button.disabled=true;
    try {
      const response=await fetch('/api/tasks/'+id+'/artifact');
      if (response.status===401) return showLogin();
      if (!response.ok) throw new Error('Cuplikan hasil tidak tersedia.');
      const output=await response.text();
      if (panel!=='workstation' || workstationTask(office,workstation.room)?.id!==id) return;
      workstationPreview={id,text:output.length>1800?output.slice(0,1800)+'…':output};
      renderWorkstation();
    } catch(error) { notice(error.message); }
    finally { button.disabled=false; }
    return;
  }
  if (button.dataset.employee) return select(button.dataset.employee);
  if (button.id==='chat-employee' || button.id==='invite-employee') {
    const message=scene?.interact(selected,button.id==='invite-employee'?'invite':'chat');
    if (message) notice(message);
    else setPanel(null);
    return;
  }
  if (button.dataset.room) return select(null,button.dataset.room);
  if ('directory' in button.dataset) return select(null);
  if (button.id==='focus-employee') return scene?.focusEmployee(selected);
  if (button.id==='logout') return api('logout',{}).then(showLogin).catch(error=>notice(error.message));
  if (button.id==='follow') {
    const following=scene?.follow(selected);
    button.textContent=following?'Berhenti mengikuti':'Ikuti dengan kamera';
    return;
  }
  if (!button.dataset.action) return;
  button.disabled=true;
  try {
    await api('tasks/'+button.dataset.task+'/action',{action:button.dataset.action});
    await refresh(true);
  } catch(error) { notice(error.message); button.disabled=false; }
});

$('panel-content').addEventListener('change',async event=>{
  const field=event.target;
  if (field.id==='building-mode') return setBuildingMode(field.value);
  if (field.id==='lighting') setLighting(field.value);
  if (field.id==='character-partner') {
    partner=partnerChoices.find(person=>person.id===field.value)?.id ?? '';
    if (partner) localStorage.setItem('anshel-partner',partner);
    else localStorage.removeItem('anshel-partner');
    scene?.partner(partner);
  }
  if (field.id==='office-voice') {
    voiceEnabled=field.value==='on';
    localStorage.setItem('anshel-office-voice',field.value);
    scene?.voice(voiceEnabled);
  }
  if (field.id==='office-spatial-audio') {
    spatialAudio=field.value==='on';
    localStorage.setItem('anshel-office-spatial-audio',field.value);
    scene?.spatialAudio(spatialAudio);
  }
  if (field.id==='quality') {
    if (field.value==='auto') localStorage.removeItem('anshel-quality');
    else localStorage.setItem('anshel-quality',field.value);
    scene?.quality(graphicsPreference());
  }
  if (!field.dataset.assign) return;
  try {
    await api('tasks/'+field.dataset.assign+'/action',{action:'assign',division:field.value});
    await refresh(true);
  } catch(error) { notice(error.message); render(); }
});

$('panel-content').addEventListener('submit',async event=>{
  if (event.target.id==='district-food') {
    event.preventDefault();
    const fields=new FormData(event.target);
    const error=scene?.orderFood(fields.get('employee'),fields.get('food'));
    if (error) notice(error);
    updateDelivery();
    return;
  }
  if (event.target.id!=='settings-form') return;
  event.preventDefault();
  const fields = new FormData(event.target);
  const schedule = Object.fromEntries(Object.keys(scheduleFields).map(key=>[key,fields.get(key)]));
  schedule.days = fields.getAll('day').map(Number);
  schedule.holidays = fields.get('holidays').split(',').map(date=>date.trim()).filter(Boolean);
  try {
    await api('settings',{mode:fields.get('mode'),schedule});
    await refresh(true);
    notice('Pengaturan tersimpan.');
  } catch(error) { notice(error.message); }
});

buttons('[data-panel]').forEach(button=>button.addEventListener('click',()=>{
  const next=button.dataset.panel;
  if (panel===next) setPanel(null);
  else if (next==='office') select(null);
  else setPanel(next);
}));
$('inspector-back').addEventListener('click',()=>setPanel(null));
document.addEventListener('keydown',event=>{
  if (event.key==='Escape' && !$('task-dialog').open) setPanel(null);
});

const icons = {
  zoomIn:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3M11 8v6M8 11h6"/>',
  zoomOut:'<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3M8 11h6"/>',
  plus:'<path d="M5 12h14M12 5v14"/>',
  reset:'<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  building:'<rect width="16" height="20" x="4" y="2" rx="2"/><path d="M9 22v-4h6v4M8 6h.01M16 6h.01M12 6h.01M12 10h.01M12 14h.01M16 10h.01M16 14h.01M8 10h.01M8 14h.01"/>',
  fullscreen:'<path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3"/>',
  moon:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun:'<circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>',
  settings:'<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  character:'<circle cx="12" cy="7" r="4"/><path d="M5.5 21a6.5 6.5 0 0 1 13 0"/>',
  office:'<path d="M3 9.5 12 3l9 6.5V20a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1z"/><path d="M9 21v-7h6v7"/>',
  map:'<path d="M14.106 5.553a2 2 0 0 0 1.788 0l3.659-1.83A1 1 0 0 1 21 4.619v12.764a1 1 0 0 1-.553.894l-4.553 2.277a2 2 0 0 1-1.788 0l-4.212-2.106a2 2 0 0 0-1.788 0l-3.659 1.83A1 1 0 0 1 3 19.381V6.618a1 1 0 0 1 .553-.894l4.553-2.277a2 2 0 0 1 1.788 0z"/><path d="M15 5.764v15M9 3.236v15"/>',
  project:'<rect width="20" height="14" x="2" y="7" rx="2"/><path d="M16 21V5a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"/>',
  monitor:'<rect width="20" height="14" x="2" y="3" rx="2"/><path d="M8 21h8m-4-4v4"/>',
  activity:'<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5m4-1v5l3 2"/>',
  tasks:'<rect width="8" height="4" x="8" y="2" rx="1"/><path d="M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2"/><path d="m9 14 2 2 4-4"/>',
  studio:'<path d="M20.2 6 3 11l-.9-2.4c-.3-1.1.3-2.2 1.3-2.5l13.5-4c1.1-.3 2.2.3 2.5 1.3Z"/><path d="m6.2 5.3 3.1 3.9m3.1-5.8 3.1 4M3 11h18v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>',
  automation:'<path d="M13 2 3 14h9l-1 8 10-12h-9l1-8z"/>',
  close:'<path d="M18 6 6 18M6 6l12 12"/>',
};
const icon=key=>'<svg viewBox="0 0 24 24" aria-hidden="true">'+icons[key]+'</svg>';
buttons('[data-icon]').forEach(button=>button.insertAdjacentHTML('afterbegin',icon(button.dataset.icon)));
function setLighting(value) {
  lighting=value;
  localStorage.setItem('anshel-lighting',value);
  scene?.lighting(value);
  if ($('lighting')) $('lighting').value=value;
  syncLightingControl();
}
function syncLightingControl() {
  const hour=new Date(Date.now()+clockOffset+7*3600_000).getUTCHours();
  const night=lighting==='evening' || (lighting==='auto' && (hour>=18 || hour<6));
  const button=$('light-toggle');
  const next=night?'day':'evening';
  if (button.dataset.next===next) return;
  button.innerHTML=icon(night?'sun':'moon');
  button.title=night?'Tampilkan siang':'Tampilkan malam';
  button.setAttribute('aria-label',button.title);
  button.dataset.next=next;
}
$('light-toggle').addEventListener('click',()=>setLighting($('light-toggle').dataset.next ?? 'evening'));
let buildingMode=localStorage.getItem('anshel-building-view') ?? 'interior';
function setBuildingMode(value) {
  buildingMode=['auto','interior','exterior'].includes(value)?value:'interior';
  localStorage.setItem('anshel-building-view',buildingMode);
  scene?.buildings(buildingMode);
  const button=$('building-toggle');
  const label=buildingMode==='exterior'?'Lihat Interior':'Gedung Utuh';
  button.setAttribute('aria-label',label);
  button.setAttribute('aria-pressed',String(buildingMode==='exterior'));
  button.lastElementChild.textContent=label;
  button.title=label;
  if ($('building-mode')) $('building-mode').value=buildingMode;
}
setBuildingMode(buildingMode);
$('building-toggle').addEventListener('click',()=>setBuildingMode(buildingMode==='exterior'?'interior':'exterior'));
function updateDelivery() {
  const element=$('district-delivery');
  const text=scene?.deliveryStatus() ?? '';
  if (element && element.textContent!==text) element.textContent=text;
}
setInterval(updateDelivery,800);
function toggleCharacterMode() {
  const enable=!characterActive;
  setCharacterMode(enable);
  if (enable && characterActive) {
    setPanel(null);
    claimPresence=true;
    void syncPresence();
  }
  else if (enable) notice('Area masuk Dika sedang terhalang. Coba lagi sebentar.');
}
const characterButton=$('character-mode');
function openNearbyEmployee() {
  const id=scene?.nearbyEmployee();
  if (id) select(id);
  else notice('Dekati pegawai untuk berinteraksi.');
}
$('interact-employee').addEventListener('click',openNearbyEmployee);
let lastTouchToggle=-Infinity;
characterButton.addEventListener('pointerup',event=>{
  if (event.pointerType!=='touch' || characterButton.disabled ||
      !characterButton.contains(document.elementFromPoint(event.clientX,event.clientY))) return;
  lastTouchToggle=performance.now();
  toggleCharacterMode();
});
characterButton.addEventListener('click',event=>{
  if (event.detail && performance.now()-lastTouchToggle<500) return;
  toggleCharacterMode();
});
window.addEventListener('keydown',event=>{
  if (!characterActive || event.altKey || event.ctrlKey || event.metaKey ||
      event.target.closest?.('input,textarea,select,[contenteditable]') || $('task-dialog').open) return;
  if (event.code==='KeyE') {
    event.preventDefault();
    if (!event.repeat) openNearbyEmployee();
    return;
  }
  if (!keyDirections[event.code]) return;
  event.preventDefault();
  movementKeys.set(event.code,keyDirections[event.code]);
  updateMovement();
});
window.addEventListener('keyup',event=>{
  if (movementKeys.delete(event.code)) updateMovement();
});
window.addEventListener('blur',clearMovement);
document.addEventListener('visibilitychange',()=>{ if (document.hidden) clearMovement(); });
buttons('[data-camera]').forEach(button=>{
  const key=button.dataset.camera;
  button.addEventListener('click',async()=>{
    if (key==='fullscreen') {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.querySelector('.viewport').requestFullscreen();
      } catch { notice('Layar penuh tidak tersedia.'); }
    } else if (key==='reset') {
      scene?.reset();
      setPanel(null);
      if ($('follow')) $('follow').textContent='Ikuti dengan kamera';
    } else scene?.zoom(key==='zoomIn'?1.2:1/1.2);
  });
});

function openTask(description='',project='') {
  const form=$('task-form');
  form.reset();
  form.elements.division.innerHTML=teamOptions(selected ?? 'operations');
  form.elements.description.value=description.slice(0,2000);
  form.elements.project.value=project.slice(0,80);
  if (project==='Storyboard Anshel') form.elements.kind.value='draft';
  $('task-error').textContent='';
  taskKey=crypto.randomUUID();
  $('task-dialog').showModal();
}
const studio=officeStudio({host:$('scene'),content:$('panel-content'),scene:()=>scene,office:()=>office,
  escape,notice,release:releasePresence,connect:syncPresence,newTask:openTask,api});
$('new-task').addEventListener('click',()=>openTask());
buttons('[data-close]').forEach(button=>button.addEventListener('click',()=>$('task-dialog').close()));
$('task-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const form=event.target;
  const submit=form.querySelector('button[type=submit]');
  const fields=Object.fromEntries(new FormData(form));
  const data={...fields,priority:Number(fields.priority),urgent:fields.urgent==='on'};
  submit.disabled=true;
  try {
    await api('tasks',data,{'Idempotency-Key':taskKey});
    $('task-dialog').close();
    await refresh(true);
    setPanel('tasks');
  } catch(error) { $('task-error').textContent=error.message; }
  finally { submit.disabled=false; }
});

$('login-form').addEventListener('submit',async event=>{
  event.preventDefault();
  const button=event.target.querySelector('button');
  button.disabled=true;
  try {
    await api('login',{password:$('password').value});
    $('password').value='';
    $('login-error').textContent='';
    await enter();
  } catch(error) { $('login-error').textContent=error.message; }
  finally { button.disabled=false; }
});
const clock = () => {
  $('clock').textContent=clockFormat.format(Date.now()+clockOffset).replace('.',':');
  syncLightingControl();
  if (!$('workspace').hidden) studio.tick(Date.now()+clockOffset);
};
clock();
setInterval(clock,1000);
setInterval(()=>{
  if (panel==='office' && selected) updateEmployee();
  const gameStatus=$('game-status');
  if (gameStatus && gameStatus.textContent!==gameLabel()) gameStatus.textContent=gameLabel();
},180);
api('session').then(value=>value.authenticated?enter():showLogin()).catch(error=>{
  showLogin();
  $('login-error').textContent=error.message;
});
