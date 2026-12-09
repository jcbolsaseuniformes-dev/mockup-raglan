// ===== Pastas: storage adapters + UI =====
// Data model: folders {id,name,parentId,createdAt}, photos {id,folderId,url|blob,note,createdAt}
const CFG=window.PASTAS_CONFIG||{};
/* v18w: sublimação — resultados da IA por parte (Manga/Frente/Costas/Imagem), ficam na linha da original (parentId + resKind 'sub-<parte>') */
const SUB_KINDS=['manga','frente','costas','imagem'],SUB_LBL={manga:'Manga',frente:'Frente',costas:'Costas',imagem:'Imagem'},SUB_BUSY=new Set(),SUB_STATE=new Map(),SUB_CANCEL='__cancelado__';
const uid=()=>(crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2));
// v12: persistent per-browser id (used for per-element 'unseen change' highlights and chat authorship)
const CLIENT_ID=localStorage.getItem('raglan-client-id')||(()=>{const v=uid();localStorage.setItem('raglan-client-id',v);return v})();
/* v17: today in São Paulo -> {key:'2026-11-11', ym:'2026-11', day:'11 - 11 - 26', month:'Nov - 2026'} */
const MESES=['Jan','Fev','Mar','Abr','Mai','Jun','Jul','Ago','Set','Out','Nov','Dez'];
function spDay(t=Date.now()){const o=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(t)).map(x=>[x.type,x.value]));
 return{key:`${o.year}-${o.month}-${o.day}`,ym:`${o.year}-${o.month}`,day:`${o.day} - ${o.month} - ${o.year.slice(2)}`,month:`${MESES[+o.month-1]} - ${o.year}`}}
window.__spDay=spDay;
const lineHash=t=>{let h=5381;for(let i=0;i<t.length;i++)h=((h<<5)+h+t.charCodeAt(i))|0;return(h>>>0).toString(36)};
const noteLines=n=>String(n||'').split('\n').map(l=>l.trim()).filter(Boolean);

// ---------- shared in-memory cache (both adapters render from this) ----------
class BaseStore{
 constructor(){this.f=new Map();this.p=new Map();this.r=new Map();this.q=new Map();this.subs=new Set();this.urls=new Map();this.machine=null;this.msubs=new Set();this.plist=null;this.psubs=new Set()}
 onMachine(cb){this.msubs.add(cb);return()=>this.msubs.delete(cb)}
 /* v17: Hosonsoft print list (machine/hosonsoft-fila, published by hosonsoft-sync; read-only here) */
 onPList(cb){this.psubs.add(cb);return()=>this.psubs.delete(cb)}
 _setPList(l){this.plist=l;this.psubs.forEach(cb=>cb(l))}
 _setMachine(m){this.machine=m;this.msubs.forEach(cb=>cb(m))}
 onChange(cb){this.subs.add(cb);return()=>this.subs.delete(cb)}
 emit(kind='data'){this.subs.forEach(cb=>cb(kind))}
 folders(parentId=null){return[...this.f.values()].filter(x=>(x.parentId??null)===parentId).sort((a,b)=>a.createdAt-b.createdAt)}
 photos(folderId){return[...this.p.values()].filter(x=>x.folderId===folderId).sort((a,b)=>a.createdAt-b.createdAt)}
 related(parentId){return[...this.r.values()].filter(x=>x.parentId===parentId).sort((a,b)=>a.createdAt-b.createdAt)}
 queue(){return[...this.q.values()].filter(x=>this.p.has(x.photoId)).sort((a,b)=>a.order-b.order||a.addedAt-b.addedAt)}
 queued(photoId){return[...this.q.values()].find(x=>x.photoId===photoId)}
 /* v13: the (normal) folder a photo belongs to: its folder, or for a photo in a Histórico, its origin/parent folder */
 homeOf(photoId){const p=this.p.get(photoId);if(!p)return null;if(!this.isHist(p.folderId))return p.folderId;const o=p.originFolderId;return o&&this.f.has(o)&&!this.isHist(o)?o:this.f.get(p.folderId)?.parentId??null}
 /* queue entries carry folderId (origin folder) since v13; older entries derive it from the photo (no rewrite) */
 qFolder(x){return x.folderId&&this.f.has(x.folderId)?x.folderId:this.homeOf(x.photoId)}
 queueIn(folderId){if(this.isHist(folderId))folderId=this.f.get(folderId).parentId;return this.queue().filter(x=>this.qFolder(x)===folderId)}
 folder(id){return this.f.get(id)}
 photo(id){return this.p.get(id)}
 path(id){const out=[];let c=this.f.get(id);while(c){out.unshift(c);c=this.f.get(c.parentId)}return out}
 descendants(id){const out=[];const st=[id];while(st.length){const c=st.pop();for(const x of this.f.values())if(x.parentId===c){out.push(x.id);st.push(x.id)}}return out}
 isInside(id,targetId){return targetId===id||this.descendants(id).includes(targetId)}
 counts(id){return{folders:this.folders(id).filter(x=>!x.isHistory).length,photos:this.photos(id).length}}
 /* v13: every normal folder has one 'Histórico' subfolder (doc id hist_<folderId>, isHistory:true) */
 isHist(id){return!!(id&&this.f.get(id)?.isHistory)}
 histId(folderId){return'hist_'+folderId}
 hist(folderId){return this.f.get('hist_'+folderId)}
 histFields(folderId){const f=this.f.get(folderId);return{name:'Histórico',parentId:folderId,isHistory:true,createdAt:(f?.createdAt||0)+1}}
 needsHist(){const only=localStorage.getItem('raglan-autohist-only');return[...this.f.values()].filter(f=>!f.isHistory&&!this.f.has('hist_'+f.id)&&(!only||String(f.name).startsWith(only)))}
 /* where a queue row dropped back on the grid goes: the folder being viewed, else the photo's origin folder */
 restoreTarget(photoId,viewing){const p=this.p.get(photoId);if(!p)return null;if(viewing&&this.f.has(viewing)&&!this.isHist(viewing))return viewing;
  if(!this.isHist(p.folderId))return p.folderId;const o=p.originFolderId;if(o&&this.f.has(o)&&!this.isHist(o))return o;return this.f.get(p.folderId)?.parentId??null}
 photoURL(p){if(p.url)return p.url;if(p.thumb)return p.thumb;if(!p.blob)return'';let u=this.urls.get(p.id);if(!u){u=URL.createObjectURL(p.blob);this.urls.set(p.id,u)}return u}
 async fullURL(p){return this.photoURL(p)}
 _revoke(id){const u=this.urls.get(id);if(u){URL.revokeObjectURL(u);this.urls.delete(id)}}
}

// ---------- IndexedDB adapter (local, default) ----------
class IndexedDBStore extends BaseStore{
 kind='local';
 async init(){
  this.db=await new Promise((res,rej)=>{const r=indexedDB.open('raglan-pastas',2);r.onupgradeneeded=()=>{const d=r.result;const has=n=>d.objectStoreNames.contains(n);if(!has('folders'))d.createObjectStore('folders',{keyPath:'id'});if(!has('photos')){const ps=d.createObjectStore('photos',{keyPath:'id'});ps.createIndex('folderId','folderId')}if(!has('related'))d.createObjectStore('related',{keyPath:'id'});if(!has('queue'))d.createObjectStore('queue',{keyPath:'id'})};r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  const all=s=>new Promise((res,rej)=>{const r=this.db.transaction(s).objectStore(s).getAll();r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
  for(const x of await all('folders'))this.f.set(x.id,x);for(const x of await all('photos'))this.p.set(x.id,x);for(const x of await all('related'))this.r.set(x.id,x);for(const x of await all('queue'))this.q.set(x.id,x);return this}
 _tx(store,fn){return new Promise((res,rej)=>{const t=this.db.transaction(store,'readwrite');fn(t.objectStore(store));t.oncomplete=()=>res();t.onerror=()=>rej(t.error)})}
 async createFolder(name,parentId=null){if(this.isHist(parentId))throw new Error('historico');const x={id:uid(),name,parentId,createdAt:Date.now()};this.f.set(x.id,x);const h={id:this.histId(x.id),...this.histFields(x.id)};this.f.set(h.id,h);await this._tx('folders',s=>{s.put(x);s.put(h)});this.emit();return x}
 async ensureHistory(){const need=this.needsHist();if(!need.length)return;const hs=need.map(f=>({id:this.histId(f.id),...this.histFields(f.id)}));await this._tx('folders',s=>hs.forEach(h=>s.put(h)));hs.forEach(h=>this.f.set(h.id,h));this.emit()}
 async toQueue(photoId,order){const p=this.p.get(photoId);const x={id:uid(),photoId,order,addedAt:Date.now(),folderId:this.homeOf(photoId)};await this._tx('queue',s=>s.put(x));this.q.set(x.id,x);
  if(p&&!this.isHist(p.folderId)){if(!this.hist(p.folderId))await this.ensureHistory();const y={...p,folderId:this.histId(p.folderId),originFolderId:p.folderId};await this._tx('photos',s=>s.put(y));this.p.set(y.id,y)}this.emit();return x}
 async restoreFromQueue(qid,folderId){const q=this.q.get(qid);await this._tx('queue',s=>s.delete(qid));this.q.delete(qid);const p=q&&this.p.get(q.photoId);
  if(p&&folderId){const y={...p,folderId,groupedAt:Date.now()};delete y.originFolderId;await this._tx('photos',s=>s.put(y));this.p.set(y.id,y)}this.emit()}
 async renameFolder(id,name){const x={...this.f.get(id),name};await this._tx('folders',s=>s.put(x));this.f.set(id,x);this.emit()}
 async moveFolder(id,parentId){if(parentId&&this.isInside(id,parentId))throw new Error('ciclo');const x={...this.f.get(id),parentId};await this._tx('folders',s=>s.put(x));this.f.set(id,x);this.emit()}
 async deleteFolder(id){const ids=[id,...this.descendants(id)];const ph=[...this.p.values()].filter(p=>ids.includes(p.folderId));
  await this._tx('folders',s=>ids.forEach(i=>s.delete(i)));for(const p of ph)await this._cascade(p.id);await this._tx('photos',s=>ph.forEach(p=>s.delete(p.id)));
  ids.forEach(i=>this.f.delete(i));ph.forEach(p=>{this._revoke(p.id);this.p.delete(p.id)});this.emit()}
 async _cascade(pid){const rel=this.related(pid),qs=[...this.q.values()].filter(x=>x.photoId===pid);
  await this._tx('related',s=>rel.forEach(x=>s.delete(x.id)));await this._tx('queue',s=>qs.forEach(x=>s.delete(x.id)));rel.forEach(x=>{this._revoke(x.id);this.r.delete(x.id)});qs.forEach(x=>this.q.delete(x.id))}
 async addRelated(parentId,blob,name=''){const x={id:uid(),parentId,blob,name,createdAt:Date.now()};await this._tx('related',s=>s.put(x));this.r.set(x.id,x);this.emit();return x}
 async addRelatedFile(parentId,file,kind,thumb){const x={id:uid(),parentId,file,name:file.name,kind,mime:file.type||'',size:file.size,createdAt:Date.now()};if(thumb)x.thumb=thumb;await this._tx('related',s=>s.put(x));this.r.set(x.id,x);this.emit();return x}
 async original(r){return r.file}
 async setTitle(kind,id,title){const m=kind==='related'?this.r:this.p,st=kind==='related'?'related':'photos';const x={...m.get(id),title};await this._tx(st,s=>s.put(x));m.set(id,x);this.emit()}
 async dupPhoto(src,folderId,title){const x={...src,id:uid(),folderId,createdAt:Date.now()};delete x.groupedAt;delete x.originFolderId;if(title!==undefined)x.title=title;await this._tx('photos',s=>s.put(x));this.p.set(x.id,x);this.emit();return x}
 async dupRelated(src,parentId,title){const x={...src,id:uid(),parentId,createdAt:Date.now()};if(title!==undefined)x.title=title;await this._tx('related',s=>s.put(x));this.r.set(x.id,x);this.emit();return x}
 chatListen(key,cb){this._ck=key;this._ccb=cb;cb(this._chat(key))}
 _chat(key){try{return JSON.parse(localStorage.getItem('raglan-chat-'+key)||'[]')}catch{return[]}}
 async chatSend(key,m){const l=this._chat(key);l.push({id:uid(),...m});localStorage.setItem('raglan-chat-'+key,JSON.stringify(l.slice(-100)));if(this._ck===key)this._ccb(this._chat(key))}
 async chatImage(img){return img.data||img.thumb}
 async chatDelete(key,id){localStorage.setItem('raglan-chat-'+key,JSON.stringify(this._chat(key).filter(x=>x.id!==id)));if(this._ck===key)this._ccb(this._chat(key))}
 async deleteRelated(id){await this._tx('related',s=>s.delete(id));this._revoke(id);this.r.delete(id);this.emit()}
 async enqueue(photoId,order){const x={id:uid(),photoId,order,addedAt:Date.now(),folderId:this.homeOf(photoId)};await this._tx('queue',s=>s.put(x));this.q.set(x.id,x);this.emit();return x}
 async reorderQueue(id,order){const x={...this.q.get(id),order};await this._tx('queue',s=>s.put(x));this.q.set(id,x);this.emit()}
 async dequeue(id){await this._tx('queue',s=>s.delete(id));this.q.delete(id);this.emit()}
 async setQueueStatus(id,status){const x=this.q.get(id);if(!x||(x.status||'fila')===status)return;const y={...x,status};await this._tx('queue',s=>s.put(y));this.q.set(id,y);this.emit()}
 async setSpec(id,spec){const x={...this.p.get(id),spec};this.p.set(id,x);await this._tx('photos',s=>s.put(x));this.emit('note')}
 async setSub(id,sub){const x={...this.p.get(id),sub};this.p.set(id,x);await this._tx('photos',s=>s.put(x))}/* v18w: cores da sublimação (sem rerender: o visualizador já mostra) */
 async addPhoto(folderId,blob,name='',size=0,extra=null){const svg=isSvgBlob(blob,name);const file=svg&&blob.type!=='image/svg+xml'?new Blob([blob],{type:'image/svg+xml'}):blob;const x={id:uid(),folderId,blob:file,name,note:'',createdAt:Date.now(),...(extra||{})};if(svg){x.kind='svg';x.mime='image/svg+xml'}const sz=Number(size)>0?Number(size):(file&&file.size)||0;if(sz>0)x.size=sz;await this._tx('photos',s=>s.put(x));this.p.set(x.id,x);this.emit();return x}
 async updateNote(id,note){const x={...this.p.get(id),note};this.p.set(id,x);await this._tx('photos',s=>s.put(x));this.emit('note')}
 async setTechniques(id,techniques,groupedAt){const x={...this.p.get(id),techniques};if(groupedAt)x.groupedAt=groupedAt;this.p.set(id,x);await this._tx('photos',s=>s.put(x));this.emit()}
 async movePhoto(id,folderId){const x={...this.p.get(id),folderId};await this._tx('photos',s=>s.put(x));this.p.set(id,x);this.emit()}
 async deletePhoto(id){await this._cascade(id);await this._tx('photos',s=>s.delete(id));this._revoke(id);this.p.delete(id);this.emit()}
}

// ---------- Firebase adapter (Firestore only, realtime; works on the free Spark plan) ----------
// Activated when PASTAS_CONFIG.firebase holds a firebaseConfig object. No Cloud Storage:
//  <prefix>folders/<id>   {name,parentId,createdAt}
//  <prefix>photos/<id>    {folderId,name,note,createdAt,thumb}   thumb = ~300px JPEG data URL (grid)
//  <prefix>photoData/<id> {data}                                 data  = full JPEG data URL (≤1200px, < ~850 KB), loaded lazily
//  v12 (additive, new collections only; existing docs untouched):
//  <prefix>relatedPhotos/<id> {parentId,name,createdAt,thumb}  full image in photoData/<id> (same limits as photos)
//  <prefix>printQueue/<id>    {photoId,order,addedAt}
//  per-element change marks (merged with dotted paths, only on v12 writes):
//    mods.<element> = {at: serverTimestamp, by: clientId}
//      folders: self (created/moved), name | photos: image (added/moved/pasted), title, tech_<dtf|bordado|serigrafia|sublimacao>, related (a related item was removed)
//      relatedPhotos: self, title | printQueue: self, order
//    photos.noteMods.<lineHash> = {at,by}  one entry per note line that was added/changed (lines are the trackable note units)
//  photos/<id>.techniques     optional string[] ('dtf'|'bordado'|'serigrafia'|'sublimacao'); missing = none
//  photos/<id>.groupedAt      optional ms timestamp of the last technique-group change (sort key; fallback createdAt)
//  photos/<id>.title          optional display name (original 'name' = file name is kept)
const DOC_BUDGET=850000;
async function blobToDataURL(b){return new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=()=>rej(r.error);r.readAsDataURL(b)})}
const isSvgBlob=(blob,name='')=>(blob&&(blob.type==='image/svg+xml'||/svg\+xml/i.test(blob.type||'')))||/\.svg$/i.test(name||'');
async function encodeJPEG(src,max,q){const bmp=await decodeImg(src,max);const s=Math.min(1,max/Math.max(bmp.width,bmp.height));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bmp.width*s));c.height=Math.max(1,Math.round(bmp.height*s));
 const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(bmp,0,0,c.width,c.height);bmp.close?.();return c.toDataURL('image/jpeg',q)}
async function fitDataURL(blob,sizes=[1200,1000,800,640,480],quals=[.82,.72,.62,.5]){let last;
 for(const m of sizes)for(const q of quals){last=await encodeJPEG(blob,m,q);if(last.length<DOC_BUDGET)return last}
 throw new Error('Imagem grande demais para salvar')}
/* v18y: PNG com transparencia nao pode virar JPEG (o JPEG nao tem alfa e o fundo branco era pintado no canvas). */
async function blobHasAlpha(src){try{const bmp=await createImageBitmap(src);const s=Math.min(1,800/Math.max(bmp.width,bmp.height));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bmp.width*s));c.height=Math.max(1,Math.round(bmp.height*s));const x=c.getContext('2d',{willReadFrequently:true});x.drawImage(bmp,0,0,c.width,c.height);const d=x.getImageData(0,0,c.width,c.height).data;bmp.close?.();for(let i=3;i<d.length;i+=4)if(d[i]<250)return true;return false}catch(e){return false}}
async function encodePNG(src,max){const bmp=await createImageBitmap(src);const s=Math.min(1,max/Math.max(bmp.width,bmp.height));const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bmp.width*s));c.height=Math.max(1,Math.round(bmp.height*s));const x=c.getContext('2d');x.clearRect(0,0,c.width,c.height);x.drawImage(bmp,0,0,c.width,c.height);bmp.close?.();return c.toDataURL('image/png')}
async function rasterDataURL(blob){if(await blobHasAlpha(blob)){if(/png|webp/i.test(blob.type||'')){const raw=await blobToDataURL(blob);if(raw.length<=12e6)return raw}for(const m of[2000,1600,1200,1000,800,640]){const u=await encodePNG(blob,m);if(u.length<=12e6)return u}return encodePNG(blob,640)}return fitDataURL(blob)}
async function encodeThumb(src,max,q){return(await blobHasAlpha(src))?encodePNG(src,max):encodeJPEG(src,max,q)}
if(typeof localStorage!=='undefined'&&localStorage.getItem('raglan-test'))window.__jcRaster={blobHasAlpha,encodePNG,encodeJPEG,rasterDataURL,encodeThumb,fitDataURL};
class FirebaseStore extends BaseStore{
 kind='firebase';
 constructor(cfg,opts={}){super();this.cfg=cfg;this.opts=opts;this.full=new Map()}
 async init(){if(this.opts.lanFs){/* v18i: dados no PC da loja (JC Pastas Servidor), mesma interface do Firestore */const fs=this.opts.lanFs;this.fs=fs;this.lan=true;this.db=fs.getFirestore()}else{const V=this.opts.sdkVersion||'10.12.2',B=`https://www.gstatic.com/firebasejs/${V}/`;
  const [{initializeApp},fs]=await Promise.all([import(B+'firebase-app.js'),import(B+'firebase-firestore.js')]);
  this.fs=fs;const app=initializeApp(this.cfg,'pastas');
  if(this.opts.anonymousAuth){const au=await import(B+'firebase-auth.js');await au.signInAnonymously(au.getAuth(app))}
  this.db=fs.getFirestore(app)}const fs=this.fs;{const emu=localStorage.getItem('raglan-emu');if(emu){const[h,pt]=emu.split(':');fs.connectFirestoreEmulator(this.db,h,+pt)}}/* v17: tests only */const pre=this.opts.prefix||'';this.cf=pre+'folders';this.cp=pre+'photos';this.cd=pre+'photoData';this.cr=pre+'relatedPhotos';this.cq=pre+'printQueue';
  const listen=(col,map)=>new Promise(res=>{let first=true;fs.onSnapshot(fs.collection(this.db,col),snap=>{let onlyNotes=true;
   snap.docChanges().forEach(ch=>{const d={id:ch.doc.id,...ch.doc.data()};if(ch.type==='removed'){map.delete(d.id);this.full.delete(d.id);onlyNotes=false}else{const old=map.get(d.id);{const h=this._specHold&&this._specHold.get(d.id);if(h&&h>Date.now()&&old&&old.spec!==undefined)d.spec=old.spec}if(!old||Object.keys(d).some(k=>k!=='note'&&d[k]!==old[k]))onlyNotes=false;map.set(d.id,d)}});
   if(first){first=false;res()}else this.emit(onlyNotes?'remote-note':'data')},err=>{console.warn('Firebase:',err.message);this._lerr=true;res()})});
  await Promise.all([listen(this.cf,this.f),listen(this.cp,this.p),listen(this.cr,this.r),listen(this.cq,this.q)]);
  /* v15: printer state published by hosonsoft-sync (read-only here). Doc id overridable for tests via localStorage. */
  const md=localStorage.getItem('raglan-machine-doc')||this.opts.machineDoc||'hosonsoft';
  fs.onSnapshot(fs.doc(this.db,pre+'machine',md),sn=>this._setMachine(sn.exists()?sn.data({serverTimestamps:'estimate'}):null),err=>console.warn('machine:',err.message));
  const ld=localStorage.getItem('raglan-plist-doc')||this.opts.plistDoc||'hosonsoft-fila';
  fs.onSnapshot(fs.doc(this.db,pre+'machine',ld),sn=>this._setPList(sn.exists()?sn.data({serverTimestamps:'estimate'}):null),err=>console.warn('fila hosonsoft:',err.message));
  this.cad=pre+'autoDays';this.ensureToday();setInterval(()=>this.ensureToday(),60000);
  this.onChange(k=>{if(k==='data')this.ensureHistory()});this.ensureHistory();return this}
 _d(col,id){return this.fs.doc(this.db,col,id)}
 /* v17: pasta do dia. Root month folder "Nov - 2026" + day folder "11 - 11 - 26" (São Paulo date), created once per day by
    whichever client (or hosonsoft-sync on the PC) gets there first. autoDays/<yyyy-mm-dd> marks the day as done, so a folder
    that was renamed, moved or deleted by hand is never re-created. Deterministic ids + transaction => no duplicates with
    several devices. Only runs when every listener loaded from the server (never on partial/failed data). NEVER deletes anything. */
 async ensureToday(){if(this._et||this._lerr||localStorage.getItem('raglan-autoday-off'))return;if(this.opts.autoDayGate&&!this.opts.autoDayGate())return;/* v18i: no PC, só depois de importar as pastas da nuvem (evita pasta do mês duplicada) */const k=spDay();if(this._etDone===k.key)return;this._et=true;
  const fs=this.fs,mref=this._d(this.cad,k.key);
  try{await fs.runTransaction(this.db,async tx=>{const mk=await tx.get(mref);if(mk.exists())return;
    const live=f=>f&&!f.isHistory;let mid=([...this.f.values()].find(f=>live(f)&&!f.parentId&&f.name===k.month)||{}).id,newM=null,newD=null;
    if(!mid){mid='mes_'+k.ym;const ms=await tx.get(this._d(this.cf,mid));if(!ms.exists())newM={name:k.month,parentId:null,createdAt:Date.now(),auto:true}}
    const did='dia_'+k.key;let dayId=([...this.f.values()].find(f=>live(f)&&f.name===k.day)||{}).id;
    if(!dayId){const ds=await tx.get(this._d(this.cf,did));if(!ds.exists())newD={name:k.day,parentId:mid,createdAt:Date.now()+1,auto:true};dayId=did}
    const hist=(id,x)=>tx.set(this._d(this.cf,'hist_'+id),{name:'Histórico',parentId:id,isHistory:true,createdAt:x.createdAt+1});
    if(newM){tx.set(this._d(this.cf,mid),newM);hist(mid,newM)}
    if(newD){tx.set(this._d(this.cf,did),newD);hist(did,newD)}
    tx.set(mref,{day:k.day,month:k.month,folderId:dayId,monthId:mid,created:!!newD,by:'site:'+CLIENT_ID,at:fs.serverTimestamp()})});
   this._etDone=k.key}catch(e){console.warn('Pasta do dia:',e.message)}finally{this._et=false}}

 _M(){return{at:this.fs.serverTimestamp(),by:CLIENT_ID}}
 _u(...els){const o={};for(const e of els)o['mods.'+e]=this._M();return o}
 async _batchDelete(refs){for(let i=0;i<refs.length;i+=450){const b=this.fs.writeBatch(this.db);refs.slice(i,i+450).forEach(r=>b.delete(r));await b.commit()}}
 photoURL(p){return p.thumb||this.full.get(p.id)||''}
 async fullURL(p){if(this.full.has(p.id))return this.full.get(p.id);if(p.chunks){/* v13: large originals (client orders) are chunked like related files */const parts=await Promise.all(Array.from({length:p.chunks},(_,i)=>this.fs.getDoc(this._d(this.cd,p.id+'_c'+i))));const u=parts.map(d=>d.exists()?d.data().data:'').join('')||p.thumb;this.full.set(p.id,u);return u}const s=await this.fs.getDoc(this._d(this.cd,p.id));const u=s.exists()?s.data().data:p.thumb;this.full.set(p.id,u);return u}
 async createFolder(name,parentId=null){if(this.isHist(parentId))throw new Error('historico');const x={name,parentId,createdAt:Date.now()};const id=uid();this.f.set(id,{id,...x});const hid=this.histId(id),h=this.histFields(id);this.f.set(hid,{id:hid,...h});this.emit();
  const b=this.fs.writeBatch(this.db);b.set(this._d(this.cf,id),{...x,mods:{self:this._M()}});b.set(this._d(this.cf,hid),h);await b.commit();return{id,...x}}
 /* lazily add the Histórico of folders created before v13. Deterministic id + identical content => two clients doing it at once write the same doc (no duplicates). No mods => no glow. */
 async ensureHistory(){if(this._eh)return;const need=this.needsHist().filter(f=>!this._ehDone?.has(f.id));if(!need.length)return;this._eh=true;this._ehDone??=new Set();
  try{const b=this.fs.writeBatch(this.db);for(const f of need.slice(0,400)){b.set(this._d(this.cf,this.histId(f.id)),this.histFields(f.id));this._ehDone.add(f.id)}await b.commit()}catch(e){console.warn('Histórico:',e.message)}finally{this._eh=false}}
 /* drag to the queue: one atomic batch = queue entry + photo moved into its folder's Histórico (only folderId/originFolderId change; data, related, notes stay linked by photo id) */
 async toQueue(photoId,order){const p=this.p.get(photoId);const id=uid();const x={photoId,order,addedAt:Date.now(),folderId:this.homeOf(photoId)};const b=this.fs.writeBatch(this.db);b.set(this._d(this.cq,id),{...x,mods:{self:this._M()}});
  if(p&&!this.isHist(p.folderId)){const hid=this.histId(p.folderId);if(!this.f.has(hid))b.set(this._d(this.cf,hid),this.histFields(p.folderId));b.update(this._d(this.cp,photoId),{folderId:hid,originFolderId:p.folderId,...this._u('image')})}
  await b.commit();return{id,...x}}
 /* drag a queue row back to the grid: leave the queue + leave Histórico (to folderId), newest in its technique group */
 async restoreFromQueue(qid,folderId){const q=this.q.get(qid);const b=this.fs.writeBatch(this.db);b.delete(this._d(this.cq,qid));const p=q&&this.p.get(q.photoId);
  if(p&&folderId)b.update(this._d(this.cp,p.id),{folderId,groupedAt:Date.now(),originFolderId:this.fs.deleteField()});await b.commit()}/* v16: leaving the queue does not glow the photo */
 async renameFolder(id,name){const x=this.f.get(id);if(x&&x.name===name)return;if(x){this.f.set(id,{...x,name});this.emit()}await this.fs.updateDoc(this._d(this.cf,id),{name,...this._u('name')})}
 async moveFolder(id,parentId){if(parentId&&this.isInside(id,parentId))throw new Error('ciclo');await this.fs.updateDoc(this._d(this.cf,id),{parentId,...this._u('self')})}
 async deleteFolder(id){const ids=[id,...this.descendants(id)];const ph=[...this.p.values()].filter(p=>ids.includes(p.folderId));
  await this._batchDelete([...ph.flatMap(p=>[...this._cascadeRefs(p.id),...this._phRefs(p)]),...ids.map(i=>this._d(this.cf,i))])}
 _phRefs(p){return[this._d(this.cp,p.id),this._d(this.cd,p.id),...Array.from({length:p.chunks||0},(_,i)=>this._d(this.cd,p.id+'_c'+i))]}
 _relRefs(x){return[this._d(this.cr,x.id),this._d(this.cd,x.id),...Array.from({length:x.chunks||0},(_,i)=>this._d(this.cd,x.id+'_c'+i))]}
 // v12: original .svg/.cdr files kept intact, base64 split across photoData/<id>_c<i> docs (each < ~700 KB)
 async addRelatedFile(parentId,file,kind,thumb){const id=uid();const b64=await blobToDataURL(file);const CH=700000;const n=Math.max(1,Math.ceil(b64.length/CH));
  for(let i=0;i<n;i++)await this.fs.setDoc(this._d(this.cd,id+'_c'+i),{data:b64.slice(i*CH,(i+1)*CH),part:i,of:n});
  const x={parentId,name:file.name,createdAt:Date.now(),kind,mime:file.type||'',size:file.size,chunks:n};if(thumb)x.thumb=thumb;await this.fs.setDoc(this._d(this.cr,id),{...x,mods:{self:this._M()}});return{id,...x}}
 async original(r){this.orig=this.orig||new Map();if(this.orig.has(r.id))return this.orig.get(r.id);
  const parts=await Promise.all(Array.from({length:r.chunks||0},(_,i)=>this.fs.getDoc(this._d(this.cd,r.id+'_c'+i))));
  const blob=await (await fetch(parts.map(p=>p.exists()?p.data().data:'').join(''))).blob();const out=r.mime?new Blob([blob],{type:r.mime}):blob;this.orig.set(r.id,out);return out}
 _cascadeRefs(pid){return[...this.related(pid).flatMap(x=>this._relRefs(x)),...[...this.q.values()].filter(x=>x.photoId===pid).map(x=>this._d(this.cq,x.id))]}
 async addRelated(parentId,blob,name=''){const id=uid();const keepA=await blobHasAlpha(blob);const [data,thumb]=await Promise.all([keepA?rasterDataURL(blob):fitDataURL(blob),encodeThumb(blob,300,.7)]);
  await this.fs.setDoc(this._d(this.cd,id),{data});this.full.set(id,data);const x={parentId,name,createdAt:Date.now(),thumb};await this.fs.setDoc(this._d(this.cr,id),{...x,mods:{self:this._M()}});return{id,...x}}
 // v12: optional display name; original 'name' (file name) is kept
 async setTitle(kind,id,title){const m=kind==='related'?this.r:this.p;const x=m.get(id);if(x&&(x.title||'')===title)return;if(x){m.set(id,{...x,title});this.emit()}await this.fs.updateDoc(this._d(kind==='related'?this.cr:this.cp,id),{title,...this._u('title')})}
 _clean(src){const x={...src};delete x.id;return x}
 async dupPhoto(src,folderId,title){const id=uid();if(src.chunks){for(let i=0;i<src.chunks;i++){const c=await this.fs.getDoc(this._d(this.cd,src.id+'_c'+i));await this.fs.setDoc(this._d(this.cd,id+'_c'+i),c.exists()?c.data():{data:'',part:i,of:src.chunks})}}else{const data=await this.fullURL(src);await this.fs.setDoc(this._d(this.cd,id),{data});this.full.set(id,data)}
  const x={...this._clean(src),folderId,createdAt:Date.now()};delete x.groupedAt;delete x.noteMods;delete x.originFolderId;if(title!==undefined)x.title=title;x.mods={image:this._M()};await this.fs.setDoc(this._d(this.cp,id),x);return{id,...x}}
 async dupRelated(src,parentId,title){const id=uid();
  if(src.chunks){for(let i=0;i<src.chunks;i++){const c=await this.fs.getDoc(this._d(this.cd,src.id+'_c'+i));await this.fs.setDoc(this._d(this.cd,id+'_c'+i),c.exists()?c.data():{data:'',part:i,of:src.chunks})}}
  else{const data=await this.fullURL(src);await this.fs.setDoc(this._d(this.cd,id),{data})}
  const x={...this._clean(src),parentId,createdAt:Date.now()};if(title!==undefined)x.title=title;x.mods={self:this._M()};await this.fs.setDoc(this._d(this.cr,id),x);return{id,...x}}
 // v12 chat: <prefix>chats/<folderId|__root>/messages/<id> {folderId,author,authorId,text,createdAt}; last 100 per room
 _chatCol(key){return this.fs.collection(this.db,(this.opts.prefix||'')+'chats',key,'messages')}
 chatListen(key,cb){this._cu?.();const fs=this.fs;this._cu=fs.onSnapshot(fs.query(this._chatCol(key),fs.orderBy('createdAt','desc'),fs.limit(100)),snap=>cb(snap.docs.map(d=>({id:d.id,...d.data()})).reverse()),err=>{console.warn('Chat:',err.message);cb([])})}
 async chatSend(key,m){await this.fs.setDoc(this.fs.doc(this._chatCol(key),uid()),m)}
 /* v14: pasted screenshots — full image (JPEG ≤1600px) split in photoData/chatimg_<id>_c<i> (≤700k chars each), thumb kept on the message */
 async chatPutImage(data){const id='chatimg_'+uid();const CH=700000;const n=Math.max(1,Math.ceil(data.length/CH));const b=this.fs.writeBatch(this.db);
  for(let i=0;i<n;i++)b.set(this._d(this.cd,id+'_c'+i),{data:data.slice(i*CH,(i+1)*CH),part:i,of:n,kind:'chat'});await b.commit();this.full.set(id,data);return{id,chunks:n}}
 async chatImage(img){if(!img.chunks)return img.thumb;if(this.full.has(img.id))return this.full.get(img.id);const parts=await Promise.all(Array.from({length:img.chunks},(_,i)=>this.fs.getDoc(this._d(this.cd,img.id+'_c'+i))));
  const u=parts.map(d=>d.exists()?d.data().data:'').join('')||img.thumb;this.full.set(img.id,u);return u}
 async chatDelete(key,id,img){const refs=[this.fs.doc(this._chatCol(key),id)];if(img?.id&&img.chunks)for(let i=0;i<img.chunks;i++)refs.push(this._d(this.cd,img.id+'_c'+i));await this._batchDelete(refs)}
 async deleteRelated(id){const x=this.r.get(id)||{id};await this._batchDelete(this._relRefs(x));this.full.delete(id);if(x.parentId&&this.p.has(x.parentId))await this.fs.updateDoc(this._d(this.cp,x.parentId),this._u('related')).catch(()=>{})}
 async enqueue(photoId,order){const id=uid();const x={photoId,order,addedAt:Date.now(),folderId:this.homeOf(photoId)};await this.fs.setDoc(this._d(this.cq,id),{...x,mods:{self:this._M()}});return{id,...x}}
 async reorderQueue(id,order){const x=this.q.get(id);if(x&&x.order===order)return;if(x){this.q.set(id,{...x,order});this.emit()}await this.fs.updateDoc(this._d(this.cq,id),{order})}/* v16: reorder is not a tracked modification (no glow) */
 async dequeue(id){await this.fs.deleteDoc(this._d(this.cq,id))}
 async setQueueStatus(id,status){const x=this.q.get(id);if(!x||(x.status||'fila')===status)return;this.q.set(id,{...x,status});this.emit();await this.fs.updateDoc(this._d(this.cq,id),{status})}/* status is not a tracked modification: no mods.* write, no glow */
 async setSpec(id,spec){const x=this.p.get(id);(this._specHold=this._specHold||new Map()).set(id,Date.now()+6000);if(x)this.p.set(id,{...x,spec});try{await this.fs.updateDoc(this._d(this.cp,id),{spec})}finally{this._specHold.set(id,Date.now()+1800)}}/* v18o: enquanto salvo, o eco antigo do servidor não sobrescreve o que está na tela *//* v18n: só o campo 'spec' */
 async setSub(id,sub){const x=this.p.get(id);if(x)this.p.set(id,{...x,sub});await this.fs.updateDoc(this._d(this.cp,id),{sub})}/* v18w: só o campo 'sub' (cores do desenho da camiseta + logos usados) */
 async addPhoto(folderId,blob,name='',size=0,extra=null){const id=uid();const sz=Number(size)>0?Number(size):(blob&&blob.size)||0;
  if(isSvgBlob(blob,name)){const file=blob.type==='image/svg+xml'?blob:new Blob([blob],{type:'image/svg+xml'});const data=await blobToDataURL(file);const thumb=await svgThumb(file);const CH=700000,n=Math.max(1,Math.ceil(data.length/CH));
   if(n>1){for(let i=0;i<n;i++)await this.fs.setDoc(this._d(this.cd,id+'_c'+i),{data:data.slice(i*CH,(i+1)*CH),part:i,of:n})}else{await this.fs.setDoc(this._d(this.cd,id),{data});this.full.set(id,data)}
   const x={folderId,name,note:'',createdAt:Date.now(),mime:'image/svg+xml',kind:'svg',...(extra||{})};if(thumb)x.thumb=thumb;if(n>1)x.chunks=n;if(sz>0)x.size=sz;await this.fs.setDoc(this._d(this.cp,id),{...x,mods:{image:this._M()}});return{id,...x}}
  const keepA=await blobHasAlpha(blob);const [data,thumb]=await Promise.all([keepA?rasterDataURL(blob):fitDataURL(blob),encodeThumb(blob,300,.7)]);
  const CH=700000,n=Math.max(1,Math.ceil(data.length/CH));
  if(n>1){for(let i=0;i<n;i++)await this.fs.setDoc(this._d(this.cd,id+'_c'+i),{data:data.slice(i*CH,(i+1)*CH),part:i,of:n})}else{await this.fs.setDoc(this._d(this.cd,id),{data});this.full.set(id,data)}
  const x={folderId,name,note:'',createdAt:Date.now(),thumb,...(extra||{})};if(keepA)x.mime='image/png';if(n>1)x.chunks=n;if(sz>0)x.size=sz;await this.fs.setDoc(this._d(this.cp,id),{...x,mods:{image:this._M()}});return{id,...x}}
 async updateNote(id,note){const x=this.p.get(id)||{};if((x.note||'')===note)return;const old=new Set(noteLines(x.note)),om=x.noteMods||{},nm={};
  for(const l of noteLines(note)){const h=lineHash(l);nm[h]=old.has(l)&&om[h]?om[h]:this._M()}
  this.p.set(id,{...x,note,noteMods:nm});await this.fs.updateDoc(this._d(this.cp,id),{note,noteMods:nm})}
 // v12: optional field on existing photo docs; updateDoc touches ONLY 'techniques'
 async setTechniques(id,techniques,groupedAt){const u={techniques};if(groupedAt)u.groupedAt=groupedAt;const x=this.p.get(id);const before=Array.isArray(x?.techniques)?x.techniques:[];const ch=['dtf','bordado','serigrafia','sublimacao'].filter(k=>before.includes(k)!==techniques.includes(k)).map(k=>'tech_'+k);if(!ch.length&&Array.isArray(x?.techniques))return;
  if(x){this.p.set(id,{...x,...u});this.emit()}await this.fs.updateDoc(this._d(this.cp,id),u)}/* v16: technique change is not a tracked modification (no glow) */
 async movePhoto(id,folderId){await this.fs.updateDoc(this._d(this.cp,id),{folderId,...this._u('image')})}
 async deletePhoto(id){await this._batchDelete([...this._cascadeRefs(id),...this._phRefs(this.p.get(id)||{id})]);this.full.delete(id)}
}

async function createStore(){
 /* v18i: aberto pelo endereço do PC (http://<PC>:8090) => pastas salvas no PC, tempo real pela rede de casa */
 const lan=await (window.__JC_LAN_P||Promise.resolve(null));
 if(lan&&!localStorage.getItem('raglan-lan-off')){const lfs=await import('./lanfs.js?v=18i');const st=await new FirebaseStore({},{lanFs:lfs,autoDayGate:()=>{const e=window.__JC_LAN?.importacao?.estado;return e==='concluida'||e==='dispensada'}}).init();st.lanStatus=lfs.status;st.lanInfo=lfs.info;return st}
 if(CFG.firebase&&CFG.firebase.apiKey){try{return await new FirebaseStore(CFG.firebase,CFG.firebaseOptions).init()}catch(e){console.warn('Firebase indisponível, usando armazenamento local:',e.message)}}
 return new IndexedDBStore().init()}

// ---------- image compression (max ~1600px JPEG) ----------

/* v18af/v18ag: leitura de imagem tolerante e leve (celular com pouca memoria, pela rede http). */
const IMG_EXT=/\.(jpe?g|png|gif|webp|bmp|heic|heif|avif|svg)$/i;
const isImgFile=f=>!!f&&((f.type||'').startsWith('image/')||(!(f.type)&&IMG_EXT.test(f.name||''))||IMG_EXT.test(f.name||''));
const jcLog=(...a)=>{try{window.__jcLog&&window.__jcLog(...a)}catch(e){}};
function jcNote(msg,ms=6000,bad){let e=document.getElementById('jc-note');if(!e){e=document.createElement('div');e.id='jc-note';e.setAttribute('role','status');document.body.append(e)}e.textContent=msg;e.className=bad?'bad':'';e.hidden=false;clearTimeout(e._t);e._t=setTimeout(()=>{e.hidden=true},ms)}
/* tamanho (e giro EXIF) lidos so do cabecalho do arquivo, sem decodificar a foto inteira */
async function imgDims(blob){try{const b=new Uint8Array(await blob.slice(0,262144).arrayBuffer());
 if(b[0]===0xFF&&b[1]===0xD8){let i=2,o=1,w=0,h=0;
  while(i+9<b.length){if(b[i]!==0xFF){i++;continue}const m=b[i+1];if(m===0xFF){i++;continue}if(m===0xD8||m===0x01||(m>=0xD0&&m<=0xD7)){i+=2;continue}const L=(b[i+2]<<8)|b[i+3];
   if(m===0xE1&&b[i+4]===0x45&&b[i+5]===0x78&&b[i+6]===0x69&&b[i+7]===0x66){const t=i+10,le=b[t]===0x49,u16=x=>le?b[x]|(b[x+1]<<8):(b[x]<<8)|b[x+1],u32=x=>le?(b[x]|(b[x+1]<<8)|(b[x+2]<<16)|(b[x+3]<<24))>>>0:((b[x]<<24)|(b[x+1]<<16)|(b[x+2]<<8)|b[x+3])>>>0;
    const ifd=t+u32(t+4),n=u16(ifd);for(let k=0;k<n&&ifd+14+k*12<b.length;k++){const e=ifd+2+k*12;if(u16(e)===0x0112){o=u16(e+8);break}}}
   if(m>=0xC0&&m<=0xCF&&m!==0xC4&&m!==0xC8&&m!==0xCC){h=(b[i+5]<<8)|b[i+6];w=(b[i+7]<<8)|b[i+8];break}
   i+=2+L}
  if(w&&h)return o>=5&&o<=8?{w:h,h:w,o}:{w,h,o}}
 else if(b[0]===0x89&&b[1]===0x50&&b[2]===0x4E)return{w:((b[16]<<24)|(b[17]<<16)|(b[18]<<8)|b[19])>>>0,h:((b[20]<<24)|(b[21]<<16)|(b[22]<<8)|b[23])>>>0,o:1}}catch(e){}return null}
async function decodeImg(src,max){
 if(typeof createImageBitmap==='function'){
  try{if(max&&typeof Blob!=='undefined'&&src instanceof Blob){const d=await imgDims(src);
    if(d&&d.w&&d.h&&Math.max(d.w,d.h)>max*1.3){const k=max/Math.max(d.w,d.h),rw=Math.max(1,Math.round(d.w*k)),rh=Math.max(1,Math.round(d.h*k));
     jcLog('decodifica-reduzida',(src.name||'')+' '+d.w+'x'+d.h+' -> '+rw+'x'+rh,{bytes:src.size,giro:d.o});
     const bm=await createImageBitmap(src,{resizeWidth:rw,resizeHeight:rh,resizeQuality:'medium'});
     if(Math.abs(bm.width-rw)<=2&&Math.abs(bm.height-rh)<=2)return bm;bm.close?.()}}
   return await createImageBitmap(src)}catch(e){jcLog('decodifica-erro',e&&e.message||e)}}
 const u=typeof src==='string'?src:URL.createObjectURL(src);
 try{const im=new Image();im.src=u;await im.decode();return im}
 catch(e){const heic=/\.(heic|heif)$/i.test(src?.name||'')||/hei[cf]/i.test(src?.type||'');throw new Error(heic?'Este celular mandou a foto em HEIC e o navegador não conseguiu abrir. Tente enviar como JPG (no iPhone: Ajustes > Câmera > Formatos > Mais compatível) ou tire um print.':'Não consegui abrir esta imagem neste aparelho.')}
 finally{if(typeof src!=='string')setTimeout(()=>URL.revokeObjectURL(u),1000)}
}
/* v18ah: seletor de fotos do celular. Entradas permanentes no body (accept so image/*), change+input+cancel, confere o campo por ate 10 s depois que o foco volta antes de dizer que veio vazio (e continua aceitando um change tardio), nunca zera o valor depois de receber, e oferece Arquivos/Camera se o seletor principal falhar. Cada passo deixa rastro no servidor. */
const PK_KEY='jc-picker';
function mkInput(attrs){const i=document.createElement('input');i.type='file';i.className='jc-file';i.tabIndex=-1;i.setAttribute('aria-hidden','true');for(const[k,v]of Object.entries(attrs||{}))i.setAttribute(k,v);document.body.append(i);return i}
function hideAlt(){const e=document.getElementById('jc-alt');if(e){e.hidden=true;clearTimeout(e._t)}}
function showAlt(msg,btns,ms=30000){const n=document.getElementById('jc-note');if(n)n.hidden=true;let e=document.getElementById('jc-alt');if(!e){e=document.createElement('div');e.id='jc-alt';e.setAttribute('role','alert');document.body.append(e)}
 e.innerHTML='';const t=document.createElement('div');t.textContent=msg;e.append(t);const w=document.createElement('div');w.className='alt-b';
 for(const[lbl,fn]of btns){const b=document.createElement('button');b.type='button';b.textContent=lbl;b.onclick=()=>{hideAlt();fn()};w.append(b)}e.append(w);e.hidden=false;clearTimeout(e._t);e._t=setTimeout(()=>{e.hidden=true},ms)}
function makePicker(what,{multiple,onFiles}){
 let open=null,lastKey='',lastAt=0;const mul=multiple?{multiple:''}:{};
 const ev=t=>{if(open)open.tl.push([Date.now()-open.t0,t])};
 const main=mkInput({accept:'image/*',...mul,'data-pk':what}),alt=mkInput({...mul,'data-pk':what+'-arquivos'}),cam=mkInput({accept:'image/*',capture:'environment','data-pk':what+'-camera'});
 function handle(inp,src){const fl=[...(inp.files||[])];if(fl.length||!/poll$/.test(src))ev(src+':'+fl.length);else if(open)open.polls=(open.polls||0)+1;if(!fl.length)return false;
  const key=fl.map(f=>(f.name||'')+'|'+f.size+'|'+f.lastModified).join(';');if(key===lastKey&&Date.now()-lastAt<4000)return false;lastKey=key;lastAt=Date.now();
  const o=open;if(o){o.done=true;o.cleanup&&o.cleanup()}try{localStorage.removeItem(PK_KEY)}catch(e){}hideAlt();
  jcLog('arquivos',what+' via '+src+': '+fl.length,{lista:fl.slice(0,5).map(f=>(f.name||'?')+'|'+(f.type||'?')+'|'+f.size),tl:o&&o.tl});
  jcNote('Recebi '+fl.length+' arquivo'+(fl.length===1?'':'s')+'… processando',9000);
  Promise.resolve().then(()=>onFiles(fl)).catch(e=>jcLog('erro',e&&e.message||e));return true}
 function empty(o,why){if(o.done||o.declared)return;o.declared=true;o.cleanup&&o.cleanup();try{localStorage.removeItem(PK_KEY)}catch(e){}
  jcLog('seletor-vazio',what+' '+o.label+' '+why,{tl:o.tl,polls:o.polls||0,files:o.inp.files?o.inp.files.length:-1,valor:String(o.inp.value||'').slice(0,40),temFoco:document.hasFocus(),accept:o.inp.getAttribute('accept')||''});
  showAlt('Não recebi nenhuma foto do seletor. Tente outro jeito:',[['Tentar de novo',()=>openWith(main,'principal')],['Arquivos',()=>openWith(alt,'arquivos')],['Câmera',()=>openWith(cam,'camera')]])}
 function openWith(inp,label){const o=open={t0:Date.now(),tl:[],done:false,label,inp};hideAlt();try{inp.value=''}catch(e){}
  try{localStorage.setItem(PK_KEY,JSON.stringify({t:Date.now(),what}))}catch(e){}
  jcLog('seletor-abriu',what+' '+label,{accept:inp.getAttribute('accept')||'(nenhum)',multiple:!!inp.multiple,capture:inp.getAttribute('capture')||''});
  let polling=false;const startPoll=()=>{if(polling||o.done||o.declared)return;polling=true;const t1=Date.now();const iv=setInterval(()=>{if(o.done||o.declared){clearInterval(iv);return}if(handle(inp,label+'/poll')){clearInterval(iv);return}if(Date.now()-t1>10000){clearInterval(iv);empty(o,'sem arquivo 10s apos voltar')}},300)};
  const onF=()=>{ev('window/focus');startPoll()},onB=()=>ev('window/blur'),onV=()=>{ev('visibilidade/'+document.visibilityState);if(!document.hidden)startPoll()};
  o.cleanup=()=>{removeEventListener('focus',onF);removeEventListener('blur',onB);document.removeEventListener('visibilitychange',onV)};
  setTimeout(()=>{if(o.done||o.declared)return;addEventListener('focus',onF);addEventListener('blur',onB);document.addEventListener('visibilitychange',onV)},300);
  inp.click()}
 for(const[inp,label]of[[main,'principal'],[alt,'arquivos'],[cam,'camera']]){
  inp.addEventListener('change',()=>handle(inp,label+'/change'));inp.addEventListener('input',()=>handle(inp,label+'/input'));
  inp.addEventListener('cancel',()=>{ev(label+'/cancel');if(open&&open.inp===inp&&!open.done)empty(open,'cancelado')})}
 return{open:()=>openWith(main,'principal')}}
try{const r=JSON.parse(localStorage.getItem(PK_KEY)||'null');if(r&&Date.now()-r.t<10*60000){localStorage.removeItem(PK_KEY);
 jcLog('recarregou-no-seletor',r.what+' ha '+Math.round((Date.now()-r.t)/1000)+'s');
 setTimeout(()=>jcNote('A página recarregou enquanto você escolhia a foto (o celular fechou o navegador por falta de memória). Feche outros apps e tente de novo, uma foto por vez.',14000,true),1500)}}catch(e){}
async function compress(file,max=CFG.maxImageSize||1600,q=CFG.jpegQuality||.85){
 const bmp=await decodeImg(file,max);const s=Math.min(1,max/Math.max(bmp.width,bmp.height));const c=document.createElement('canvas');c.width=Math.round(bmp.width*s);c.height=Math.round(bmp.height*s);
 const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(bmp,0,0,c.width,c.height);bmp.close?.();
 return new Promise(r=>c.toBlob(r,'image/jpeg',q))}

// ---------- UI ----------

/* v18ac: recursos de IA so no computador do administrador (a pagina aberta no proprio PC: localhost ou o IP do PC). Em outros aparelhos ficam visiveis mas bloqueados. */
const AI_MSG='Apenas o computador do administrador tem acesso ao recurso';
const AI_HOST_LOCAL=/^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(location.hostname);
let aiOK=AI_HOST_LOCAL;
const aiReady=(async()=>{if(AI_HOST_LOCAL)return true;if(/github\.io$/i.test(location.hostname))return false;
 try{const r=await fetch(location.origin+'/jc-api/local',{cache:'no-store'});if(r.ok){const j=await r.json();aiOK=!!j.local;return aiOK}}catch(e){}
 return false})();
const AI_SEL='.ia-b,.vet-b,.cht-b,.aic,.sub-ia-b,.sub-corel,.sub-env,.sub-alvo,.q-ai,.rec-b';
function aiPaint(){document.body.classList.toggle('ai-off',!aiOK);
 document.querySelectorAll(AI_SEL).forEach(b=>{if(!aiOK){if(!b.dataset.aiT)b.dataset.aiT=b.getAttribute('title')||'';b.setAttribute('title',AI_MSG);b.setAttribute('aria-disabled','true')}
  else if(b.dataset.aiT!==undefined){if(b.dataset.aiT)b.setAttribute('title',b.dataset.aiT);else b.removeAttribute('title');delete b.dataset.aiT;b.removeAttribute('aria-disabled')}})}
aiReady.then(aiPaint);
new MutationObserver(()=>{if(!aiOK)aiPaint()}).observe(document.documentElement,{childList:true,subtree:true});
document.addEventListener('click',e=>{if(aiOK)return;const b=e.target.closest&&e.target.closest(AI_SEL);if(!b)return;e.preventDefault();e.stopPropagation();e.stopImmediatePropagation();toast(AI_MSG,3000)},true);
function aiBlocked(){if(aiOK)return false;toast(AI_MSG,3000);return true}
const $=(h)=>{const t=document.createElement('template');t.innerHTML=h.trim();return t.content.firstElementChild};
const esc=s=>String(s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const HIST_SVG=`<svg class="folder-ic hist-ic" viewBox="0 0 104 84"><defs><linearGradient id="hb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#8a96ab"/><stop offset="1" stop-color="#4d586b"/></linearGradient></defs><rect x="8" y="22" width="88" height="56" rx="8" fill="url(#hb)"/><rect x="4" y="10" width="96" height="16" rx="5" fill="#a9b4c6"/><rect x="40" y="32" width="24" height="6" rx="3" fill="#2b3343"/><circle cx="78" cy="62" r="15" fill="#1b2230" stroke="#cfe0f5" stroke-width="3"/><path d="M78 54v8l6 4" fill="none" stroke="#cfe0f5" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const FOLDER_SVG=`<svg class="folder-ic" viewBox="0 0 104 84"><defs><linearGradient id="fb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#4aa3ff"/><stop offset="1" stop-color="#1c62d6"/></linearGradient><linearGradient id="ff" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#5cb0ff"/><stop offset="1" stop-color="#2a74e8"/></linearGradient></defs>
<path d="M6 10a6 6 0 0 1 6-6h24l8 8h48a6 6 0 0 1 6 6v54a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6Z" fill="url(#fb)"/><rect x="12" y="16" width="80" height="22" rx="3" fill="#e8f1ff" opacity=".9"/>
<path d="M4 28a6 6 0 0 1 6-6h84a6 6 0 0 1 6 6l-4 44a6 6 0 0 1-6 6H14a6 6 0 0 1-6-6Z" fill="url(#ff)"/><path d="M8 30h88" stroke="#fff" stroke-opacity=".25"/></svg>`;
const PLUS=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>`;
const UPLOAD=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="9" cy="9" r="1.6"/><path d="m21 15-4.5-4.5L8 19"/><path d="M17 3v6M14 6h6" stroke="#fff"/></svg>`;

function modal({title,text='',input=false,value='',ok='Salvar',danger=false,placeholder='Nome da pasta'}){return new Promise(res=>{
 const m=$(`<div class="m-back"><div class="modal glass" role="dialog"><h3>${esc(title)}</h3>${text?`<p style="white-space:pre-line">${esc(text)}</p>`:''}${input?`<input maxlength="80" placeholder="${esc(placeholder)}" value="${esc(value)}">`:''}
  <div class="m-btns"><button class="m-btn" data-a="c">Cancelar</button><button class="m-btn ${danger?'dan':'pri'}" data-a="s">${esc(ok)}</button></div></div></div>`);
 const inp=m.querySelector('input');const done=v=>{m.remove();document.removeEventListener('keydown',key,true);res(v)};
 const save=()=>{if(input){const v=inp.value.trim();if(!v){inp.focus();inp.style.borderColor='#ff6b6b';return}done(v)}else done(true)};
 const key=e=>{if(e.key==='Escape'){e.preventDefault();done(null)}else if(e.key==='Enter'){e.preventDefault();save()}};
 m.addEventListener('mousedown',e=>{if(e.target===m)done(null)});m.querySelector('[data-a=c]').onclick=()=>done(null);m.querySelector('[data-a=s]').onclick=save;
 document.addEventListener('keydown',key,true);document.body.append(m);(inp||m.querySelector('[data-a=s]')).focus()})}
function toast(t,ms=2200){const e=$(`<div class="toast glass">${esc(t)}</div>`);document.body.append(e);setTimeout(()=>e.remove(),ms)}

/* v18i: as pastas agora ficam no PC da loja. No site do GitHub (https) o navegador não deixa falar com o PC (http na rede de casa),
   então a aba Pastas mostra o endereço do PC. O Mockup continua igual aqui. (localStorage raglan-pastas-nuvem=1 volta a usar a nuvem.) */
if(CFG.lanServer&&/github\.io$/.test(location.hostname)&&!localStorage.getItem('raglan-pastas-nuvem')){
 const L=CFG.lanServer,h=location.hash.startsWith('#/pastas')?location.hash:'#/pastas';const u=L.url+'/'+h,loc='http://localhost:'+(L.porta||8090)+'/'+h;
 const box=$(`<div class="lan-card glass"><div class="lan-ic">${FOLDER_SVG}</div><h2>As pastas agora ficam no PC da loja</h2>
  <p>Abra por este endereço, no PC ou em qualquer celular/computador ligado no mesmo Wi-Fi:</p>
  <a class="lan-go" href="${esc(u)}">${esc(L.url.replace(/^http:\/\//,''))}</a>
  <p class="lan-sub">No próprio PC também funciona: <a href="${esc(loc)}">localhost:${L.porta||8090}</a></p>
  <p class="lan-sub">O PC precisa estar ligado. O Mockup continua funcionando normalmente aqui.</p></div>`);
 document.getElementById('pastas').append(box);
 const rt=()=>{const on=location.hash.startsWith('#/pastas');document.body.classList.toggle('pastas-on',on);document.querySelectorAll('.ttab').forEach(t=>t.classList.toggle('sel',t.dataset.tab===(on?'pastas':'mockup')));
  if(on)box.querySelector('.lan-go').href=L.url+'/'+location.hash;else dispatchEvent(new Event('resize'))};
 document.querySelectorAll('.ttab').forEach(t=>t.onclick=()=>{location.hash=t.dataset.tab==='pastas'?'#/pastas':'#/mockup'});addEventListener('hashchange',rt);rt();
 await new Promise(()=>{})}
const store=await createStore();window.__pastasStore=store;if(store.kind==='local')store.ensureHistory();
if(store.lan){/* v18i: aviso discreto quando o PC não responde / importação da nuvem pendente */
 const bar=$(`<div class="lan-bar" hidden></div>`);document.body.append(bar);let off=false;
 let infoDone=false,infoTimer=null;
 const paint=()=>{const e=window.__JC_LAN?.importacao?.estado;const t=off?'Sem conexão com o PC da loja. Tentando de novo…':e==='aguardando-regras'?'Pastas antigas da nuvem ainda não importadas: falta publicar as regras do Firebase.':e==='importando'?'Importando as pastas antigas da nuvem para o PC…':'';bar.textContent=t;bar.classList.toggle('off',off);
  /* v18l: o aviso de importação aparece sempre que o site abre e, depois de ~3 s, sobe e some; só o aviso de falta de conexão fica */
  if(!t){bar.hidden=true;return}if(off){bar.hidden=false;bar.classList.remove('gone');return}
  if(infoDone){bar.hidden=true;return}bar.hidden=false;if(!infoTimer)infoTimer=setTimeout(()=>{infoDone=true;bar.classList.add('gone');setTimeout(()=>{if(!off)bar.hidden=true},600)},3000)};
 store.lanStatus.subs.add(v=>{off=!v;paint()});paint();
 setInterval(async()=>{try{const j=await store.lanInfo();const was=window.__JC_LAN?.importacao?.estado;window.__JC_LAN=j;paint();if(j.importacao?.estado==='concluida'&&was!=='concluida')store.ensureToday()}catch(e){}},30000)}
const root=document.getElementById('pastas');let cur=null,lastView=undefined;
// v12: split view — left 80% folders/photos, right 20% "Fila de impressão"
const main=$(`<div class="p-main"></div>`);const qp=$(`<aside class="p-queue" aria-label="Fila de impressão"></aside>`);
const left=$(`<div class="p-left"></div>`);const chatEl=$(`<section class="chat glass" aria-label="Chat"></section>`);left.append(main);const botBar=$(`<div class="p-bottom"></div>`),botTools=$(`<div class="p-btools"></div>`);botBar.append(botTools,chatEl);left.append(botBar);/* v18ac: botoes redondos numa linha a esquerda do Chat */
for(const id of ['viewBtn','eyeBtn','trash']){const e=document.getElementById(id);if(e)botTools.append(e)}const ordEl=$(`<aside class="p-orders" aria-label="Pedidos dos clientes"></aside>`);root.append(ordEl,left,qp);const closedNotes=new Set(JSON.parse(sessionStorage.getItem('raglan-notes-closed')||'[]'));const saveClosed=()=>sessionStorage.setItem('raglan-notes-closed',JSON.stringify([...closedNotes]));const listNotesOpen=new Set();let drag=null;
const trash=document.getElementById('trash');

function msTime(t){return t&&t.toMillis?t.toMillis():t&&t.seconds?t.seconds*1000:typeof t==='number'?t:0}
function fmtDate(t){const m=msTime(t);if(!m)return'—';const o=Object.fromEntries(new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(m)).map(x=>[x.type,x.value]));return`${o.day}-${o.month}-${o.year}`}
function fmtSize(n){if(n==null||n==='')return'—';n=Number(n);if(!Number.isFinite(n)||n<=0)return'—';if(n<1024)return Math.round(n)+' B';if(n<1048576){const k=n/1024;return(k<10?k.toFixed(1):String(Math.round(k)))+' KB'}return(n/1048576).toFixed(1)+' MB'}
function photoSize(p){if(p&&Number(p.size)>0)return Number(p.size);if(p&&p.blob&&p.blob.size>0)return p.blob.size;return null}
function listDesc(p,note){const n=String(note!=null?note:(p&&p.note)||'').split('\n').map(s=>s.trim()).filter(Boolean)[0];if(n)return n;const nm=String((p&&p.name)||''),ext=(nm.split('.').pop()||'').toLowerCase();if(['jpg','jpeg','png','webp','gif','bmp','svg','tif','tiff'].includes(ext))return ext==='jpg'||ext==='jpeg'?'JPEG':ext.toUpperCase();return'Imagem'}
const listName=p=>(p&&(p.title||p.name))||'Foto';const PF_SZ=['P','M','G','GG','XG','XXG'];const specFlush=new Set();const specOf=p=>(p&&p.spec&&typeof p.spec==='object')?p.spec:{};
/* v18p: prompts da IA — EDITE SÓ ESTAS 3 CONSTANTES. */
const IA_PROMPT_BASE='Analise a imagem enviada. Se for uma foto ou um mockup de camiseta, boné ou outro produto, extraia apenas a arte ou logo aplicada, planificada, de frente e sem distorção, perspectiva, dobras, tecido, sombras ou reflexos do produto. Se o mockup mostrar frente e costas e a arte do peito for igual à das costas, use apenas a arte das costas. Se for apenas a frente da camiseta, com logo no peito e outros elementos na lateral da barriga e nas mangas, extraia apenas a arte do peito. Mantenha exatamente as mesmas cores, fontes, formas e textos, sem inventar, corrigir ou adicionar elementos. Coloque a arte sobre um fundo de uma única cor sólida e chapada, sem gradiente, textura, sombra ou brilho, cobrindo toda a área fora da arte. Use como fundo exatamente uma destas cores RGB, nesta ordem de preferência: verde puro RGB(0,255,0) #00FF00; se a arte tiver verde parecido, use magenta puro RGB(255,0,255) #FF00FF; se tiver também magenta parecido, use ciano puro RGB(0,255,255) #00FFFF. Nunca use a cor escolhida para o fundo, nem cores parecidas com ela, em nenhum elemento da arte. As áreas vazadas dentro da arte, como o miolo de letras, devem mostrar a mesma cor do fundo. Entregue em alta resolução.';
const IA_PROMPT_CHAPADO='Remova todos os gradientes, degradês, brilhos metálicos, reflexos e efeitos de luz da arte, convertendo cada área em cores sólidas e chapadas, próximas da cor média original, com contornos limpos, pronta para vetorizar.';
const IA_PROMPT_SUBLIMACAO='Mantenha os gradientes, fotos e efeitos de luz da arte exatamente como estão; apenas o fundo deve ser de cor sólida.';
function iaPromptFor(on){const h=k=>on.includes(k),print=h('dtf')||h('bordado')||h('serigrafia'),sub=h('sublimacao');if(!on.length||(sub&&print))return null;if(sub)return IA_PROMPT_BASE+' '+IA_PROMPT_SUBLIMACAO;return IA_PROMPT_BASE+' '+IA_PROMPT_CHAPADO}
window.__iaPromptFor=iaPromptFor;window.__IA_PROMPTS={base:IA_PROMPT_BASE,chapado:IA_PROMPT_CHAPADO,sublimacao:IA_PROMPT_SUBLIMACAO};

/* v18o: Descrição = tabela como a do pedido da 1ª aba. spec = {v:2,rows:[{q,nome,num,tam}],frente,costa}. O spec do v18n ({qtd,tam,frente,costa}) vira a 1ª linha. */
function specRows(p){const s=specOf(p);if(Array.isArray(s.rows)&&s.rows.length)return s.rows.map(r=>({q:Math.max(1,parseInt(r&&r.q,10)||1),nome:String((r&&r.nome)||''),num:String((r&&r.num)||''),tam:PF_SZ.includes(r&&r.tam)?r.tam:''}));
 return[{q:Math.max(1,parseInt(s.qtd,10)||1),nome:'',num:'',tam:PF_SZ.includes(s.tam)?s.tam:''}]}
/* colunas por modo: Tamanho só com Sublimação; Número não aparece só com Bordado; Frente/Costa não aparecem só com Sublimação */
function modeCols(on){const h=k=>on.includes(k);const onlyDtf=h('dtf')&&!h('bordado')&&!h('serigrafia')&&!h('sublimacao');const onlyBord=h('bordado')&&!h('serigrafia')&&!h('sublimacao');const onlySub=h('sublimacao')&&!h('dtf')&&!h('serigrafia')&&!h('bordado');
 /* DTF sozinho: só # e Quantidade. DTF combinado contribui só Quantidade. Número some só com Bordado (e sem Serigrafia/Sublimação). Tamanho só com Sublimação. */
 return{nome:!onlyDtf,num:!onlyDtf&&!onlyBord,tam:h('sublimacao'),pos:!onlySub}}
function ptRow(r,pid,i){const f=(k,ph,v)=>`<input class="inp" data-sp="${pid}|${i}|${k}" data-k="${k}" placeholder="${ph}" value="${esc(v)}" autocomplete="off">`;
 return`<tr><td class="n">${i+1}</td><td><div class="step"><button type="button" data-d="-1">−</button><b>${r.q}</b><button type="button" data-d="1">+</button></div></td><td class="c-nome">${f('nome','Nome',r.nome)}</td><td class="c-num">${f('num','Nº',r.num)}</td><td class="c-tam"><select data-sp="${pid}|${i}|tam" data-k="tam"><option value="">Selecione</option>${PF_SZ.map(z=>`<option${r.tam===z?' selected':''}>${z}</option>`).join('')}</select></td></tr>`}
function pfHTML(p){const s=specOf(p),c=modeCols(techOf(p)),rows=specRows(p);
 const tg=(k,l)=>`<span class="pf-r"><span class="pf-l">${l}</span><button type="button" class="pf-t${s[k]?' on':''}" data-k="${k}" role="switch" aria-checked="${s[k]?'true':'false'}" aria-label="${l}"><i></i></button></span>`;
 return`<div class="pform"><div class="pt-scroll"><table class="ptb${c.nome?'':' no-nome'}${c.num?'':' no-num'}${c.tam?'':' no-tam'}"><thead><tr><th class="n"></th><th class="c-q">Quantidade</th><th class="c-nome">Nome</th><th class="c-num">Número</th><th class="c-tam">Tamanho</th></tr></thead><tbody>${rows.map((r,i)=>ptRow(r,p.id,i)).join('')}</tbody></table></div><button type="button" class="add pt-add">+ Adicionar linha</button><div class="pt-pos"${c.pos?'':' hidden'}>${tg('frente','Frente')}${tg('costa','Costa')}</div></div>`}
function listMeta(t,sz){return`<div class="l-meta"><span class="l-date">${fmtDate(t)}</span><span class="l-size">${fmtSize(sz)}</span></div>`}
const LF_CH=d=>`<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const HB_HIST=`<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3.5 2"/></svg>`;
const HB_UP=`<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 16V4M7 9l5-5 5 5M4 20h16"/></svg>`;
function lfSibs(f){return store.folders(f.parentId??null).filter(x=>!x.isHistory&&(f.parentId||!x.isOrder))}
/* v18l: lista — cada pasta é um retângulo com o nome no meio da borda ( ‹ Nome › ) */
function lfEmptyBox(el,f,isCur){el.classList.add('is-empty');const lbl=el.querySelector(':scope > legend.lf-lbl');if(lbl){const d=document.createElement('div');d.className=lbl.className;for(const a of[...lbl.attributes])if(a.name!=='class')d.setAttribute(a.name,a.value);while(lbl.firstChild)d.append(lbl.firstChild);lbl.replaceWith(d);if(!isCur){d.onclick=()=>{if(!editing)go(f.id)};dragSource(d,{type:'folder',id:f.id});dropTarget(d,f.id)}}const sin=el.querySelector('.lf-in');sin.classList.add('empty');if(!sin.querySelector('.lf-empty'))sin.append($(`<div class="lf-empty">Pasta vazia</div>`));return el}
function vetModo(){return localStorage.getItem('raglan-vet-modo')==='cutouts'?'cutouts':'stacked'}
function vetModoBar(){const m=vetModo();const el=$(`<div class="vet-modo" role="group" aria-label="Modo do vetor"><button type="button" data-modo="cutouts"${m==='cutouts'?' class="on"':''} title="Recortado: as formas não se sobrepõem">Recortado</button><button type="button" data-modo="stacked"${m==='stacked'?' class="on"':''} title="Empilhado: formas uma sobre a outra (padrão)">Empilhado</button></div>`);
 el.querySelectorAll('button').forEach(b=>{b.onclick=ev=>{ev.stopPropagation();localStorage.setItem('raglan-vet-modo',b.dataset.modo);el.querySelectorAll('button').forEach(x=>x.classList.toggle('on',x===b))}});
 return el}
function lfMake(f,isCur){const sibs=f.isHistory?[]:lfSibs(f),i=sibs.findIndex(x=>x.id===f.id),pv=i>0?sibs[i-1]:null,nx=i>=0&&i<sibs.length-1?sibs[i+1]:null;
 const el=$(`<fieldset class="lf${isCur?' lf-cur':''}"><legend class="lf-lbl"${isCur?'':` data-folder="${f.id}" draggable="true"`} title="${esc(f.name)}"><span class="lf-lab"><button type="button" class="lf-a" data-s="p" aria-label="Pasta anterior"${pv?'':' disabled'}>${LF_CH('m15 18-6-6 6-6')}</button><span class="nm">${esc(f.name)}</span><button type="button" class="lf-a" data-s="n" aria-label="Próxima pasta"${nx?'':' disabled'}>${LF_CH('m9 18 6-6-6-6')}</button></span></legend><div class="lf-in"></div></fieldset>`);
 const lbl=el.querySelector('.lf-lbl');
 el.querySelectorAll('.lf-a').forEach(b=>{b.draggable=false;b.onclick=ev=>{ev.stopPropagation();const t=b.dataset.s==='p'?pv:nx;if(t&&!editing)go(t.id)}});
 if(isCur)el.append(vetModoBar());/* v18u: Recortado / Empilhado no canto superior direito do bloco do dia */
 if(!isCur){lbl.onclick=()=>{if(!editing)go(f.id)};dragSource(lbl,{type:'folder',id:f.id});dropTarget(lbl,f.id)}
 return el}
function go(id){cur=id||null;location.hash=cur?'#/pastas/'+cur:'#/pastas'}
function render(){
 specFlush.forEach(f=>f());specFlush.clear();/* v18o: salva o que estava sendo digitado na tabela antes de redesenhar */
 if(cur&&!store.folder(cur))cur=null;
 const fa=document.activeElement,fid=fa?.dataset?.note,sel=fid?[fa.selectionStart,fa.selectionEnd]:null,spid=fa?.dataset?.sp,spsel=spid&&fa.selectionStart!=null?[fa.selectionStart,fa.selectionEnd]:null;const scroll=main.scrollTop;
 const path=store.path(cur);const c=store.counts(cur);if(!cur)c.folders=store.folders(null).filter(f=>!f.isHistory&&!f.isOrder).length;
 const oldR=new Map(),oldEl=new Map();if(!tdrag&&!drag)main.querySelectorAll('.ph[data-photo]').forEach(el=>{oldR.set(el.dataset.photo,el.getBoundingClientRect());oldEl.set(el.dataset.photo,el)});const sameView=lastView===cur;lastView=cur;const inHist=store.isHist(cur);
 main.innerHTML='';const LV=document.body.classList.contains('pastas-list');
 const head=$(`<div class="p-head">${cur?`<div class="p-back" title="Voltar"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="m15 18-6-6 6-6"/></svg></div>`:''}</div>`);
 const crumbs=[{id:null,name:'Minhas pastas'},...path];
 crumbs.forEach((x,i)=>{if(i)head.append($(`<span class="crumb-sep">›</span>`));const b=$(`<button class="crumb${i===crumbs.length-1?' cur':''}">${esc(x.name)}</button>`);
  if(i<crumbs.length-1){b.onclick=()=>go(x.id);dropTarget(b,x.id)}head.append(b)});
 {const hb=$(`<div class="hb"></div>`);const mk=(cl,tt,ic,fn)=>{const b=$(`<button type="button" class="${cl}" title="${tt}" aria-label="${tt}">${ic}</button>`);b.draggable=false;b.onclick=ev=>{ev.stopPropagation();if(!editing)fn()};hb.append(b)};
  if(cur&&!inHist&&store.hist(cur))mk('hb-h','Histórico',HB_HIST,()=>go(store.histId(cur)));
  if(!inHist)mk('hb-n','Nova pasta',PLUS,newFolder);
  if(cur&&!inHist)mk('hb-u','Enviar fotos',HB_UP,()=>filePick.open());
  head.append(hb)}
 head.append($(`<span class="p-info">${c.folders} pasta${c.folders===1?'':'s'} · ${c.photos} foto${c.photos===1?'':'s'}${store.lan?' · salvo no PC':store.kind==='firebase'?' · sincronizado':' · salvo neste navegador'}${matchMedia('(pointer:coarse)').matches?' · toque e segure para mover':''}</span>`));
 head.querySelector('.p-back')?.addEventListener('click',()=>go(path.length>1?path[path.length-2].id:null));
 main.append(head);
 const grid=$(`<div class="p-grid"></div>`);main.append(grid);let host=grid;const subLf=[];if(LV&&cur&&store.folder(cur)){const cl=lfMake(store.folder(cur),true);grid.append(cl);host=cl.querySelector('.lf-in')}
main.classList.toggle('in-hist',inHist);root.classList.toggle('at-root',!cur);/* v13: no Fila de impressão on the root screen */
 if(!LV&&!inHist){const nt=$(`<div class="new-wrap"><div class="new-tile" title="Nova pasta">${PLUS}</div><div class="l-txt"><div class="nm">Nova pasta</div><div class="l-desc">Criar uma pasta nova</div></div></div>`);nt.onclick=e=>{e.stopPropagation();newFolder()};grid.append(nt);
 if(cur&&!inHist){const up=$(`<div class="new-wrap"><div class="up-tile" title="Enviar fotos">${UPLOAD}</div><div class="l-txt"><div class="nm">Enviar fotos</div><div class="l-desc">Enviar imagens para esta pasta</div></div></div>`);up.onclick=e=>{e.stopPropagation();filePick.open()};grid.append(up)}}
 if(inHist)host.append($(`<div class="hist-note">${HIST_SVG}<div><b>Histórico</b><span>Fotos enviadas para a Fila de impressão. Arraste um item da fila de volta para a tela principal para restaurá-lo.</span></div></div>`));
 const curF=store.folder(cur);
 if(curF?.isOrder){head.append(Object.assign($(`<button class="zip-btn" title="Baixar todos os arquivos do pedido"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v3h16v-3"/></svg>Baixar tudo (.zip)</button>`),{onclick:()=>zipOrder(cur)}));
  for(const fl of curF.files||[]){const t=$(`<div class="tile file-t" title="${esc(fl.name)}">${fl.name.endsWith('.csv')?CSV_IC:TXT_IC}<div class="l-txt"><div class="nm">${esc(fl.name)}</div><div class="sub">${fl.name.endsWith('.csv')?'Planilha do pedido':'Informações'}</div></div>${listMeta(fl.createdAt||curF.createdAt,fl.size)}</div>`);t.onclick=()=>viewFile(fl);host.append(t)}}
 renderOrders();
 for(const f of [...store.folders(cur)].filter(f=>cur||!f.isOrder).sort((a,b)=>(b.isHistory?1:0)-(a.isHistory?1:0))){if(LV){if(!f.isHistory)subLf.push(f);continue}const n=store.counts(f.id);
  if(f.isHistory){const t=$(`<div class="tile hist" data-folder="${f.id}" title="Histórico — fotos enviadas para a fila">${HIST_SVG}<div class="l-txt"><div class="nm">Histórico</div><div class="sub">${n.photos} foto${n.photos===1?'':'s'}</div></div>${listMeta(f.createdAt)}</div>`);t.onclick=()=>{if(!editing)go(f.id)};grid.append(t);continue}
  const hn=store.hist(f.id)?store.photos(store.histId(f.id)).length:0;
  const t=$(`<div class="tile" draggable="true" data-folder="${f.id}" title="${esc(f.name)}">${FOLDER_SVG}<div class="l-txt"><div class="nm">${esc(f.name)}</div><div class="sub">${n.photos} foto${n.photos===1?'':'s'}${n.folders?` · ${n.folders} pasta${n.folders===1?'':'s'}`:''}${hn?` · ${hn} no histórico`:''}</div></div>${listMeta(f.createdAt)}</div>`);
  t.onclick=()=>{if(!editing)go(f.id)};dragSource(t,{type:'folder',id:f.id});dropTarget(t,f.id);grid.append(t)}
 const renderPhotos=(fid,box)=>{
 // v12: display-only grouping by technique (DTF, Bordado, Serigrafia, Sublimação, then none); newest first inside each group (groupedAt || createdAt)
 const gi=p=>{const on=techOf(p);const i=TECH.findIndex(t=>on.includes(t.k));return i<0?TECH.length:i};
 const tk=p=>p.groupedAt||p.createdAt||0;const all=store.photos(fid),RXh=LV?resIndex(all).hid:new Set();const sorted=all.filter(p=>!RXh.has(p.id)).map((p,i)=>({p,i,g:gi(p)})).sort((a,b)=>a.g-b.g||tk(b.p)-tk(a.p)||b.i-a.i);const anyG=sorted.some(x=>x.g<TECH.length);let lastG=-1;
 for(const {p,g} of sorted){const open=document.body.classList.contains('pastas-list')?listNotesOpen.has(p.id):!closedNotes.has(p.id);const grpLbl=anyG&&g!==lastG?(g<TECH.length?`<span class="grp-lbl" style="--tc:${TECH[g].c}"><i></i>${TECH[g].n}</span>`:`<span class="grp-lbl none"><i></i>Sem técnica</span>`):'';lastG=g;
  const e=$(`<div class="ph${grpLbl?' grp-start':''}" style="--gc:${g<TECH.length?TECH[g].c:'rgba(255,255,255,.18)'}" draggable="${LV?'false':'true'}" data-photo="${p.id}">${grpLbl}${techBar(p)}<div class="frame"><img alt="" loading="lazy" decoding="async" src="${store.photoURL(p)}"></div><button class="plus${open?' open':''}${p.note?' has':''}" title="Anotações (clique duplo para ampliar)">+</button><button class="aic" title="Conversar com o ChatGPT / Grok sobre esta imagem" aria-label="Chat com IA">${AIC_IC}</button>${relBtn(p.id)}
   <div class="l-txt"><div class="pnm" title="${esc(LV?listName(p):dispName(p))}">${esc(LV?listName(p):dispName(p))}</div><div class="l-desc">${esc(listDesc(p))}</div></div>${listMeta(p.createdAt,photoSize(p))}<button type="button" class="l-dsc${open?' open':''}"><span>Descrição<i></i></span></button><div class="note${open?' open':''}">${LV?pfHTML(p):''}<div class="ncol"><div class="nwrap"><div class="nback" aria-hidden="true"></div><textarea data-note="${p.id}" placeholder="Anotações sobre a foto…">${esc(p.note||'')}</textarea></div><div class="saved"></div></div></div></div>`);
  e.querySelector('.frame').onclick=()=>{if(!editing)lightbox(p.id)};
  const ds=e.querySelector('.l-dsc'),pl=e.querySelector('.plus'),nb=e.querySelector('.note'),ta=e.querySelector('textarea'),sv=e.querySelector('.saved');
  const toggleNote=()=>{let o;if(document.body.classList.contains('pastas-list')){if(listNotesOpen.has(p.id))listNotesOpen.delete(p.id);else listNotesOpen.add(p.id);o=listNotesOpen.has(p.id)}else{o=closedNotes.has(p.id);o?closedNotes.delete(p.id):closedNotes.add(p.id);saveClosed()}nb.classList.toggle('open',o);pl.classList.toggle('open',o);ds.classList.toggle('open',o);if(o)setTimeout(()=>ta.focus(),200)};
  /* single click toggles (delayed so a double click/tap does not also toggle); double click/tap opens the large note window */
  pl.onclick=ev=>{ev.stopPropagation();dblTap(pl,toggleNote,()=>noteBig(p.id))};pl.draggable=false;ds.draggable=false;ds.onclick=ev=>{ev.stopPropagation();dblTap(ds,toggleNote,()=>noteBig(p.id))};
  {const ai=e.querySelector('.aic');ai.draggable=false;ai.onclick=ev=>{ev.stopPropagation();openAI(p)}}/* v18: chat IA do cartão (separado do chat principal) */
  const nbk=e.querySelector('.nback');ta.addEventListener('scroll',()=>{nbk.scrollTop=ta.scrollTop});
  ta.addEventListener('click',()=>ackNoteLine(p.id,ta));
  let tm;ta.oninput=()=>{const ld=e.querySelector('.l-desc');if(ld)ld.textContent=listDesc(p,ta.value);paintNote(p.id,ta,nbk);sv.textContent='…';clearTimeout(tm);tm=setTimeout(async()=>{await store.updateNote(p.id,ta.value);pl.classList.toggle('has',!!ta.value);sv.textContent='Salvo ✓'},400)};
  ta.draggable=false;ta.addEventListener('dragstart',ev=>ev.stopPropagation());
  {const pf=e.querySelector('.pform');if(pf){/* v18o: tabela da Descrição (igual à do pedido) salva em photo.spec */
   pf.querySelectorAll('input,button,select').forEach(x=>x.draggable=false);['dragstart','click','dblclick'].forEach(n=>pf.addEventListener(n,ev=>ev.stopPropagation()));
   const tbd=pf.querySelector('tbody'),tbl=pf.querySelector('.ptb'),pos=pf.querySelector('.pt-pos');
   const read=()=>({v:2,rows:[...tbd.querySelectorAll('tr')].map(r=>({q:Math.max(1,parseInt(r.querySelector('.step b').textContent,10)||1),nome:r.querySelector('[data-k=nome]').value,num:r.querySelector('[data-k=num]').value,tam:r.querySelector('select').value})),frente:pf.querySelector('.pf-t[data-k=frente]').classList.contains('on'),costa:pf.querySelector('.pf-t[data-k=costa]').classList.contains('on')});
   let st=0;const saveNow=async()=>{clearTimeout(st);st=0;sv.textContent='…';try{await store.setSpec(p.id,read());sv.textContent='Salvo ✓'}catch(err){console.warn(err);sv.textContent='Erro ao salvar'}};const saveSoon=()=>{clearTimeout(st);sv.textContent='…';st=setTimeout(saveNow,450)};specFlush.add(()=>{if(st)saveNow()});
   const renum=()=>tbd.querySelectorAll('tr').forEach((r,i)=>{r.firstChild.textContent=i+1;r.querySelectorAll('[data-sp]').forEach(x=>x.dataset.sp=p.id+'|'+i+'|'+x.dataset.k)});
   const bindRow=r=>{r.querySelectorAll('input,select,button').forEach(x=>x.draggable=false);const q=r.querySelector('.step b');r.querySelectorAll('.step button').forEach(b=>b.onclick=()=>{q.textContent=Math.max(1,(parseInt(q.textContent,10)||1)+(+b.dataset.d));saveNow()});
    r.querySelectorAll('input').forEach(x=>x.oninput=saveSoon);r.querySelector('select').onchange=saveNow;};
   tbd.querySelectorAll('tr').forEach(bindRow);
   pf.querySelector('.pt-add').onclick=()=>{const tr=document.createElement('tbody');tr.innerHTML=ptRow({q:1,nome:'',num:'',tam:''},p.id,tbd.children.length);const r=tr.firstElementChild;tbd.append(r);bindRow(r);renum();const fo=[r.querySelector('.c-nome input'),r.querySelector('.c-num input'),r.querySelector('select'),r.querySelector('.step button')].find(x=>x&&x.offsetParent!==null);fo&&fo.focus()};
   pf.querySelectorAll('.pf-t').forEach(b=>b.onclick=()=>{const on=!b.classList.contains('on');b.classList.toggle('on',on);b.setAttribute('aria-checked',String(on));saveNow()});
   const rowEmpty=r=>{const q=parseInt(r.querySelector('.step b').textContent,10)||1;return q<=1&&!r.querySelector('[data-k=nome]').value.trim()&&!r.querySelector('[data-k=num]').value.trim()&&!r.querySelector('select').value};
   const pruneEmpty=()=>{if(pf.contains(document.activeElement))return;let n=0;[...tbd.querySelectorAll('tr')].slice(1).forEach(r=>{if(!rowEmpty(r))return;r.remove();n++});if(n){renum();saveNow()}};pf.addEventListener('focusout',()=>setTimeout(pruneEmpty,0));const onOut=ev=>{if(!e.isConnected){document.removeEventListener('pointerdown',onOut,true);return}if(pf.contains(ev.target))return;setTimeout(pruneEmpty,0)};document.addEventListener('pointerdown',onOut,true);
   e._pfRefresh=()=>{const c=modeCols([...e.querySelectorAll('.tech button.on')].map(b=>b.dataset.t));tbl.classList.toggle('no-nome',!c.nome);tbl.classList.toggle('no-num',!c.num);tbl.classList.toggle('no-tam',!c.tam);pos.hidden=!c.pos}}}
  e.querySelectorAll('.tech button').forEach(b=>{b.draggable=false;b.onclick=async ev=>{ev.stopPropagation();const k=b.dataset.t;const gk=p.id+'|'+k;
   if(b.classList.contains('unseen')){markSeen(p.id,'tech_'+k);techGrace.set(gk,Date.now()+800);return}
   if((techGrace.get(gk)||0)>Date.now()){techGrace.set(gk,Date.now()+800);return}/* burst of clicks used to stop the pulse: ignored, no write */const curT=techOf(store.photo(p.id)||p);
   const next=curT.includes(k)?curT.filter(x=>x!==k):TECH.map(t=>t.k).filter(x=>x===k||curT.includes(x));b.classList.toggle('on',next.includes(k));e._pfRefresh&&e._pfRefresh();
   const grp=a=>{const i=TECH.findIndex(t=>a.includes(t.k));return i<0?TECH.length:i};
   try{await store.setTechniques(p.id,next,grp(next)!==grp(curT)?Date.now():0)}catch(err){console.warn(err);toast('Não foi possível salvar')}}});
  const rb=e.querySelector('.rel');rb.onclick=ev=>{ev.stopPropagation();relOpen===p.id?closeRel():openRel(p.id)};rb.draggable=false;
  if(LV){/* v18o: na lista, só o polegar/nome iniciam o arraste da foto (campos, botões, tabela e áreas vazias nunca) */
   e.querySelectorAll('.frame,.l-txt').forEach(h=>h.addEventListener('pointerdown',ev=>{if(ev.button!==0||ev.target.closest('input,textarea,select,button,.ren'))return;e.draggable=true}));
   const mb=document.createElement('div');mb.className='mbar';const tb=e.querySelector('.tech');tb.before(mb);mb.append(tb);
   {const wrap=$(`<span class="ia-wrap${IA_BUSY.has(p.id)?' busy':''}"><button type="button" class="ia-b" title="Enviar esta imagem para a IA (ChatGPT)" aria-label="IA">IA</button><i class="ia-ring" aria-hidden="true"></i></span>`);const ia=wrap.querySelector('.ia-b');ia.draggable=false;ia.onclick=ev=>{ev.stopPropagation();runIA(store.photo(p.id)||p,ia)};mb.append(wrap)}
   {const wrap=$(`<span class="vet-wrap${VET_BUSY.has(p.id)?' busy':''}"><button type="button" class="vet-b" title="Enviar esta imagem para o Vectorizer.AI" aria-label="Vetorizar">VET</button><i class="ia-ring" aria-hidden="true"></i></span>`);const vb=wrap.querySelector('.vet-b');vb.draggable=false;vb.onclick=ev=>{ev.stopPropagation();runVET(store.photo(p.id)||p,vb)};mb.append(wrap)}
   {/* v18ac: botao de chat (icone) depois do VET — abre o chat de IA ja existente deste arquivo (openAI) */
    const cb=$(`<button type="button" class="cht-b" title="Conversar com o ChatGPT / Grok sobre este arquivo" aria-label="Chat com IA deste arquivo">${AIC_IC}</button>`);cb.draggable=false;cb.onclick=ev=>{ev.stopPropagation();openAI(store.photo(p.id)||p)};mb.append(cb)}
  }
  if(LV){const rs=document.createElement('div');rs.className='res';e.append(rs);
   const rec=$(`<span class="rec-wrap${REC_BUSY.has(p.id)?' busy':''}"><button type="button" class="rec-b" aria-label="Recompilar">Recompilar</button><i class="ia-ring" aria-hidden="true"></i></span>`);
   const rb=rec.querySelector('.rec-b');rb.draggable=false;rb.onclick=ev=>{ev.stopPropagation();runRecompilar(store.photo(p.id)||p)};e.append(rec)}
  dragSource(e,{type:'photo',id:p.id});box.append(e);if(LV){paintRes(p.id);paintRec(p.id)}}
 };
 renderPhotos(cur,host);
 if(LV){for(const f of subLf){const sl=lfMake(f,false),sin=sl.querySelector('.lf-in');renderPhotos(f.id,sin);const ns=store.folders(f.id).filter(x=>!x.isHistory).length;
   if(!store.photos(f.id).length){if(ns)sin.append($(`<div class="lf-sum">${ns} subpasta${ns===1?'':'s'}</div>`));else lfEmptyBox(sl,f,false)}
   grid.append(sl)}
  if(cur&&!store.photos(cur).length&&!curF?.files?.length){const box=host.closest('.lf');if(box)lfEmptyBox(box,store.folder(cur),true)}}

 if(!cur&&!store.folders(null).length)grid.append($(`<div class="p-empty">Crie sua primeira pasta clicando em “+”.</div>`));
 if(!LV&&inHist&&!store.photos(cur).length)grid.append($(`<div class="p-empty">Nenhuma foto no histórico ainda.</div>`));
 if(!LV&&cur&&!inHist&&!store.counts(cur).folders&&!store.photos(cur).length)grid.append($(`<div class="p-empty">Pasta vazia. Envie fotos pelo botão ou arraste imagens do computador para cá.</div>`));
 // OS file drop
 grid.addEventListener('dragover',ev=>{if(cur&&!inHist&&!drag&&[...ev.dataTransfer.types].includes('Files')){ev.preventDefault();grid.classList.add('filedrop')}});
 grid.addEventListener('dragleave',ev=>{if(!grid.contains(ev.relatedTarget))grid.classList.remove('filedrop')});
 grid.addEventListener('drop',ev=>{grid.classList.remove('filedrop');if(cur&&!inHist&&!drag&&ev.dataTransfer.files.length){ev.preventDefault();upload(ev.dataTransfer.files)}});
 main.scrollTop=scroll;chatSync();
 // FLIP: animate cards from their previous position (e.g. when a technique toggle regroups them)
 if(oldR.size&&!matchMedia('(prefers-reduced-motion: reduce)').matches)main.querySelectorAll('.ph[data-photo]').forEach(el=>{const o=oldR.get(el.dataset.photo);if(!o)return;const n=el.getBoundingClientRect();const dx=o.left-n.left,dy=o.top-n.top;
  if(Math.abs(dx)>1||Math.abs(dy)>1)el.animate([{transform:`translate(${dx}px,${dy}px)`},{transform:'none'}],{duration:420,easing:'cubic-bezier(.2,.8,.2,1)'})});
 // v13: cards that left this view (e.g. sent to the queue -> Histórico) fly out instead of vanishing
 if(sameView&&oldEl.size&&!matchMedia('(prefers-reduced-motion: reduce)').matches){const qr=qp.getBoundingClientRect();
  oldEl.forEach((el,id)=>{if(main.querySelector(`.ph[data-photo="${id}"]`))return;const r=oldR.get(id);const g=el.cloneNode(true);g.classList.add('leaving');Object.assign(g.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px',margin:0,zIndex:60,pointerEvents:'none'});
   document.body.append(g);const toQ=store.queued(id)&&qr.width>0;const dx=toQ?qr.left+qr.width/2-(r.left+r.width/2):0,dy=toQ?Math.min(qr.top+80,qr.bottom-40)-(r.top+r.height/2):-20;
   g.animate([{transform:'none',opacity:1},{transform:`translate(${dx}px,${dy}px) scale(.25)`,opacity:0}],{duration:520,easing:'cubic-bezier(.4,0,.2,1)'}).onfinish=()=>g.remove()})}
 if(fid){const t=main.querySelector(`textarea[data-note="${fid}"]`);if(t){t.focus();t.setSelectionRange(...sel)}}
 if(spid){const t=main.querySelector(`[data-sp="${spid}"]`);if(t){t.focus();if(spsel)try{t.setSelectionRange(...spsel)}catch(e){}}}}
/* v18o: depois de qualquer clique/arraste, a linha da lista volta a não ser arrastável */
const disarmDrag=()=>{if(document.body.classList.contains('pastas-list'))document.querySelectorAll('.ph[draggable="true"]').forEach(x=>{x.draggable=false})};addEventListener('mouseup',disarmDrag,true);addEventListener('dragend',disarmDrag,true);
function dragSource(el,item){
 el.addEventListener('dragstart',ev=>{if(document.body.classList.contains('pastas-list')&&item.type==='photo'){if(!el.draggable||ev.target.closest('input,textarea,select,.note,.l-dsc,.mbar,.pform,.rec-wrap,.res')&&ev.target!==el){ev.preventDefault();return}const fr=el.querySelector('.frame');if(fr&&ev.dataTransfer.setDragImage)ev.dataTransfer.setDragImage(fr,30,30)}drag=item;ev.dataTransfer.effectAllowed='move';ev.dataTransfer.setData('text/plain',item.type+':'+item.id);el.classList.add('dragging');document.body.classList.add('dnd')});
 el.addEventListener('dragend',()=>{drag=null;qClear();el.classList.remove('dragging');document.body.classList.remove('dnd');document.querySelectorAll('.drop').forEach(x=>x.classList.remove('drop'));trash.classList.remove('hot')});
 touchDrag(el,item)}
function canDrop(target){if(!drag)return false;
 if(drag.type==='q'){if(target==='__here')return!!store.q.get(drag.id)&&!!store.restoreTarget(store.q.get(drag.id).photoId,cur);return target!==null&&store.f.has(target)&&!store.isHist(target)}
 if(target==='__here'||store.isHist(target))return false;if(drag.type==='folder')return target!==drag.id&&!(target&&store.isInside(drag.id,target))&&store.folder(drag.id)?.parentId!==target;return target!==null&&store.photo(drag.id)?.folderId!==target}
async function restoreQ(qid,target){const q=store.q.get(qid);if(!q)return;const p=store.photo(q.photoId);const dest=target==='__here'?store.restoreTarget(q.photoId,cur):target;
 try{await store.restoreFromQueue(qid,dest&&p&&dest!==p.folderId?dest:(p&&dest===p.folderId?null:dest));toast(dest?`Restaurado em “${store.folder(dest)?.name||'pasta'}”`:'Removido da fila')}catch(e){console.warn(e);toast('Não foi possível restaurar')}}
async function doMove(d,target){if(d.type==='q')return restoreQ(d.id,target);try{if(d.type==='folder')await store.moveFolder(d.id,target);else await store.movePhoto(d.id,target);toast(`Movido para “${target?store.folder(target).name:'Minhas pastas'}”`)}catch(e){toast('Não foi possível mover')}}
async function doTrash(d){
 if(d.type==='q'){await store.dequeue(d.id);toast('Removido da fila');return}
 if(d.type==='folder'){const f=store.folder(d.id);const n=store.descendants(d.id).length,ph=[d.id,...store.descendants(d.id)].reduce((s,i)=>s+store.photos(i).length,0);
  if(await modal({title:'Excluir pasta?',text:`“${f.name}”${n||ph?` e todo o conteúdo (${n} subpasta${n===1?'':'s'}, ${ph} foto${ph===1?'':'s'})`:''} será excluída. Esta ação não pode ser desfeita.`,ok:'Excluir',danger:true}))await store.deleteFolder(d.id)}
 else{const nr=store.related(d.id).length;if(await modal({title:'Excluir foto?',text:nr?`A foto, suas anotações e ${nr} ite${nr===1?'m':'ns'} relacionado${nr===1?'':'s'} serão excluídos. Esta ação não pode ser desfeita.`:'A foto e suas anotações serão excluídas. Esta ação não pode ser desfeita.',ok:'Excluir',danger:true}))await store.deletePhoto(d.id)}}
function dropTarget(el,target){el.dataset.drop=target??'__root';
 el.addEventListener('dragover',ev=>{if(canDrop(target)){ev.preventDefault();ev.dataTransfer.dropEffect='move';el.classList.add('drop')}});
 el.addEventListener('dragleave',ev=>{if(!el.contains(ev.relatedTarget))el.classList.remove('drop')});
 el.addEventListener('drop',async ev=>{el.classList.remove('drop');if(!canDrop(target))return;ev.preventDefault();ev.stopPropagation();const d=drag;drag=null;doMove(d,target)})}
trash.addEventListener('dragover',ev=>{if(drag){ev.preventDefault();ev.dataTransfer.dropEffect='move';trash.classList.add('hot')}});
trash.addEventListener('dragleave',()=>trash.classList.remove('hot'));
trash.addEventListener('drop',async ev=>{ev.preventDefault();trash.classList.remove('hot');const d=drag;drag=null;if(d)doTrash(d)});
// ---------- touch: long-press (450 ms) to drag, drop on folder / breadcrumb / trash ----------
let tdrag=null;
function touchDrag(el,item){
 el.addEventListener('contextmenu',e=>{if(tdrag||e.pointerType==='touch'||matchMedia('(pointer:coarse)').matches)e.preventDefault()});
 el.addEventListener('touchstart',ev=>{if(ev.touches.length!==1||ev.target.closest('textarea,input,select,button,.plus,.rel,.q-x,.q-st,.tech,.pform,.note,.l-dsc,.mbar,.rec-wrap,.res')||(document.body.classList.contains('pastas-list')&&item.type==='photo'&&!ev.target.closest('.frame,.l-txt')))return;const t=ev.touches[0];const st={x:t.clientX,y:t.clientY};
  const timer=setTimeout(()=>{const r=el.getBoundingClientRect();const g=el.cloneNode(true);g.className+=' ghost';Object.assign(g.style,{position:'fixed',left:r.left+'px',top:r.top+'px',width:r.width+'px',pointerEvents:'none',zIndex:200,opacity:.85,transform:'scale(1.06)'});
   document.body.append(g);tdrag={el,item,g,dx:st.x-r.left,dy:st.y-r.top,sx:st.x,sy:st.y,moved:false,over:null};drag=item;el.classList.add('dragging');document.body.classList.add('dnd');navigator.vibrate?.(15)},450);
  const cancel=()=>{clearTimeout(timer);el.removeEventListener('touchmove',mv);el.removeEventListener('touchend',cancel)};
  const mv=e=>{const q=e.touches[0];if(!tdrag&&Math.hypot(q.clientX-st.x,q.clientY-st.y)>10)cancel()};
  el.addEventListener('touchmove',mv,{passive:true});el.addEventListener('touchend',cancel)},{passive:true})}
document.addEventListener('touchmove',e=>{if(!tdrag)return;e.preventDefault();const q=e.touches[0];if(Math.hypot(q.clientX-tdrag.sx,q.clientY-tdrag.sy)>10)tdrag.moved=true;tdrag.g.style.left=(q.clientX-tdrag.dx)+'px';tdrag.g.style.top=(q.clientY-tdrag.dy)+'px';
 const hit=document.elementFromPoint(q.clientX,q.clientY);const tgt=hit?.closest('#trash,[data-drop]');document.querySelectorAll('.drop').forEach(x=>x.classList.remove('drop'));trash.classList.remove('hot');tdrag.over=null;
 document.querySelectorAll('.q-ins').forEach(x=>x.classList.remove('q-ins'));qp.classList.remove('q-hot');
 const qz=hit?.closest('.p-queue');if(qz&&(tdrag.item.type==='photo'||tdrag.item.type==='q')){if(qp.classList.contains('collapsed'))qp.classList.remove('collapsed');qMark(q.clientY);tdrag.over={queue:true,y:q.clientY}}
 else if(tgt===trash){trash.classList.add('hot');tdrag.over='trash'}else if(tgt&&tgt!==tdrag.el){const id=tgt.dataset.drop==='__root'?null:tgt.dataset.drop;if(canDrop(id)){tgt.classList.add('drop');tdrag.over={id}}}},{passive:false});
const endT=e=>{if(!tdrag)return;e.preventDefault();const t=tdrag;tdrag=null;drag=null;t.g.remove();t.el.classList.remove('dragging');document.body.classList.remove('dnd');document.querySelectorAll('.drop').forEach(x=>x.classList.remove('drop'));trash.classList.remove('hot');
 qClear();if(!t.moved){openMenuFor(t.item,t.sx,t.sy);return}if(t.over==='trash')doTrash(t.item);else if(t.over?.queue)qDrop(t.item,t.over.y);else if(t.over)doMove(t.item,t.over.id)};
document.addEventListener('touchend',endT,{passive:false});document.addEventListener('touchcancel',endT,{passive:false});
async function newFolder(){const name=await modal({title:'Nova pasta',input:true});if(name)await store.createFolder(name,cur)}
const filePick=makePicker('pasta',{multiple:true,onFiles:fl=>upload(fl)});
async function upload(files){const all=[...files],list=all.filter(isImgFile);
 if(!list.length){jcLog('upload-sem-imagem',all.map(f=>(f.name||'?')+'|'+(f.type||'?')).join(','));jcNote('Esses arquivos não parecem imagem: '+all.map(f=>f.name||f.type||'?').slice(0,3).join(', '),7000,true);return toast('Selecione arquivos de imagem')}
 const target=cur;let ok=0,errs=[];
 for(let i=0;i<list.length;i++){const f=list[i];try{jcNote(`Enviando ${i+1} de ${list.length}: ${f.name||'foto'} (${Math.round((f.size||0)/1024)} KB)…`,60000);jcLog('upload-ini',(f.name||'?')+' '+(f.type||'?')+' '+f.size);
  let b;try{b=await compress(f)}catch(e){jcLog('compress-erro',e&&e.message||e);if(/jpe?g|png|webp|gif/i.test(f.type||'')||/\.(jpe?g|png|webp|gif)$/i.test(f.name||''))b=f;else throw e}
  await store.addPhoto(target,b,f.name,f.size);ok++;jcLog('upload-ok',f.name||'?')}catch(e){console.warn(e);errs.push(e&&e.message||'erro');jcLog('upload-erro',e&&e.message||e)}}
 const msg=ok?`${ok} foto${ok===1?'':'s'} enviada${ok===1?'':'s'}`+(errs.length?` (${errs.length} falhou: ${errs[0]})`:''):(errs[0]||'Não consegui enviar a foto');
 jcNote(msg,ok&&!errs.length?5000:9000,!ok||errs.length);toast(msg,errs.length?6000:2200)}
/* v18: chat IA por cartão (aichat.js carregado só quando usado) */
const AIC_IC='<svg viewBox="0 0 24 24"><path d="M6 3.5h12a3 3 0 0 1 3 3v7.5a3 3 0 0 1-3 3h-5l-4.5 4v-4H6a3 3 0 0 1-3-3V6.5a3 3 0 0 1 3-3z" fill="#22c55e" stroke="#0f1520" stroke-width="1.4" stroke-linejoin="round"/><path d="M7.5 8.6h9M7.5 12h6" stroke="#fff" stroke-width="2" stroke-linecap="round"/></svg>';
/* v18o: botão IA — envia a imagem ao ChatGPT pelo JC Chat Bridge do PC (navegador escondido) com o prompt FIXO e adiciona o resultado como imagem NOVA na mesma pasta. A original nunca é trocada nem apagada. */
const IA_BUSY=new Set();
async function pickMode(title){return new Promise(res=>{const m=$(`<div class="m-back"><div class="modal glass" role="dialog" aria-labelledby="ia-mode-t"><h3 id="ia-mode-t">${esc(title)}</h3>
  <div class="m-btns m-modes">${TECH.map(t=>`<button type="button" class="m-btn pri" data-k="${t.k}">${esc(t.n)}</button>`).join('')}<button type="button" class="m-btn" data-a="c">Cancelar</button></div></div></div>`);
 const done=v=>{m.remove();document.removeEventListener('keydown',key,true);res(v)};const key=e=>{if(e.key==='Escape'){e.preventDefault();done(null)}};
 m.addEventListener('mousedown',e=>{if(e.target===m)done(null)});m.querySelector('[data-a=c]').onclick=()=>done(null);
 m.querySelectorAll('[data-k]').forEach(b=>b.onclick=()=>done(b.dataset.k));document.addEventListener('keydown',key,true);document.body.append(m);m.querySelector('[data-k]').focus()})}
async function runIA(p,btn){if(aiBlocked())return;if(editing||!p||IA_BUSY.has(p.id))return;
 let on=techOf(store.photo(p.id)||p),text=iaPromptFor(on);
 if(!text){const pick=await pickMode('Qual modo será usado nesta imagem?');if(!pick)return;
  try{await store.setTechniques(p.id,[pick],Date.now())}catch(err){console.warn(err);toast('Não foi possível salvar o modo');return}
  on=[pick];text=iaPromptFor(on);document.querySelectorAll(`.ph[data-photo="${p.id}"]`).forEach(e=>{e.querySelectorAll('.tech button').forEach(b=>{b.classList.toggle('on',b.dataset.t===pick);b.setAttribute('aria-pressed',String(b.dataset.t===pick))});e._pfRefresh&&e._pfRefresh()});if(!text)return}
 const BR=(localStorage.getItem('jc-bridge-url')||(window.__JC_LAN?location.origin+'/bridge':'http://127.0.0.1:47821')).replace(/\/$/,''),LOOP=/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BR);
 const fT=(u,o={},ms=8000)=>{const c=new AbortController(),tm=setTimeout(()=>c.abort(),ms);return fetch(u,LOOP?{...o,signal:c.signal,targetAddressSpace:'loopback'}:{...o,signal:c.signal}).finally(()=>clearTimeout(tm))};
 const asURL=b=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(b)});
 IA_BUSY.add(p.id);const paint0=()=>document.querySelectorAll(`.ph[data-photo="${p.id}"] .ia-wrap`).forEach(w=>{const on=IA_BUSY.has(p.id);w.classList.toggle('busy',on);const b=w.querySelector('.ia-b');if(b)b.title=on?'IA trabalhando… (pode levar alguns minutos)':'Enviar esta imagem para a IA (ChatGPT)'});const paint=()=>{paint0();paintRes(p.id)};paint();
 try{const src=store.fullURL?await store.fullURL(p):store.photoURL(p);let blob=await (await fetch(src)).blob();
  if(blob.size>12e6){const bm=await createImageBitmap(blob),s=Math.min(1,2560/Math.max(bm.width,bm.height)),cv=document.createElement('canvas');cv.width=Math.round(bm.width*s);cv.height=Math.round(bm.height*s);const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.drawImage(bm,0,0,cv.width,cv.height);blob=await new Promise(r=>cv.toBlob(r,'image/jpeg',.92))}
  let r;try{r=await fT(BR+'/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({card:'ia-'+p.id+'-'+Date.now().toString(36),cardName:dispName(p),provider:'gpt',text,images:[await asURL(blob)],ref:null})},60000)}catch(e){throw new Error('O programa do PC (JC Chat Bridge) não respondeu. Ligue o PC ou rode o INSTALAR.bat.')}
  const j=await r.json();if(!j.ok)throw new Error(j.error||'Falha ao enviar para a IA');
  const t0=Date.now();let s;for(;;){await new Promise(r=>setTimeout(r,1000));try{s=await (await fT(BR+'/job?id='+j.job,{cache:'no-store'},5000)).json()}catch(e){if(Date.now()-t0>900000)throw new Error('A IA demorou demais.');continue}
   if(s.status==='pronto'||s.status==='erro')break;if(Date.now()-t0>900000)throw new Error('A IA demorou demais.')}
  if(s.status==='erro')throw new Error(s.error||'A IA não conseguiu responder');
  const imgs=(s.reply&&s.reply.imgs)||[];if(!imgs.length){toast('A IA respondeu sem imagem');return}
  const fid=(store.homeOf&&store.homeOf(p.id))||p.folderId,base=baseName(p.title||p.name||'Foto');let n=0;
  for(const u of imgs.slice(0,4)){const b=await (await fT(/^(https?:|data:|blob:)/.test(u)?u:BR+u,{},60000)).blob();const ext=(b.type.split('/')[1]||'png').replace('jpeg','jpg').replace(/[^a-z0-9]/g,'')||'png';n++;await store.addPhoto(fid,b,`${base}_IA${n>1?n:''}.${ext}`,b.size,{parentId:p.id,resKind:'ia'})}
  /* v18r: o nome mostrado da original passa a ser o nome do arquivo que o ChatGPT deu à imagem gerada (só o nome exibido; nada é apagado) */
  /* v18t: o ChatGPT entrega a imagem como blob (sem cabeçalho); o bridge 1.1.7 lê o nome sugerido no botão de baixar. Só vale nome com sentido (não "image", "download", código); sem extensão. Sem nome útil: mantém o nome atual. */
  const nmG=((s.reply&&s.reply.nomes)||[]).map(x=>String(x||'').replace(/[\\/:*?"<>|]/g,'_').replace(/\.(png|jpe?g|webp|gif)$/i,'').replace(/\s+/g,' ').trim()).find(x=>x.length>=2&&!/^(image|imagem|download|file|arquivo|blob|untitled|sem t[ií]tulo|unnamed)[\s_()-]*\d*[\s_()-]*$/i.test(x)&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x))||'';let renom='';
  if(nmG&&nmG!==(store.photo(p.id)?.title||'')){try{await store.setTitle('photo',p.id,nmG);renom=nmG}catch(e){console.warn('renomear:',e)}}
  toast(`IA: ${n} imagem${n===1?'':'ns'} nova${n===1?'':'s'} na linha da original${renom?` — nome agora “${renom}”`:' (o ChatGPT não informou o nome do arquivo; nome mantido)'}`,renom?6000:7000)}
 catch(err){console.warn('IA:',err);toast('IA: '+(err&&err.message||'não deu certo'))}
 finally{IA_BUSY.delete(p.id);paint()}}
/* v18q: botão VET — envia a imagem ao Vectorizer.AI pelo JC Chat Bridge (navegador escondido), em QUALQUER modo, baixa o SVG empilhado (Uso geral) e tira todos os contornos. A original nunca é trocada nem apagada. */
const VET_BUSY=new Set();const REC_BUSY=new Set();
function svgSemContorno(txt){
 const SHAPE=/^(?:path|rect|circle|ellipse|polygon|polyline|line|g|svg|text|tspan|textPath)$/i;
 const so=e=>/\bfill\s*=\s*["']none["']/i.test(e)&&/\bstroke\s*=\s*["'](?!none)/i.test(e)&&!/\bfill\s*=\s*["'](?!none)/i.test(e);
 const limparStyle=st=>{const parts=String(st).split(';').map(x=>x.trim()).filter(Boolean),out=[];for(const p of parts){const k=p.split(':')[0].trim().toLowerCase();if(k==='stroke'||k.startsWith('stroke-'))continue;out.push(p)}out.push('stroke:none');return out.join(';')};
 const limparTag=tag=>{const self=/\/>$/.test(tag);const m=tag.match(/^<([a-zA-Z][\w:-]*)\b([^>]*)>$/);if(!m)return tag;const name=m[1];let at=(m[2]||'').replace(/\/\s*$/,''),style=null;
  at=at.replace(/\sstyle\s*=\s*(?:"([^"]*)"|'([^']*)')/i,(_,a,b)=>{style=limparStyle(a||b||'');return''});
  at=at.replace(/\sstroke(?:-[a-z-]+)?\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi,'');
  if(SHAPE.test(name)){at+=' stroke="none"';at+=' style="'+(style||'stroke:none')+'"'}else if(style)at+=' style="'+style+'"';
  return '<'+name+at+(self?'/>':'>')};
 let s=String(txt||'');
 s=s.replace(/<g\b([^>]*)>((?:(?!<g\b)[\s\S])*?)<\/g>/gi,(m,at,dentro)=>{if(!/\bfill\s*=\s*["']none["']/i.test(at)||/<g\b/i.test(dentro))return m;const els=dentro.match(/<[a-z][^>]*>/gi)||[];if(!els.length)return m;for(const e of els)if(!/^<(path|line|polyline|polygon|rect|circle|ellipse)\b/i.test(e)||!/\bstroke\s*=/i.test(e)||/\bfill\s*=\s*["'](?!none)/i.test(e))return m;return''});
 s=s.replace(/<(path|line|polyline|polygon|rect|circle|ellipse)\b[^>]*\/>/gi,e=>so(e)?'':e);
 s=s.replace(/<(path|line|polyline|polygon|rect|circle|ellipse)\b[^>]*>\s*<\/\1>/gi,e=>so(e)?'':e);
 s=s.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi,b=>b.replace(/stroke(?:-[a-z-]+)?\s*:[^;}{]+;?/gi,m=>/^\s*stroke\s*:/i.test(m)?'stroke:none;':''));
 s=s.replace(/<([a-zA-Z][\w:-]*)\b[^>]*\/?>/g,tg=>/^<(?:\?|!|style\b)/i.test(tg)?tg:limparTag(tg));
 return s}
window.__svgSemContorno=svgSemContorno;
/* v18u: tira o FUNDO do SVG vetorizado. Primeiro tenta as cores-chave da IA (#00FF00, #FF00FF, #00FFFF, tolerância ~60 no RGB).
   Se não houver chave, usa a forma de baixo que cobre (quase) o quadro inteiro — qualquer cor (azul-escuro, vinho, etc.).
   Apaga essa forma e todas as formas dessa cor. Os "furos" (miolo de letras) viram FURO de verdade (evenodd) na forma de baixo.
   Formas com transform (ellipse/rect) são consideradas; só aborta se um <g> inteiro estiver transformado. */
function svgSemFundo(txt,opt){
 opt=opt||{};const TOL=opt.tol||60,KEYS=[[0,255,0],[255,0,255],[0,255,255]];
 const src=String(txt||''),res={svg:src,fundo:null,removidas:0,furos:0,parciais:0,motivo:''};
 const NAMED={black:[0,0,0],white:[255,255,255],lime:[0,255,0],magenta:[255,0,255],fuchsia:[255,0,255],cyan:[0,255,255],aqua:[0,255,255]};
 const parseCor=s=>{s=String(s||'').trim().toLowerCase();let m;
  if(m=/^#([0-9a-f]{6})([0-9a-f]{2})?$/.exec(s))return[parseInt(m[1].slice(0,2),16),parseInt(m[1].slice(2,4),16),parseInt(m[1].slice(4,6),16)];
  if(m=/^#([0-9a-f])([0-9a-f])([0-9a-f])$/.exec(s))return[parseInt(m[1]+m[1],16),parseInt(m[2]+m[2],16),parseInt(m[3]+m[3],16)];
  if(m=/^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)/.exec(s))return[m[1],m[2],m[3]].map(v=>/%$/.test(v)?Math.round(parseFloat(v)*2.55):Math.round(parseFloat(v)));
  return NAMED[s]||null};
 const dist=(a,b)=>Math.sqrt((a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2);
 if(/<g\b[^>]*\stransform\s*=/i.test(src)){res.motivo='transform';return res}
 const re=/<(path|rect|ellipse|circle|polygon)\b[^>]*?(?:\/>|>\s*<\/\1>)/gi;const els=[];let m;
 while((m=re.exec(src))){const tag=m[0],at=m[0];const attr=n=>{const r=new RegExp('(?:^|[\\s"\'])'+n+'\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\')','i').exec(at);return r?(r[1]!==undefined?r[1]:r[2]):null};
  let fill=attr('fill');const st=attr('style');if(st){const f=/(?:^|;)\s*fill\s*:\s*([^;]+)/i.exec(st);if(f)fill=f[1].trim()}
  els.push({i:els.length,kind:m[1].toLowerCase(),start:m.index,end:m.index+tag.length,tag,d:attr('d'),x:attr('x'),y:attr('y'),w:attr('width'),h:attr('height'),cx:attr('cx'),cy:attr('cy'),rx:attr('rx'),ry:attr('ry'),r:attr('r'),pts:attr('points'),tr:attr('transform'),fill,cor:parseCor(fill),del:false,add:[],poly:null,bb:null})}
 if(!els.length){res.motivo='sem formas';return res}
 const num=s=>{const r=String(s||'').match(/-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/gi);return r?r.map(Number):[]};
 // d -> lista de subcaminhos (polilinhas) + se é "só retas"
 function achatar(d){const toks=String(d||'').match(/[a-zA-Z]|-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g)||[];const subs=[];let cur=null,x=0,y=0,sx=0,sy=0,cmd='',i=0,retas=true;
  const P=(a,b)=>{cur.push([a,b])};const n=()=>parseFloat(toks[i++]);
  const novo=()=>{cur=[];subs.push(cur)};
  while(i<toks.length){let t=toks[i];if(/[a-zA-Z]/.test(t)){cmd=t;i++;if(cmd==='Z'||cmd==='z'){if(cur){x=sx;y=sy}continue}}else if(!cmd){break}
   const rel=cmd===cmd.toLowerCase(),C=cmd.toUpperCase();
   if(C==='M'){let a=n(),b=n();if(rel){a+=x;b+=y}x=a;y=b;sx=a;sy=b;novo();P(x,y);cmd=rel?'l':'L'}
   else if(C==='L'){let a=n(),b=n();if(rel){a+=x;b+=y}x=a;y=b;if(!cur)novo();P(x,y)}
   else if(C==='H'){let a=n();if(rel)a+=x;x=a;if(!cur)novo();P(x,y)}
   else if(C==='V'){let b=n();if(rel)b+=y;y=b;if(!cur)novo();P(x,y)}
   else if(C==='C'){retas=false;let a=[n(),n(),n(),n(),n(),n()];if(rel)a=a.map((v,k)=>v+(k%2?y:x));const[x1,y1,x2,y2,x3,y3]=a;for(let k=1;k<=8;k++){const s=k/8,u=1-s;P(u*u*u*x+3*u*u*s*x1+3*u*s*s*x2+s*s*s*x3,u*u*u*y+3*u*u*s*y1+3*u*s*s*y2+s*s*s*y3)}x=x3;y=y3}
   else if(C==='S'){retas=false;let a=[n(),n(),n(),n()];if(rel)a=a.map((v,k)=>v+(k%2?y:x));P(a[0],a[1]);P(a[2],a[3]);x=a[2];y=a[3]}
   else if(C==='Q'){retas=false;let a=[n(),n(),n(),n()];if(rel)a=a.map((v,k)=>v+(k%2?y:x));const[x1,y1,x2,y2]=a;for(let k=1;k<=6;k++){const s=k/6,u=1-s;P(u*u*x+2*u*s*x1+s*s*x2,u*u*y+2*u*s*y1+s*s*y2)}x=x2;y=y2}
   else if(C==='T'){retas=false;let a=n(),b=n();if(rel){a+=x;b+=y}x=a;y=b;P(x,y)}
   else if(C==='A'){retas=false;n();n();n();n();n();let a=n(),b=n();if(rel){a+=x;b+=y}x=a;y=b;P(x,y)}
   else{i++}}
  return{subs:subs.filter(s=>s.length>1),retas}}
 function geo(e){if(e.poly)return e.poly;let r;
  if(e.kind==='path'){r=achatar(e.d);if(e.tr&&r.subs.length){r.subs=r.subs.map(s=>aplicaTr(e.tr,s));e.d=r.subs.map(s=>'M '+s.map(p=>p[0].toFixed(2)+' '+p[1].toFixed(2)).join(' L ')+' Z').join(' ')}}
  else if(e.kind==='rect'){const x=parseFloat(e.x)||0,y=parseFloat(e.y)||0,w=parseFloat(e.w)||0,h=parseFloat(e.h)||0;let pts=[[x,y],[x+w,y],[x+w,y+h],[x,y+h]];if(e.tr)pts=aplicaTr(e.tr,pts);r={subs:[pts],retas:!e.tr};e.d='M '+pts.map(p=>p[0].toFixed(2)+' '+p[1].toFixed(2)).join(' L ')+' Z'}
  else{let pts=[],retas=false;
   if(e.kind==='polygon'){const n=num(e.pts);for(let k=0;k+1<n.length;k+=2)pts.push([n[k],n[k+1]]);retas=true}
   else{const cx=parseFloat(e.cx)||0,cy=parseFloat(e.cy)||0,rx=parseFloat(e.rx!==null?e.rx:e.r)||0,ry=parseFloat(e.ry!==null?e.ry:e.r)||0;for(let k=0;k<24;k++){const a=k/24*2*Math.PI;pts.push([cx+rx*Math.cos(a),cy+ry*Math.sin(a)])}}
   if(e.tr)pts=aplicaTr(e.tr,pts);
   r={subs:pts.length>2?[pts]:[],retas};e.d=pts.length>2?'M '+pts.map(p=>p[0].toFixed(2)+' '+p[1].toFixed(2)).join(' L ')+' Z':null}
  let a=1e18,b=1e18,c=-1e18,d=-1e18;for(const s of r.subs)for(const p of s){if(p[0]<a)a=p[0];if(p[1]<b)b=p[1];if(p[0]>c)c=p[0];if(p[1]>d)d=p[1]}
  e.poly=r;e.bb=r.subs.length?[a,b,c,d]:null;return r}
 function aplicaTr(tr,pts){const L=[];String(tr).replace(/(matrix|translate|scale|rotate)\s*\(([^)]*)\)/gi,(m0,n,a)=>{L.push([n.toLowerCase(),num(a)]);return m0});
  let M=[1,0,0,1,0,0];const mul=(A,B)=>[A[0]*B[0]+A[2]*B[1],A[1]*B[0]+A[3]*B[1],A[0]*B[2]+A[2]*B[3],A[1]*B[2]+A[3]*B[3],A[0]*B[4]+A[2]*B[5]+A[4],A[1]*B[4]+A[3]*B[5]+A[5]]; // M=M*T (ordem do SVG: da esquerda p/ direita)
  for(const[n,a]of L){let T=[1,0,0,1,0,0];if(n==='matrix'&&a.length>=6)T=a.slice(0,6);else if(n==='translate')T=[1,0,0,1,a[0]||0,a[1]||0];else if(n==='scale')T=[a[0],0,0,a.length>1?a[1]:a[0],0,0];else if(n==='rotate'){const r=(a[0]||0)*Math.PI/180,c=Math.cos(r),s=Math.sin(r);T=[c,s,-s,c,0,0];if(a.length>=3)T=mul(mul([1,0,0,1,a[1],a[2]],T),[1,0,0,1,-a[1],-a[2]])}M=mul(M,T)}
  return pts.map(p=>[M[0]*p[0]+M[2]*p[1]+M[4],M[1]*p[0]+M[3]*p[1]+M[5]])}
 const dentro=(subs,px,py)=>{let ins=false;for(const s of subs){for(let i=0,j=s.length-1;i<s.length;j=i++){const xi=s[i][0],yi=s[i][1],xj=s[j][0],yj=s[j][1];if((yi>py)!==(yj>py)&&px<(xj-xi)*(py-yi)/(yj-yi)+xi)ins=!ins}}return ins};
 // quadro
 let vb=null;const sv=/<svg\b[^>]*>/i.exec(src);if(sv){const v=/viewBox\s*=\s*["']\s*([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)[\s,]+([-\d.eE+]+)/i.exec(sv[0]);if(v)vb=[+v[1],+v[2],+v[3],+v[4]];else{const w=/\swidth\s*=\s*["']([\d.]+)/i.exec(sv[0]),h=/\sheight\s*=\s*["']([\d.]+)/i.exec(sv[0]);if(w&&h)vb=[0,0,+w[1],+h[1]]}}
 for(const e of els)geo(e);
 if(!vb){let a=1e18,b=1e18,c=-1e18,d=-1e18;for(const e of els)if(e.bb){a=Math.min(a,e.bb[0]);b=Math.min(b,e.bb[1]);c=Math.max(c,e.bb[2]);d=Math.max(d,e.bb[3])}vb=[a,b,c-a,d-b]}
 const cobre=(e,f)=>e.bb&&(e.bb[2]-e.bb[0])>=f*vb[2]&&(e.bb[3]-e.bb[1])>=f*vb[3];
 const solidas=els.filter(e=>e.cor&&e.bb);
 let bg=null,key=null,modo='';
 // (a) cor-chave da IA (verde/magenta/ciano)
 const base=solidas.find(e=>cobre(e,.97));
 if(base){for(const k of KEYS)if(dist(base.cor,k)<=TOL){bg=base.cor;key=k;modo='chave';break}}
 if(!bg)for(const k of KEYS){const g=solidas.find(e=>dist(e.cor,k)<=TOL&&cobre(e,.9));if(g){bg=g.cor;key=k;modo='chave';break}}
 // (b) sem chave: a forma de baixo que cobre (quase) o quadro inteiro, qualquer cor
 if(!bg){const cob=solidas.find(e=>cobre(e,.97))||solidas.find(e=>cobre(e,.9));if(cob){bg=cob.cor;modo='cobertura'}}
 const alvo=new Set();
 if(bg){for(const e of solidas)if(dist(e.cor,bg)<=TOL||(key&&dist(e.cor,key)<=TOL))alvo.add(e)}
 if(!bg||!alvo.size){res.motivo='sem fundo claro';return res}
 const manter=els.filter(e=>!alvo.has(e));if(!manter.length){res.motivo='tudo era fundo';return res}
 // furos: só no empilhado. No recortado (cutouts) o fundo já vem com os furos no próprio caminho; basta apagar as formas da cor do fundo.
 if(bg && opt.modo!=='cutouts' && opt.modo!=='recortado'){
  for(const H of els){if(!alvo.has(H)||!H.d||!H.bb||cobre(H,.85))continue; /* camada de fundo inteira: só apaga, não fura a arte */
   const pts=[];for(const s of H.poly.subs){const step=Math.max(1,Math.floor(s.length/6));for(let i=0;i<s.length;i+=step)pts.push(s[i])}
   // ponto interior de H: média dos vértices (se estiver dentro de H), senão os próprios vértices
   const cx=pts.reduce((a,p)=>a+p[0],0)/pts.length,cy=pts.reduce((a,p)=>a+p[1],0)/pts.length;const teste=dentro(H.poly.subs,cx,cy)?pts.concat([[cx,cy]]):pts;
   let alguem=false,parcial=false;
   for(let k=H.i-1;k>=0;k--){const S=els[k];if(alvo.has(S)||S.kind!=='path'||!S.bb)continue;
    if(S.bb[0]>H.bb[0]+1e-6||S.bb[1]>H.bb[1]+1e-6||S.bb[2]<H.bb[2]-1e-6||S.bb[3]<H.bb[3]-1e-6){ // bbox não contém: pode ser sobreposição parcial
     if(S.bb[0]<H.bb[2]&&S.bb[2]>H.bb[0]&&S.bb[1]<H.bb[3]&&S.bb[3]>H.bb[1]&&teste.some(p=>dentro(S.poly.subs,p[0],p[1])))parcial=true;continue}
    const n=teste.filter(p=>dentro(S.poly.subs,p[0],p[1])).length;
    if(n===teste.length){S.add.push(H.d);alguem=true}else if(n>0)parcial=true}
   if(alguem)res.furos++;else if(parcial){res.parciais++;if(opt.dbg)(res.dbg=res.dbg||[]).push({H:H.i,kind:H.kind,bb:H.bb.map(v=>Math.round(v)),n:teste.length,cand:els.slice(0,H.i).filter(S=>!alvo.has(S)&&S.bb&&S.bb[0]<H.bb[2]&&S.bb[2]>H.bb[0]&&S.bb[1]<H.bb[3]&&S.bb[3]>H.bb[1]).slice(-3).map(S=>({i:S.i,k:S.kind,bb:S.bb.map(v=>Math.round(v)),ins:teste.filter(p=>dentro(S.poly.subs,p[0],p[1])).length}))})}}}
 // reescreve
 let out='',pos=0;
 for(const e of els){out+=src.slice(pos,e.start);pos=e.end;if(alvo.has(e)){res.removidas++;continue}
  if(e.add.length){let t=e.tag;t=t.replace(/\sd\s*=\s*("([^"]*)"|'([^']*)')/i,(mm,q,a,b)=>' d="'+(a!==undefined?a:b).replace(/\s+$/,'')+' '+e.add.join(' ')+'"');if(!/\sfill-rule\s*=/i.test(t))t=t.replace(/^<path\b/i,'<path fill-rule="evenodd" clip-rule="evenodd"');out+=t}else out+=e.tag}
 out+=src.slice(pos);
 res.svg=out;res.fundo='#'+bg.map(v=>Math.max(0,Math.min(255,v)).toString(16).padStart(2,'0')).join('');res.motivo=modo;return res}
window.__svgSemFundo=svgSemFundo;

function vetErr(err){const c=err&&err.code;if(c==='login')return'Entre no Vectorizer pelo LOGIN.bat (no PC).';return(err&&err.message)||'não deu certo'}

function bridgeBase(){return(localStorage.getItem('jc-bridge-url')||(window.__JC_LAN?location.origin+'/bridge':'http://127.0.0.1:47821')).replace(/\/$/,'')}
const asDataURL=b=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=rej;r.readAsDataURL(b)});
function bridgeFetch(BR){const LOOP=/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BR);return(u,o={},ms=8000)=>{const c=new AbortController(),tm=setTimeout(()=>c.abort(),ms);return fetch(u,LOOP?{...o,signal:c.signal,targetAddressSpace:'loopback'}:{...o,signal:c.signal}).finally(()=>clearTimeout(tm))}}
async function vecJob(BR,card,body,limit){
 const fT=bridgeFetch(BR),deadline=limit?Date.now()+limit:(Date.now()+900000);
 let r;try{r=await fT(BR+'/vec',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({card,cardName:body.cardName||'',...body})},60000)}catch(e){throw new Error('O programa do PC (JC Chat Bridge) não respondeu. Ligue o PC ou rode o INSTALAR.bat.')}
 const j=await r.json();if(!j.ok)throw Object.assign(new Error(j.error||'Falha no Vectorizer'),{code:j.code});let s;
 for(;;){await new Promise(r=>setTimeout(r,1000));if(Date.now()>deadline)throw new Error('O programa do PC demorou demais.');try{s=await (await fT(BR+'/job?id='+j.job,{cache:'no-store'},5000)).json()}catch(e){if(Date.now()>deadline)throw new Error('O programa do PC demorou demais.');continue}
  if(s.status==='pronto'||s.status==='erro')break}
 if(s.status==='erro')throw Object.assign(new Error(s.error||'O PC não conseguiu concluir'),{code:s.code});return s}

/* v18v: passo depois do vetor (fundo, Enviados, Corel, Pré rip) — usado pelo VET e pelo Recompilar. Não chama Vectorizer nem ChatGPT. */
async function enviarAoCorel(p,svgText,{via,origBlob,acao='enviados'}={}){
 const BR=bridgeBase(),card='vet-'+p.id+'-'+Date.now().toString(36);
 const job=(body,limit)=>vecJob(BR,card,{cardName:dispName(p),...body},limit);
 specFlush.forEach(f=>f());const fresh=store.photo(p.id)||p,qtd=specRows(fresh).reduce((a,r)=>a+(parseInt(r.q,10)||0),0)||1;
 const sp=specOf(fresh),frente=!!sp.frente,costa=!!sp.costa,modoVet=vetModo();
 const iaList=[];for(const q of (((resOf(fresh).ia)||{}).list||[])){const nm=q.title||q.name||'';try{const u=store.fullURL?await store.fullURL(q):store.photoURL(q);const b=await (await fetch(u)).blob();iaList.push({nome:q.name||nm,data:await asDataURL(b)})}catch(e){console.warn('IA anexo:',e)}}
 const extO=((origBlob&&origBlob.type||'').split('/')[1]||'png').replace('jpeg','jpg').replace(/[^a-z0-9]/g,'')||'png';
 const base=baseName(fresh.title||fresh.name||p.title||p.name||'Foto');
 const nomePng=String(dispName(fresh)||base).replace(/\.(png|jpe?g|webp|gif|svg)$/i,'');
 const payload={acao,nome:base,nomePng,svg:svgText,empilhamento:modoVet,frente,costa,qtd,original:{nome:/\.[a-z0-9]{2,5}$/i.test(p.name||'')?p.name:base+'.'+extO,data:origBlob?await asDataURL(origBlob):undefined},ia:iaList};
 let res;try{res=await job(payload,300000)}catch(e){
  if(acao==='recompilar'&&/acao invalida/i.test(e.message||'')){payload.acao='enviados';res=await job(payload,300000)}
  else throw e}
 const en=res.vec&&res.vec.enviados;if(!en)throw new Error('O PC não confirmou.');
 const dia=(en.pasta||'').split(/[\\/]/).slice(-2).join(' / ');
 const prefix=acao==='recompilar'?'Recompilado':'Vetor pronto'+(via?` (vetorizou ${via})`:'');
 toast(en.corel&&en.corel.ok?`${prefix}: em Enviados WhatsApp (${dia}) e aberto no CorelDRAW (quantidade ${qtd})`:`${acao==='recompilar'?'SVG reenviado':'Vetor salvo na linha da original'+(via?` (vetorizou ${via})`:'')} e em Enviados WhatsApp (${dia}), mas não abriu no CorelDRAW: ${(en.corel&&en.corel.erro)||'sem resposta'}`,9000);
 return en;
}
function paintRec(id){const p=store.photo(id);
 document.querySelectorAll(`.ph[data-photo="${id}"] .rec-wrap`).forEach(w=>{
  const on=REC_BUSY.has(id),has=!!(p&&resOf(p).svg),busyV=VET_BUSY.has(id);
  w.classList.toggle('busy',on);
  const b=w.querySelector('.rec-b');if(!b)return;
  b.disabled=!has||on||busyV;
  b.title=on?'Recompilando…':(!has?'Use VET primeiro':'Reenviar o SVG atual ao Corel, com a quantidade e Frente/Costa de agora (sem gastar créditos de IA)');
 });
}
async function runRecompilar(p){if(aiBlocked())return;if(editing||!p||REC_BUSY.has(p.id)||VET_BUSY.has(p.id))return;
 const svgQ=resOf(p).svg&&resOf(p).svg.q;if(!svgQ){toast('Use VET primeiro');return}
 REC_BUSY.add(p.id);paintRec(p.id);
 try{
  const u=store.fullURL?await store.fullURL(svgQ):store.photoURL(svgQ);
  let raw='';try{raw=await (await fetch(u)).text()}catch(e){throw new Error('Não consegui ler o SVG salvo.')}
  if(!/<svg[\s>]/i.test(raw))throw new Error('O arquivo salvo não é um SVG.');
  const modoVet=vetModo();
  const limpo=svgSemFundo(svgSemContorno(raw),{modo:modoVet});
  const src=store.fullURL?await store.fullURL(p):store.photoURL(p);
  const origBlob=await (await fetch(src)).blob();
  await enviarAoCorel(p,limpo.svg,{via:'SVG já salvo',origBlob,acao:'recompilar'});
 }catch(err){console.warn('Recompilar:',err);toast(/acao invalida/i.test(err.message||'')?'Para recompilar, atualize o JC Chat Bridge no PC (1.1.9).':'Recompilar: '+vetErr(err))}
 finally{REC_BUSY.delete(p.id);paintRec(p.id)}}

async function runVET(p,btn){if(aiBlocked())return;if(editing||!p||VET_BUSY.has(p.id)||REC_BUSY.has(p.id))return;
 const BR=bridgeBase(),fT=bridgeFetch(BR);
 VET_BUSY.add(p.id);const paint0=()=>document.querySelectorAll(`.ph[data-photo="${p.id}"] .vet-wrap`).forEach(w=>{const on=VET_BUSY.has(p.id);w.classList.toggle('busy',on);const b=w.querySelector('.vet-b');if(b)b.title=on?'Vetorizando… (pode levar alguns minutos)':'Enviar esta imagem para o Vectorizer.AI'});const paint=()=>{paint0();paintRes(p.id);paintRec(p.id)};paint();
 try{const src=store.fullURL?await store.fullURL(p):store.photoURL(p);const origBlob=await (await fetch(src)).blob();let blob=origBlob;/* v18r: a imagem como está no site, sem reduzir, vai para o PC */
  const iaSel=resOf(p).ia,iaQ=iaSel&&iaSel.q;/* v18r: se já há resultado da IA, é ELE que vai ao Vectorizer; senão, a original */
  if(iaQ){const u2=store.fullURL?await store.fullURL(iaQ):store.photoURL(iaQ);blob=await (await fetch(u2)).blob()}
  const via=iaQ?'resultado da IA':'imagem original, ainda sem resultado da IA';
  if(blob.size>12e6){const bm=await createImageBitmap(blob),s=Math.min(1,2560/Math.max(bm.width,bm.height)),cv=document.createElement('canvas');cv.width=Math.round(bm.width*s);cv.height=Math.round(bm.height*s);const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.drawImage(bm,0,0,cv.width,cv.height);blob=await new Promise(r=>cv.toBlob(r,'image/jpeg',.92))}
  const card='vet-'+p.id+'-'+Date.now().toString(36);
  const job=(body,limit)=>vecJob(BR,card,{cardName:dispName(p),...body},limit);
  await job({acao:'vetorizar',nome:dispName(p),imagem:await asDataURL(blob)});
  const modoVet=vetModo();/* v18u: Empilhado (stacked) ou Recortado (cutouts), escolhido no topo do bloco do dia */
  const done=await job({acao:'download',empilhamento:modoVet});
  const url=done.vec&&done.vec.svg&&done.vec.svg.url;if(!url)throw new Error('O Vectorizer não entregou o SVG.');
  const raw=await (await fT(/^(https?:|data:|blob:)/.test(url)?url:BR+url,{},60000)).text();
  if(!/<svg[\s>]/i.test(raw))throw new Error('O arquivo do Vectorizer não é um SVG.');
  const limpo=svgSemFundo(svgSemContorno(raw),{modo:modoVet});/* v18u: tira o fundo (cor-chave ou a forma que cobre o quadro), nos dois modos */
  const out=new Blob([limpo.svg],{type:'image/svg+xml'});
  const fid=(store.homeOf&&store.homeOf(p.id))||p.folderId,base=baseName(p.title||p.name||'Foto');
  await store.addPhoto(fid,out,`${base}_vetor.svg`,out.size,{parentId:p.id,resKind:'svg',...(iaQ?{srcId:iaQ.id}:{})});
  try{await enviarAoCorel(p,await out.text(),{via,origBlob,acao:'enviados'})}
  catch(e2){console.warn('VET enviados:',e2);toast(/acao invalida/i.test(e2.message||'')?`Vetor salvo na linha da original (vetorizou ${via}). Para enviar ao WhatsApp e ao CorelDRAW, atualize o JC Chat Bridge no PC (1.1.8).`:`Vetor salvo na linha da original (vetorizou ${via}), mas não foi enviado ao PC: ${vetErr(e2)}`,9000)}}
 catch(err){console.warn('VET:',err);toast('Vetor: '+vetErr(err))}
 finally{VET_BUSY.delete(p.id);paint()}}
async function openAI(p){if(aiBlocked())return;if(editing)return;try{const m=await import('./aichat.js?v=18ad');const f=store.folder(store.homeOf?store.homeOf(p.id):p.folderId);m.openAIChat({store,photo:p,name:dispName(p),folderName:f?f.name:'',clientId:CLIENT_ID})}catch(e){console.warn('chat IA:',e);toast('Não consegui abrir o chat da IA')}}
async function openQuickAI(){if(aiBlocked())return;try{const m=await import('./aichat.js?v=18ad');m.openAIChat({store,photo:null,name:'Chat rápido de IA',folderName:'',clientId:CLIENT_ID,ephemeral:true})}catch(e){console.warn('chat IA rápido:',e);toast('Não consegui abrir o chat da IA')}}
function lightbox(id){const p=typeof id==='object'?id:store.photo(id);if(!p)return;if(isSubItem(p))return subLightbox(p);const lb=$(`<div class="lb"><button class="x" title="Fechar">×</button><img src="${store.photoURL(p)}">${p.note?`<div class="cap">${esc(p.note)}</div>`:''}</div>`);
 const close=()=>{lb.remove();document.removeEventListener('keydown',k)};const k=e=>{if(e.key==='Escape')close()};lb.onclick=e=>{if(e.target!==lb.querySelector('img'))close()};document.addEventListener('keydown',k);document.body.append(lb);store.fullURL(p).then(u=>{if(u)lb.querySelector('img').src=u}).catch(()=>{})}

// ---------- v12: names, context menu (Copiar / Colar / Renomear / Excluir), inline rename, copy & paste ----------
/* v18r: resultados (IA e SVG) ficam DENTRO da linha da original, não em linhas separadas. Os arquivos continuam guardados, cada um no seu documento, ligados por parentId (+resKind 'ia'|'svg'); arquivos antigos (_IA / _vetor) são ligados pelo nome. */
function resIndex(list){const byId=new Map(list.map(x=>[x.id,x])),isSvg=q=>q.kind==='svg'||/\.svg$/i.test(q.name||''),nmap=new Map();
 for(const x of list)for(const n of [x.name,x.title]){const b=baseName(n||'').toLowerCase();if(b&&!nmap.has(b))nmap.set(b,x)}
 const pm=new Map();
 for(const q of list){let par=q.parentId&&q.parentId!==q.id?byId.get(q.parentId):null;
  if(!par&&!q.parentId){const b=baseName(q.name||'');let m;
   if(isSvg(q)){m=/^(.+)_vetor$/i.exec(b);if(m)par=nmap.get(m[1].toLowerCase())}
   else{m=/^(.+)_IA\d*$/i.exec(b);if(m)par=nmap.get(m[1].toLowerCase())}
   if(par===q)par=null}
  if(par)pm.set(q.id,par)}
 const root=q=>{let a=pm.get(q.id),n=0;while(a&&pm.has(a.id)&&n++<4)a=pm.get(a.id);return a};
 const idx=new Map(),hid=new Set();
 for(const q of list){const r=pm.has(q.id)?root(q):null;if(!r||r.id===q.id)continue;let o=idx.get(r.id);if(!o){o={ia:[],svg:[],sub:{}};idx.set(r.id,o)}const sk=/^sub-(manga|frente|costas|imagem)$/.exec(q.resKind||'');if(sk)(o.sub[sk[1]]=o.sub[sk[1]]||[]).push(q);else(isSvg(q)?o.svg:o.ia).push(q);hid.add(q.id)}
 for(const o of idx.values()){o.ia.sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));o.svg.sort((a,b)=>(a.createdAt||0)-(b.createdAt||0));for(const k in o.sub)o.sub[k].sort((a,b)=>(a.createdAt||0)-(b.createdAt||0))}
 return{idx,hid}}
const RES_SEL=new Map();
function resOf(p){const fid=(store.homeOf&&store.homeOf(p.id))||p.folderId;const o=resIndex(store.photos(fid)).idx.get(p.id)||{ia:[],svg:[],sub:{}};
 const pick=(arr,k)=>{if(!arr.length)return null;let i=RES_SEL.get(p.id+'|'+k);if(i==null||i>=arr.length||i<0)i=arr.length-1;return{list:arr,i,q:arr[i]}};const sub={};for(const k of SUB_KINDS)sub[k]=pick((o.sub||{})[k]||[],'sub-'+k);return{ia:pick(o.ia,'ia'),svg:pick(o.svg,'svg'),sub}}
const DL_IC='<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 4v11"/><path d="M7 11l5 5 5-5"/><path d="M5 20h14"/></svg>';
async function dlResult(q){try{const u=store.fullURL?await store.fullURL(q):store.photoURL(q);const b=await (await fetch(u)).blob(),a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=q.name||'arquivo';document.body.append(a);a.click();setTimeout(()=>{URL.revokeObjectURL(a.href);a.remove()},4000)}catch(e){console.warn('baixar:',e);toast('Não foi possível baixar')}}
function paintRes(id){const p=store.photo(id);document.querySelectorAll(`.ph[data-photo="${id}"] .res`).forEach(box=>{if(!p){box.replaceChildren();return}
 const r=resOf(p),defs=[['ia','IA - IMG',r.ia,IA_BUSY.has(id)],['svg','IA - SVG',r.svg,VET_BUSY.has(id)],...SUB_KINDS.map(k=>['sub-'+k,SUB_LBL[k],r.sub[k],SUB_BUSY.has(id+'|'+k)])];box.replaceChildren();
 for(const[k,lbl,x,busy]of defs){if(!x&&!busy)continue;const s=document.createElement('div');s.className='res-s '+k+(x?'':' wait');s.dataset.k=k;
  const sp=busy?'<i class="res-spin" aria-hidden="true"></i>':'';
  s.innerHTML=`<span class="res-l">${lbl}</span><div class="res-t${x?'':' run'}"${x?` title="${esc(x.q.name||'')} (clique para ampliar)"`:' title="Em andamento…"'}>${x?`<img alt="" decoding="async" src="${store.photoURL(x.q)}">`:''}${sp}${x&&x.list.length>1?`<b class="res-n" title="Há ${x.list.length} resultados: clique para trocar">${x.i+1}/${x.list.length}</b>`:''}</div><button type="button" class="res-d" title="Baixar ${k==='ia'?'a imagem da IA':k==='svg'?'o SVG':'a imagem '+lbl}" aria-label="Baixar"${x?'':' disabled'}>${DL_IC}</button>`;
  const t=s.querySelector('.res-t');t.draggable=false;s.querySelectorAll('img').forEach(i=>i.draggable=false);
  if(x){t.onclick=ev=>{ev.stopPropagation();if(ev.target.closest('.res-n')){RES_SEL.set(id+'|'+k,(x.i+1)%x.list.length);paintRes(id);return}if(!editing)lightbox(x.q.id)};
   const d=s.querySelector('.res-d');d.draggable=false;d.onclick=ev=>{ev.stopPropagation();dlResult(x.q)}}
  box.append(s)}});paintRec(id)}
const dispName=p=>(p&&(p.title||baseName(p.name)))||'Foto';
const relName=r=>(r&&(r.title||r.name))||'Foto';
let editing=false,pendingRender=false,clip=null,hoverEl=null,lastTouch=0;
function rerenderAll(){pendingRender=false;if(document.body.classList.contains('pastas-on')){render();renderQueue();renderRel();paintUnseen()}}
const ctx=$(`<div class="ctx glass" role="menu" hidden></div>`);document.body.append(ctx);
const MI={copy:'<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>',paste:'<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6"/>',
 ren:'<path d="M4 20h4L19 9l-4-4L4 16v4Z"/><path d="m13.5 6.5 4 4"/>',del:'<path d="M3 6h18M8 6V4h8v2M6 6l1 15h10l1-15"/>',nfold:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="M12 10v6M9 13h6"/>',open:'<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/><path d="m10 11 3 2-3 2"/>'};
function showMenu(items,x,y){ctx.innerHTML='';for(const it of items){const b=$(`<button role="menuitem"${it.dis?' disabled':''} class="${it.danger?'dan':''}"${it.title?` title="${esc(it.title)}"`:''}><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${MI[it.ic]}</svg>${esc(it.label)}</button>`);
  b.onclick=()=>{closeCtx();if(!it.dis)it.act()};ctx.append(b)}
 ctx.hidden=false;const W=ctx.offsetWidth,H=ctx.offsetHeight;ctx.style.left=Math.max(6,Math.min(x,innerWidth-W-8))+'px';ctx.style.top=Math.max(6,Math.min(y,innerHeight-H-8))+'px'}
function closeCtx(){ctx.hidden=true}
['mousedown','touchstart'].forEach(t=>document.addEventListener(t,e=>{if(!ctx.hidden&&!ctx.contains(e.target))closeCtx()},{passive:true,capture:true}));
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&!ctx.hidden)closeCtx()});addEventListener('resize',closeCtx);main.addEventListener('scroll',closeCtx,{passive:true});
ctx.addEventListener('contextmenu',e=>e.preventDefault());
function itemAt(el){let x;if(!el||!el.closest)return null;if(el.closest('input,textarea,.ctx,.m-back,.lb,.nov'))return null;
 if(x=el.closest('.c-msg'))return{type:'msg',id:x.dataset.m};if(el.closest('.chat'))return null;
 if(x=el.closest('.rp-it[data-r]'))return{type:'related',id:x.dataset.r};if(el.closest('.rp'))return{type:'rspace'};
 if(x=el.closest('.q-row'))return{type:'q',id:x.dataset.q};if(el.closest('.p-queue'))return{type:'qspace'};
 if(x=el.closest('.tile.hist[data-folder]'))return{type:'hist',id:x.dataset.folder};if(x=el.closest('.tile[data-folder],.lf-lbl[data-folder]'))return{type:'folder',id:x.dataset.folder};if(x=el.closest('.ph[data-photo]'))return{type:'photo',id:x.dataset.photo};
 if(x=el.closest('.pc-it[data-n]'))return{type:'pc',id:x.dataset.n};/* v18ae */
 if(el.closest('.p-main'))return{type:'space'};return null}
const canPasteFP=()=>clip&&(clip.type==='folder'||clip.type==='photo');
function openMenuFor(it,x,y){if(!it)return;const C={label:'Copiar',ic:'copy',act:()=>copyItem(it)},items=[];
 if(it.type==='hist')items.push({label:'Abrir',ic:'open',act:()=>go(it.id)});
 else if(it.type==='folder'){items.push(C,{label:'Colar aqui',ic:'paste',dis:!canPasteFP(),act:()=>pasteInto(it.id)},{label:'Renomear',ic:'ren',act:()=>renameItem(it)},{label:'Excluir',ic:'del',danger:true,act:()=>doTrash(it)})}
 else if(it.type==='photo'){items.push(C);if(clip?.type==='related')items.push({label:'Colar como relacionada',ic:'paste',act:()=>pasteRelated(it.id)});else items.push({label:'Colar',ic:'paste',dis:!canPasteFP(),act:()=>pasteInto(cur)});
  items.push({label:'Renomear',ic:'ren',act:()=>renameItem(it)},{label:'Excluir',ic:'del',danger:true,act:()=>doTrash(it)})}
 else if(it.type==='related')items.push(C,{label:'Colar',ic:'paste',dis:clip?.type!=='related',act:()=>pasteRelated(relOpen)},{label:'Renomear',ic:'ren',act:()=>renameItem(it)},{label:'Excluir',ic:'del',danger:true,act:()=>delRelated(it.id)});
 else if(it.type==='rspace')items.push({label:'Colar',ic:'paste',dis:clip?.type!=='related',act:()=>pasteRelated(relOpen)});
 else if(it.type==='q')items.push(C,{label:'Colar',ic:'paste',dis:clip?.type!=='q',act:()=>pasteQueue(it.id)},{label:'Renomear',ic:'ren',act:()=>renameItem(it)},{label:'Remover da fila',ic:'del',danger:true,act:()=>delQueue(it.id)});
 else if(it.type==='qspace')items.push({label:'Colar',ic:'paste',dis:clip?.type!=='q',act:()=>pasteQueue(null)});
 else if(it.type==='space'){if(!store.isHist(cur))items.push({label:'Nova pasta',ic:'nfold',act:newFolder});/* v16: same as the 'Nova pasta' tile (not inside Histórico) */items.push({label:'Colar',ic:'paste',dis:!canPasteFP(),act:()=>pasteInto(cur)})}
 else if(it.type==='pc')items.push({label:'Excluir',ic:'del',danger:true,dis:!aiOK,title:!aiOK?AI_MSG:'',act:()=>pcExcluir(it.id)});/* v18ae */
 else if(it.type==='msg')items.push({label:'Copiar',ic:'copy',act:()=>copyMsg(it.id)},{label:'Excluir',ic:'del',danger:true,act:()=>delMsg(it.id)});
 if(items.length)showMenu(items,x,y)}
document.addEventListener('contextmenu',e=>{if(!document.body.classList.contains('pastas-on'))return;if(Date.now()-lastTouch<900){if(itemAt(e.target))e.preventDefault();return}
 const it=itemAt(e.target);if(!it)return;e.preventDefault();openMenuFor(it,e.clientX,e.clientY)});
// touch: long-press (still) on items that are not drag sources (drag sources open the menu from the drag code when released without moving)
{let lp=null,fired=false;
 document.addEventListener('touchstart',e=>{lastTouch=Date.now();if(!document.body.classList.contains('pastas-on')||e.touches.length!==1)return;const t=e.target;
  if(t.closest('[draggable="true"],button,a,input,textarea,.ctx'))return;const it=itemAt(t);if(!it)return;const q=e.touches[0],sx=q.clientX,sy=q.clientY;
  clearTimeout(lp?.tm);lp={sx,sy,tm:setTimeout(()=>{fired=true;navigator.vibrate?.(15);openMenuFor(it,sx,sy)},500)}},{passive:true});
 document.addEventListener('touchmove',e=>{if(lp&&Math.hypot(e.touches[0].clientX-lp.sx,e.touches[0].clientY-lp.sy)>10){clearTimeout(lp.tm);lp=null}},{passive:true});
 document.addEventListener('touchend',e=>{if(lp){clearTimeout(lp.tm);lp=null}if(fired){fired=false;if(e.cancelable)e.preventDefault()}},{passive:false});}
document.addEventListener('mouseover',e=>{hoverEl=e.target},{passive:true});
document.addEventListener('keydown',async e=>{if(!document.body.classList.contains('pastas-on')||!(e.ctrlKey||e.metaKey)||e.target.closest?.('input,textarea')||document.querySelector('.m-back'))return;const k=e.key.toLowerCase();
 if(k==='c'){const it=itemAt(hoverEl)||(qSel?{type:'q',id:qSel}:null);if(it&&['folder','photo','related','q'].includes(it.type)){e.preventDefault();copyItem(it)}else if(it?.type==='msg'){e.preventDefault();copyMsg(it.id)}}
 else if(k==='v'&&clip){e.preventDefault();const it=itemAt(hoverEl);
  if(clip.type==='q')pasteQueue(it?.type==='q'?it.id:null);else if(clip.type==='related'){const pid=it?.type==='photo'?it.id:relOpen;if(pid)pasteRelated(pid);else toast('Abra as fotos relacionadas de uma foto para colar')}
  else pasteInto(it?.type==='folder'?it.id:cur)}});
function copyItem(it){if(!['folder','photo','related','q'].includes(it.type))return;clip={type:it.type,id:it.id};toast('Copiado — use “Colar”')}
function uniqueName(name,taken){if(!taken.includes(name))return name;let n=name+' (cópia)',i=2;while(taken.includes(n))n=`${name} (cópia ${i++})`;return n}
function snapTree(id){return{f:{...store.folder(id)},photos:store.photos(id).map(p=>({p:{...p},rel:store.related(p.id).map(r=>({...r}))})),subs:store.folders(id).filter(c=>!c.isHistory).map(c=>snapTree(c.id))}}/* v13: a folder copy does not copy its Histórico content (the copy gets its own empty Histórico) */
async function dupFolderTree(t,parentId,top){const name=top?uniqueName(t.f.name,store.folders(parentId).map(x=>x.name)):t.f.name;const nf=await store.createFolder(name,parentId);
 for(const x of t.photos)await dupPhotoDeep(x,nf.id,false);for(const sub of t.subs)await dupFolderTree(sub,nf.id,false);return nf}
async function dupPhotoDeep(x,folderId,check){const want=dispName(x.p);const nm=check?uniqueName(want,store.photos(folderId).map(dispName)):want;
 const np=await store.dupPhoto(x.p,folderId,nm!==baseName(x.p.name)||x.p.title?nm:undefined);for(const r of x.rel)await store.dupRelated(r,np.id,r.title);return np}
let pasting=false;
async function busy(label,fn){if(pasting)return toast('Aguarde, colando…');pasting=true;const t=$(`<div class="toast glass">${esc(label)}</div>`);document.body.append(t);
 try{await fn()}catch(e){console.warn(e);toast('Não foi possível colar')}finally{pasting=false;t.remove()}}
async function pasteInto(folderId){if(!clip)return;if(store.isHist(folderId))folderId=store.folder(folderId).parentId;
 if(clip.type==='folder'){if(!store.folder(clip.id))return toast('O item copiado não existe mais');const tree=snapTree(clip.id);await busy('Colando pasta…',async()=>{await dupFolderTree(tree,folderId??null,true);toast('Pasta colada')})}
 else if(clip.type==='photo'){const p=store.photo(clip.id);if(!p)return toast('O item copiado não existe mais');if(!folderId)return toast('Abra uma pasta para colar fotos');
  const x={p:{...p},rel:store.related(p.id).map(r=>({...r}))};await busy('Colando foto…',async()=>{await dupPhotoDeep(x,folderId,true);toast('Foto colada')})}
 else if(clip.type==='related')toast('Abra as fotos relacionadas de uma foto para colar');else if(clip.type==='q')toast('Cole itens da fila na Fila de impressão')}
async function pasteRelated(pid){if(clip?.type!=='related'||!pid)return;const r=store.r.get(clip.id);if(!r)return toast('O item copiado não existe mais');
 const nm=uniqueName(relName(r),store.related(pid).map(relName));await busy('Colando…',async()=>{await store.dupRelated({...r},pid,nm!==relName(r)||r.title?nm:undefined);toast('Foto relacionada colada')})}
async function pasteQueue(afterId){if(clip?.type!=='q')return;const src=store.q.get(clip.id);if(!src||!store.photo(src.photoId))return toast('O item copiado não existe mais');
 const items=store.queueIn(cur);const i=afterId?items.findIndex(x=>x.id===afterId):items.length-1;const a=items[i]?.order,b=items[i+1]?.order;const order=a==null?(b==null?1:b-1):b==null?a+1:(a+b)/2;
 await store.enqueue(src.photoId,order);toast('Item duplicado na fila')}
async function delRelated(id){if(await modal({title:'Excluir foto relacionada?',text:'Esta foto/arquivo relacionado será excluído. Esta ação não pode ser desfeita.',ok:'Excluir',danger:true})){await store.deleteRelated(id);toast('Excluído')}}
async function delQueue(id){if(await modal({title:'Remover da fila?',text:'O item sai da Fila de impressão. A foto continua na pasta.',ok:'Remover',danger:true})){await store.dequeue(id);toast('Removido da fila')}}
function renameItem(it){
 if(it.type==='folder'){const f=store.folder(it.id),el=main.querySelector(`:is(.tile,.lf-lbl)[data-folder="${it.id}"] .nm`);if(f&&el)inlineEdit(el,f.name,v=>store.renameFolder(it.id,v))}
 else if(it.type==='photo'||it.type==='q'){const pid=it.type==='q'?store.q.get(it.id)?.photoId:it.id;const p=store.photo(pid);if(!p)return;
  const el=it.type==='q'?qp.querySelector(`.q-row[data-q="${it.id}"] .q-nm`):main.querySelector(`.ph[data-photo="${pid}"] .pnm`);if(el)inlineEdit(el,dispName(p),v=>store.setTitle('photo',pid,v))}
 else if(it.type==='related'){const r=store.r.get(it.id),el=pop.querySelector(`.rp-it[data-r="${it.id}"] .rp-cap`);if(r&&el)inlineEdit(el,relName(r),v=>store.setTitle('related',it.id,v))}}
function inlineEdit(el,value,save){editing=true;const inp=$(`<input class="ren" maxlength="80" aria-label="Novo nome">`);inp.value=value;el.classList.add('editing');el.replaceChildren(inp);
 const host=el.closest('[draggable]');const dr=host?.getAttribute('draggable');host?.setAttribute('draggable','false');
 let done=false;const fin=async ok=>{if(done)return;done=true;const v=inp.value.trim();editing=false;if(host&&dr)host.setAttribute('draggable',dr);
  if(ok&&v&&v!==value){try{await save(v);toast('Renomeado')}catch(e){console.warn(e);toast('Não foi possível renomear')}}rerenderAll()};
 inp.onkeydown=e=>{e.stopPropagation();if(e.key==='Enter'){e.preventDefault();if(!inp.value.trim()){inp.classList.add('err');return}fin(true)}else if(e.key==='Escape'){e.preventDefault();fin(false)}};
 inp.onblur=()=>fin(!!inp.value.trim());
 ['click','mousedown','dblclick','touchstart','dragstart'].forEach(ev=>inp.addEventListener(ev,e=>e.stopPropagation()));
 requestAnimationFrame(()=>{inp.focus();inp.select()})}

// ---------- v12: chat per folder (Firestore chats/<folderId|__root>/messages) ----------
const CHAT_ME_KEY='raglan-chat-name',CHAT_ID_KEY='raglan-chat-id';
const cp1000=t=>Array.from(String(t||'')).slice(0,1000).join('');/* count by code points; never splits surrogate pairs */
const EMOJI_ONLY=/^(?:(?:\p{Extended_Pictographic}|\p{Regional_Indicator}{2})(?:\uFE0F|\p{Emoji_Modifier}|\u200D(?:\p{Extended_Pictographic})\uFE0F?)*\s*){1,3}$/u;
const chatId=localStorage.getItem(CHAT_ID_KEY)||CLIENT_ID;
let chatKey=null,chatMsgs=[];
chatEl.innerHTML=`<div class="c-grip" title="Arraste para redimensionar" aria-hidden="true"><i></i></div><div class="c-head" role="button" tabindex="0"><svg class="c-ic" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20.5l1.4-4.9A8 8 0 1 1 21 12Z"/></svg><b>Chat</b><span class="c-where"></span><span class="c-badge" hidden></span><button class="c-me" title="Alterar seu nome"></button><span class="c-chev" title="Minimizar"></span></div>
 <div class="c-body"><div class="c-list" aria-live="polite"></div><div class="c-pend" hidden></div><form class="c-form"><button class="c-emo" type="button" title="Emojis" aria-label="Emojis">😊</button><button class="c-attb" type="button" title="Anexar imagem" aria-label="Anexar imagem"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2.5"/><circle cx="9" cy="10" r="2"/><path d="m21 16-5-5-9 9"/></svg></button><input class="c-in" maxlength="2000" placeholder="Escreva uma mensagem…" autocomplete="off"><button class="c-send" type="submit" title="Enviar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 2 11 13"/><path d="M22 2 15 22l-4-9-9-4Z"/></svg></button></form></div>`;
const cList=chatEl.querySelector('.c-list'),cIn=chatEl.querySelector('.c-in'),cMe=chatEl.querySelector('.c-me'),cBadge=chatEl.querySelector('.c-badge');
const cKey=matchMedia('(max-width:900px)').matches?'raglan-chat-collapsed-m':'raglan-chat-collapsed';
chatEl.classList.toggle('collapsed',(localStorage.getItem(cKey)??(matchMedia('(max-width:900px)').matches?'1':'0'))==='1');
let unread=0;
function setCollapsed(c){chatEl.classList.toggle('collapsed',c);if(!c&&matchMedia('(max-width:900px)').matches)qp.classList.add('collapsed');/* v13: phone drawers are exclusive */localStorage.setItem(cKey,c?'1':'0');if(!c){unread=0;cBadge.hidden=true;cList.scrollTop=cList.scrollHeight;cIn.focus({preventScroll:true})}}
chatEl.querySelector('.c-head').onclick=e=>{if(e.target.closest('.c-me'))return;setCollapsed(!chatEl.classList.contains('collapsed'))};
chatEl.querySelector('.c-head').onkeydown=e=>{if(e.key==='Enter'&&e.target===e.currentTarget)setCollapsed(!chatEl.classList.contains('collapsed'))};
function meName(){return localStorage.getItem(CHAT_ME_KEY)||''}
function paintMe(){const n=meName();cMe.textContent=n?n:'';cMe.hidden=!n}paintMe();
cMe.onclick=async e=>{e.stopPropagation();const n=await modal({title:'Seu nome no chat',input:true,value:meName(),placeholder:'Seu nome',ok:'Salvar'});if(n){localStorage.setItem(CHAT_ME_KEY,n.slice(0,40));paintMe()}};
const hhmm=t=>{const d=new Date(t),z=n=>String(n).padStart(2,'0');return`${z(d.getHours())}:${z(d.getMinutes())}`};
const linkify=t=>esc(t).replace(/\bhttps?:\/\/[^\s<]+[^\s<.,;:!?)\]'"]/g,u=>`<a href="${u}" target="_blank" rel="noopener noreferrer nofollow">${u}</a>`);
function paintChat(){const atBottom=cList.scrollHeight-cList.scrollTop-cList.clientHeight<40;const prevLast=cList.dataset.last;
 cList.innerHTML=chatMsgs.length?chatMsgs.map(m=>{const tx=cp1000(m.text||'');const im=m.img&&m.img.thumb?`<div class="c-img" role="button" tabindex="0" title="Abrir imagem"><img alt="Imagem" loading="lazy" decoding="async" src="${esc(m.img.thumb)}"${m.img.w?` width="${+m.img.w}" height="${+m.img.h}"`:''}></div>`:'';
  return`<div class="c-msg ${m.authorId===chatId?'me':'other'}${!im&&EMOJI_ONLY.test(tx.trim())?' big':''}${im?' has-img':''}" data-m="${esc(m.id)}"><div class="c-meta"><b>${esc(m.author||'Anônimo')}</b><time>${hhmm(m.createdAt)}</time></div>${im}${tx?`<div class="c-txt">${linkify(tx)}</div>`:''}</div>`}).join('')
  :`<div class="c-empty">Nenhuma mensagem ${chatKey==='__root'?'no chat geral':'nesta pasta'} ainda.</div>`;
 const last=chatMsgs[chatMsgs.length-1];cList.dataset.last=last?.id||'';
 if(atBottom||last?.authorId===chatId||!prevLast)cList.scrollTop=cList.scrollHeight;
 if(last&&prevLast&&last.id!==prevLast&&last.authorId!==chatId&&chatEl.classList.contains('collapsed')){unread++;cBadge.textContent=unread;cBadge.hidden=false}}
function chatSync(){const k=cur||'__root';const f=cur?store.folder(cur):null;chatEl.querySelector('.c-where').textContent=f?'· '+f.name:'· Geral';
 if(k===chatKey)return;chatKey=k;chatMsgs=[];unread=0;cBadge.hidden=true;cList.dataset.last='';paintChat();store.chatListen(k,list=>{if(chatKey!==k)return;chatMsgs=list;paintChat()})}
chatEl.querySelector('.c-form').onsubmit=async e=>{e.preventDefault();emoPop.hidden=true;const text=cp1000(cIn.value.trim());const pend=cPend._file;if((!text&&!pend)||!chatKey||sendingImg)return;
 let name=meName();if(!name){name=await modal({title:'Seu nome no chat',text:'Como você quer aparecer nas mensagens?',input:true,placeholder:'Seu nome',ok:'Salvar'});if(!name)return;name=name.slice(0,40);localStorage.setItem(CHAT_ME_KEY,name);paintMe()}
 cIn.value='';const key=chatKey;
 try{let img=null;if(pend){sendingImg=true;cPend.classList.add('busy');jcLog('chat-img-ini',(pend.name||'?')+' '+(pend.type||'?')+' '+pend.size);const full=await encodeJPEG(pend,1600,.85);const thumb=await encodeJPEG(pend,360,.72);const dim=await imgDim(pend);const r=await store.chatPutImage(full);img={id:r.id,chunks:r.chunks,thumb,w:dim.w,h:dim.h,mime:'image/jpeg',name:pend.name||'imagem.jpg'}}
  await store.chatSend(key,{folderId:key==='__root'?null:key,author:name,authorId:chatId,text,createdAt:Date.now(),...(img?{img}:{})});if(pend)clearPend()}
 catch(err){console.warn(err);jcLog('chat-erro',err&&err.message||err);if(pend)jcNote('Não foi possível enviar a imagem: '+(err&&err.message||'erro'),8000,true);cIn.value=text;toast(pend?('Não foi possível enviar a imagem'+(err&&/HEIC|abrir esta imagem/.test(err.message||'')?': '+err.message:'')):'Não foi possível enviar',6000)}
 finally{sendingImg=false;cPend.classList.remove('busy')}cIn.focus()};
async function copyMsg(id){const m=chatMsgs.find(x=>x.id===id);if(!m)return;
 if(m.img){try{const u=await store.chatImage(m.img);const png=await toPNG(u);await navigator.clipboard.write([new ClipboardItem({'image/png':png})]);toast('Imagem copiada');return}catch(e){const t=m.text||m.img.name||'imagem';try{await navigator.clipboard.writeText(t)}catch{}toast('Não foi possível copiar a imagem — texto/nome copiado');return}}
 try{await navigator.clipboard.writeText(m.text)}catch{const t=$(`<textarea>`);t.value=m.text;document.body.append(t);t.select();document.execCommand('copy');t.remove()}toast('Mensagem copiada')}
async function delMsg(id){if(await modal({title:'Excluir mensagem?',text:'A mensagem será excluída para todos. Esta ação não pode ser desfeita.',ok:'Excluir',danger:true})){try{const m=chatMsgs.find(x=>x.id===id);await store.chatDelete(chatKey,id,m?.img)}catch(e){toast('Não foi possível excluir')}}}
window.__pastasChat={key:()=>chatKey,msgs:()=>chatMsgs};
// ---------- v14: chat images (paste / drop / attach), lightbox, resize ----------
let sendingImg=false;const cPend=chatEl.querySelector('.c-pend');
const imgDim=b=>decodeImg(b,360).then(x=>{const s=Math.min(1,360/Math.max(x.width,x.height));const r={w:Math.round(x.width*s),h:Math.round(x.height*s)};x.close?.();return r}).catch(()=>({w:0,h:0}));
async function toPNG(u){const im=new Image();im.src=u;await im.decode();const c=document.createElement('canvas');c.width=im.naturalWidth;c.height=im.naturalHeight;c.getContext('2d').drawImage(im,0,0);return new Promise(r=>c.toBlob(r,'image/png'))}
function clearPend(){if(cPend._url)URL.revokeObjectURL(cPend._url);cPend._file=null;cPend._url=null;cPend.hidden=true;cPend.innerHTML=''}
function setPend(f){if(!isImgFile(f))return false;if(f.size>25e6){toast('Imagem grande demais');return true}clearPend();cPend._file=f;cPend._url=URL.createObjectURL(f);
 cPend.innerHTML=`<img src="${cPend._url}" alt=""><span>${esc(f.name&&f.name!=='image.png'?f.name:'Captura de tela')}</span><button type="button" class="c-pend-x" title="Remover imagem" aria-label="Remover imagem">×</button>`;cPend.hidden=false;
 cPend.querySelector('.c-pend-x').onclick=()=>{clearPend();cIn.focus()};if(chatEl.classList.contains('collapsed'))setCollapsed(false);cIn.focus({preventScroll:true});return true}
const imgFrom=dt=>{for(const it of dt?.items||[])if(it.kind==='file'&&it.type.startsWith('image/'))return it.getAsFile();for(const f of dt?.files||[])if(f.type.startsWith('image/'))return f;return null};
cIn.addEventListener('paste',e=>{const f=imgFrom(e.clipboardData);if(f){e.preventDefault();setPend(f)}});/* plain text paste stays default */
chatEl.addEventListener('dragover',e=>{if(!drag&&[...(e.dataTransfer?.types||[])].includes('Files')){e.preventDefault();e.stopPropagation();chatEl.classList.add('c-drop')}});
chatEl.addEventListener('dragleave',e=>{if(!chatEl.contains(e.relatedTarget))chatEl.classList.remove('c-drop')});
chatEl.addEventListener('drop',e=>{chatEl.classList.remove('c-drop');if(drag)return;const f=imgFrom(e.dataTransfer);if(f){e.preventDefault();e.stopPropagation();setPend(f)}});
const chatPick=makePicker('chat',{multiple:false,onFiles:fl=>{if(!setPend(fl[0]))jcNote('Esse arquivo não parece uma imagem que o navegador reconheça.',6000,true)}});chatEl.querySelector('.c-attb').onclick=()=>chatPick.open();
cList.addEventListener('load',e=>{if(e.target.tagName==='IMG'&&cList.scrollHeight-cList.scrollTop-cList.clientHeight<e.target.clientHeight+120)cList.scrollTop=cList.scrollHeight},true);
cList.addEventListener('click',e=>{const b=e.target.closest('.c-img');if(!b)return;const m=chatMsgs.find(x=>x.id===b.closest('.c-msg').dataset.m);if(m?.img)chatLightbox(m)});
function chatLightbox(m){const lb=$(`<div class="lb c-lb"><button class="x" title="Fechar">×</button><img alt="" src="${esc(m.img.thumb)}"><div class="c-lb-bar"><span>${esc(m.author||'')} · ${hhmm(m.createdAt)}</span><button class="c-lb-dl" type="button"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v3h16v-3"/></svg>Baixar</button></div></div>`);
 const close=()=>{lb.remove();removeEventListener('keydown',k,true)};const k=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};addEventListener('keydown',k,true);
 lb.onclick=e=>{if(e.target===lb||e.target.closest('.x'))close()};const im=lb.querySelector('img');
 lb.querySelector('.c-lb-dl').onclick=async e=>{e.stopPropagation();const u=await store.chatImage(m.img);const b=await (await fetch(u)).blob();dlBlob(b,(m.img.name||'imagem').replace(/\.[a-z0-9]+$/i,'')+'.jpg')};
 document.body.append(lb);store.chatImage(m.img).then(u=>{if(u&&lb.isConnected)im.src=u}).catch(()=>{})}
// resize by dragging the top border (min = default, max = 2× default; phones ≤60% of the viewport); height remembered per device
{const grip=chatEl.querySelector('.c-grip');const mob=()=>matchMedia('(max-width:900px)').matches;const HK=()=>mob()?'raglan-chat-h-m':'raglan-chat-h';
 const defH=()=>{if(!mob())return 164;if(matchMedia('(max-height:500px)').matches)return Math.min(innerHeight*.6,260);return Math.min(innerHeight*.46,320)};
 const maxH=()=>mob()?Math.min(defH()*2,innerHeight*.6):defH()*2;const clampH=h=>Math.round(Math.max(defH(),Math.min(maxH(),h)));
 const apply=h=>{if(h==null){chatEl.style.removeProperty('--ch');return}chatEl.style.setProperty('--ch',clampH(h)+'px')};
 const saved=()=>{const v=+localStorage.getItem(HK());return v>0?v:null};apply(saved());addEventListener('resize',()=>apply(saved()));
 let st=null;grip.addEventListener('pointerdown',e=>{if(chatEl.classList.contains('collapsed'))return;e.preventDefault();grip.setPointerCapture(e.pointerId);st={y:e.clientY,h:chatEl.getBoundingClientRect().height};chatEl.classList.add('resizing')});
 grip.addEventListener('pointermove',e=>{if(!st)return;apply(st.h+(st.y-e.clientY))});
 const end=e=>{if(!st)return;st=null;chatEl.classList.remove('resizing');const h=parseFloat(chatEl.style.getPropertyValue('--ch'));if(h){if(Math.abs(h-defH())<2){localStorage.removeItem(HK());apply(null)}else localStorage.setItem(HK(),h)}};
 grip.addEventListener('pointerup',end);grip.addEventListener('pointercancel',end);
 grip.addEventListener('dblclick',()=>{localStorage.removeItem(HK());apply(null)});
 window.__chatSize={defH,maxH,get:()=>chatEl.getBoundingClientRect().height}}
// emoji picker (built-in, no external library)
const EMO={'Frequentes':'👍 ❤️ 😂 😊 🙏 🔥 ✅ ❌ 🎉 👏 😮 😢 📸 👕 🧵 🎨 🖨️ ⏰ 📦 💯 👀 🤝 💪 ⭐','Rostos':'😀 😃 😄 😁 😆 😅 🤣 😉 😍 🥰 😘 😎 🤩 🤔 🤨 😐 😴 😬 🙄 😳 😡 🥲 😭 🤗 🫡 😇','Gestos':'👍 👎 👌 ✌️ 🤞 👋 🙌 👐 🫶 👉 👈 👆 👇 ✋ 🤙 💅','Trabalho':'👕 👚 🧢 🧥 🧦 🎽 🧵 🪡 🧶 ✂️ 📏 🎨 🖌️ 🖍️ 🖨️ 📸 🖼️ 📦 🚚 💰 🧾 📅 ⏰ 📌 📎 ✏️ 📝 💻 📱','Símbolos':'✅ ☑️ ❌ ⚠️ ❗ ❓ 💬 🔔 ⭐ 🌟 ✨ 💥 💯 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ ➡️ ⬅️ 🔁 🆗 🆕'};
const emoPop=$(`<div class="c-emoji glass" hidden role="dialog" aria-label="Emojis">${Object.entries(EMO).map(([n,l])=>`<div class="ce-cat">${n}</div><div class="ce-grid">${l.split(' ').map(e=>`<button type="button" class="ce">${e}</button>`).join('')}</div>`).join('')}</div>`);
chatEl.append(emoPop);const cEmo=chatEl.querySelector('.c-emo');
cEmo.onclick=e=>{e.stopPropagation();emoPop.hidden=!emoPop.hidden;if(!emoPop.hidden){emoPop.scrollTop=0}};
emoPop.addEventListener('mousedown',e=>e.preventDefault());/* keep input caret */
emoPop.querySelectorAll('.ce').forEach(b=>b.onclick=()=>{const v=b.textContent;const st=cIn.selectionStart??cIn.value.length,en=cIn.selectionEnd??st;cIn.setRangeText(v,st,en,'end');cIn.focus();cIn.dispatchEvent(new Event('input'))});
document.addEventListener('mousedown',e=>{if(!emoPop.hidden&&!emoPop.contains(e.target)&&e.target!==cEmo)emoPop.hidden=true},true);
document.addEventListener('keydown',e=>{if(e.key==='Escape')emoPop.hidden=true});


// ---------- v12: per-element 'unseen change' highlight (seen map is local only; acknowledging never writes to Firestore) ----------
const techGrace=new Map();const SEEN_KEY='raglan-seen';const ms=v=>v?(v.toMillis?v.toMillis():typeof v==='number'?v:0):0;
let seen;try{seen=JSON.parse(localStorage.getItem(SEEN_KEY)||'null')}catch{seen=null}
const objOf=id=>store.f.get(id)||store.p.get(id)||store.r.get(id)||store.q.get(id);
const marks=x=>[...Object.entries(x?.mods||{}).map(([k,m])=>[k,m]),...Object.entries(x?.noteMods||{}).map(([h,m])=>['n_'+h,m])];
if(!seen){seen={};for(const x of [...store.f.values(),...store.p.values(),...store.r.values(),...store.q.values()])for(const [k,m] of marks(x)){const t=ms(m?.at);if(t)seen[x.id+'|'+k]=t}localStorage.setItem(SEEN_KEY,JSON.stringify(seen))}
const mOf=(x,el)=>el.startsWith('n_')?x?.noteMods?.[el.slice(2)]:x?.mods?.[el];
/* v16: only additions glow. Queue reorders (mods.order) and technique changes (mods.tech_*) never glow, even if older data still has those marks */
const NOGLOW=el=>el==='order'||el.startsWith('tech_');
const U=(x,el)=>{if(NOGLOW(el))return false;const m=x&&mOf(x,el);return!!m&&!!m.by&&m.by!==CLIENT_ID&&ms(m.at)>(seen[x.id+'|'+el]||0)};
const anyU=x=>!!x&&marks(x).some(([k])=>U(x,k));
function markSeen(id,...els){const x=objOf(id);let ch=false;for(const el of els){const t=ms(mOf(x,el)?.at);if(t&&(seen[id+'|'+el]||0)<t){seen[id+'|'+el]=t;ch=true}}if(ch){localStorage.setItem(SEEN_KEY,JSON.stringify(seen));paintUnseen()}}
const DBL=280;
function dblTap(el,single,double){const now=Date.now();if(now-(el._lt||0)<DBL){clearTimeout(el._st);el._lt=0;double();return}el._lt=now;clearTimeout(el._st);el._st=setTimeout(()=>{el._lt=0;single()},DBL)}
let nov=null;
function ackAllNote(id){const p=store.p.get(id);if(p)markSeen(id,...noteLines(p.note).map(l=>'n_'+lineHash(l)))}
function noteBig(id){const p=store.photo(id);if(!p||nov)return;closeRel();const f=store.folder(p.folderId);
 const o=$(`<div class="nov" role="dialog" aria-label="Anotações"><div class="nov-p glass"><div class="nov-h"><img src="${store.photoURL(p)}" alt=""><div class="nov-t"><b>${esc(dispName(p))}</b><span>${esc(f?f.name:'')}</span></div><span class="nov-s"></span><button class="nov-x" title="Fechar">×</button></div>
 <textarea class="nov-ta" placeholder="Anotações sobre a foto…"></textarea><button class="plus open nov-plus" title="Fechar (clique duplo)">+</button></div></div>`);
 const ta=o.querySelector('textarea'),sv=o.querySelector('.nov-s');ta.value=p.note||'';document.body.append(o);ackAllNote(id);paintUnseen();
 let tm=null;const save=async()=>{clearTimeout(tm);tm=null;try{await store.updateNote(id,ta.value);sv.textContent='Salvo ✓'}catch(e){sv.textContent='Erro ao salvar'}};
 ta.oninput=()=>{sv.textContent='…';clearTimeout(tm);tm=setTimeout(save,400)};
 ta.addEventListener('dblclick',e=>e.stopPropagation());
 const off=store.onChange(()=>{const q=store.p.get(id);if(!q){close();return}if(!tm&&(q.note||'')!==ta.value){const a=ta.selectionStart,b=ta.selectionEnd;ta.value=q.note||'';ta.setSelectionRange(a,b)}ackAllNote(id)});
 async function close(){if(!nov)return;nov=null;removeEventListener('keydown',kd,true);if(typeof off==='function')off();o.remove();if(tm)await save();rerenderAll()}
 const kd=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};addEventListener('keydown',kd,true);
 o.querySelector('.nov-x').onclick=close;
 const np=o.querySelector('.nov-plus');np.onclick=e=>{e.stopPropagation();dblTap(np,()=>ta.focus(),close)};
 o.addEventListener('click',e=>{if(e.target===o)close()});/* click (and so double click) on the backdrop closes */
 nov={id,close};setTimeout(()=>{ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length)},60)}
window.__noteBig=()=>nov;
function paintNote(id,ta,nbk){const p=store.p.get(id);nbk.innerHTML=esc(ta.value).split('\n').map(l=>{const t=l.trim();return t&&p&&U(p,'n_'+lineHash(t))?`<mark>${l||' '}</mark>`:l}).join('\n')+'\n';nbk.scrollTop=ta.scrollTop;
 ta.closest('.note')?.classList.toggle('has-unseen',nbk.querySelector('mark')!==null)}
function ackNoteLine(id,ta){const i=ta.value.slice(0,ta.selectionStart).split('\n').length-1;const t=(ta.value.split('\n')[i]||'').trim();if(t)markSeen(id,'n_'+lineHash(t))}
function paintUnseen(){const inF=new Set();const up=fid=>{let c=store.f.get(fid);while(c&&!inF.has(c.id)){inF.add(c.id);c=store.f.get(c.parentId)}};
 for(const p of store.p.values())if(anyU(p))up(p.folderId);for(const r of store.r.values())if(anyU(r)){const p=store.p.get(r.parentId);if(p)up(p.folderId)}
 for(const f of store.f.values())if(anyU(f))up(f.parentId);
 root.querySelectorAll('.tile[data-folder],.lf-lbl[data-folder]').forEach(el=>{const f=store.f.get(el.dataset.folder);const a=U(f,'self'),b=U(f,'name');el.classList.toggle('unseen',a);el.querySelector('.nm')?.classList.toggle('unseen',b);el.classList.toggle('unseen-in',!a&&!b&&inF.has(el.dataset.folder))});
 main.querySelectorAll('.ph[data-photo]').forEach(el=>{const id=el.dataset.photo,p=store.p.get(id);
  el.querySelector('.frame')?.classList.toggle('unseen',U(p,'image'));el.querySelector('.pnm')?.classList.toggle('unseen',U(p,'title'));
  el.querySelectorAll('.tech button').forEach(b=>b.classList.toggle('unseen',U(p,'tech_'+b.dataset.t)));
  const rb=el.querySelector('.rel');rb?.classList.toggle('unseen',U(p,'related'));rb?.classList.toggle('unseen-in',!U(p,'related')&&store.related(id).some(anyU));
  const ta=el.querySelector('textarea'),nbk=el.querySelector('.nback');if(ta&&nbk)paintNote(id,ta,nbk)});
 pop.querySelectorAll('.rp-it[data-r]').forEach(el=>{const r=store.r.get(el.dataset.r);el.classList.toggle('unseen',U(r,'self'));el.querySelector('.rp-cap')?.classList.toggle('unseen',U(r,'title'))});
 qp.querySelectorAll('.q-row[data-q]').forEach(el=>{const q=store.q.get(el.dataset.q);el.classList.toggle('unseen',U(q,'self'))})}
// acknowledge exactly the element that was clicked/tapped
document.addEventListener('pointerdown',e=>{if(!document.body.classList.contains('pastas-on'))return;const t=e.target;if(!t.closest)return;let x;
 if(x=t.closest('.tile[data-folder],.lf-lbl[data-folder]')){const id=x.dataset.folder;if(t.closest('.nm.unseen'))markSeen(id,'name');else if(x.classList.contains('unseen'))markSeen(id,'self');return}
 if(x=t.closest('.ph[data-photo]')){const id=x.dataset.photo;if(t.closest('.tech'))return;/* technique buttons: handled by their click */
  if(t.closest('.pnm.unseen'))markSeen(id,'title');else if(t.closest('.frame.unseen'))markSeen(id,'image');else if(t.closest('.rel.unseen'))markSeen(id,'related');return}
 if(x=t.closest('.rp-it[data-r]')){const id=x.dataset.r;if(t.closest('.rp-cap.unseen'))markSeen(id,'title');else if(x.classList.contains('unseen'))markSeen(id,'self');return}
 if(x=t.closest('.q-row[data-q]')){if(x.classList.contains('unseen'))markSeen(x.dataset.q,'self','order')}},true);
window.__unseen={U:(id,el)=>U(objOf(id),el),clientId:CLIENT_ID};
const HIDE_U_KEY='raglan-hide-unseen';
const eyeBtn=document.getElementById('eyeBtn');
function setHideUnseen(hide){document.body.classList.toggle('hide-unseen',hide);if(!eyeBtn)return;eyeBtn.classList.toggle('off',hide);eyeBtn.setAttribute('aria-pressed',String(hide));eyeBtn.title=hide?'Mostrar alterações':'Parar de piscar';eyeBtn.setAttribute('aria-label',eyeBtn.title)}
setHideUnseen(localStorage.getItem(HIDE_U_KEY)==='1');
eyeBtn?.addEventListener('click',()=>{const hide=!document.body.classList.contains('hide-unseen');localStorage.setItem(HIDE_U_KEY,hide?'1':'0');setHideUnseen(hide)});
/* v18k: list/icon view, remembered per device */
const VIEW_KEY='raglan-pastas-list';
const viewBtn=document.getElementById('viewBtn');
function setListView(on){const prev=document.body.classList.contains('pastas-list');document.body.classList.toggle('pastas-list',on);if(viewBtn){viewBtn.classList.toggle('on',on);viewBtn.setAttribute('aria-pressed',String(on));viewBtn.title=on?'Ver como ícones':'Ver como lista';viewBtn.setAttribute('aria-label',viewBtn.title)}if(prev!==on&&typeof lastView!=='undefined'&&lastView!==undefined)try{render()}catch(e){}try{if(typeof placeRel==='function'&&relOpen)placeRel()}catch(e){}}
setListView(localStorage.getItem(VIEW_KEY)==='1');
viewBtn?.addEventListener('click',()=>{const on=!document.body.classList.contains('pastas-list');localStorage.setItem(VIEW_KEY,on?'1':'0');setListView(on)});

// ---------- v12: print techniques (DTF, Bordado, Serigrafia, Sublimação) ----------
const TI=d=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const TECH=[
 {k:'dtf',n:'DTF',c:'#2f8cff',i:TI('<path d="M6 8V3h12v5"/><rect x="3" y="8" width="18" height="7" rx="1.5"/><path d="M6.5 12.5h11"/><path d="M8 12.5v8.5h8v-8.5"/><path d="M10.5 16h3M10.5 18.5h3"/>')},
 {k:'bordado',n:'Bordado',c:'#22c55e',i:TI('<path d="M21 3 11.5 12.5"/><path d="M19.2 3.4l1.4 1.4"/><path d="M11.5 12.5 10 15"/><path d="M19.5 5.5c-3 1-5.5 3-7.2 5.6C10.7 13.7 9 15 7 15"/><path d="M3 21l2.5-3 2.5 3 2.5-3 2.5 3"/>')},
 {k:'serigrafia',n:'Serigrafia',c:'#ef4444',i:TI('<rect x="3" y="11" width="18" height="10" rx="1"/><rect x="6.5" y="14" width="11" height="4" rx=".5"/><path d="M6 8.5h12"/><path d="M12 8.5V3"/><path d="M9.5 3h5"/>')},
 {k:'sublimacao',n:'Sublimação',c:'#facc15',f:'#1f1a05',i:TI('<path d="M12 3v3"/><path d="M8.5 3h7"/><rect x="4" y="6" width="16" height="3.5" rx="1"/><path d="M3 20.5h18"/><path d="M7.5 18c-1-1 1-2 0-3.2M12 18c-1-1 1-2 0-3.2M16.5 18c-1-1 1-2 0-3.2"/>')}];
const techOf=p=>{if(Array.isArray(p.techniques))return p.techniques;/* v18o: sem valor na foto => modo antigo da pasta, se existir */const f=store.folder(p.originFolderId||p.folderId)||store.folder(p.folderId);const a=f&&(f.techniques||f.tecnicas||f.modos);return Array.isArray(a)?a.filter(k=>TECH.some(t=>t.k===k)):[]};
function techBar(p){const on=techOf(p);return`<div class="tech" role="group" aria-label="Técnica">${TECH.map(t=>`<button class="${on.includes(t.k)?'on':''}" data-t="${t.k}" title="${t.n}" aria-label="${t.n}" aria-pressed="${on.includes(t.k)}" style="--tc:${t.c};--tf:${t.f||'#fff'}">${t.i}</button>`).join('')}</div>`}
const fName=id=>{const f=store.folder(id);if(!f)return'—';if(f.isHistory){const pa=store.folder(f.parentId);return(pa?pa.name+' › ':'')+'Histórico'}return f.name};
// ---------- v13: client orders (root right half, order folder files, zip) ----------
const CSV_IC=`<svg class="folder-ic file-ic" viewBox="0 0 104 84"><rect x="26" y="4" width="52" height="72" rx="7" fill="#1f7a46"/><path d="M62 4v16h16" fill="#2fa865"/><rect x="34" y="30" width="36" height="34" rx="2" fill="none" stroke="#d7f5e3" stroke-width="3"/><path d="M34 41h36M34 52h36M46 30v34M58 30v34" stroke="#d7f5e3" stroke-width="2.4"/></svg>`;
const TXT_IC=`<svg class="folder-ic file-ic" viewBox="0 0 104 84"><rect x="26" y="4" width="52" height="72" rx="7" fill="#3a4659"/><path d="M62 4v16h16" fill="#56647a"/><path d="M36 34h32M36 44h32M36 54h22" stroke="#dfe6f0" stroke-width="3.2" stroke-linecap="round"/></svg>`;
const ORD_SVG=`<svg class="folder-ic ord-ic" viewBox="0 0 104 84"><defs><linearGradient id="ob" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffb547"/><stop offset="1" stop-color="#e07a12"/></linearGradient></defs><path d="M6 14a6 6 0 0 1 6-6h24l8 8h48a6 6 0 0 1 6 6v50a6 6 0 0 1-6 6H12a6 6 0 0 1-6-6Z" fill="url(#ob)"/><rect x="34" y="30" width="36" height="40" rx="5" fill="#fff6e8"/><rect x="43" y="26" width="18" height="8" rx="3" fill="#7a3f00"/><path d="M41 44h22M41 52h22M41 60h14" stroke="#c46a0c" stroke-width="3" stroke-linecap="round"/></svg>`;
const fmtDT=t=>{const d=new Date(t),z=n=>String(n).padStart(2,'0');return`${z(d.getDate())}/${z(d.getMonth()+1)}/${d.getFullYear()} ${z(d.getHours())}:${z(d.getMinutes())}`};
function renderOrders(){if(cur){ordEl.innerHTML='';return}const list=store.folders(null).filter(f=>f.isOrder).sort((a,b)=>b.createdAt-a.createdAt);
 ordEl.innerHTML=`<div class="q-head"><h2>Pedidos dos clientes</h2><span class="q-n">${list.length} pedido${list.length===1?'':'s'}</span></div><div class="o-grid"></div>${list.length?'':'<div class="q-empty">Nenhum pedido ainda. Os pedidos enviados pelos clientes no Mockup aparecem aqui.</div>'}`;
 ordEl.classList.toggle('pc-hide-old',!PC_OLD_ON);/* v18ac: esconde 'Pedidos dos clientes' (voltar: PC_OLD_ON=true) */
 const g=ordEl.querySelector('.o-grid');for(const f of list){const n=store.counts(f.id);const t=$(`<div class="tile order" draggable="true" data-folder="${f.id}" title="${esc(f.name)}">${ORD_SVG}<div class="nm">${esc(f.name)}</div><div class="sub">${fmtDT(f.createdAt)} · ${n.photos} foto${n.photos===1?'':'s'}</div></div>`);
  t.onclick=()=>{if(!editing)go(f.id)};dragSource(t,{type:'folder',id:f.id});dropTarget(t,f.id);g.append(t)}
 if(store.lan){ordEl.append(pcBox);pcStart()}
 else if(!PC_OLD_ON)ordEl.classList.add('pc-no-lan')}

/* v18ab: Pedidos do site = .csv que o site de pedidos salva na pasta "Pedidos JC" do Google Drive. Só lê (o servidor do PC nunca altera a pasta). Só aparece no app da rede (localhost:8090). */
/* v18ac: seta na divisoria esconde/mostra o painel da direita (desktop), lembrado neste aparelho */
const rpChev=$(`<button type="button" class="rp-chev" title="Esconder pedidos" aria-label="Esconder pedidos"><i></i></button>`);root.append(rpChev);
const RP_KEY='jc-right-collapsed';
function rpApply(){const on=localStorage.getItem(RP_KEY)==='1';root.classList.toggle('rp-collapsed',on);rpChev.title=rpChev.ariaLabel=on?'Mostrar pedidos':'Esconder pedidos';rpChev.setAttribute('aria-expanded',String(!on))}
rpChev.onclick=()=>{localStorage.setItem(RP_KEY,localStorage.getItem(RP_KEY)==='1'?'0':'1');rpApply()};rpApply();
const PC_FOOT_ON=false;/* v18ac: rodape (pasta / Abrir pasta / Trocar pasta) e textos de ajuda/instalacao escondidos; true = mostra */
const PC_OLD_ON=false;/* v18ac: secao antiga 'Pedidos dos clientes' (pedidos do Mockup) escondida a pedido; true = mostra de novo */
const pcBox=$(`<section class="pc-box" aria-label="Pedidos do site"></section>`);let pcData=null,pcErr='',pcJson='',pcOpen=new Set(),pcTimer=0,pcBusy=false,pcEditing=false;
const PC_K='jc-pc-vistos',pcKey=a=>a.nome+'|'+Math.round(a.mtime/1000);
const pcVistos=()=>{try{const v=localStorage.getItem(PC_K);return v===null?null:new Set(JSON.parse(v))}catch(e){return null}};
const pcMarca=(...ks)=>{const s=pcVistos()||new Set();ks.forEach(k=>s.add(k));try{localStorage.setItem(PC_K,JSON.stringify([...s].slice(-500)))}catch(e){}};
const pcQuando=q=>{const m=/^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(q||'');return m?`${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}`:(q||'')};
const pcUrl=p=>location.origin+'/jc-api/pedidos-clientes'+(p||'');
async function pcLoad(force){if(pcBusy||!store.lan||(document.hidden&&!force))return;pcBusy=true;
 try{const r=await fetch(pcUrl(),{cache:'no-store'});if(r.status===404){pcData=null;pcErr='antigo'}else{const j=await r.json();if(!j.ok)throw new Error(j.erro||'erro');pcData=j;pcErr='';
   if(pcVistos()===null)pcMarca(...(j.arquivos||[]).map(pcKey))}}
 catch(e){pcErr='rede'}finally{pcBusy=false}
 const js_=JSON.stringify([pcData,pcErr]);if(js_!==pcJson&&!pcEditing){pcJson=js_;pcPaint()}}
function pcStart(){if(pcTimer)return;pcTimer=setInterval(()=>{if(!cur&&pcBox.isConnected)pcLoad()},15000);document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!cur)pcLoad(true)});pcLoad(true)}
function pcPaint(){const d=pcData;if(pcErr==='antigo'||(!d&&!pcErr)){pcBox.hidden=!pcErr;if(pcErr==='antigo')pcBox.innerHTML=`<div class="q-head"><h2>Pedidos do site</h2></div>${PC_FOOT_ON?'<div class="q-empty">O programa do PC da loja precisa ser atualizado para mostrar os pedidos do site.</div>':''}`;return}
 pcBox.hidden=false;const vistos=pcVistos()||new Set();const arqs=d?d.arquivos||[]:[];const novos=arqs.filter(a=>!vistos.has(pcKey(a))).length;
 let h=`<div class="q-head"><h2>Pedidos do site</h2>${novos?`<span class="pc-new">${novos} novo${novos===1?'':'s'}</span>`:''}<span class="q-n">${d&&d.existe?arqs.length+' pedido'+(arqs.length===1?'':'s'):''}</span><button type="button" class="pc-ic" data-a="re" title="Atualizar agora" aria-label="Atualizar agora"><svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-2.6-6.4"/><path d="M21 3v6h-6"/></svg></button></div>`;
 if(PC_FOOT_ON&&pcErr==='rede'&&!d)h+=`<div class="q-empty">Sem conexão com o PC da loja. Tentando de novo…</div>`;
 else if(PC_FOOT_ON&&d&&!d.existe){const ex='G:\\Meu Drive\\Pedidos JC';
  h+=`<div class="pc-help"><b>${d.driveInstalado?'Ainda não achei a pasta “Pedidos JC”.':'Falta o Google Drive para computador neste PC.'}</b>
   <ol>${d.driveInstalado?'':`<li>Instale o <a href="https://www.google.com/drive/download/" target="_blank" rel="noopener">Google Drive para computador</a> e entre com jcbolsaseuniformes@gmail.com.</li>`}<li>Espere a pasta <code>Pedidos JC</code> aparecer (normalmente <code>${esc(ex)}</code>).</li><li>${d.local?'Se ela estiver em outro lugar, escreva o caminho abaixo e clique em Salvar.':'No PC da loja, abra este endereço e informe a pasta.'}</li></ol>
   ${d.motivo==='pasta-nao-existe'?`<div class="pc-warn">A pasta configurada não existe: ${esc(d.pasta)}</div>`:''}</div>`}
 else if(PC_FOOT_ON&&d&&!arqs.length)h+=`<div class="q-empty">Nenhum pedido ainda. Quando um cliente enviar pelo site, ele aparece aqui sozinho.</div>`;
 else if(d){h+=`<div class="pc-list">`;for(const a of arqs){const nv=!vistos.has(pcKey(a)),op=pcOpen.has(a.nome),k=esc(a.nome);
  h+=`<div class="pc-it${nv?' nv':''}${op?' op':''}" data-n="${k}"><div class="pc-r1"><span class="pc-emp" title="${k}">${esc(a.empresa)}</span>${nv?'<span class="pc-new">Novo</span>':''}<span class="pc-tot">${a.total} peça${a.total===1?'':'s'}</span></div>
   <div class="pc-r2"><span>${esc(pcQuando(a.quando))}</span>${a.erro?`<span class="pc-warn">${esc(a.erro)}</span>`:''}</div>
   <div class="pc-sz">${(a.tamanhos||[]).map(([t,n])=>`<span class="pc-chip"><b>${esc(t)}</b> ${n}</span>`).join('')}</div>
   <div class="pc-bt"><button type="button" class="m-btn" data-a="ver">${op?'Esconder':'Ver linhas'}</button><a class="m-btn" data-a="bx" href="${pcUrl('/arquivo?nome='+encodeURIComponent(a.nome))}" download="${k}">Baixar .csv</a></div>
   ${op?`<div class="fv-scroll pc-tb"><table class="fv-t"><thead><tr><th>Nome</th><th>Número</th><th>Tamanho</th></tr></thead><tbody>${(a.linhas||[]).map(l=>`<tr><td>${esc(l[0])}</td><td>${esc(l[1])}</td><td>${esc(l[2])}</td></tr>`).join('')}</tbody></table>${a.cortado?'<div class="pc-more">Mostrando as primeiras 1000 linhas. Baixe o .csv para ver tudo.</div>':''}</div>`:''}</div>`}
  h+=`</div>`}
 if(PC_FOOT_ON&&d)h+=`<div class="pc-foot"><span title="${esc(d.pasta||'')}">${d.pasta?'Pasta: '+esc(d.pasta):'Pasta não definida'}</span>${d.local?`${d.existe?'<button type="button" class="pc-lk" data-a="ap">Abrir pasta</button>':''}<button type="button" class="pc-lk" data-a="tr">Trocar pasta</button>`:''}</div>${PC_FOOT_ON&&d.local&&(!d.existe||pcEditing)?`<form class="pc-form"><input type="text" placeholder="G:\\Meu Drive\\Pedidos JC" value="${esc(d.pasta||'')}" spellcheck="false" autocomplete="off"><button class="m-btn pri" type="submit">Salvar</button></form><div class="pc-msg"></div>`:''}`;
 pcBox.innerHTML=h;pcBind()}
async function pcExcluir(nome){if(!aiOK){toast(AI_MSG,3000);return}
 const a=(pcData?.arquivos||[]).find(x=>x.nome===nome);const emp=a?a.empresa:nome;
 if(!await modal({title:'Excluir pedido?',text:`Excluir o pedido "${emp}"?\n\nO arquivo ${nome} será apagado da pasta Pedidos JC e vai para a lixeira do Google Drive, onde dá para recuperar por 30 dias.`,ok:'Excluir',danger:true}))return;
 try{const j=await fetch(pcUrl('/excluir'),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({nome})}).then(r=>r.json());
  if(!j.ok){toast(j.erro||'Não consegui excluir',4000);return}toast('Pedido excluído. Ele está na lixeira do Google Drive.',4000);pcJson='';await pcLoad(true)}
 catch(e){toast('Não consegui excluir',4000)}}
function pcBind(){const post=(p,b)=>fetch(pcUrl(p),{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(b||{})}).then(r=>r.json());
 pcBox.querySelector('[data-a=re]')?.addEventListener('click',()=>pcLoad(true));
 pcBox.querySelectorAll('.pc-it').forEach(el=>{const nome=el.dataset.n,a=(pcData?.arquivos||[]).find(x=>x.nome===nome);if(!a)return;const vis=()=>{pcMarca(pcKey(a));el.classList.remove('nv');el.querySelector('.pc-new')?.remove()};
  el.querySelector('[data-a=ver]').onclick=()=>{vis();pcOpen.has(nome)?pcOpen.delete(nome):pcOpen.add(nome);pcJson='';pcPaint()};
  el.querySelector('[data-a=bx]').addEventListener('click',vis);
  const ab=el.querySelector('[data-a=ab]');if(ab)ab.onclick=async()=>{vis();ab.disabled=true;try{const j=await post('/abrir',{nome});if(!j.ok)toast(j.erro||'Não consegui abrir')}catch(e){toast('Não consegui abrir')}setTimeout(()=>{ab.disabled=false},1500)}});
 pcBox.querySelector('[data-a=ap]')?.addEventListener('click',()=>post('/abrir',{}).then(j=>{if(!j.ok)toast(j.erro||'Não consegui abrir')}).catch(()=>{}));
 pcBox.querySelector('[data-a=tr]')?.addEventListener('click',()=>{pcEditing=!pcEditing;pcJson='';pcPaint();pcBox.querySelector('.pc-form input')?.focus()});
 const f=pcBox.querySelector('.pc-form');if(f){const inp=f.querySelector('input'),msg=pcBox.querySelector('.pc-msg');inp.addEventListener('focus',()=>{pcEditing=true});
  f.onsubmit=async e=>{e.preventDefault();msg.textContent='';try{const j=await post('/pasta',{pasta:inp.value});if(!j.ok){msg.textContent=j.erro||'Não deu certo';return}pcEditing=false;pcJson='';await pcLoad(true)}catch(err){msg.textContent='Não deu certo'}}}}
function parseCSV(t){t=t.replace(/^\ufeff/,'');const rows=[];let row=[],c='',q=false;for(let i=0;i<t.length;i++){const ch=t[i];if(q){if(ch==='"'){if(t[i+1]==='"'){c+='"';i++}else q=false}else c+=ch}else if(ch==='"')q=true;else if(ch===';'||ch===','&&!t.includes(';')){row.push(c);c=''}else if(ch==='\n'){row.push(c.replace(/\r$/,''));rows.push(row);row=[];c=''}else c+=ch}
 if(c||row.length){row.push(c.replace(/\r$/,''));rows.push(row)}return rows}
function dlBlob(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),5000)}
function viewFile(fl){const isCsv=fl.name.endsWith('.csv');let body;if(isCsv){const r=parseCSV(fl.text||'');body=`<div class="fv-scroll"><table class="fv-t"><thead><tr>${(r[0]||[]).map(h=>`<th>${esc(h)}</th>`).join('')}</tr></thead><tbody>${r.slice(1).map(x=>`<tr>${x.map(v=>`<td>${esc(v)}</td>`).join('')}</tr>`).join('')||'<tr><td colspan="9">Sem linhas preenchidas</td></tr>'}</tbody></table></div>`}
 else body=`<pre class="fv-pre">${esc(fl.text||'')}</pre>`;
 const m=$(`<div class="m-back"><div class="modal glass fv" role="dialog"><div class="fv-h"><h3>${esc(fl.name)}</h3><button class="nov-x" title="Fechar">×</button></div>${body}<div class="m-btns"><button class="m-btn" data-a="c">Fechar</button><button class="m-btn pri" data-a="s">Baixar</button></div></div></div>`);
 const close=()=>{m.remove();removeEventListener('keydown',k,true)};const k=e=>{if(e.key==='Escape'){e.stopPropagation();close()}};addEventListener('keydown',k,true);
 m.onclick=e=>{if(e.target===m)close()};m.querySelector('.nov-x').onclick=close;m.querySelector('[data-a=c]').onclick=close;
 m.querySelector('[data-a=s]').onclick=()=>dlBlob(new Blob([(isCsv&&!fl.text.startsWith('\ufeff')?'\ufeff':'')+fl.text],{type:(fl.mime||'text/plain')+';charset=utf-8'}),fl.name);document.body.append(m)}
async function zipOrder(fid){const f=store.folder(fid);if(!f)return;const t=$(`<div class="toast glass">Preparando .zip…</div>`);document.body.append(t);
 try{const {default:JSZip}=await import('https://cdn.jsdelivr.net/npm/jszip@3.10.1/+esm');const z=new JSZip();const base=f.name.replace(/[\\/:*?"<>|]+/g,'-');const root=z.folder(base);const used=new Set();
  const uname=n=>{let x=n,i=2;while(used.has(x)){x=n.replace(/(\.[^.]+)?$/,m=>` (${i++})${m}`)}used.add(x);return x};
  for(const fl of f.files||[])root.file(uname(fl.name),(fl.name.endsWith('.csv')&&!fl.text.startsWith('\ufeff')?'\ufeff':'')+fl.text);
  const phs=[...store.photos(fid),...(store.hist(fid)?store.photos(store.histId(fid)):[])];
  for(const p of phs){const u=await store.fullURL(p);if(!u)continue;const b=await (await fetch(u)).blob();let n=p.name||dispName(p);if(!/\.[a-z0-9]{2,5}$/i.test(n))n+=b.type==='image/png'?'.png':'.jpg';root.file(uname(n),b)}
  dlBlob(await z.generateAsync({type:'blob'}),base+'.zip')}catch(e){console.warn(e);toast('Não foi possível gerar o .zip')}finally{t.remove()}}
window.__orders={zipOrder,viewFile,parseCSV};
function techTags(p){const on=techOf(p);return TECH.filter(t=>on.includes(t.k)).map(t=>`<i class="q-tag" title="${t.n}" style="--tc:${t.c};--tf:${t.f||'#fff'}">${t.i}</i>`).join('')}

// ---------- v12: related photos (popover anchored to the photo card) ----------
const CLIP=`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.4 11.1-8.9 8.9a5.5 5.5 0 0 1-7.8-7.8l8.9-8.9a3.7 3.7 0 0 1 5.2 5.2l-8.9 8.9a1.8 1.8 0 0 1-2.6-2.6l8.2-8.2"/></svg>`;
function relBtn(id){const n=store.related(id).length;return`<button class="rel${n?' has':''}${relOpen===id?' open':''}" title="Fotos relacionadas" aria-label="Fotos relacionadas">${CLIP}${n?`<span class="badge">${n}</span>`:''}</button>`}
let relOpen=null;const pop=$(`<div class="rp glass" role="dialog" aria-label="Fotos relacionadas" hidden></div>`);document.body.append(pop);
const relIn=$(`<input type="file" accept="image/*,.svg,.cdr" multiple hidden>`);document.body.append(relIn);relIn.onchange=()=>{if(relOpen)addRel(relOpen,relIn.files);relIn.value=''};
let relBusy=0;
const fileKind=f=>/\.cdr$/i.test(f.name)||/cdr|coreldraw/i.test(f.type)?'cdr':(/\.svg$/i.test(f.name)||f.type==='image/svg+xml')?'svg':f.type.startsWith('image/')?'img':null;
async function svgThumb(file){const u=URL.createObjectURL(file);try{const img=new Image();img.src=u;await img.decode();const w=img.naturalWidth||300,h=img.naturalHeight||300,k=300/Math.max(w,h);
 const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*k));c.height=Math.max(1,Math.round(h*k));const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(img,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.8)}
 catch(e){return null}finally{URL.revokeObjectURL(u)}}
async function addOne(pid,f){const k=fileKind(f);if(k==='img')return store.addRelated(pid,await compress(f),f.name);return store.addRelatedFile(pid,f,k,k==='svg'?await svgThumb(f):null)}
function download(blob,name){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name||'arquivo';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),10000)}
async function downloadRel(r){try{download(await store.original(r),r.name)}catch(e){console.warn(e);toast('Não foi possível baixar o arquivo')}}
function fileLightbox(r){const lb=$(`<div class="lb"><button class="x" title="Fechar">×</button>${r.thumb?`<img src="${r.thumb}" alt="">`:`<div class="lb-file">${CDR_IC}</div>`}<div class="cap">${esc(r.name||'')}</div><button class="m-btn pri lb-dl">Baixar arquivo</button></div>`);
 const close=()=>{lb.remove();document.removeEventListener('keydown',k);if(url)URL.revokeObjectURL(url)};const k=e=>{if(e.key==='Escape')close()};let url=null;
 lb.onclick=e=>{if(e.target===lb||e.target.closest('.x'))close()};lb.querySelector('.lb-dl').onclick=e=>{e.stopPropagation();downloadRel(r)};document.addEventListener('keydown',k);document.body.append(lb);
 if(r.kind==='svg')store.original(r).then(b=>{if(!lb.isConnected)return;url=URL.createObjectURL(new Blob([b],{type:'image/svg+xml'}));lb.querySelector('img').src=url}).catch(()=>{})}
const CDR_IC=`<svg viewBox="0 0 48 56"><path d="M6 2h26l12 12v38a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z" fill="#1b2433" stroke="#5aa6ff" stroke-width="1.6"/><path d="M32 2v12h12" fill="none" stroke="#5aa6ff" stroke-width="1.6"/><circle cx="24" cy="30" r="9" fill="none" stroke="#3ccf6e" stroke-width="2.4"/><path d="M24 21c4 3 4 15 0 18" fill="none" stroke="#3ccf6e" stroke-width="2"/><text x="24" y="50" text-anchor="middle" font-family="Nunito,sans-serif" font-weight="800" font-size="9" fill="#cfe0f5">CDR</text></svg>`;
async function addRel(pid,files){const list=[...files].filter(f=>fileKind(f));if(!list.length)return toast('Selecione arquivos de imagem');relBusy+=list.length;renderRel();let ok=0;
 for(const f of list){try{await addOne(pid,f);ok++}catch(e){console.warn(e)}finally{relBusy--;renderRel()}}
 toast(`${ok} foto${ok===1?'':'s'} relacionada${ok===1?'':'s'} adicionada${ok===1?'':'s'}`)}
function openRel(id){relOpen=id;pop.hidden=false;render();renderRel();paintUnseen()}
function closeRel(){if(!relOpen)return;relOpen=null;pop.hidden=true;document.querySelectorAll('.ph .rel.open').forEach(b=>b.classList.remove('open'))}
function renderRel(){if(!relOpen)return;const p=store.photo(relOpen);if(!p||!document.body.classList.contains('pastas-on')){closeRel();return}
 const rel=store.related(p.id);
 pop.innerHTML=`<div class="rp-h"><b>Fotos relacionadas</b><span class="rp-n">${rel.length}</span><button class="rp-x" title="Fechar">×</button></div>
 <div class="rp-main" title="Ver foto inicial"><img src="${store.photoURL(p)}" alt=""><div><small>Foto inicial</small><div class="rp-nm">${esc(dispName(p))}</div></div></div>
 <div class="rp-grid">${rel.map(r=>`<div class="rp-it${r.kind==='cdr'||(r.kind&&!r.thumb)?' file':''}" data-r="${r.id}" title="${esc(relName(r))}">${r.kind==='cdr'||(r.kind&&!r.thumb)?`<div class="rp-file">${CDR_IC}</div>`:`<img src="${store.photoURL(r)}" alt="">`}<div class="rp-cap">${esc(relName(r))}</div><button class="rp-del" title="Remover">×</button></div>`).join('')}
 ${Array.from({length:relBusy},()=>`<div class="rp-it busy"><span></span></div>`).join('')}
 <button class="rp-add" title="Adicionar fotos relacionadas">${PLUS}<span>Adicionar</span></button></div>
 <div class="rp-hint">${matchMedia('(pointer:coarse)').matches?'Toque em uma foto para ampliar':'Arraste imagens aqui · clique para ampliar'}</div>`;
 pop.querySelector('.rp-x').onclick=closeRel;pop.querySelector('.rp-add').onclick=()=>relIn.click();
 pop.querySelector('.rp-main').onclick=()=>lightbox(p.id);
 pop.querySelectorAll('.rp-it[data-r]').forEach(el=>{const r=store.r.get(el.dataset.r);
  el.onclick=()=>{if(editing)return;if(r.kind==='cdr'||(r.kind&&!r.thumb))downloadRel(r);else if(r.kind==='svg')fileLightbox(r);else lightbox(r)};
  el.querySelector('.rp-del').onclick=async ev=>{ev.stopPropagation();if(await modal({title:'Remover foto relacionada?',text:'Esta foto relacionada será excluída. Esta ação não pode ser desfeita.',ok:'Remover',danger:true})){await store.deleteRelated(r.id);toast('Foto relacionada removida')}}});
 placeRel()}
function placeRel(){if(!relOpen||pop.hidden)return;const b=main.querySelector(`.ph[data-photo="${relOpen}"] .rel`);
 if(matchMedia('(max-width:900px)').matches){pop.classList.add('sheet');pop.style.left=pop.style.top='';return}pop.classList.remove('sheet');
 if(!b){pop.style.left='-9999px';return}const r=b.getBoundingClientRect(),W=pop.offsetWidth,H=pop.offsetHeight;
 let x=r.right+10,y=r.top+r.height/2-46;if(x+W>innerWidth-8)x=r.left-W-140;x=Math.max(8,x);y=Math.max(62,Math.min(y,innerHeight-H-10));pop.style.left=x+'px';pop.style.top=y+'px'}
main.addEventListener('scroll',placeRel,{passive:true});addEventListener('resize',placeRel);
document.addEventListener('mousedown',e=>{if(relOpen&&!pop.contains(e.target)&&!e.target.closest('.rel,.m-back,.lb,.toast,.ctx'))closeRel()});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&relOpen&&!document.querySelector('.m-back,.lb'))closeRel()});
pop.addEventListener('dragover',e=>{if([...e.dataTransfer.types].includes('Files')){e.preventDefault();e.stopPropagation();pop.classList.add('filedrop')}});
pop.addEventListener('dragleave',e=>{if(!pop.contains(e.relatedTarget))pop.classList.remove('filedrop')});
pop.addEventListener('drop',e=>{pop.classList.remove('filedrop');if(relOpen&&e.dataTransfer.files.length){e.preventDefault();e.stopPropagation();addRel(relOpen,e.dataTransfer.files)}});

// ---------- v12: print queue (Firestore printQueue) — photos enter ONLY by dragging a card onto the panel ----------
let qSel=null;const qMobile=()=>matchMedia('(max-width:900px)').matches;
if(qMobile())qp.classList.add('collapsed');
const fmtD=t=>{const d=new Date(t),z=n=>String(n).padStart(2,'0');return`${z(d.getDate())}/${z(d.getMonth()+1)} ${z(d.getHours())}:${z(d.getMinutes())}`};
const baseName=n=>String(n||'Foto').replace(/\.[a-z0-9]{2,5}$/i,'');
const QST=[{k:'fila',l:'Na fila'},{k:'imprimindo',l:'Imprimindo'},{k:'pausado',l:'Pausado'},{k:'impresso',l:'Impresso'}];
const qst=x=>QST.find(s=>s.k===x?.status)||QST[0];
/* v15: status is automatic (hosonsoft-sync) — a read-only badge, no dropdown */
const stBadge=x=>{const s=qst(x);return`<span class="q-st st-${s.k}" title="Status automático (Hosonsoft)">${s.l}</span>`};
/* main row: aggregate of the parts (any part started -> Imprimindo until all printed; a paused part -> Pausado) */
const QRANK={fila:0,imprimindo:1,pausado:1,impresso:2};const rowAgg=x=>{const ps=Array.isArray(x.parts)?x.parts:[];if(!ps.length)return null;const k=ps.map(p=>p.status||'fila');if(k.includes('pausado'))return'pausado';if(k.includes('imprimindo'))return'imprimindo';if(k.every(v=>v==='impresso'))return'impresso';if(k.includes('impresso'))return'imprimindo';return'fila'};/* main-row status: aggregate of the parts, never shown lower than the saved status (same rule as the sync) */const rowStatus=x=>{const cur=x.status||'fila',a=rowAgg(x);if(!a)return cur;return (QRANK[a]??0)>=(QRANK[cur]??0)?a:cur};
const stBtn=x=>stBadge({status:rowStatus(x)});
const ROLE={'costas':'Costas','frente e costas':'Frente e costas','frente':'Frente','manga':'Manga','outro':'Parte'};
/* v15: print length (sync writes lengthMm = height per copy x copies + gaps, as in Hosonsoft's "Area" panel) */
const fmtLen=mm=>!(mm>0)?'':mm<1000?(mm/10).toFixed(1).replace('.',',')+' cm':(mm/1000).toFixed(2).replace('.',',')+' metros';
const lenChip=mm=>mm>0?`<span class="q-len" title="Comprimento de impressão">${fmtLen(mm)}</span>`:'';
/* v15: live progress of the job printing now (machine doc: progress, pass, totalPass, copy, copies, since) */
const LIVE=new Set(['printing','paused','testing']);
function liveFor(name){const m=machineNow();return m&&LIVE.has(m.state)&&m.job&&name&&m.job===name?m:null}
function progTxt(m){const pc=Math.round((m.progress||0)*100);const bits=[pc+'%'];if(m.copies>1&&m.copy!=null)bits.push(`${m.copy}/${m.copies} cópias`);/* v16: completed copies, like PrintExp "Print Copy" */
 const t=m.since?.toMillis?m.since.toMillis():Date.parse(m.since||'');if(t){const mi=Math.max(0,Math.round((Date.now()-t)/60000));bits.push(mi<60?mi+' min':Math.floor(mi/60)+' h '+String(mi%60).padStart(2,'0')+' min')}
 if(m.state==='paused')bits.push('pausado');return bits.join(' · ')}
const progBar=name=>{const m=liveFor(name);if(!m)return'';return`<div class="q-prog${m.state==='paused'?' paused':''}" data-job="${esc(name)}"><div class="q-bar"><i style="width:${Math.round((m.progress||0)*1000)/10}%"></i></div><span class="q-pt">${progTxt(m)}</span></div>`};
function paintProg(){qp.querySelectorAll('.q-prog').forEach(el=>{const m=liveFor(el.dataset.job);if(!m)return;el.classList.toggle('paused',m.state==='paused');el.querySelector('i').style.width=Math.round((m.progress||0)*1000)/10+'%';el.querySelector('.q-pt').textContent=progTxt(m)})}
let progKey='';
const qOpen=new Set((()=>{try{return JSON.parse(sessionStorage.getItem('raglan-q-open')||'[]')}catch{return[]}})());
const subParts=x=>{const ps=Array.isArray(x.parts)?x.parts:[];const main=ps.find(p=>p.main)||ps.find(p=>p.name===x.mainPart)||ps[0];return ps.filter(p=>p!==main)};
const partsBtn=x=>{const sp=subParts(x);if(!sp.length)return'';const o=qOpen.has(x.id);
 return`<button type="button" class="q-pb${o?' open':''}" draggable="false" aria-expanded="${o}" title="Outras partes deste pedido (Hosonsoft)"><svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>${sp.length} parte${sp.length>1?'s':''}${sp.map(p=>`<i class="st-${qst(p).k}"></i>`).join('')}</button>`};
const partsList=x=>{const sp=subParts(x);if(!sp.length||!qOpen.has(x.id))return'';
 return`<div class="q-parts" data-for="${x.id}">${sp.map(p=>`<div class="q-part" title="${esc(p.name)}${p.copies>1?' — '+p.copies+' cópias':''}"><span class="q-prl">${esc(ROLE[p.role]||'Parte')}</span><span class="q-pnm">${esc(p.name)}${lenChip(p.lengthMm)}</span>${stBadge(p)}${progBar(p.name)}</div>`).join('')}</div>`};
const mainPartName=x=>{const ps=Array.isArray(x.parts)?x.parts:[];return(ps.find(p=>p.main)||ps.find(p=>p.name===x.mainPart)||ps[0])?.name||''};
/* v15: machine overlay — Limpando / Imprimindo teste pós limpeza; ignored when the sync is offline (updatedAt > 2 min) */
const MLOCK={cleaning:{t:'Limpando',s:'Limpeza da cabeça em andamento'},testing:{t:'Imprimindo teste pós limpeza',s:''}};
const MSTALE=120000;
function machineNow(){const m=store.machine;if(!m)return null;const u=m.updatedAt;const t=u?.toMillis?u.toMillis():u?.seconds?u.seconds*1000:typeof u==='number'?u:Date.parse(u||'')||0;return t&&Date.now()-t<=MSTALE?m:null}
function paintMachine(){const mm=machineNow();const k=mm&&LIVE.has(mm.state)?mm.state+'|'+mm.job:'';if(k!==progKey){progKey=k;if(qp.querySelector('.q-list')){renderQueue();return}}paintProg();qp.querySelector('.h-dot')?.classList.toggle('on',!!mm);const m=mm;const L=m&&MLOCK[m.state];qp.classList.toggle('q-locked',!!L);qp.dataset.machine=m?m.state:'offline';
 const b=qp.querySelector('.q-banner'),c=qp.querySelector('.q-mchip');if(!b)return;b.hidden=!L;if(c)c.hidden=!L;if(!L)return;
 const pct=m.state==='testing'&&(m.totalPass||m.totalPasses)>0?Math.round((m.progress||0)*100)+'%':'';
 b.querySelector('b').textContent=L.t;b.querySelector('small').textContent=m.state==='testing'?[m.job,pct].filter(Boolean).join(' · '):L.s;c.textContent=m.state==='cleaning'?'Limpando':'Teste';c.className='q-mchip m-'+m.state}
store.onMachine(paintMachine);setInterval(paintMachine,10000);

/* v17: "Na impressora (Hosonsoft)" — the PrintExp print list as published by hosonsoft-sync (machine/hosonsoft-fila), shown
   in every folder's queue panel even when nothing from the site was added to the queue. Read-only. */
const tsMs=u=>u?.toMillis?u.toMillis():u?.seconds?u.seconds*1000:typeof u==='number'?u:Date.parse(u||'')||0;
let hsOpen=localStorage.getItem('raglan-hs-open')!=='0',hsDone=sessionStorage.getItem('raglan-hs-done')==='1';
function hsRow(j,i){const nm=String(j.name||'').replace(/\.prt$/i,'');const st=QST.some(x=>x.k===j.status)?j.status:'fila';
 return`<div class="h-row${st==='impresso'?' done':''}" title="${esc(nm)}${j.folder?'\nPasta: '+esc(j.folder):''}"><span class="q-i">${i}</span><div class="q-tx"><div class="q-nm">${esc(nm)}</div><div class="q-sub">${j.folder?`<span>${esc(j.folder)}</span>`:''}${j.copies>1?`<span class="h-cp">${j.copies} cópias</span>`:''}${lenChip(j.lengthMm)}${j.linked?'<span class="h-link" title="Este trabalho também está na fila do site">no site</span>':''}</div></div>${stBadge({status:st})}${progBar(nm)}</div>`}
function hsHTML(){if(store.kind!=='firebase')return'';const L=store.plist,on=!!machineNow();
 const jobs=Array.isArray(L?.jobs)?L.jobs:[];const act=jobs.filter(j=>j.status!=='impresso'),done=jobs.filter(j=>j.status==='impresso');
 const tot=act.reduce((a,j)=>a+(j.lengthMm>0?j.lengthMm:0),0);const up=tsMs(L?.updatedAt);
 const body=!L?`<div class="h-empty">A lista da impressora aparece aqui quando a sincronização do PC da impressora estiver ligada.</div>`
  :`${act.length?act.map((j,i)=>hsRow(j,i+1)).join(''):'<div class="h-empty">Nenhum trabalho aguardando na impressora.</div>'}
   ${done.length?`<button type="button" class="h-more">${hsDone?'Ocultar':'Mostrar'} ${done.length} já impresso${done.length>1?'s':''}</button>${hsDone?done.map((j,i)=>hsRow(j,act.length+i+1)).join(''):''}`:''}
   <div class="h-foot">${tot>0?`<span>Total aguardando</span><b>${fmtLen(tot)}</b>`:''}<small>${on?'ao vivo':'sincronização desligada'}${up?' · atualizado '+fmtD(up):''}</small></div>`;
 return`<div class="q-hs${hsOpen?'':' closed'}"><button type="button" class="h-head" aria-expanded="${hsOpen}"><i class="h-dot${on?' on':''}"></i><b>Na impressora</b><span class="q-n">${L?act.length+' aguardando':''}</span><svg viewBox="0 0 10 6" aria-hidden="true"><path d="M1 1l4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg></button><div class="h-list">${body}</div></div>`}
function hsWire(){const h=qp.querySelector('.q-hs');if(!h)return;h.querySelector('.h-head').onclick=e=>{e.stopPropagation();hsOpen=!hsOpen;localStorage.setItem('raglan-hs-open',hsOpen?'1':'0');renderQueue()};
 const m=h.querySelector('.h-more');if(m)m.onclick=e=>{e.stopPropagation();hsDone=!hsDone;sessionStorage.setItem('raglan-hs-done',hsDone?'1':'0');renderQueue()}}
store.onPList(()=>{if(!document.body.classList.contains('pastas-on'))return;if(editing){pendingRender=true;return}renderQueue()});
function renderQueue(){const items=store.queueIn(cur);const sc=qp.querySelector('.q-list')?.scrollTop||0;
 qp.innerHTML=`<div class="q-head"><h2>Fila de impressão</h2><span class="q-mchip" hidden></span><span class="q-n">${items.length} ${items.length===1?'item':'itens'}</span><span class="q-chev"></span></div>
 <div class="q-body"><div class="q-banner" hidden role="status" aria-live="polite"><span class="q-spin"></span><div><b></b><small></small></div></div><div class="q-cols"><span>Nome</span><span>Status</span></div><div class="q-list">${items.map((x,i)=>{const p=store.photo(x.photoId);const f=store.folder(p.folderId);
  return`<div class="q-row${qSel===x.id?' sel':''}" draggable="true" data-q="${x.id}" title="${esc(dispName(p))}${p.note?'\n'+esc(p.note):''}"><span class="q-i">${i+1}</span><img class="q-th" loading="lazy" decoding="async" src="${store.photoURL(p)}" alt=""><div class="q-tx"><div class="q-nm">${esc(dispName(p))}</div><div class="q-sub">${techTags(p)}<span>${esc(fName(p.folderId))}</span></div><div class="q-dt">${fmtD(x.addedAt)}${lenChip(x.lengthMm)}${partsBtn(x)}</div></div>${stBtn(x)}<button class="q-x" title="Remover da fila">×</button>${progBar(mainPartName(x))}</div>${partsList(x)}`}).join('')}</div>
 ${hsHTML()}
 ${(()=>{const t=items.reduce((a,x)=>a+(x.lengthMm>0?x.lengthMm:0),0);const n=items.filter(x=>!(x.lengthMm>0)).length;return t>0?`<div class="q-foot"><span>Total da fila</span><b>${fmtLen(t)}</b>${n?`<small>${n} sem medida</small>`:''}</div>`:''})()}
 <div class="q-empty${items.length?' hide':''}${store.plist?' small':''}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9V3h12v6"/><rect x="3" y="9" width="18" height="8" rx="2"/><path d="M6 14h12v7H6z"/></svg>Arraste fotos para cá para adicioná-las à fila${matchMedia('(pointer:coarse)').matches?' (toque e segure a foto)':''}.</div></div>
 <button type="button" class="q-ai" title="Abre um chat de IA rápido e descartável. Ao fechar, a conversa some.">${AIC_IC}<span>Chat rápido de IA</span></button>`;
 qp.querySelector('.q-list').scrollTop=sc;hsWire();paintMachine();
 qp.querySelector('.q-ai').onclick=e=>{e.stopPropagation();openQuickAI()};
 qp.querySelector('.q-head').onclick=()=>{if(qMobile()){qp.classList.toggle('collapsed');if(!qp.classList.contains('collapsed')&&!chatEl.classList.contains('collapsed'))chatEl.classList.add('collapsed')}};
 qp.querySelectorAll('.q-row').forEach(row=>{const x=store.q.get(row.dataset.q);
  row.onclick=e=>{if(e.target.closest('.q-x,.q-pb')||editing||qp.classList.contains('q-locked'))return;qSel=qSel===x.id?null:x.id;qp.querySelectorAll('.q-row').forEach(r=>r.classList.toggle('sel',r.dataset.q===qSel))};
  row.ondblclick=()=>lightbox(x.photoId);
  const pb=row.querySelector('.q-pb');if(pb){pb.onclick=e=>{e.stopPropagation();if(qOpen.has(x.id))qOpen.delete(x.id);else qOpen.add(x.id);sessionStorage.setItem('raglan-q-open',JSON.stringify([...qOpen]));renderQueue()};
   pb.addEventListener('pointerdown',e=>{e.stopPropagation();row.draggable=false;const r=()=>{row.draggable=true;removeEventListener('pointerup',r,true);removeEventListener('pointercancel',r,true)};addEventListener('pointerup',r,true);addEventListener('pointercancel',r,true)})}
  row.querySelector('.q-x').onclick=async e=>{e.stopPropagation();await store.dequeue(x.id);toast('Removido da fila')};
  dragSource(row,{type:'q',id:x.id})})}
function qClear(){qp.classList.remove('q-hot');qp.querySelectorAll('.q-ins,.q-ins-end').forEach(x=>x.classList.remove('q-ins','q-ins-end'))}
function qBefore(y){for(const r of qp.querySelectorAll('.q-row')){const b=r.getBoundingClientRect();if(y<b.top+b.height/2)return r}return null}
function qMark(y){qClear();qp.classList.add('q-hot');const r=qBefore(y);if(r)r.classList.add('q-ins');else qp.querySelector('.q-list')?.classList.add('q-ins-end')}
async function qDrop(item,y){const before=qBefore(y);const items=store.queueIn(cur);const bi=before?items.findIndex(x=>x.id===before.dataset.q):items.length;
 const list=item.type==='q'?items.filter(x=>x.id!==item.id):items;const idx=item.type==='q'?list.findIndex(x=>x.id===before?.dataset.q):bi;const at=idx<0?list.length:idx;
 const prev=list[at-1]?.order,next=list[at]?.order;const order=prev==null&&next==null?1:prev==null?next-1:next==null?prev+1:(prev+next)/2;
 try{if(item.type==='photo'){if(store.queued(item.id))return toast('Esta foto já está na fila');await store.toQueue(item.id,order);toast('Adicionado à fila de impressão')}
  else if(item.type==='q'&&before?.dataset.q!==item.id)await store.reorderQueue(item.id,order)}catch(e){console.warn(e);toast('Não foi possível atualizar a fila')}}
qp.addEventListener('dragover',e=>{if(drag&&(drag.type==='photo'||drag.type==='q')){e.preventDefault();e.dataTransfer.dropEffect='move';qMark(e.clientY)}});
qp.addEventListener('dragleave',e=>{if(!qp.contains(e.relatedTarget))qClear()});
qp.addEventListener('drop',e=>{const d=drag;qClear();if(!d||(d.type!=='photo'&&d.type!=='q'))return;e.preventDefault();e.stopPropagation();drag=null;qDrop(d,e.clientY)});
window.__pastasQueue={qDrop};
dropTarget(main,'__here');
store.onChange(k=>{if(k==='note')return;if(editing){pendingRender=true;return}if(document.body.classList.contains('pastas-on')){render();renderQueue();renderRel();paintUnseen()}});

// ---------- tab routing (hash) ----------
function route(){const h=location.hash;const on=h.startsWith('#/pastas');document.body.classList.toggle('pastas-on',on);
 document.querySelectorAll('.ttab').forEach(t=>t.classList.toggle('sel',t.dataset.tab===(on?'pastas':'mockup')));
 if(on){cur=h.split('/')[2]||null;render();renderQueue();renderRel();paintUnseen()}else{closeRel();dispatchEvent(new Event('resize'))}}
document.querySelectorAll('.ttab').forEach(t=>t.onclick=()=>{location.hash=t.dataset.tab==='pastas'?(cur?'#/pastas/'+cur:'#/pastas'):'#/mockup'});
addEventListener('hashchange',route);route();

// ---------- v13: phones — queue drawer height for the chat offset, on-screen keyboard (visualViewport) ----------
{const de=document.documentElement;const setQ=()=>{const r=qp.getBoundingClientRect();de.style.setProperty('--qh',(getComputedStyle(qp).display==='none'?0:Math.round(r.height))+'px')};if(window.ResizeObserver)new ResizeObserver(setQ).observe(qp);setQ();store.onChange(()=>requestAnimationFrame(setQ));addEventListener('hashchange',()=>requestAnimationFrame(setQ));
 const vv=window.visualViewport;if(vv){const kb=()=>{const h=Math.max(0,innerHeight-vv.height-vv.offsetTop);const open=h>80&&matchMedia('(max-width:900px)').matches;de.style.setProperty('--kb',h+'px');document.body.classList.toggle('kb-open',open);
   if(open){const a=document.activeElement;if(a&&a.matches('textarea,input')&&!a.closest('.chat'))setTimeout(()=>a.scrollIntoView({block:'center',behavior:'smooth'}),60)}};vv.addEventListener('resize',kb,{passive:true});vv.addEventListener('scroll',kb,{passive:true})}}

// ---------- v18w: Sublimação no visualizador — conta-gotas, desenho da camiseta para pintar, IA por parte (Manga/Frente/Costas/Imagem) e "Pintar no Corel" ----------
/* Desenho: Camisa.svg da Eliane (CorelDRAW). Cada região é uma parte do gabarito do Corel. Visão Frente: manga da esquerda da tela = manga DIREITA (de quem veste); na visão Costas, invertido. */
const CAMISA_P={"contorno":"M2389.65 145.71c62.23,0 126.61,-4.42 193.14,-13.24 138.81,-18.33 276.86,-57.45 398.27,-132.46 87.87,39.45 190.35,84.92 283.86,120.97 181.83,70 346.53,134.51 494.07,193.52 26.15,10.47 66.92,29.09 122.29,55.86 45.7,22.1 88.98,46.34 129.84,72.72 52.31,53.51 96.26,106.24 131.86,158.18 74.3,108.48 144.52,220.63 210.65,336.44 151.23,264.82 293.25,538.75 426.06,821.81 -208.68,140.22 -426.72,265.73 -654.11,376.54 -43.95,21.41 -83.89,39.65 -119.83,54.72 -15.05,6.29 -17.45,-2.13 -25.82,-14.44 -68.87,-101.51 -133.96,-203.41 -195.28,-305.69 -0.02,-0.01 -0.04,-0.02 -0.06,-0.02 -0.05,0 -0.09,0.03 -0.1,0.07 -2.19,926.7 2.52,1853.95 0,2781.91 -30.75,0.27 -495,0.22 -1394.34,0.27 -899.4,0.11 -1363.6,0.28 -1394.4,0 -2.68,-927.96 1.81,-1855.2 -0.55,-2781.9 -0.01,-0.05 -0.06,-0.07 -0.1,-0.07 -0.02,0 -0.04,0.01 -0.06,0.02 -61.28,102.28 -126.35,204.2 -195.22,305.74 -8.37,12.31 -10.78,20.74 -25.83,14.44 -35.93,-15.07 -75.87,-33.3 -119.82,-54.71 -227.43,-110.74 -445.49,-236.2 -654.17,-376.38 132.74,-283.09 274.7,-557.07 425.9,-821.92 66.1,-115.81 136.28,-227.98 210.54,-336.49 35.6,-51.94 79.56,-104.67 131.86,-158.18 40.85,-26.37 84.11,-50.63 129.78,-72.77 55.37,-26.77 96.13,-45.4 122.29,-55.86 147.55,-59.06 312.24,-123.6 494.07,-193.63 93.45,-36.06 195.93,-81.58 283.8,-121.03 121.41,75.01 259.51,114.08 398.32,132.41 66.53,8.79 130.9,13.19 193.09,13.19zm-614.22 -82.67l-101 45.74c36.77,146.69 120.54,278.11 240.36,370.86 97.72,75.61 216.07,130.33 340.32,148.71 218.37,32.28 428.25,-11.54 601.59,-143.52 124.93,-95.09 208.37,-220.77 250.32,-377.04l-102.48 -46.83c-30.46,121.03 -88.93,220.88 -175.41,299.56 -66.57,60.59 -146.16,105.34 -238.77,134.27 -83.17,25.99 -170.66,31.52 -255.46,26.76 -117.6,-6.64 -225.11,-43.22 -322.54,-109.76 -105.2,-71.82 -179.08,-171.6 -221.65,-299.34 -4.67,-13.97 -9.76,-30.44 -15.27,-49.41zm615.1 411.84c258.52,-0.44 484.06,-143.52 560.55,-401.6 -175.52,91.04 -368.99,121.36 -561.04,121.68 -191.99,0.27 -385.57,-29.38 -561.37,-119.83 77.31,257.82 303.28,400.18 561.86,399.75zm-0.66 4135.49c448.66,0 897.16,-0.22 1345.48,-0.66 -0.58,-1027.28 -0.75,-1962.96 -0.49,-2807.02 0,-37.5 -1.55,-72.66 -4.65,-105.49 -5.4,-57.09 -9.3,-113.39 -11.71,-168.9 -8.83,-205.03 12.75,-406.93 64.73,-605.69 40.6,-155.06 107.02,-305.03 184.44,-450.74 -108.61,-66.04 -223.02,-111.45 -337.04,-155.72 -216.71,-84.19 -376.98,-146.91 -480.83,-188.16 -37.46,138.65 -104.07,252.85 -199.82,342.62 -154.68,144.99 -348.81,215.74 -560.11,215.74 -211.36,0 -405.43,-70.74 -560.17,-215.74 -95.72,-89.77 -162.3,-203.98 -199.76,-342.62 -103.85,41.26 -264.12,103.98 -480.83,188.16 -114.02,44.26 -228.43,89.68 -337.04,155.72 77.42,145.7 143.84,295.68 184.44,450.74 51.98,198.76 73.55,400.66 64.73,605.69 -2.41,55.52 -6.31,111.82 -11.71,168.9 -3.1,32.83 -4.65,67.99 -4.65,105.49 0.25,844.06 0.09,1779.74 -0.49,2807.02 448.37,0.44 896.86,0.66 1345.48,0.66zm-1606.75 -4113.44c-59.26,64.02 -114.19,137.11 -162.01,212.07 -180.72,283.53 -342.19,588.4 -496.97,898.25 241.13,144.34 483.4,279.54 727.65,404.01 57.12,-86.45 108.59,-171.37 154.4,-254.75 10.76,-97.25 17,-190.15 18.71,-278.72 2.46,-127.7 -8.59,-250.1 -28.67,-376.54 -34.03,-214.15 -109.65,-414.68 -213.11,-604.32zm3143.68 1514.83c242.2,-124.53 484.7,-259.51 727.48,-404.94 -126.86,-258.29 -262.08,-508.39 -405.65,-750.3 -70.8,-119.33 -144.39,-235.49 -231.99,-338.41 -6.82,-8.03 -13.77,-15.01 -20.84,-20.96 -56.94,111.95 -100.02,209.34 -129.24,292.18 -81.96,232.43 -118.75,475.56 -110.36,729.4 2.85,85.46 8.83,165.09 17.95,238.88 48.59,88.02 99.47,172.73 152.65,254.15zm-3519.13 -58.16c128.72,71.38 249.81,133.21 363.25,185.48l55.97 -87.05c-130.33,-66.49 -252.34,-131.28 -366.04,-194.35 -113.66,-63.03 -233.19,-132.24 -358.6,-207.64l-44.21 93.56c104.4,68.58 220.94,138.57 349.63,209.99zm3964.12 -0.44c128.32,-71.38 244.54,-141.33 348.64,-209.83l-44.21 -93.29c-125.04,75.29 -244.25,144.45 -357.61,207.48 -113.33,63.03 -234.98,127.78 -364.95,194.24l55.92 86.78c113.11,-52.23 233.85,-114.02 362.21,-185.37z","gola":"M1775.43 63.03c5.51,18.97 10.6,35.44 15.27,49.41 42.57,127.74 116.45,227.52 221.65,299.34 97.43,66.53 204.94,103.12 322.54,109.76 84.81,4.76 172.3,-0.77 255.46,-26.76 92.61,-28.93 172.2,-73.68 238.77,-134.27 86.49,-78.68 144.96,-178.53 175.41,-299.56l102.48 46.83c-41.95,156.26 -125.39,281.94 -250.32,377.04 -173.34,131.97 -383.22,175.8 -601.59,143.52 -124.25,-18.38 -242.6,-73.1 -340.32,-148.71 -119.83,-92.74 -203.59,-224.17 -240.36,-370.86l101 -45.74z","dentro":"M2390.04 194.95c192.05,-0.33 385.52,-30.64 561.04,-121.68 -76.49,258.09 -302.02,401.17 -560.55,401.6 -258.58,0.44 -484.55,-141.93 -561.86,-399.75 175.8,90.44 369.38,120.1 561.37,119.83z","corpo":"M2389.87 686.34c211.31,0 405.44,-70.74 560.11,-215.74 95.75,-89.77 162.36,-203.98 199.82,-342.62 103.85,41.26 264.12,103.98 480.83,188.16 114.02,44.26 228.43,89.68 337.04,155.72 -77.42,145.7 -143.84,295.68 -184.44,450.74 -51.98,198.76 -73.55,400.66 -64.73,605.69 2.41,55.52 6.31,111.82 11.71,168.9 3.1,32.83 4.65,67.99 4.65,105.49 -0.25,844.06 -0.09,1779.74 0.49,2807.02 -448.33,0.44 -896.82,0.66 -1345.48,0.66 -448.62,0 -897.12,-0.22 -1345.48,-0.66 0.58,-1027.28 0.75,-1962.96 0.49,-2807.02 0,-37.5 1.55,-72.66 4.65,-105.49 5.4,-57.09 9.3,-113.39 11.71,-168.9 8.83,-205.03 -12.75,-406.93 -64.73,-605.69 -40.6,-155.06 -107.02,-305.03 -184.44,-450.74 108.61,-66.04 223.02,-111.45 337.04,-155.72 216.7,-84.19 376.98,-146.91 480.83,-188.16 37.46,138.65 104.05,252.85 199.76,342.62 154.73,144.99 348.81,215.74 560.17,215.74z","mangaL":"M621.12 708.99c47.82,-74.96 102.75,-148.06 162.01,-212.07 103.47,189.64 179.08,390.17 213.11,604.32 20.08,126.44 31.13,248.84 28.67,376.54 -1.71,88.56 -7.95,181.47 -18.71,278.72 -45.81,83.38 -97.28,168.3 -154.4,254.75 -244.25,-124.48 -486.52,-259.67 -727.65,-404.01 154.79,-309.85 316.25,-614.72 496.97,-898.25z","mangaR":"M3926.81 2011.74c-53.18,-81.42 -104.07,-166.13 -152.65,-254.15 -9.12,-73.79 -15.1,-153.42 -17.95,-238.88 -8.39,-253.84 28.4,-496.97 110.36,-729.4 29.22,-82.84 72.3,-180.23 129.24,-292.18 7.08,5.95 14.02,12.93 20.84,20.96 87.6,102.92 161.19,219.08 231.99,338.41 143.57,241.91 278.79,492.01 405.65,750.3 -242.79,145.43 -485.28,280.41 -727.48,404.94z","ribL":"M460.86 1857.67c113.7,63.07 235.71,127.85 366.04,194.35l-55.97 87.05c-113.44,-52.27 -234.53,-114.1 -363.25,-185.48 -128.69,-71.42 -245.23,-141.42 -349.63,-209.99l44.21 -93.56c125.41,75.4 244.94,144.61 358.6,207.64z","ribR":"M4371.8 1953.14c-128.36,71.35 -249.1,133.14 -362.21,185.37l-55.92 -86.78c129.96,-66.46 251.61,-131.21 364.95,-194.24 113.37,-63.03 232.57,-132.19 357.61,-207.48l44.21 93.29c-104.1,68.5 -220.32,138.45 -348.64,209.83z"};
const SUB_PROMPTS_PADRAO={"manga":"Analise a imagem enviada, que mostra uma camiseta. Extraia apenas a estampa da manga esquerda, incluindo a cor base e todos os grafismos (pinceladas, riscos e respingos), como um painel plano no formato da manga (molde de sublimação), reto, de frente, sem distorção, perspectiva, curvatura, dobras, costuras, tecido, sombras ou reflexos. Ignore o restante da camiseta e o fundo do mockup. Mantenha exatamente as mesmas cores, posições, formas, gradientes, texturas e efeitos de luz da estampa, sem inventar, corrigir ou adicionar elementos. Se parte da estampa estiver oculta ou inclinada, reconstrua apenas o que for visível, continuando os grafismos na mesma direção, sem criar elementos novos.","frente":"Analise a imagem enviada, que mostra uma camiseta. Extraia apenas a estampa da frente da camiseta, incluindo a cor base e todos os grafismos (pinceladas, riscos e respingos), como um painel plano no formato da peça (molde de sublimação), de frente, sem distorção, perspectiva, dobras, costuras, gola, tecido, sombras ou reflexos. Ignore as mangas, as outras partes da camiseta e o fundo do mockup. Se houver uma imagem central na estampa (animal, personagem, logo ou texto), remova-a completamente e preencha o espaço apenas com a cor base e a continuação dos grafismos vizinhos, na mesma direção, sem criar elementos novos. Mantenha exatamente as mesmas cores, posições, formas, gradientes, texturas e efeitos de luz dos grafismos, sem inventar, corrigir ou adicionar elementos.","costas":"Analise a imagem enviada, que mostra uma camiseta. Extraia apenas a estampa da costas da camiseta, incluindo a cor base e todos os grafismos (pinceladas, riscos e respingos), como um painel plano no formato da peça (molde de sublimação), de frente, sem distorção, perspectiva, dobras, costuras, gola, tecido, sombras ou reflexos. Ignore as mangas, as outras partes da camiseta e o fundo do mockup. Se houver uma imagem central na estampa (animal, personagem, logo ou texto), remova-a completamente e preencha o espaço apenas com a cor base e a continuação dos grafismos vizinhos, na mesma direção, sem criar elementos novos. Mantenha exatamente as mesmas cores, posições, formas, gradientes, texturas e efeitos de luz dos grafismos, sem inventar, corrigir ou adicionar elementos.","imagem":"Analise a imagem enviada. Se for uma foto ou um mockup de camiseta, extraia apenas a imagem central da estampa (animal, personagem ou ilustração principal), planificada, de frente e sem distorção, perspectiva, dobras, tecido, sombras ou reflexos do produto. Remova todos os grafismos, pinceladas, respingos e a cor base da camiseta que estiverem ao redor, mantendo somente a ilustração principal com seu contorno completo. Se o mockup mostrar frente e costas, use a imagem das costas. Mantenha exatamente as mesmas cores, formas, detalhes, gradientes, texturas e efeitos de luz da ilustração, sem inventar, corrigir ou adicionar elementos. Se parte da ilustração estiver oculta por dobras ou sobreposição, reconstrua apenas o que for visível, sem imaginar o restante."};
const SUB_PARTES={frente:'Frente',costas:'Costas',mangaDir:'Manga direita',mangaEsq:'Manga esquerda',ribanaDir:'Ribana manga direita',ribanaEsq:'Ribana manga esquerda',gola:'Gola'};
const SUB_LOGOS=[['1','Peito direito','P. dir'],['2','Peito esquerdo','P. esq'],['3','Manga esquerda','M. esq'],['4','Manga direita','M. dir']];
const isSubItem=p=>!!p&&!p.resKind&&!p.parentId&&techOf(p).includes('sublimacao');
function subPrompts(){let o={};try{o=JSON.parse(localStorage.getItem('jc-sub-prompts')||'{}')||{}}catch(e){}const r={};for(const k of SUB_KINDS)r[k]=typeof o[k]==='string'&&o[k].trim()?o[k]:SUB_PROMPTS_PADRAO[k];return r}
function subRegiao(vista){const f=vista!=='costas';return{gola:'gola',dentro:'frente',corpo:f?'frente':'costas',mangaL:f?'mangaDir':'mangaEsq',mangaR:f?'mangaEsq':'mangaDir',ribL:f?'ribanaDir':'ribanaEsq',ribR:f?'ribanaEsq':'ribanaDir'}}
const hex2=n=>n.toString(16).padStart(2,'0');
function subEditorPrompts(){const cur=subPrompts();const m=$(`<div class="m-back sub-pe-back"><div class="modal glass sub-pe" role="dialog" aria-labelledby="sub-pe-t"><h3 id="sub-pe-t">Prompts da sublimação</h3>
 ${SUB_KINDS.map(k=>`<label class="sub-pe-l">${SUB_LBL[k]}<textarea data-k="${k}" rows="5" spellcheck="false">${esc(cur[k])}</textarea></label>`).join('')}
 <div class="m-btns"><button type="button" class="m-btn" data-a="r" title="Volta os 4 textos para o padrão (só vale depois de Salvar)">Restaurar padrão</button><button type="button" class="m-btn" data-a="c">Cancelar</button><button type="button" class="m-btn pri" data-a="s">Salvar</button></div></div></div>`);
 const done=()=>{m.remove();document.removeEventListener('keydown',key,true)};const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();done()}};
 m.addEventListener('mousedown',e=>{if(e.target===m)done()});m.querySelector('[data-a=c]').onclick=done;
 m.querySelector('[data-a=r]').onclick=()=>m.querySelectorAll('textarea').forEach(t=>t.value=SUB_PROMPTS_PADRAO[t.dataset.k]);
 m.querySelector('[data-a=s]').onclick=()=>{const o={};m.querySelectorAll('textarea').forEach(t=>{const v=t.value.trim();if(v&&v!==SUB_PROMPTS_PADRAO[t.dataset.k])o[t.dataset.k]=v});localStorage.setItem('jc-sub-prompts',JSON.stringify(o));toast('Prompts salvos neste aparelho');done()};
 document.addEventListener('keydown',key,true);document.body.append(m)}
async function runSubIA(p,kind,onPaint){if(aiBlocked())return;const key=p.id+'|'+kind;if(editing||!p||SUB_BUSY.has(key))return;
 const BR=bridgeBase(),fT=bridgeFetch(BR),text=subPrompts()[kind];
 const stt={st:'envio',n:0,cancel:false,job:null,post:null};SUB_STATE.set(key,stt);SUB_BUSY.add(key);const paint=()=>{paintRes(p.id);onPaint&&onPaint()};paint();/* v18z: estado (na fila / gerando) e cancelar */
 try{const src=store.fullURL?await store.fullURL(p):store.photoURL(p);let blob=await (await fetch(src)).blob();
  if(blob.size>12e6){const bm=await createImageBitmap(blob),s=Math.min(1,2560/Math.max(bm.width,bm.height)),cv=document.createElement('canvas');cv.width=Math.round(bm.width*s);cv.height=Math.round(bm.height*s);const x=cv.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,cv.width,cv.height);x.drawImage(bm,0,0,cv.width,cv.height);blob=await new Promise(r=>cv.toBlob(r,'image/jpeg',.92))}
  /* cartão novo a cada clique => conversa NOVA no ChatGPT */
  let r;try{r=await fT(BR+'/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({card:'sub-'+kind+'-'+p.id+'-'+Date.now().toString(36),cardName:dispName(p)+' - '+SUB_LBL[kind],provider:'gpt',text,images:[await asDataURL(blob)],ref:null})},60000)}catch(e){throw new Error('O programa do PC (JC Chat Bridge) não respondeu. Ligue o PC ou rode o INSTALAR.bat.')}
  const j=await r.json();if(!j.ok)throw new Error(j.error||'Falha ao enviar para a IA');
  stt.job=j.job;stt.post=()=>fT(BR+'/cancelar',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({job:j.job})},8000).catch(()=>{});if(stt.cancel){stt.post();throw new Error(SUB_CANCEL)}
  const t0=Date.now();let s,nf=0;for(;;){await new Promise(r=>setTimeout(r,1000));if(stt.cancel)throw new Error(SUB_CANCEL);try{s=await (await fT(BR+'/job?id='+j.job,{cache:'no-store'},5000)).json()}catch(e){if(Date.now()-t0>900000)throw new Error('A IA demorou demais.');continue}
   /* v18z: o programa reiniciou e não conhece mais o pedido: avisa em vez de esperar 15 min */if(s&&s.ok===false&&!s.status){if(++nf>=3)throw new Error('O programa do PC não achou este pedido (foi reiniciado?). Clique de novo.')}else nf=0;
   const ns=s.status==='fila'?'fila':'rodando';if(ns!==stt.st||(s.aFrente||0)!==stt.n){stt.st=ns;stt.n=s.aFrente||0;paint()}
   if(s.status==='pronto'||s.status==='erro')break;if(Date.now()-t0>900000)throw new Error('A IA demorou demais.')}
  if(stt.cancel)throw new Error(SUB_CANCEL);if(s.status==='erro'){if(s.code==='cancelado')throw new Error(SUB_CANCEL);throw new Error(s.error||'A IA não conseguiu responder')}
  const imgs=(s.reply&&s.reply.imgs)||[];if(!imgs.length){toast(`${SUB_LBL[kind]}: a IA respondeu sem imagem`);return}
  const fid=(store.homeOf&&store.homeOf(p.id))||p.folderId,base=baseName(p.title||p.name||'Foto');let n=0;
  for(const u of imgs.slice(0,4)){const b=await (await fT(/^(https?:|data:|blob:)/.test(u)?u:BR+u,{},60000)).blob();const ext=(b.type.split('/')[1]||'png').replace('jpeg','jpg').replace(/[^a-z0-9]/g,'')||'png';n++;await store.addPhoto(fid,b,`${base}_${SUB_LBL[kind]}${n>1?n:''}.${ext}`,b.size,{parentId:p.id,resKind:'sub-'+kind})}
  toast(`${SUB_LBL[kind]}: ${n} imagem${n===1?'':'ns'} nova${n===1?'':'s'} na linha da original`,6000)}
 catch(err){if(err&&err.message===SUB_CANCEL)toast(SUB_LBL[kind]+': cancelado');else{console.warn('IA sublimação:',err);toast(SUB_LBL[kind]+': '+(err&&err.message||'não deu certo'))}}
 finally{SUB_BUSY.delete(key);SUB_STATE.delete(key);paint()}}
function cancelSubIA(key){const x=SUB_STATE.get(key);if(!x)return;x.cancel=true;if(x.post)x.post()}/* v18z: libera o botão na hora e manda o programa do PC parar (ou tirar da fila) */

/* v18ai: escolher qual documento ABERTO do CorelDRAW o Enviar edita. Lembrado neste aparelho. */
const ALVO_COREL_KEY='jc-corel-enviar-doc';
function lerAlvoCorel(){try{const j=JSON.parse(localStorage.getItem(ALVO_COREL_KEY)||'null');if(j&&j.arquivo)return j}catch(e){}return null}
function gravarAlvoCorel(d){if(!d||!d.arquivo)localStorage.removeItem(ALVO_COREL_KEY);else localStorage.setItem(ALVO_COREL_KEY,JSON.stringify({arquivo:d.arquivo,titulo:d.titulo||''}))}
function nomeAlvoCorel(d){const n=(d&&(d.titulo||d.arquivo))||'';return String(n).replace(/^.*[\\/]/,'').replace(/\.cdr$/i,'')||'Padrão'}
function normCaminhoCorel(p){return String(p||'').replace(/\//g,'\\').replace(/\\+$/,'').toLowerCase()}
const ORIGINAL_GABARITO='c:\\users\\beb\\desktop\\pedidos de sublimação\\gabaritos\\gabarito - auto - tradicional (nomes fora molde - corrigido).cdr';
function ehGabaritoOriginal(arquivo){const n=normCaminhoCorel(arquivo);if(!n)return false;if(n===ORIGINAL_GABARITO)return true;return /\\gabaritos\\[^\\]+$/i.test(n)}
async function listarDocsCorelSite(){const BR=bridgeBase();const r=await bridgeFetch(BR)(BR+'/corel/documentos',{cache:'no-store'},20000);const j=await r.json();
 const docs=Array.isArray(j.documentos)?j.documentos:(j.documentos?[j.documentos]:[]);
 return {ok:!!j.ok,corel:!!j.corel,erro:j.erro||'',documentos:docs.filter(d=>d&&d.arquivo&&!ehGabaritoOriginal(d.arquivo))}}
function subLightbox(p){
 const sub0=(store.photo(p.id)||p).sub||{};const st={cores:{...(sub0.cores||{})},logos:{...(sub0.logos||{})},cor:sub0.ultimaCor||'#1d4ed8',tool:'drop',vista:'frente',mostra:null};
 const ic={drop:'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 4.5l5 5"/><path d="M17 2.5a2.1 2.1 0 0 1 3 3l-2.5 2.5-3-3z"/><path d="M14.5 7.5L5 17l-1 4 4-1 9.5-9.5"/></svg>',
  bucket:'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 11l-8-8-8.6 8.6a2 2 0 0 0 0 2.8l5.2 5.2a2 2 0 0 0 2.8 0z"/><path d="M5 2l5 5"/><path d="M2 13h15"/><path d="M22 20a2 2 0 1 1-4 0c0-1.6 2-4 2-4s2 2.4 2 4z"/></svg>',
  gear:'<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/></svg>'};
 const lb=$(`<div class="lb lb-sub"><button class="x" title="Fechar">×</button>
  <div class="sub-view"><div class="sub-imgw"><img class="sub-img" alt="" src="${store.photoURL(p)}"><div class="sub-loupe" hidden><i></i><b></b></div></div>${p.note?`<div class="cap">${esc(p.note)}</div>`:''}</div>
  <aside class="sub-panel glass" aria-label="Sublimação">
   <div class="sub-h">Sublimação</div>
   <div class="sub-ia">${SUB_KINDS.map(k=>`<span class="sub-ia-w" data-k="${k}"><button type="button" class="sub-ia-b" data-k="${k}" title="IA (ChatGPT, conversa nova): ${SUB_LBL[k]}">${SUB_LBL[k]}</button><i class="ia-ring" aria-hidden="true"></i><button type="button" class="sub-ia-x" data-k="${k}" title="Cancelar ${SUB_LBL[k]}" aria-label="Cancelar ${SUB_LBL[k]}">×</button></span>`).join('')}<button type="button" class="sub-gear" title="Editar os prompts" aria-label="Editar os prompts">${ic.gear}</button></div>
   <div class="sub-tools"><button type="button" class="sub-tool" data-t="drop" title="Conta-gotas: clique na imagem para pegar a cor">${ic.drop}<span>Conta-gotas</span></button><button type="button" class="sub-tool" data-t="bucket" title="Lata de tinta: clique numa parte do desenho para pintar">${ic.bucket}<span>Lata de tinta</span></button>
    <label class="sub-cur" title="Cor atual (clique para escolher à mão)"><input type="color" class="sub-cin"><i class="sub-sw"></i><code class="sub-hex"></code></label></div>
   <div class="sub-vista" role="group" aria-label="Lado"><button type="button" data-v="frente">Frente</button><button type="button" data-v="costas">Costas</button></div>
   <svg class="sub-camisa" viewBox="0 0 4779.69 4653.02" role="img" aria-label="Desenho da camiseta">
    <path class="sc-out" d="${CAMISA_P.contorno}"/>
    ${['dentro','corpo','mangaL','mangaR','ribL','ribR','gola'].map(r=>`<path class="sc-r" data-r="${r}" d="${CAMISA_P[r]}"><title></title></path>`).join('')}
   </svg>
   <div class="sub-res" hidden><div class="sub-st">Resultados da IA <small>(Enviar coloca no Corel, sem salvar)</small></div><div class="sub-thumbs-row"><div class="sub-thumbs"></div><button type="button" class="sub-alvo" title="Escolher o arquivo do CorelDRAW que o Enviar e o Pintar vão editar"><svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><circle cx="6" cy="6" r=".6" fill="currentColor"/><circle cx="8.2" cy="6" r=".6" fill="currentColor"/></svg><span class="sub-alvo-n">Padrão</span></button></div></div>
   <div class="sub-logos"><div class="sub-st">Logos usados <small>(os não marcados ficam sem cor no Corel)</small></div><div class="sub-logos-row">${SUB_LOGOS.map(([n,l,c])=>`<label title="Logo ${n}: ${l}"><input type="checkbox" data-n="${n}"> ${n} ${c}</label>`).join('')}</div></div>
   <div class="sub-acts"><button type="button" class="m-btn pri sub-corel">Pintar no Corel</button></div>
  </aside></div>`);
 const img=lb.querySelector('.sub-img'),loupe=lb.querySelector('.sub-loupe'),svg=lb.querySelector('.sub-camisa'),cin=lb.querySelector('.sub-cin');
 let cv=null,cx=null;const prep=()=>{try{if(!img.naturalWidth)return;cv=document.createElement('canvas');cv.width=img.naturalWidth;cv.height=img.naturalHeight;cx=cv.getContext('2d',{willReadFrequently:true});cx.drawImage(img,0,0);cx.getImageData(0,0,1,1)}catch(e){console.warn('conta-gotas:',e);cv=cx=null}};
 img.addEventListener('load',prep);if(img.complete)prep();
 const corEm=ev=>{if(!cx)return null;const r=img.getBoundingClientRect();const x=Math.floor((ev.clientX-r.left)/r.width*cv.width),y=Math.floor((ev.clientY-r.top)/r.height*cv.height);if(x<0||y<0||x>=cv.width||y>=cv.height)return null;
  /* média 3x3: evita pegar um pixel isolado de ruído/JPEG */let R=0,G=0,B=0,n=0;const d=cx.getImageData(Math.max(0,x-1),Math.max(0,y-1),3,3).data;for(let i=0;i<d.length;i+=4){if(d[i+3]<8)continue;R+=d[i];G+=d[i+1];B+=d[i+2];n++}if(!n)return null;return'#'+hex2(Math.round(R/n))+hex2(Math.round(G/n))+hex2(Math.round(B/n))};
 let saveT=null;const salvar=()=>{clearTimeout(saveT);saveT=setTimeout(()=>{store.setSub&&store.setSub(p.id,{cores:st.cores,logos:st.logos,ultimaCor:st.cor,at:Date.now()}).catch(e=>{console.warn('sublimação:',e);toast('Não foi possível salvar as cores')})},500)};
 const paint=()=>{lb.querySelectorAll('.sub-tool').forEach(b=>b.classList.toggle('on',b.dataset.t===st.tool));lb.classList.toggle('t-drop',st.tool==='drop');
  lb.querySelector('.sub-sw').style.background=st.cor;lb.querySelector('.sub-hex').textContent=st.cor.toUpperCase();cin.value=st.cor;
  lb.querySelectorAll('.sub-vista button').forEach(b=>b.classList.toggle('on',b.dataset.v===st.vista));
  const reg=subRegiao(st.vista);svg.querySelectorAll('.sc-r').forEach(e=>{const k=reg[e.dataset.r],c=st.cores[k];e.style.fill=c||'';e.classList.toggle('vazio',!c);e.dataset.k=k;e.querySelector('title').textContent=SUB_PARTES[k]+(e.dataset.r==='dentro'?' (parte de dentro)':'')+(c?' — '+c.toUpperCase():' — sem cor')});
  lb.querySelectorAll('.sub-logos input').forEach(i=>i.checked=!!st.logos[i.dataset.n]);
  SUB_KINDS.forEach(k=>{const on=SUB_BUSY.has(p.id+'|'+k),x=SUB_STATE.get(p.id+'|'+k),fila=!!(on&&x&&x.st==='fila');const w=lb.querySelector(`.sub-ia-w[data-k="${k}"]`);w.classList.toggle('busy',on);w.classList.toggle('fila',fila);const b=w.querySelector('.sub-ia-b');b.disabled=on;b.textContent=fila?SUB_LBL[k]+' · na fila':SUB_LBL[k];b.title=fila?(x.n>1?'Na fila: há '+x.n+' pedidos na frente (use o × para cancelar)':'Na fila: espera o pedido anterior terminar (use o × para cancelar)'):on?'Gerando… (use o × para cancelar)':'IA (ChatGPT, conversa nova): '+SUB_LBL[k]});
  const r=resOf(store.photo(p.id)||p),th=lb.querySelector('.sub-thumbs');if(th.querySelector('.sub-esc'))return;/* escolhendo Frente/Costas: não redesenha */th.replaceChildren();
  const add=(lbl,q,kind)=>{const orig=!kind,busy=!orig&&ENVIANDO.has(q.id);const e=$(`<div class="sub-th${(orig?!st.mostra:st.mostra===q.id)?' on':''}" data-k="${kind||'original'}"><span class="sub-th-l">${esc(lbl)}</span><button type="button" class="sub-th-i" title="${orig?'Ver a original':'Ver '+esc(lbl)+' na tela'}"><img alt="" src="${store.photoURL(q)}"></button>${orig?'':`<div class="sub-th-a"><button type="button" class="sub-env"${busy?' disabled':''} title="Colocar ${esc(lbl)} no gabarito do Corel (não salva)">${busy?'Enviando…':'Enviar'}</button><button type="button" class="res-d" title="Baixar ${esc(lbl)}" aria-label="Baixar">${DL_IC}</button></div>`}</div>`);
   e.querySelector('.sub-th-i').onclick=ev=>{ev.stopPropagation();st.mostra=orig?null:q.id;mostrar(orig?p:q);paint()};
   if(!orig){e.querySelector('.res-d').onclick=ev=>{ev.stopPropagation();dlResult(q)};e.querySelector('.sub-env').onclick=ev=>{ev.stopPropagation();enviarParte(kind,q,e)}}th.append(e)};
  let tem=false;for(const k of SUB_KINDS)if(r.sub[k]){if(!tem)add('Original',p,null);tem=true;add(SUB_LBL[k]+(r.sub[k].list.length>1?` ${r.sub[k].i+1}/${r.sub[k].list.length}`:''),r.sub[k].q,k)}
  lb.querySelector('.sub-res').hidden=!tem};
 const ENVIANDO=new Set();
 /* Imagem: vai na Frente ou nas Costas. Se só um dos botões Frente/Costa do item estiver ligado, vai direto; senão pergunta ali mesmo. */
 const enviarParte=(kind,q,el)=>{if(ENVIANDO.has(q.id))return;
  if(kind!=='imagem')return enviarCorel(kind,q);
  const sp=specOf(store.photo(p.id)||p);if(!!sp.frente!==!!sp.costa)return enviarCorel(sp.frente?'imagem-frente':'imagem-costas',q);
  const a=el.querySelector('.sub-th-a');if(a.querySelector('.sub-esc'))return;const w=$(`<div class="sub-esc" role="group" aria-label="Onde vai a imagem?"><button type="button" data-v="imagem-frente">Frente</button><button type="button" data-v="imagem-costas">Costas</button></div>`);
  w.querySelectorAll('button').forEach(b=>b.onclick=ev=>{ev.stopPropagation();w.remove();enviarCorel(b.dataset.v,q)});a.replaceChildren(w)};
 const enviarCorel=async(parte,q)=>{if(aiBlocked())return;ENVIANDO.add(q.id);paint();
  try{const u=store.fullURL?await store.fullURL(q):store.photoURL(q);const b=await (await fetch(u)).blob();
   const alvo=lerAlvoCorel();const res=await vecJob(bridgeBase(),'sub-'+p.id+'-'+Date.now().toString(36),{acao:'sublimacao-enviar',cardName:dispName(p),nome:dispName(p),parte,imagem:await asDataURL(b),documento:alvo&&alvo.arquivo||'',cores:st.cores,cor:st.cor},330000);
   const r=res.vec&&res.vec.sublimacao;if(!r)throw new Error('O PC não confirmou.');if(!r.ok)throw new Error(r.erro||'O CorelDRAW não conseguiu colocar a imagem.');
   const onde={frente:'na Frente',costas:'nas Costas',manga:'nas mangas (curta, longa e raglan, dos dois lados)','imagem-frente':'no centro da Frente','imagem-costas':'no centro das Costas'}[parte];
   const avisos=(r.avisos||[]).filter(Boolean);
   const noDoc=r.documento?` (${r.documento})`:'';
   toast(`Imagem colocada ${onde} no CorelDRAW${noDoc}. Não salvei o arquivo: confira e salve no Corel.`+(avisos.length?' '+avisos.join(' '):''),9000)}
  catch(err){console.warn('Enviar ao Corel:',err);toast(/acao invalida/i.test(err.message||'')?'Para enviar ao Corel, atualize o JC Chat Bridge no PC (1.2.0).':'Enviar: '+(err.message||'não deu certo'),8000)}
  finally{ENVIANDO.delete(q.id);if(lb.isConnected)paint()}};
 const mostrar=q=>{img.src=store.photoURL(q);img.closest('.sub-imgw').classList.toggle('chk',!!(q&&(q.resKind||q.id!==p.id)));(store.fullURL?store.fullURL(q):Promise.resolve(null)).then(u=>{if(u)img.src=u}).catch(()=>{})};
 lb.querySelectorAll('.sub-tool').forEach(b=>b.onclick=e=>{e.stopPropagation();st.tool=b.dataset.t;paint()});
 lb.querySelectorAll('.sub-vista button').forEach(b=>b.onclick=e=>{e.stopPropagation();st.vista=b.dataset.v;paint()});
 cin.oninput=()=>{st.cor=cin.value;paint()};cin.onchange=()=>{st.cor=cin.value;st.tool='bucket';paint();salvar()};
 svg.addEventListener('click',e=>{const t=e.target.closest('.sc-r');if(!t)return;e.stopPropagation();if(st.tool!=='bucket'){st.tool='bucket'}st.cores[t.dataset.k]=st.cor;paint();salvar()});
 lb.querySelectorAll('.sub-logos input').forEach(i=>i.onchange=()=>{st.logos[i.dataset.n]=i.checked;salvar()});
 lb.querySelectorAll('.sub-ia-b').forEach(b=>b.onclick=e=>{e.stopPropagation();runSubIA(store.photo(p.id)||p,b.dataset.k,()=>{if(lb.isConnected)paint()})});
 lb.querySelectorAll('.sub-ia-x').forEach(b=>b.onclick=e=>{e.stopPropagation();cancelSubIA(p.id+'|'+b.dataset.k)});
 lb.querySelector('.sub-gear').onclick=e=>{e.stopPropagation();subEditorPrompts()};
 const alvoB=lb.querySelector('.sub-alvo');
 const pintarAlvo=()=>{const a=lerAlvoCorel();const n=alvoB.querySelector('.sub-alvo-n');n.textContent=a?nomeAlvoCorel(a):'Padrão';alvoB.title=a?('Enviar e Pintar editam: '+nomeAlvoCorel(a)):'Escolher o arquivo do CorelDRAW que o Enviar e o Pintar vão editar'};
 pintarAlvo();
 const abrirAlvo=async(ancora,aoEscolher)=>{
  document.querySelectorAll('.sub-alvo-menu').forEach(m=>m.remove());
  const menu=$(`<div class="sub-alvo-menu" role="listbox" aria-label="Arquivos abertos no CorelDRAW"><div class="sub-alvo-h">Arquivos abertos no CorelDRAW</div><div class="sub-alvo-l">Lendo…</div></div>`);
  document.body.append(menu);
  const pos=()=>{const r=ancora.getBoundingClientRect();menu.style.left=Math.max(8,Math.min(r.left,innerWidth-menu.offsetWidth-8))+'px';const abaixo=r.bottom+6+menu.offsetHeight<=innerHeight-8;menu.style.top=(abaixo?r.bottom+6:Math.max(8,r.top-menu.offsetHeight-6))+'px'};
  pos();
  const fechar=ev=>{if(ev.target.closest&&(ev.target.closest('.sub-alvo-menu')||ancora.contains(ev.target)))return;menu.remove();document.removeEventListener('mousedown',fechar,true)};
  setTimeout(()=>document.addEventListener('mousedown',fechar,true),0);
  const item=(lbl,sub,on,sel)=>{const b=$(`<button type="button" class="sub-alvo-i${sel?' on':''}" role="option"><b>${esc(lbl)}</b>${sub?`<small>${esc(sub)}</small>`:''}</button>`);b.onclick=ev=>{ev.stopPropagation();on();menu.remove();document.removeEventListener('mousedown',fechar,true);pintarAlvo();aoEscolher&&aoEscolher()};return b};
  try{const j=await listarDocsCorelSite();
   const lista=menu.querySelector('.sub-alvo-l');lista.replaceChildren();
   const atual=lerAlvoCorel();
   lista.append(item('Padrão','Gabarito de sempre',()=>gravarAlvoCorel(null),!atual));
   if(!j.corel){lista.append($(`<div class="sub-alvo-vazio">${esc(j.erro||'O CorelDRAW não está aberto.')}</div>`))}
   else if(!j.documentos.length){lista.append($(`<div class="sub-alvo-vazio">Nenhum arquivo aberto (o original não aparece aqui).</div>`))}
   else for(const d of j.documentos){const sel=!!(atual&&normCaminhoCorel(atual.arquivo)===normCaminhoCorel(d.arquivo));lista.append(item(nomeAlvoCorel(d),d.arquivo,()=>gravarAlvoCorel(d),sel))}
   if(atual&&j.corel&&!j.documentos.some(d=>normCaminhoCorel(d.arquivo)===normCaminhoCorel(atual.arquivo))){lista.append($(`<div class="sub-alvo-vazio">O arquivo escolhido não está mais aberto. Enviar e Pintar vão usar o arquivo de sempre.</div>`))}
   pos();
  }catch(err){const l=menu.querySelector('.sub-alvo-l');l.replaceChildren($(`<div class="sub-alvo-vazio">Não consegui ler os arquivos do CorelDRAW.</div>`),item('Padrão','Gabarito de sempre',()=>gravarAlvoCorel(null),!lerAlvoCorel()));pos()}
 };
 alvoB.onclick=e=>{e.stopPropagation();if(aiBlocked())return;abrirAlvo(alvoB,null)};
 const corelB=lb.querySelector('.sub-corel');corelB.onclick=async e=>{e.stopPropagation();if(aiBlocked())return;if(corelB.disabled)return;
  if(!Object.keys(st.cores).length&&!confirm('Nenhuma parte foi pintada. Enviar assim mesmo (só os logos não usados ficam sem cor)?'))return;
  abrirAlvo(corelB,pintarNoCorel)};
 /* v18al: Pintar no Corel sempre pergunta em qual arquivo aberto vai pintar (pré-seleciona a última escolha) */
 const pintarNoCorel=async()=>{
  corelB.disabled=true;corelB.textContent='Pintando no Corel…';
  try{clearTimeout(saveT);await store.setSub?.(p.id,{cores:st.cores,logos:st.logos,ultimaCor:st.cor,at:Date.now()}).catch(()=>{});
   const res=await vecJob(bridgeBase(),'sub-'+p.id+'-'+Date.now().toString(36),{acao:'sublimacao-pintar',cardName:dispName(p),nome:dispName(p),cores:st.cores,logos:st.logos,documento:(lerAlvoCorel()||{}).arquivo||''},330000);
   const r=res.vec&&res.vec.sublimacao;if(!r)throw new Error('O PC não confirmou.');if(!r.ok)throw new Error(r.erro||'O CorelDRAW não conseguiu pintar.');
   toast(`Pintado no CorelDRAW${r.documento?` (${r.documento})`:''}. Não salvei o arquivo: confira e salve no Corel.${(r.avisos&&r.avisos.length)?' '+r.avisos.join(' '):''}`,8000)}
  catch(err){console.warn('Pintar no Corel:',err);toast(/acao invalida/i.test(err.message||'')?'Para pintar no Corel, atualize o JC Chat Bridge no PC (1.2.0).':'Pintar no Corel: '+(err.message||'não deu certo'),8000)}
  finally{corelB.disabled=false;corelB.textContent='Pintar no Corel'}};
 /* conta-gotas na imagem ampliada */
 const iw=lb.querySelector('.sub-imgw');
 iw.addEventListener('pointermove',ev=>{if(st.tool!=='drop'){loupe.hidden=true;return}const c=corEm(ev);if(!c){loupe.hidden=true;return}const r=iw.getBoundingClientRect();loupe.hidden=false;loupe.style.left=(ev.clientX-r.left)+'px';loupe.style.top=(ev.clientY-r.top)+'px';loupe.querySelector('i').style.background=c;loupe.querySelector('b').textContent=c.toUpperCase()});
 iw.addEventListener('pointerleave',()=>loupe.hidden=true);
 iw.addEventListener('click',async ev=>{ev.stopPropagation();if(st.tool!=='drop')return;let c=corEm(ev);
  if(!c&&window.EyeDropper){try{c=(await new EyeDropper().open()).sRGBHex}catch(e){}}
  if(!c){toast('Não consegui ler a cor deste ponto');return}st.cor=c.toLowerCase();st.tool='bucket';loupe.hidden=true;paint();salvar()});
 const close=()=>{clearTimeout(saveT);if(saveT)store.setSub?.(p.id,{cores:st.cores,logos:st.logos,ultimaCor:st.cor,at:Date.now()}).catch(()=>{});lb.remove();document.removeEventListener('keydown',k);off&&off()};
 const k=e=>{if(e.key==='Escape'&&!document.querySelector('.sub-pe-back'))close()};
 lb.onclick=e=>{if(e.target===lb||e.target.closest('.x')||e.target.classList.contains('sub-view'))close()};
 const off=store.onChange?store.onChange(()=>{if(lb.isConnected)requestAnimationFrame(paint)}):null;
 document.addEventListener('keydown',k);document.body.append(lb);paint();
 store.fullURL&&store.fullURL(p).then(u=>{if(u&&!st.mostra)img.src=u}).catch(()=>{})}
