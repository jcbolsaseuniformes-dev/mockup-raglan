// v18d: chat "IA" de cada cartão (aba Pastas). Separado do chat principal do site (não mexe nele).
// Fala com o programa "JC Chat Bridge" no PC: direto em http://127.0.0.1:47821 (mesmo PC) ou, de outro aparelho,
// por um documento aiJobs/<id> no Firestore (listener do documento; nada de polling na nuvem).
// O GPT/Grok rodam na conta da Eliane, num navegador escondido no PC. Nada aqui apaga arquivos ou pastas.
/* v18i: aberto pelo endereço do PC (JC Pastas Servidor) => o bridge vem pelo próprio servidor (/bridge), assim funciona em qualquer aparelho da rede de casa */
const BR=(localStorage.getItem('jc-bridge-url')||(window.__JC_LAN?location.origin+'/bridge':'http://127.0.0.1:47821')).replace(/\/$/,'');
const LOOP=/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(BR);
const P={gpt:{n:'ChatGPT',s:'GPT'},grok:{n:'Grok',s:'Grok'},vec:{n:'Vectorizer.AI',s:'Vetor'}};
const esc=s=>String(s??'').replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const $=h=>{const t=document.createElement('template');t.innerHTML=h.trim();return t.content.firstElementChild};
const uid=()=>crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2);
const IC={corel:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 3h7v7"/><path d="M21 3l-9 9"/><path d="M19 14v4a3 3 0 0 1-3 3H6a3 3 0 0 1-3-3V8a3 3 0 0 1 3-3h4"/></svg>',chat:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 4h12a3 3 0 0 1 3 3v7a3 3 0 0 1-3 3h-5l-4 3.5V17H6a3 3 0 0 1-3-3V7a3 3 0 0 1 3-3z"/><path d="M7.5 9h9M7.5 12.5h6"/></svg>',
 clip:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m21 11-8.6 8.6a5 5 0 0 1-7-7L14 4a3.3 3.3 0 0 1 4.7 4.7l-8.6 8.6a1.7 1.7 0 0 1-2.4-2.4l7.9-7.9"/></svg>',
 send:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5"/><path d="m5 12 7-7 7 7"/></svg>',
 bg:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20 20 4"/><path d="M9 4H5a1 1 0 0 0-1 1v4M15 20h4a1 1 0 0 0 1-1v-4M4 14v1M10 20h1M20 9v1M14 4h1"/><circle cx="12" cy="12" r="3.2"/></svg>',
 pal:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a9 9 0 1 0 0 18c1.1 0 1.6-.8 1.6-1.6 0-.9-.7-1.3-.7-2.2 0-1 .8-1.7 1.8-1.7H17a4 4 0 0 0 4-4C21 6.8 17 3 12 3z"/><circle cx="7.5" cy="11" r="1.2" fill="currentColor"/><circle cx="10.5" cy="7" r="1.2" fill="currentColor"/><circle cx="15.5" cy="7.5" r="1.2" fill="currentColor"/></svg>',
 back:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 6 4 12l6 6"/><path d="M4 12h10a6 6 0 0 1 6 6"/></svg>',
 undo:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/></svg>',
 dl:'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3v12"/><path d="m7 10 5 5 5-5"/><path d="M4 17v3h16v-3"/></svg>'};
export const CHAT_ICON=IC.chat;

// ---------- cache local (IndexedDB) do histórico por cartão ----------
const idb=(()=>{let p;const open=()=>p??=new Promise((res,rej)=>{const r=indexedDB.open('jc-aichat',1);r.onupgradeneeded=()=>r.result.createObjectStore('cards');r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
 const tx=async(m,f)=>{const db=await open();return new Promise((res,rej)=>{const t=db.transaction('cards',m);const r=f(t.objectStore('cards'));t.oncomplete=()=>res(r?.result);t.onerror=()=>rej(t.error)})};
 return{get:k=>tx('readonly',s=>s.get(k)).catch(()=>null),put:(k,v)=>tx('readwrite',s=>s.put(v,k)).catch(()=>{})}})();

// ---------- utilidades de imagem ----------
const toDataURL=b=>new Promise((res,rej)=>{const r=new FileReader();r.onload=()=>res(r.result);r.onerror=()=>rej(r.error);r.readAsDataURL(b)});
async function urlToDataURL(u){if(!u)return null;if(u.startsWith('data:'))return u;return toDataURL(await (await fetch(u)).blob())}
async function jpeg(src,max,q){const b=typeof src==='string'?await (await fetch(src)).blob():src;const bm=await createImageBitmap(b);const s=Math.min(1,max/Math.max(bm.width,bm.height));
 const c=document.createElement('canvas');c.width=Math.max(1,Math.round(bm.width*s));c.height=Math.max(1,Math.round(bm.height*s));const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(bm,0,0,c.width,c.height);bm.close?.();return c.toDataURL('image/jpeg',q)}
async function fit(src,budget){for(const m of [1600,1280,1024,800,640,480])for(const q of [.85,.72,.6]){const u=await jpeg(src,m,q);if(u.length<budget)return u}return jpeg(src,360,.5)}
const imgsFrom=dt=>[...(dt?.items||[])].filter(i=>i.kind==='file'&&i.type.startsWith('image/')).map(i=>i.getAsFile()).filter(Boolean);
function fmtText(t){/* markdown simples: ```bloco```, `código`, **negrito**, links; o resto é texto puro (escapado) */
 const parts=String(t||'').split(/```[\w-]*\n?/);return parts.map((p,i)=>i%2?`<pre>${esc(p.replace(/\n$/,''))}</pre>`:esc(p).replace(/`([^`\n]+)`/g,'<code>$1</code>').replace(/\*\*([^*\n]+)\*\*/g,'<b>$1</b>').replace(/(https?:\/\/[^\s<]+)/g,'<a href="$1" target="_blank" rel="noopener">$1</a>').replace(/\n/g,'<br>')).join('')}
const fetchT=(u,o={},ms=2500)=>{const c=new AbortController();const t=setTimeout(()=>c.abort(),ms);return fetch(u,LOOP?{...o,signal:c.signal,targetAddressSpace:'loopback'}:{...o,signal:c.signal}).finally(()=>clearTimeout(t))};

// ---------- conexão com o PC ----------
async function probeLocal(){try{const r=await fetchT(BR+'/status',{cache:'no-store'},1800);const j=await r.json();return j&&j.app==='jc-chat-bridge'?j:null}catch(e){return null}}
/* v18h: Empilhar (formas empilhadas, padrão) x Recortar (formas em recortes) no download do Vectorizer */
IC.stack='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/><path d="M3 17.5l9 5 9-5" opacity=".55"/></svg>';
IC.cut='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M8.5 9.5h7v5h-7z" stroke-dasharray="2.2 1.8"/></svg>';
const VEC_EMP_KEY='jc-vec-empilhamento';
const verMin=(v,m)=>{const a=String(v||'0').split('.').map(Number),b=m.split('.').map(Number);for(let i=0;i<3;i++){if((a[i]||0)!==(b[i]||0))return (a[i]||0)>(b[i]||0)}return true};
const imgSrc=u=>!u?'':/^(data:|blob:|https?:)/.test(u)?u:BR+u;

let open=null;

const AI_MSG='Apenas o computador do administrador tem acesso ao recurso';
const AI_HOST_LOCAL=/^(localhost|127\.0\.0\.1|\[::1\]|::1)$/i.test(location.hostname);
let aiOK=AI_HOST_LOCAL;
const aiReady=(async()=>{if(AI_HOST_LOCAL)return true;if(/github\.io$/i.test(location.hostname))return false;try{const r=await fetch(location.origin+'/jc-api/local',{cache:'no-store'});if(r.ok){const j=await r.json();aiOK=!!j.local}}catch(e){}return aiOK})();
export async function openAIChat({store,photo,name,folderName,clientId,ephemeral}={}){
 if(open)open.close();
 const card=(ephemeral||!photo)?('rapido-'+uid()):photo.id;let prov=localStorage.getItem('jc-ai-prov')==='grok'?'grok':'gpt';
 const S={mode:'?',st:null,msgs:[],conv:{},pend:[],busy:{gpt:false,grok:false},cloudUnsub:null,closed:false,ephemeral:!!ephemeral};
 const ov=$(`<div class="aic-ov m-back${ephemeral?' eph':''}" role="dialog" aria-label="${ephemeral?'Chat rápido de IA':'Chat com IA'}">
  <div class="aic-top"><img class="aic-th" alt=""><div class="aic-t"><b>${esc(name)}</b><span>${esc(ephemeral?'Esta conversa some ao fechar':(folderName||''))}</span></div>
   <div class="aic-st" title="Conexão com o programa do PC"><i></i><span>Conectando…</span></div><button class="aic-x" title="Fechar (Esc)" aria-label="Fechar">×</button></div>
  <div class="aic-body"><div class="aic-ref" title="Imagem referente"><img alt="Imagem referente"><span class="aic-ref-l">Imagem referente</span></div>
   <div class="aic-chat"><div class="aic-presets" role="toolbar" aria-label="Comandos prontos"></div><div class="aic-list" aria-live="polite"></div><div class="aic-warn" hidden></div>
    <div class="aic-pend"></div>
    <div class="aic-vec" hidden><div class="aic-vbar" role="toolbar" aria-label="Vectorizer">
      <button type="button" class="aic-vt" data-t="fundo" aria-pressed="false">${IC.bg}<span>Remover Fundo</span></button>
      <button type="button" class="aic-vt" data-t="paleta" aria-pressed="false">${IC.pal}<span>Paleta</span></button>
      <button type="button" class="aic-vt aic-vmode" aria-live="polite"></button>
      <button type="button" class="aic-vt" data-t="svg">${IC.dl}<span>Baixar SVG</span></button>
      <button type="button" class="aic-vt" data-t="corel" title="Abre o SVG atual no CorelDRAW do PC">${IC.corel}<span>Abrir no Corel</span></button>
      <i class="aic-vsp"></i><button type="button" class="aic-vt" data-t="chat">${IC.back}<span>Voltar ao chat</span></button></div>
     <div class="aic-vopt" hidden></div>
     <div class="aic-vview"><img alt="Prévia do vetor" hidden><div class="aic-vbusy" hidden><i></i><span>Vetorizando…</span></div><div class="aic-vmsg" hidden></div></div>
     <div class="aic-vfoot"><small></small><button type="button" class="aic-vre" title="Enviar de novo a última imagem do chat">Vetorizar de novo</button></div></div>
    <form class="aic-comp" autocomplete="off"><div class="aic-pm" hidden role="menu"><button type="button" data-p="gpt" class="p-gpt" role="menuitem"><span>GPT</span></button><button type="button" data-p="grok" class="p-grok" role="menuitem"><span>Grok</span></button><button type="button" data-p="vec" class="p-vec" role="menuitem" title="Vectorizer.AI: vetoriza a última imagem do chat"><span>Vetor</span></button></div><button type="button" class="aic-prov" aria-label="Escolher ChatGPT, Grok ou Vectorizer" aria-haspopup="menu"></button>
     <button type="button" class="aic-att" title="Anexar imagem" aria-label="Anexar imagem">${IC.clip}</button><input type="file" accept="image/*" multiple hidden>
     <textarea rows="1" maxlength="20000" enterkeyhint="send"></textarea><button type="submit" class="aic-send" title="Enviar (Enter)" aria-label="Enviar">${IC.send}</button></form>
   </div></div><div class="aic-drop">Solte a imagem para anexar</div></div>`);
 const q=s=>ov.querySelector(s);const list=q('.aic-list'),warn=q('.aic-warn'),pendEl=q('.aic-pend'),ta=q('textarea'),pb=q('.aic-prov'),fileIn=q('input[type=file]'),stEl=q('.aic-st');
 const thumb=(!ephemeral&&photo)?store.photoURL(photo):'';const th=q('.aic-th');if(thumb)th.src=thumb;else th.hidden=true;const refImg=q('.aic-ref img');if(thumb)refImg.src=thumb;
 let refFull=null;const refP=(!ephemeral&&photo)?store.fullURL(photo).then(u=>{if(u){refFull=u;refImg.src=u}return u}).catch(()=>thumb):Promise.resolve(null);
 document.body.append(ov);document.body.classList.add('aic-open');
 const close=()=>{if(S.closed)return;S.closed=true;ov.remove();document.body.classList.remove('aic-open');removeEventListener('keydown',kd,true);S.statusUnsub?.();clearInterval(S.stTimer);open=null};
 open={close};
 const kd=e=>{if(e.key==='Escape'){if(ov.querySelector('.aic-ask'))return;if(ov.querySelector('.aic-pcmenu')){ov.querySelector('.aic-pcmenu').remove();e.stopPropagation();e.preventDefault();return}if(ov.querySelector('.aic-cv')){ov.querySelector('.aic-cv').remove()}else if(ov.querySelector('.aic-lb')){ov.querySelector('.aic-lb').remove()}else if(!ov.querySelector('.aic-pm').hidden){ov.querySelector('.aic-pm').hidden=true}else if(ov.classList.contains('vec-on')){vecClose()}else close();e.stopPropagation();e.preventDefault()}};addEventListener('keydown',kd,true);
 q('.aic-x').onclick=close;
 q('.aic-ref').onclick=()=>{if(ephemeral||!photo)return viewer(refFull||thumb);cropViewer(refFull||thumb)};/* v18ac */
 // ---------- provedor ----------
 const paintProv=()=>{pb.className='aic-prov p-'+prov;pb.innerHTML=`<span>${P[prov].s}</span>`;pb.title=`Usando ${P[prov].n}. Clique para escolher ChatGPT, Grok ou Vectorizer`;ta.placeholder=`Mensagem para o ${P[prov].n}…`;ov.dataset.prov=prov;paintPend();paintStatus()};
 const pm=q('.aic-pm');const menu=o=>{pm.hidden=!o;pb.setAttribute('aria-expanded',o?'true':'false');pm.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b.dataset.p===prov))};
 pb.onclick=e=>{e.stopPropagation();menu(pm.hidden)};ov.addEventListener('click',e=>{if(!pm.hidden&&!e.target.closest('.aic-pm'))menu(false)});
 pm.querySelectorAll('button').forEach(b=>b.onclick=()=>{menu(false);const v=b.dataset.p;if(v==='vec')return vecOpen();prov=v;localStorage.setItem('jc-ai-prov',prov);paintProv();ta.focus()});
 // ---------- anexos (a imagem referente fica em espera até o 1º comando de texto em cada IA) ----------
 const refPending=()=>!ephemeral&&!!thumb&&!S.conv[prov];
 function paintPend(){pendEl.innerHTML=(refPending()?`<div class="aic-chip ref" title="A imagem referente vai junto com o seu primeiro comando para o ${P[prov].n}"><img src="${esc(thumb)}" alt=""><span><b>Imagem referente</b><small>aguardando comando</small></span></div>`:'')
  +S.pend.map((p,i)=>`<div class="aic-chip"><img src="${esc(p.url)}" alt=""><button type="button" data-i="${i}" title="Tirar anexo" aria-label="Tirar anexo">×</button></div>`).join('');
  pendEl.hidden=!pendEl.children.length;pendEl.querySelectorAll('button[data-i]').forEach(b=>b.onclick=()=>{const p=S.pend.splice(+b.dataset.i,1)[0];URL.revokeObjectURL(p.url);paintPend()})}
 const addFiles=fs=>{for(const f of fs)if(f&&f.type.startsWith('image/'))S.pend.push({file:f,url:URL.createObjectURL(f),name:f.name||'imagem'});paintPend();ta.focus()};
 q('.aic-att').onclick=()=>fileIn.click();fileIn.onchange=()=>{addFiles([...fileIn.files]);fileIn.value=''};
 ta.addEventListener('paste',e=>{const f=imgsFrom(e.clipboardData);if(f.length){e.preventDefault();addFiles(f)}});
 let dd=0;ov.addEventListener('dragenter',e=>{if([...(e.dataTransfer?.types||[])].includes('Files')){dd++;ov.classList.add('dragging')}});
 ov.addEventListener('dragleave',()=>{if(--dd<=0){dd=0;ov.classList.remove('dragging')}});
 ov.addEventListener('dragover',e=>{if([...(e.dataTransfer?.types||[])].includes('Files')){e.preventDefault();e.stopPropagation()}});
 ov.addEventListener('drop',e=>{dd=0;ov.classList.remove('dragging');const f=[...(e.dataTransfer?.files||[])].filter(x=>x.type.startsWith('image/'));e.preventDefault();e.stopPropagation();if(f.length)addFiles(f)});
 const grow=()=>{ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,180)+'px'};ta.addEventListener('input',grow);
 ta.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&!matchMedia('(pointer:coarse)').matches){e.preventDefault();q('form').requestSubmit()}});
 // ---------- comandos prontos (preenchem o campo; não enviam sozinhos; saem ou mudam só por ação explícita) ----------
 const PRESET_DEF=['Remover fundo','Aumentar resolução','Vetorizar','Melhorar nitidez','Trocar cores'];
 const PRESET_KEY='jc-ai-presets',PRESET_GONE_KEY='jc-ai-presets-gone',PRESET_EDIT_KEY='jc-ai-presets-edit';
 const loadList=(k,fb)=>{try{const v=JSON.parse(localStorage.getItem(k)||'');return v==null?fb():v}catch{return fb()}};
 const customPresets=()=>{const v=loadList(PRESET_KEY,()=>[]);return Array.isArray(v)?v.map(x=>String(x).trim()).filter(x=>x&&x.length<=80):[]};
 const hiddenDefaults=()=>{const v=loadList(PRESET_GONE_KEY,()=>[]);return Array.isArray(v)?v.map(x=>String(x).trim()).filter(Boolean):[]};
 const defaultEdits=()=>{const v=loadList(PRESET_EDIT_KEY,()=>({}));return v&&typeof v==='object'&&!Array.isArray(v)?v:{}};
 const savePresets=a=>localStorage.setItem(PRESET_KEY,JSON.stringify(a));
 const saveGone=a=>localStorage.setItem(PRESET_GONE_KEY,JSON.stringify(a));
 const saveEdits=o=>localStorage.setItem(PRESET_EDIT_KEY,JSON.stringify(o));
 function visiblePresets(){const gone=new Set(hiddenDefaults().map(x=>x.toLowerCase()));const edits=defaultEdits();
  const defs=PRESET_DEF.filter(t=>!gone.has(t.toLowerCase())).map(t=>{const k=Object.keys(edits).find(x=>x.toLowerCase()===t.toLowerCase());const n=k?String(edits[k]).trim():'';return{def:true,orig:t,text:n||t}});
  return[...defs,...customPresets().map((t,i)=>({def:false,i,text:t}))]}
 const fillPreset=t=>{ta.value=t;ta.focus();const n=ta.value.length;try{ta.setSelectionRange(n,n)}catch(e){}grow()};
 function ask({title,text='',input=false,value='',ok='OK',danger=false,placeholder=''}){return new Promise(res=>{
  const m=$(`<div class="aic-ask" role="presentation"><div class="modal glass" role="dialog"><h3>${esc(title)}</h3>${text?`<p>${esc(text)}</p>`:''}${input?`<input maxlength="80" placeholder="${esc(placeholder)}" value="${esc(value)}">`:''}<div class="m-btns"><button type="button" class="m-btn" data-a="c">Cancelar</button><button type="button" class="m-btn ${danger?'dan':'pri'}" data-a="s">${esc(ok)}</button></div></div></div>`);
  const inp=m.querySelector('input');const done=v=>{m.remove();document.removeEventListener('keydown',key,true);res(v)};
  const save=()=>{if(input){const v=inp.value.trim();if(!v){inp.focus();inp.style.borderColor='#ff6b6b';return}done(v)}else done(true)};
  const key=e=>{if(e.key==='Escape'){e.preventDefault();e.stopPropagation();done(null)}else if(e.key==='Enter'){e.preventDefault();save()}};
  m.addEventListener('mousedown',e=>{if(e.target===m)done(null)});m.querySelector('[data-a=c]').onclick=()=>done(null);m.querySelector('[data-a=s]').onclick=save;
  document.addEventListener('keydown',key,true);ov.append(m);(inp||m.querySelector('[data-a=s]')).focus()})}
 const closePresetMenu=()=>ov.querySelectorAll('.aic-pcmenu').forEach(m=>m.remove());
 function openPresetMenu(e,item){e.preventDefault();e.stopPropagation();closePresetMenu();
  const m=$(`<div class="aic-pcmenu" role="menu"><button type="button" data-a="e" role="menuitem">Editar</button><button type="button" data-a="d" class="dan" role="menuitem">Excluir</button></div>`);
  ov.append(m);const r=ov.getBoundingClientRect(),br=e.currentTarget.getBoundingClientRect();
  let x=br.left-r.left,y=br.bottom-r.top+4;const mw=m.offsetWidth,mh=m.offsetHeight;
  if(x+mw>r.width-8)x=Math.max(8,r.width-mw-8);if(y+mh>r.height-8)y=Math.max(8,br.top-r.top-mh-4);if(x<8)x=8;if(y<8)y=8;
  m.style.left=x+'px';m.style.top=y+'px';
  m.querySelector('[data-a=e]').onclick=ev=>{ev.stopPropagation();editPreset(item)};
  m.querySelector('[data-a=d]').onclick=ev=>{ev.stopPropagation();delPreset(item)}}
 ov.addEventListener('pointerdown',e=>{if(!e.target.closest('.aic-pcmenu,.aic-pb'))closePresetMenu()});
 async function addPreset(){const v=await ask({title:'Novo comando pronto',input:true,value:'',ok:'Adicionar',placeholder:'Ex.: Deixar o fundo branco'});
  if(!v)return;const t=v.trim().slice(0,80);if(!t)return;const tl=t.toLowerCase();
  if(visiblePresets().some(x=>x.text.toLowerCase()===tl))return toast('Esse comando já existe.');
  const hid=hiddenDefaults();const hit=PRESET_DEF.find(d=>d.toLowerCase()===tl)||PRESET_DEF.find(d=>hid.some(h=>h.toLowerCase()===d.toLowerCase())&&d.toLowerCase()===tl);
  if(hit&&hid.some(h=>h.toLowerCase()===hit.toLowerCase())){saveGone(hid.filter(h=>h.toLowerCase()!==hit.toLowerCase()));const ed=defaultEdits();delete ed[hit];saveEdits(ed);paintPresets();return}
  const arr=customPresets();arr.push(t);savePresets(arr);paintPresets()}
 async function editPreset(item){closePresetMenu();const v=await ask({title:'Editar comando',input:true,value:item.text,ok:'Salvar',placeholder:'Ex.: Deixar o fundo branco'});
  if(!v)return;const t=v.trim().slice(0,80);if(!t)return;
  if(visiblePresets().some(x=>x.text.toLowerCase()===t.toLowerCase()&&!(item.def?x.def&&x.orig===item.orig:!x.def&&x.i===item.i)))return toast('Esse comando já existe.');
  if(item.def){const ed=defaultEdits();if(t===item.orig)delete ed[item.orig];else ed[item.orig]=t;saveEdits(ed)}
  else{const arr=customPresets();arr[item.i]=t;savePresets(arr)}
  paintPresets()}
 async function delPreset(item){closePresetMenu();const ok=await ask({title:'Remover comando?',text:`Tirar “${item.text}” dos comandos prontos?`,ok:'Remover',danger:true});
  if(!ok)return;
  if(item.def){const gone=hiddenDefaults();if(!gone.some(x=>x.toLowerCase()===item.orig.toLowerCase()))gone.push(item.orig);saveGone(gone);const ed=defaultEdits();delete ed[item.orig];saveEdits(ed)}
  else{const arr=customPresets();arr.splice(item.i,1);savePresets(arr)}
  paintPresets()}
 function paintPresets(){const bar=q('.aic-presets');if(!bar)return;closePresetMenu();const items=visiblePresets();
  bar.innerHTML=items.map((it,i)=>`<button type="button" class="aic-pb${it.def?'':' cus'}" data-k="${i}" data-t="${esc(it.text)}">${esc(it.text)}${it.def?'':`<span class="aic-px" title="Remover" aria-label="Remover comando">×</span>`}</button>`).join('')
   +`<button type="button" class="aic-padd" title="Adicionar comando pronto" aria-label="Adicionar comando pronto">+</button>`;
  bar.querySelectorAll('.aic-pb').forEach(b=>{const item=items[+b.dataset.k];if(!item)return;
   b.onclick=e=>{if(e.target.closest('.aic-px'))return;fillPreset(item.text)};
   b.oncontextmenu=e=>openPresetMenu(e,item);
   b.ondblclick=e=>{e.preventDefault();editPreset(item)};
   b.querySelector('.aic-px')?.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();delPreset(item)})});
  bar.querySelector('.aic-padd').onclick=()=>addPreset()}
 paintPresets();
 // ---------- mensagens ----------
 function msgHTML(m){const pv=P[m.provider]?.n||'';const imgs=(m.imgs||[]).map(u=>`<div class="aic-im" data-src="${esc(imgSrc(u))}"><img src="${esc(imgSrc(u))}" alt="" loading="lazy">${m.role==='ai'?`<button class="aic-dl" title="Baixar imagem" aria-label="Baixar imagem">${IC.dl}</button>`:''}</div>`).join('');
  if(m.role==='user')return`<div class="aic-m u"><div class="aic-b">${m.ref?'<span class="aic-tag">+ imagem referente</span>':''}${imgs?`<div class="aic-ims">${imgs}</div>`:''}<div class="aic-tx">${fmtText(m.text)}</div></div><small>para ${pv}${m.at?' · '+new Date(m.at).toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'}):''}</small></div>`;
  if(m.role==='typing')return`<div class="aic-m a p-${m.provider}"><div class="aic-who">${pv}</div><div class="aic-b">${m.text?`<div class="aic-tx">${fmtText(m.text)}</div>`:''}<div class="aic-dots"><i></i><i></i><i></i><span>${esc(m.note||'escrevendo…')}</span></div></div></div>`;
  if(m.role==='erro')return`<div class="aic-m a err"><div class="aic-who">${pv}</div><div class="aic-b"><div class="aic-tx">${fmtText(m.text)}</div>${m.code==='verificacao'?`<button class="aic-btn" data-show="${m.provider}">Mostrar janela no PC</button>`:''}</div></div>`;
  const fl=(m.files||[]).map(f=>`<a class="aic-file" href="${esc(imgSrc(f.url))}" download="${esc(f.nome)}" title="Baixar ${esc(f.nome)}">${IC.dl}<span>${esc(f.nome)}</span></a>`).join('');
  return`<div class="aic-m a p-${m.provider}"><div class="aic-who">${pv}</div><div class="aic-b">${imgs?`<div class="aic-ims">${imgs}</div>`:''}${m.text?`<div class="aic-tx">${fmtText(m.text)}</div>`:''}${fl}</div></div>`}
 function paint(){const all=[...S.msgs,...Object.values(S.typing||{})];
  list.innerHTML=all.length?all.map(msgHTML).join(''):(ephemeral?`<div class="aic-empty">${IC.chat}<b>Chat rápido e descartável.</b><span>Escreva um comando ou anexe uma imagem. Ao fechar esta janela, a conversa some.</span></div>`:`<div class="aic-empty">${IC.chat}<b>A imagem referente já está carregada.</b><span>Escreva o que quer fazer com ela. Ela vai junto com o seu primeiro comando.</span></div>`);
  list.querySelectorAll('.aic-im').forEach(el=>{el.onclick=e=>{if(e.target.closest('.aic-dl'))return;viewer(el.dataset.src)};const d=el.querySelector('.aic-dl');if(d)d.onclick=()=>download(el.dataset.src)});
  list.querySelectorAll('[data-show]').forEach(b=>b.onclick=()=>janela('mostrar',b.dataset.show));
  list.scrollTop=list.scrollHeight;list.querySelectorAll('img').forEach(i=>{if(!i.complete)i.addEventListener('load',()=>{list.scrollTop=list.scrollHeight},{once:true})})}
 /* v18ac: visualizador da imagem referente com zoom (Ctrl+roda / pinca) e recorte por arrastar. Enter (ou ✓ no celular) anexa o recorte ao campo de mensagem; NAO envia para a IA. O arquivo original nunca e alterado. */
 function cropViewer(src){
  if(ov.querySelector('.aic-cv'))return;
  const coarse=matchMedia('(pointer:coarse)').matches;
  const v=$(`<div class="aic-cv" tabindex="-1"><div class="aic-cv-stage"><img alt="Imagem referente" draggable="false"><div class="aic-cv-sel" hidden><i class="h nw"></i><i class="h ne"></i><i class="h sw"></i><i class="h se"></i></div></div>
   <div class="aic-cv-tip">Arraste sobre a imagem para selecionar um pedaço · Ctrl + roda do mouse para dar zoom · ${coarse?'toque em ✓ para anexar':'Enter anexa o recorte à mensagem'}</div>
   <div class="aic-cv-tools"><button type="button" class="aic-cv-ok" title="Anexar o recorte à mensagem" aria-label="Anexar o recorte à mensagem">✓</button><button type="button" class="aic-cv-x" title="Fechar (Esc)" aria-label="Fechar">×</button></div></div>`);
  ov.append(v);const stage=v.querySelector('.aic-cv-stage'),img=v.querySelector('img'),sel=v.querySelector('.aic-cv-sel'),ok=v.querySelector('.aic-cv-ok');
  let bmp=null,scale=1,tx=0,ty=0,fitS=1,box=null;const pts=new Map();let drag=null,pinch=null;
  const close=()=>{v.remove();removeEventListener('keydown',key,true)};
  const apply=()=>{img.style.transform=`translate(${tx}px,${ty}px) scale(${scale})`};
  const clamp=()=>{const W=stage.clientWidth,H=stage.clientHeight,w=img.naturalWidth*scale,h=img.naturalHeight*scale;
   tx=w<=W?(W-w)/2:Math.min(0,Math.max(W-w,tx));ty=h<=H?(H-h)/2:Math.min(0,Math.max(H-h,ty))};
  const fit=()=>{const W=stage.clientWidth,H=stage.clientHeight;fitS=Math.min(W/img.naturalWidth,H/img.naturalHeight)||1;scale=fitS;tx=(W-img.naturalWidth*scale)/2;ty=(H-img.naturalHeight*scale)/2;apply()};
  img.onload=fit;(async()=>{try{const b=await (await fetch(src)).blob();bmp=await createImageBitmap(b);img.src=URL.createObjectURL(b)}catch(e){img.src=src}})();
  const zoomAt=(cx,cy,f)=>{const r=stage.getBoundingClientRect(),x=cx-r.left,y=cy-r.top;const ns=Math.min(fitS*12,Math.max(fitS*0.5,scale*f));const k=ns/scale;tx=x-(x-tx)*k;ty=y-(y-ty)*k;scale=ns;clamp();apply();paintSel()};
  v.addEventListener('wheel',e=>{e.preventDefault();if(e.ctrlKey||e.metaKey){zoomAt(e.clientX,e.clientY,Math.exp(-e.deltaY*0.01))}else{tx-=e.deltaX;ty-=e.deltaY;clamp();apply();paintSel()}},{passive:false});
  const toImg=(cx,cy)=>{const r=stage.getBoundingClientRect();return{x:(cx-r.left-tx)/scale,y:(cy-r.top-ty)/scale}};
  const paintSel=()=>{if(!box){sel.hidden=true;ok.classList.remove('on');return}sel.hidden=false;ok.classList.add('on');
   const x=Math.min(box.x0,box.x1),y=Math.min(box.y0,box.y1),w=Math.abs(box.x1-box.x0),h=Math.abs(box.y1-box.y0);
   sel.style.left=(tx+x*scale)+'px';sel.style.top=(ty+y*scale)+'px';sel.style.width=(w*scale)+'px';sel.style.height=(h*scale)+'px'};
  const hitHandle=(cx,cy)=>{if(!box)return null;const r=stage.getBoundingClientRect(),x=cx-r.left,y=cy-r.top;const X0=tx+Math.min(box.x0,box.x1)*scale,X1=tx+Math.max(box.x0,box.x1)*scale,Y0=ty+Math.min(box.y0,box.y1)*scale,Y1=ty+Math.max(box.y0,box.y1)*scale;const t=coarse?26:12;
   for(const [n,hx,hy] of [['nw',X0,Y0],['ne',X1,Y0],['sw',X0,Y1],['se',X1,Y1]])if(Math.hypot(x-hx,y-hy)<=t)return n;return null};
  stage.addEventListener('pointerdown',e=>{if(e.target.closest('.aic-cv-tools'))return;stage.setPointerCapture(e.pointerId);pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(pts.size===2){const [a,b]=[...pts.values()];pinch={d:Math.hypot(a.x-b.x,a.y-b.y),mx:(a.x+b.x)/2,my:(a.y+b.y)/2};drag=null;return}
   const h=hitHandle(e.clientX,e.clientY);const p=toImg(e.clientX,e.clientY);
   if(h){const bx={x0:Math.min(box.x0,box.x1),y0:Math.min(box.y0,box.y1),x1:Math.max(box.x0,box.x1),y1:Math.max(box.y0,box.y1)};box=bx;
    drag={mode:'resize',h}}
   else{box={x0:p.x,y0:p.y,x1:p.x,y1:p.y};drag={mode:'new'}}
   paintSel()});
  stage.addEventListener('pointermove',e=>{if(!pts.has(e.pointerId))return;pts.set(e.pointerId,{x:e.clientX,y:e.clientY});
   if(pinch&&pts.size===2){const [a,b]=[...pts.values()];const d=Math.hypot(a.x-b.x,a.y-b.y),mx=(a.x+b.x)/2,my=(a.y+b.y)/2;if(pinch.d>0)zoomAt(mx,my,d/pinch.d);tx+=mx-pinch.mx;ty+=my-pinch.my;clamp();apply();paintSel();pinch={d,mx,my};return}
   if(!drag)return;const p=toImg(e.clientX,e.clientY);const W=img.naturalWidth,H=img.naturalHeight;p.x=Math.max(0,Math.min(W,p.x));p.y=Math.max(0,Math.min(H,p.y));
   if(drag.mode==='new'){box.x1=p.x;box.y1=p.y}
   else{const h=drag.h;if(h.includes('w'))box.x0=p.x;else box.x1=p.x;if(h.includes('n'))box.y0=p.y;else box.y1=p.y}
   paintSel()});
  const up=e=>{pts.delete(e.pointerId);if(pts.size<2)pinch=null;if(drag&&pts.size===0){drag=null;if(box&&(Math.abs(box.x1-box.x0)*scale<6||Math.abs(box.y1-box.y0)*scale<6)){box=null;paintSel()}}};
  stage.addEventListener('pointerup',up);stage.addEventListener('pointercancel',up);
  async function confirm(){if(!box){toast('Arraste sobre a imagem para selecionar um pedaço.');return}
   const x=Math.round(Math.min(box.x0,box.x1)),y=Math.round(Math.min(box.y0,box.y1)),w=Math.round(Math.abs(box.x1-box.x0)),h=Math.round(Math.abs(box.y1-box.y0));if(w<2||h<2)return;
   const srcB=bmp||img;const sx=(bmp?bmp.width:img.naturalWidth)/(img.naturalWidth||1);const c=document.createElement('canvas');c.width=Math.max(1,Math.round(w*sx));c.height=Math.max(1,Math.round(h*sx));
   c.getContext('2d').drawImage(srcB,x*sx,y*sx,w*sx,h*sx,0,0,c.width,c.height);
   const blob=await new Promise(r=>c.toBlob(r,'image/png'));if(!blob)return;
   const base=(name||'imagem').replace(/\.[^.]+$/,'').replace(/[\\/:*?"<>|]+/g,'-');
   addFiles([new File([blob],`${base} - recorte.png`,{type:'image/png'})]);close()}
  const key=e=>{if(!v.isConnected)return;if(e.key==='Enter'){e.preventDefault();e.stopPropagation();confirm()}else if(e.key==='Escape'){e.preventDefault();e.stopPropagation();close()}};
  addEventListener('keydown',key,true);
  ok.onclick=e=>{e.stopPropagation();confirm()};v.querySelector('.aic-cv-x').onclick=e=>{e.stopPropagation();close()};
  new ResizeObserver(()=>{if(img.naturalWidth){fit();paintSel()}}).observe(stage);setTimeout(()=>v.focus({preventScroll:true}),30)}
 function viewer(src){const v=$(`<div class="aic-lb"><img src="${esc(src)}" alt=""><button class="aic-x" title="Fechar">×</button></div>`);v.onclick=()=>v.remove();ov.append(v)}
 async function download(src){try{const b=await (await fetch(src)).blob();const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=`${(name||'imagem').replace(/[\\/:*?"<>|]+/g,'_')} - ${P[prov].s} ${new Date().toLocaleString('pt-BR').replace(/[/:]/g,'-')}.${(b.type.split('/')[1]||'png').replace('jpeg','jpg')}`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)}catch(e){window.open(src,'_blank')}}
 const saveCache=()=>{if(!ephemeral)idb.put(card,{msgs:S.msgs.slice(-200),conv:S.conv,at:Date.now()})};
 // ---------- status ----------
 function paintStatus(){const m=S.mode,st=S.st;let cls='off',txt='',w='';
  if(m==='?'){cls='wait';txt='Conectando ao PC…'}
  else if(m==='local'){const e=st?.provedores?.[prov]?.estado;cls=e==='pronto'?'on':e==='iniciando'||e==='carregando'?'wait':'warn';
   txt=`PC conectado · ${P[prov].n} ${e==='pronto'?'pronto':e==='login'?'sem login':e==='verificacao'?'pede verificação':e==='iniciando'?'abrindo…':e==='erro'?'com problema':e||''}`+(st?.simulado?' (simulado)':'');
   if(e==='login')w=`O ${P[prov].n} não está logado no programa do PC. No PC, abra <b>C:\\jc-chat-bridge\\LOGIN.bat</b> e entre na conta.`;
   if(e==='verificacao')w=`O ${P[prov].n} pediu uma verificação "sou humano". <button class="aic-btn" data-show="${prov}">Mostrar janela no PC</button>`;
   if(st?.janela==='visivel')w+=`${w?'<br>':''}A janela do navegador está aparecendo no PC. <button class="aic-btn" data-hide="1">Esconder janela</button>`}
  else if(m==='nuvem'){const h=S.hb;const fresh=h&&h.online&&Date.now()-(h.atMs||0)<35*60*1000;const e=h?.[prov];cls=fresh?(e==='pronto'?'on':'warn'):'warn';
   txt=fresh?`PC conectado pela nuvem · ${P[prov].n} ${e==='pronto'?'pronto':e==='login'?'sem login':e==='verificacao'?'pede verificação':e||''}`:'PC sem sinal';
   if(!fresh)w='Não encontrei o programa do PC (JC Chat Bridge). O PC precisa estar ligado. Se você está no próprio PC e o Chrome perguntou sobre “acessar a rede local”, clique em <b>Permitir</b> e reabra esta janela.';
   else if(e==='login')w=`O ${P[prov].n} não está logado no PC. No PC, rode <b>LOGIN.bat</b>.`;else if(e==='verificacao')w=`O ${P[prov].n} pediu uma verificação "sou humano" no PC. Abra este chat no próprio PC para mostrar a janela.`}
  else{cls='off';txt='PC desligado';w='O programa do PC (JC Chat Bridge) não respondeu. Ligue o PC ou rode <b>C:\\jc-chat-bridge\\INSTALAR.bat</b>.'}
  stEl.className='aic-st '+cls;stEl.querySelector('span').textContent=txt;warn.innerHTML=w;warn.hidden=!w;
  warn.querySelectorAll('[data-show]').forEach(b=>b.onclick=()=>janela('mostrar',b.dataset.show));warn.querySelectorAll('[data-hide]').forEach(b=>b.onclick=()=>janela('esconder'))}
 async function janela(acao,p){if(S.mode!=='local')return;try{await fetchT(BR+'/janela',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({acao,provider:p})},8000);S.st=await probeLocal();paintStatus()}catch(e){}}
 async function connect(){const st=await probeLocal();if(S.closed)return;
  if(st){S.mode='local';S.st=st;if(!ephemeral)await loadHistory();S.stTimer=setInterval(async()=>{if(document.hidden)return;const s=await probeLocal();if(s){S.st=s;paintStatus()}else{S.mode='off';paintStatus()}},8000)}/* localhost: não gasta cota */
  else if(store.kind==='firebase'&&store.fs){S.mode='nuvem';if(!ephemeral){const c=await idb.get(card);if(c){S.msgs=c.msgs||[];S.conv=c.conv||{}}}
   const fs=store.fs;S.statusUnsub=fs.onSnapshot(fs.doc(store.db,'machine','chat-bridge'),sn=>{S.hb=sn.exists()?sn.data():null;paintStatus()},()=>{S.hb=null;paintStatus()})}/* 1 leitura ao abrir */
  else{S.mode='off';if(!ephemeral){const c=await idb.get(card);if(c){S.msgs=c.msgs||[];S.conv=c.conv||{}}}}
  paint();paintPend();paintStatus()}
 async function loadHistory(){try{const r=await fetchT(BR+'/history?card='+encodeURIComponent(card),{cache:'no-store'},6000);const h=await r.json();S.msgs=h.msgs||[];S.conv=h.conv||{};S.vec=h.vec||null;saveCache();if(ov.classList.contains('vec-on'))vecPaint()}catch(e){if(!ephemeral){const c=await idb.get(card);if(c){S.msgs=c.msgs||[];S.conv=c.conv||{}}}}paint();paintPend()}
 // ---------- enviar ----------
 S.typing={};
 q('form').onsubmit=async e=>{e.preventDefault();await aiReady;if(!aiOK)return toast(AI_MSG);const text=ta.value.trim();const p=prov;
  if(!text){ta.focus();if(S.pend.length||refPending())ta.placeholder='Escreva o comando para a imagem…';return}
  if(S.busy[p])return toast(`Espere o ${P[p].n} terminar a resposta anterior.`);
  if(S.mode!=='local'&&S.mode!=='nuvem'){await connect();if(S.mode!=='local'&&S.mode!=='nuvem')return toast('O programa do PC não está ligado.')}
  const withRef=refPending();const files=S.pend.splice(0);ta.value='';grow();paintPend();
  const um={id:'u-'+uid(),role:'user',provider:p,text,ref:withRef,imgs:files.map(f=>f.url),at:Date.now()};S.msgs.push(um);
  S.busy[p]=true;S.typing[p]={role:'typing',provider:p,text:'',note:S.mode==='nuvem'?'enviando pelo servidor…':'escrevendo…'};paint();
  try{if(S.mode==='local')await sendLocal(p,text,files,withRef);else await sendCloud(p,text,files,withRef,um)}
  catch(err){S.msgs.push({id:'e-'+uid(),role:'erro',provider:p,text:err.message||String(err),code:err.code,at:Date.now()})}
  finally{S.busy[p]=false;delete S.typing[p];if(!S.closed){paint();paintPend();if(S.mode==='local')S.st=await probeLocal()||S.st;paintStatus()}saveCache()}};
 async function sendLocal(p,text,files,withRef){
  const images=await Promise.all(files.map(f=>f.file.size<12e6?toDataURL(f.file):jpeg(f.file,2560,.9)));
  const ref=withRef?await urlToDataURL(await refP||thumb):null;
  const r=await fetchT(BR+'/send',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({card,cardName:name,provider:p,text,images,ref})},60000);
  const j=await r.json();if(!j.ok)throw Object.assign(new Error(j.error||'Falha ao enviar'),{code:j.code});
  for(;;){await new Promise(r=>setTimeout(r,500));let s;try{s=await (await fetchT(BR+'/job?id='+j.job,{cache:'no-store'},5000)).json()}catch(e){continue}
   if(S.typing[p]){S.typing[p].text=s.partial||'';S.typing[p].note=s.status==='fila'?'na fila…':'escrevendo…';if(!S.closed)paint()}
   if(s.status==='pronto'||s.status==='erro')break}
  await loadHistory()}/* o histórico do PC é a fonte certa (inclui o que veio de outros aparelhos) */
 async function sendCloud(p,text,files,withRef,um){const fs=store.fs,db=store.db;
  const budget=Math.floor(760000/Math.max(1,files.length));const images=await Promise.all(files.map(f=>fit(f.file,budget)));
  um.imgs=await Promise.all(files.map(f=>jpeg(f.file,480,.7)));/* cache leve */
  const id=uid();const ref=fs.doc(db,'aiJobs',id);
  await fs.setDoc(ref,{card,cardName:name,provider:p,text,images,includeRef:withRef,refPhotoId:withRef?card:null,status:'pending',createdAt:fs.serverTimestamp(),createdAtMs:Date.now(),from:clientId||''});
  const d=await new Promise((res,rej)=>{let got=false;const to=setTimeout(()=>{if(!got){un();rej(Object.assign(new Error('O PC não respondeu. Ele está ligado com o JC Chat Bridge rodando?'),{code:'offline'}))}},25000);
   const un=fs.onSnapshot(ref,sn=>{const x=sn.data();if(!x)return;if(x.status!=='pending'){got=true;clearTimeout(to)}
    if(x.status==='working'&&S.typing[p]){S.typing[p].note='escrevendo…';if(!S.closed)paint()}
    if(['done','error','expired'].includes(x.status)){un();res(x)}},err=>{clearTimeout(to);rej(err)})});
  if(d.status!=='done')throw Object.assign(new Error(d.error||'Falhou'),{code:d.code});
  S.conv[p]=S.conv[p]||'nuvem';S.msgs.push({id:'a-'+id,role:'ai',provider:p,text:d.reply?.text||'',imgs:d.reply?.images||[],at:Date.now()})}
 // ---------- Vectorizer.AI (no PC, navegador escondido; aqui só a prévia e 4 botões) ----------
 const vq=s=>q('.aic-vec '+s);const vImg=vq('.aic-vview img'),vBusy=vq('.aic-vbusy'),vMsg=vq('.aic-vmsg'),vOpt=vq('.aic-vopt');let vTool=null;S.vbusy=false;
 const srcKey='jc-vec-src:'+card;
 function lastImage(){for(let i=S.msgs.length-1;i>=0;i--){const m=S.msgs[i];if(m.provider==='vec'||m.role==='erro')continue;const u=(m.imgs||[]).slice(-1)[0];if(u)return{u,src:'chat'}}return{u:refFull||thumb,src:'ref'}}
 function vecMsg(h,cls){vMsg.innerHTML=h||'';vMsg.className='aic-vmsg '+(cls||'');vMsg.hidden=!h}
 function vecPaint(){const v=S.vec;const pv=v?.previa?imgSrc(v.previa)+(v.previa.includes('?')?'':'?t='+(v.at||'')):'';if(pv){vImg.src=pv;vImg.hidden=false}else vImg.hidden=true;
  vq('.aic-vfoot small').textContent=v?`Vectorizer.AI${v.cores?` · ${v.cores} cores`:''}${v.fundo?.remover?' · sem fundo':''}`:'Vectorizer.AI';
  ov.querySelectorAll('.aic-vt[data-t]').forEach(b=>{const t=b.dataset.t;b.disabled=S.vbusy||(t!=='chat'&&!v?.url);b.setAttribute('aria-pressed',vTool===t?'true':'false')});vq('.aic-vre').disabled=S.vbusy;
  vModoBtn.disabled=S.vbusy;
  if(vTool)vecTool(vTool,true);else vOpt.hidden=true}
 // Empilhar x Recortar: só muda como o SVG sai (Baixar SVG e Abrir no Corel). Fica salvo neste aparelho.
 const vModoBtn=vq('.aic-vmode');let vModo=localStorage.getItem(VEC_EMP_KEY)==='cutouts'?'cutouts':'stacked';
 function paintModo(){const r=vModo==='cutouts';vModoBtn.innerHTML=(r?IC.cut:IC.stack)+`<span>${r?'Recortar':'Empilhar'}</span>`;vModoBtn.classList.toggle('rec',r);
  vModoBtn.title=r?'Formas RECORTADAS: o fundo fica com buracos onde estão as letras. Clique para trocar para Empilhar.':'Formas EMPILHADAS (padrão): o fundo fica inteiro e as letras por cima. Clique para trocar para Recortar.';
  vModoBtn.setAttribute('aria-label',r?'Modo do SVG: Recortar. Trocar para Empilhar':'Modo do SVG: Empilhar. Trocar para Recortar')}
 vModoBtn.onclick=()=>{vModo=vModo==='cutouts'?'stacked':'cutouts';localStorage.setItem(VEC_EMP_KEY,vModo);paintModo();
  vecMsg(vModo==='cutouts'?'<b>Recortar</b>: o próximo Baixar SVG / Abrir no Corel sai com as formas recortadas (fundo com buracos).':'<b>Empilhar</b>: o próximo Baixar SVG / Abrir no Corel sai com as formas empilhadas (fundo inteiro).','')};
 paintModo();
 const modoAviso=()=>vModo==='cutouts'&&!verMin(S.st?.versao,'1.1.5')?` <br>O programa do PC (JC Chat Bridge ${esc(S.st?.versao||'')}) é antigo e ainda não sabe recortar: saiu empilhado. Atualize para 1.1.5.`:'';
 function vecClose(){ov.classList.remove('vec-on');vq('').hidden=true;vTool=null;setTimeout(()=>ta.focus({preventScroll:true}),30)}
 async function vecRun(body,busyTxt){if(S.vbusy)return null;
  if(S.mode!=='local'){await connect();if(S.mode!=='local'){vecMsg(S.mode==='nuvem'?'O Vectorizer funciona só no próprio PC (com o JC Chat Bridge ligado). Abra este cartão no PC.':'O programa do PC (JC Chat Bridge) não respondeu. Ligue o PC ou rode <b>C:\\jc-chat-bridge\\INSTALAR.bat</b>.','warn');return null}}
  S.vbusy=true;vBusy.hidden=false;vBusy.querySelector('span').textContent=busyTxt||'Trabalhando…';vecMsg('');vecPaint();
  try{const r=await fetchT(BR+'/vec',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({card,cardName:name,...body})},60000);const j=await r.json();
   if(!j.ok)throw Object.assign(new Error(j.error||'Falha'),{code:j.code});let s;
   for(;;){await new Promise(r=>setTimeout(r,700));if(S.closed)return null;try{s=await (await fetchT(BR+'/job?id='+j.job,{cache:'no-store'},5000)).json()}catch(e){continue}
    if(s.status==='fila')vBusy.querySelector('span').textContent='Na fila…';else vBusy.querySelector('span').textContent=busyTxt||'Trabalhando…';if(s.status==='pronto'||s.status==='erro')break}
   if(s.status==='erro')throw Object.assign(new Error(s.error||'Falhou'),{code:s.code});S.vec=s.vec||S.vec;return S.vec}
  catch(err){const c=err.code;vecMsg(c==='login'?'Entre no Vectorizer pelo <b>LOGIN.bat</b> (no PC: <b>C:\\jc-chat-bridge\\LOGIN.bat</b>, 3ª aba).':c==='verificacao'?`${esc(err.message)} <button class="aic-btn" data-show="vec">Mostrar janela no PC</button>`:esc(err.message||String(err)),'warn');
   vMsg.querySelectorAll('[data-show]').forEach(b=>b.onclick=()=>janela('mostrar','vec'));return null}
  finally{S.vbusy=false;vBusy.hidden=true;if(!S.closed)vecPaint()}}
 async function vecStart(){const li=lastImage();localStorage.setItem(srcKey,li.u);const body={acao:'vetorizar',nome:name};
  if(/^\/img\//.test(li.u))body.imagemBridge=li.u;else{try{body.imagem=await urlToDataURL(li.u)}catch(e){body.imagem=await jpeg(li.u,2560,.92)}}
  S.vec=null;vTool=null;vecPaint();await vecRun(body,li.src==='ref'?'Vetorizando a imagem referente…':'Vetorizando a última imagem…')}
 async function vecOpen(){ov.classList.add('vec-on');vq('').hidden=false;vecMsg('');vecPaint();
  if(S.mode==='?')await connect();const li=lastImage();
  if(!S.vec?.url||localStorage.getItem(srcKey)!==li.u)await vecStart()}
 function vecTool(t,keep){if(!keep){vTool=vTool===t?null:t;ov.querySelectorAll('.aic-vt[data-t]').forEach(b=>b.setAttribute('aria-pressed',vTool===b.dataset.t?'true':'false'))}
  if(!vTool){vOpt.hidden=true;return}const v=S.vec||{};vOpt.hidden=false;
  if(vTool==='fundo'){const f=v.fundo||{remover:true,modo:'mask'};
   vOpt.innerHTML=`<label class="aic-vck"><input type="checkbox" ${f.remover!==false?'checked':''}> Remover plano de fundo</label>
    <div class="aic-vseg" role="radiogroup" aria-label="Manter"><button type="button" data-m="mask" class="${f.modo!=='color'?'on':''}" title="Mantém as formas do primeiro plano">Máscara</button><button type="button" data-m="color" class="${f.modo==='color'?'on':''}" title="Mantém só as cores do primeiro plano">Cor</button></div>
    <button type="button" class="aic-vgo">Aplicar</button><button type="button" class="aic-vun" title="Desfazer a última aplicação">${IC.undo}</button>`;
   vOpt.querySelectorAll('[data-m]').forEach(b=>b.onclick=()=>{vOpt.querySelectorAll('[data-m]').forEach(x=>x.classList.toggle('on',x===b))});
   vOpt.querySelector('.aic-vgo').onclick=()=>vecRun({acao:'fundo',remover:vOpt.querySelector('input').checked,modo:vOpt.querySelector('[data-m].on')?.dataset.m||'mask'},'Removendo o fundo…')}
  else if(vTool==='paleta'){const pl=v.paleta,cs=v.coresSaida;
   if(!pl){vOpt.innerHTML='<span class="aic-vhint">Lendo as cores…</span>';if(!S.vbusy)vecRun({acao:'paleta'},'Lendo a paleta…');return}
   if(!cs&&!S.vbusy&&!S.vcoresPedido){S.vcoresPedido=1;vecRun({acao:'cores'},'Lendo as cores…').then(r=>{if(!r){S.vcoresFalhou=1;vecMsg('');if(vTool==='paleta')vecTool('paleta',true)}});}
   const sel=S.vsel=(S.vsel||new Set());if(cs)[...sel].forEach(c=>{if(!cs.some(x=>x.cor===c))sel.delete(c)});
   vOpt.innerHTML=`<div class="aic-vpal"><div class="aic-vrow"><span class="aic-vhint">Cores</span>${cs?`<div class="aic-vsw aic-vmx">${cs.map(c=>`<button type="button" data-c="${esc(c.cor)}" class="${sel.has(c.cor)?'sel':''}" title="${esc(c.cor)}${c.entradas?.length>1?` · ${c.entradas.length} cores mescladas`:''}" style="--c:${esc(c.cor)}">${c.entradas?.length>1?`<span>${c.entradas.length}</span>`:''}</button>`).join('')}</div>`:`<span class="aic-vhint">${S.vcoresFalhou?'Para mesclar cores, atualize o JC Chat Bridge no PC (1.1.3).':'Lendo…'}</span>`}<button type="button" class="aic-vun" title="Desfazer a última aplicação">${IC.undo}</button></div>
    <div class="aic-vtip">${sel.size?`<b>${sel.size} selecionada${sel.size>1?'s':''}</b> · arraste para dentro de outra cor para mesclar · <button type="button" class="aic-vclr">limpar</button>`:'Arraste uma cor para dentro de outra para mesclar · clique/toque para selecionar várias'}</div>
    <div class="aic-vrow aic-vqt"><span class="aic-vhint">Quantidade</span><div class="aic-vsw">${pl.map(c=>`<button type="button" data-n="${c.n}" class="${(v.paleta&&!cs?(v.cores?c.n===v.cores:c.escolhido):c.escolhido)?'on':''}" title="Recalcular com ${c.n} ${c.n>1?'cores':'cor'}${c.recomendado?' (recomendado)':''}" style="--c:${esc(c.cor||'#ccc')}"><span>${c.n}</span></button>`).join('')}</div></div></div>`;
   vOpt.querySelectorAll('[data-n]').forEach(b=>b.onclick=()=>{S.vsel=new Set();vecRun({acao:'paleta',n:+b.dataset.n},'Aplicando a paleta…')});
   vOpt.querySelector('.aic-vclr')?.addEventListener('click',()=>{sel.clear();vecTool('paleta',true)});
   vOpt.querySelectorAll('.aic-vmx [data-c]').forEach(mixDrag)}
  vOpt.querySelector('.aic-vun')?.addEventListener('click',()=>vecRun({acao:'desfazer'},'Desfazendo…'))}
 // Mesclar cores (igual no Vectorizer.AI): arrastar uma cor (ou as selecionadas) para dentro de outra. Mouse e toque (pointer events).
 function mixDrag(b){let st=null;
  b.addEventListener('pointerdown',e=>{if(S.vbusy||e.button>0)return;st={x:e.clientX,y:e.clientY,id:e.pointerId,on:false,ghost:null,alvo:null};try{b.setPointerCapture(e.pointerId)}catch(_){}});
  b.addEventListener('pointermove',e=>{if(!st||e.pointerId!==st.id)return;
   if(!st.on){if(Math.hypot(e.clientX-st.x,e.clientY-st.y)<7)return;st.on=true;const sel=S.vsel;const c=b.dataset.c;st.de=sel.has(c)?[...sel]:[c];
    st.ghost=$(`<div class="aic-vghost">${st.de.slice(0,5).map(x=>`<i style="--c:${esc(x)}"></i>`).join('')}${st.de.length>1?`<b>${st.de.length}</b>`:''}</div>`);document.body.append(st.ghost);
    vOpt.querySelectorAll('.aic-vmx [data-c]').forEach(x=>x.classList.toggle('drag',st.de.includes(x.dataset.c)));vOpt.classList.add('dragging')}
   e.preventDefault();st.ghost.style.transform=`translate(${e.clientX+14}px,${e.clientY+12}px)`;
   const el=document.elementFromPoint(e.clientX,e.clientY)?.closest?.('.aic-vmx [data-c]');const alvo=el&&!st.de.includes(el.dataset.c)?el:null;
   if(alvo!==st.alvo){st.alvo?.classList.remove('drop');alvo?.classList.add('drop');st.alvo=alvo}});
  const fim=e=>{if(!st||e.pointerId!==st.id)return;const s=st;st=null;try{b.releasePointerCapture(e.pointerId)}catch(_){}
   s.ghost?.remove();vOpt.classList.remove('dragging');vOpt.querySelectorAll('.drag,.drop').forEach(x=>x.classList.remove('drag','drop'));
   if(!s.on){if(e.type==='pointerup'){const c=b.dataset.c;S.vsel.has(c)?S.vsel.delete(c):S.vsel.add(c);vecTool('paleta',true)}return}
   if(e.type!=='pointerup'||!s.alvo)return;const para=s.alvo.dataset.c;const de=s.de.filter(x=>x!==para);if(!de.length)return;
   S.vsel=new Set();vecRun({acao:'mesclar',de,para},`Mesclando ${de.length+1} cores…`)};
  b.addEventListener('pointerup',fim);b.addEventListener('pointercancel',fim);
  b.addEventListener('click',e=>e.preventDefault())}
async function vecCorel(){const v=await vecRun({acao:'corel',empilhamento:vModo},'Criando o arquivo do CorelDRAW…');if(v)vecMsg(`Abrindo no CorelDRAW (página 33,5 × 100 cm, formas ${vModo==='cutouts'?'recortadas':'empilhadas'}). Arquivo salvo em <b>Downloads\\JC Vetores</b>${v.corel?.nome?`: ${esc(v.corel.nome)}`:''}.`+modoAviso(),'ok')}
async function vecSVG(){const v=await vecRun({acao:'download',empilhamento:vModo},'Baixando o SVG…');if(!v?.svg)return;
  try{const b=await (await fetchT(BR+v.svg.url,{},20000)).blob();const a=document.createElement('a');a.href=URL.createObjectURL(b);a.download=v.svg.nome||((name||'vetor')+'.svg');a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000)}catch(e){}
  vecMsg(`SVG baixado (formas ${vModo==='cutouts'?'recortadas':'empilhadas'}) e salvo também no PC (C:\\jc-chat-bridge\\dados\\vetores). Ele aparece no chat.`+modoAviso(),'ok');await loadHistory()}
 ov.querySelectorAll('.aic-vt[data-t]').forEach(b=>b.onclick=()=>{const t=b.dataset.t;if(t==='chat')return vecClose();if(t==='svg')return vecSVG();if(t==='corel')return vecCorel();vecTool(t)});
 vq('.aic-vre').onclick=()=>vecStart();vImg.onclick=()=>viewer(vImg.src);
 function toast(t){const e=$(`<div class="aic-toast">${esc(t)}</div>`);ov.append(e);setTimeout(()=>e.remove(),2600)}
 paintProv();paint();paintPend();connect();setTimeout(()=>ta.focus({preventScroll:true}),60);
 return{close}}
window.__aiChat={open:openAIChat,bridge:BR};
