/* Sales Kick-Start — Guided Recruitment and action-oriented replies. Kod Guard asal kekal. */
(()=>{'use strict';
  const $=id=>document.getElementById(id);
  const esc=x=>String(x==null?'':x).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const terms=s=>String(s==null?'':s).replace(/\bBA\b/g,'Agent').replace(/\bBL\b/g,'Leader');
  const linkify=s=>esc(s).replace(/\n/g,'<br>');
  // Simpanan peranti kekal merentasi token Access Guard yang bertukar.
  // Akses portal tetap hanya dibuka selepas Access Guard mengesahkan pengguna.
  const LOCAL_ARCHIVE_KEY='RG_KICKSTART_DEVICE_CONVERSATIONS_V2'; // hanya untuk migrasi dengan persetujuan
  const VAULT_SALT_KEY='RG_KICKSTART_VAULT_SALT_V1';
  const VAULT_PREFIX='RG_KICKSTART_ENCRYPTED_ARCHIVE_V1_';
  const OLD_ARCHIVE_PREFIX='RG_KICKSTART_V9_SAVED_';
  const MAX_LOCAL_SESSIONS=12;
  const MAX_IMPORT_TURNS=2000;

  let library={modules:[],guides:[]},role='BA',tab='reply',active='';
  let sessions=[],pending=null,loading=false,storageFailure=false,importPreview=[];
  let vaultKey=null,vaultStorageKey='',vaultQueue=Promise.resolve(),forcedKind='',wired=false,showAllHistory=false;
  // Pengekalan sesi: tiada mesej sebenar digantikan dengan cadangan yang belum dihantar.
  // Arkib kekal penuh; konteks model sahaja mempunyai had aksara.
  const CONTEXT_MAX_CHARS=32000, CONTEXT_HEAD=6;
  function contextFor(history){
    const all=Array.isArray(history)?history:[];
    const selected=new Map();
    let budget=CONTEXT_MAX_CHARS;
    function add(i){
      if(selected.has(i)||!all[i]||!all[i].text)return false;
      const text=String(all[i].text).slice(0,1200),cost=text.length+60;
      if(cost>budget)return false;
      selected.set(i,{index:i,who:all[i].who,text,seq:i+1});budget-=cost;
      return true;
    }
    // Keep the opening context and most recent dialogue. Reserve room for
    // important intermediate turns when very long chats are truncated.
    for(let i=0;i<Math.min(CONTEXT_HEAD,all.length);i++)add(i);
    const reserve=all.length>30?Math.min(4000,Math.floor(budget/5)):0;
    for(let i=all.length-1;i>=CONTEXT_HEAD;i--){
      const x=all[i];if(!x||!x.text)continue;
      const cost=String(x.text).slice(0,1200).length+60;
      if(cost>Math.max(0,budget-reserve))break;
      add(i);
    }
    // Preserve select intermediate evidence (and the question immediately
    // preceding it), not an AI-created summary that may distort facts.
    const salient=/(?:nama saya|panggil saya|threads|facebook|tiktok|instagram|dari mana|jumpa.*mana|bajet|budget|\bRM\s*\d|model|produk|dokumen|status|permohonan|sudah|dah hantar|dah buat|tak menjadi|setuju|tak setuju|mahal|kontrak|pemasangan|first sale|jualan pertama)/i;
    let pairs=0;
    for(let i=all.length-1;i>=CONTEXT_HEAD&&pairs<10;i--){
      if(selected.has(i)||!all[i]||!salient.test(String(all[i].text||'')))continue;
      if(i>0&&all[i].who==='prospect'&&all[i-1]&&all[i-1].who==='agent'&&!selected.has(i-1)){
        const cost=String(all[i-1].text||'').slice(0,1200).length+60;
        if(cost<=budget)add(i-1);
      }
      if(add(i))pairs++;
    }
    // Fill spare budget with the newest remaining turns.
    for(let i=all.length-1;i>=CONTEXT_HEAD;i--){
      if(selected.has(i)||!all[i]||!all[i].text)continue;
      if(String(all[i].text).slice(0,1200).length+60<=budget)add(i);
    }
    const items=[...selected.values()].sort((a,b)=>a.index-b.index);
    return {history:items.map(({who,text,seq})=>({who,text,seq})),total:all.length,omitted:all.length-items.length};
  }
  const sourceExamples=Array.isArray(window.KS_EXAMPLES)?window.KS_EXAMPLES:[];
  const sourceBranches=Array.isArray(window.KS_BRANCHES)?window.KS_BRANCHES:[];
  function uid(){const b=new Uint8Array(8);crypto.getRandomValues(b);return Array.from(b,x=>x.toString(16).padStart(2,'0')).join('');}
  function notice(s,error=false){const el=$('ksNotice');el.textContent=s||'';el.hidden=!s;el.classList.toggle('bad',error);}
  function showProgress(s){const el=$('ksProgress');el.textContent=s||'';el.hidden=!s;}
  function current(){return sessions.find(s=>s.id===active)||sessions[0];}
  function blank(){return {id:uid(),name:'Prospek '+(sessions.length+1),role,history:[],createdAt:Date.now(),demo:false};}
  function serializedArchive(){
    return {v:2,updatedAt:Date.now(),role,active,sessions:sessions.slice(0,MAX_LOCAL_SESSIONS).map(s=>({
      id:s.id,name:s.name,role:s.role,history:s.history,
      createdAt:s.createdAt,draft:String(s.draft||'').slice(0,2800),demo:!!s.demo
    }))};
  }
  function normalizeArchive(o){
    if(!o||![1,2,3].includes(o.v)||!Array.isArray(o.sessions))return null;
    const list=o.sessions.filter(s=>s&&/^[a-f0-9]{16}$/.test(String(s.id||''))).slice(0,MAX_LOCAL_SESSIONS).map(s=>({
      id:s.id,name:String(s.name||'Prospek').slice(0,60),role:s.role==='BL'?'BL':'BA',
      history:(Array.isArray(s.history)?s.history:[]).filter(h=>h&&typeof h.text==='string'&&h.text.trim()).map(h=>({
        who:h.who==='agent'?'agent':'prospect',text:String(h.text).slice(0,1500),
        editedAt:Number(h.editedAt)||0,recordedAt:Number(h.recordedAt)||0,sourceTimestamp:Number(h.sourceTimestamp)||0,imported:!!h.imported
      })),createdAt:Number(s.createdAt)||Date.now(),draft:String(s.draft||'').slice(0,2800),demo:!!s.demo
    }));
    return {role:o.role==='BL'?'BL':'BA',active:String(o.active||''),sessions:list};
  }
  // Data arkib disulitkan di pelayar menggunakan kata laluan peribadi.
  // Token Access Guard TIDAK digunakan sebagai kunci; setiap login kekal memerlukan Guard.
  async function deriveVault(password){
    if(!crypto?.subtle)throw Error('Pelayar tidak menyokong storan selamat.');
    let saved=localStorage.getItem(VAULT_SALT_KEY);
    if(!saved){const salt=crypto.getRandomValues(new Uint8Array(16));saved=encodeB64(salt);localStorage.setItem(VAULT_SALT_KEY,saved);}
    const base=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveBits']);
    const bits=new Uint8Array(await crypto.subtle.deriveBits({name:'PBKDF2',salt:decodeB64(saved),iterations:220000,hash:'SHA-256'},base,512));
    const key=await crypto.subtle.importKey('raw',bits.slice(0,32),{name:'AES-GCM'},false,['encrypt','decrypt']);
    return {key,storageKey:VAULT_PREFIX+Array.from(bits.slice(32,48),b=>b.toString(16).padStart(2,'0')).join('')};
  }
  function saveError(){
    storageFailure=true;
    if($('ksSaveState'))$('ksSaveState').textContent='Simpanan pelayar gagal';
    notice('Sejarah tidak dapat disimpan dengan selamat. Jangan tutup halaman; semak ruang storan atau buat sandaran peribadi.',true);
  }
  function persist(){
    if(!vaultKey||!vaultStorageKey)return false;
    const snapshot=JSON.stringify(serializedArchive()), key=vaultKey, storageKey=vaultStorageKey;
    // Simpan mengikut giliran untuk mengelak hasil penyulitan yang siap lambat
    // menimpa perubahan yang lebih baharu.
    vaultQueue=vaultQueue.catch(()=>{}).then(async()=>{
      const iv=crypto.getRandomValues(new Uint8Array(12));
      const encrypted=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,new TextEncoder().encode(snapshot));
      localStorage.setItem(storageKey,JSON.stringify({v:1,iv:encodeB64(iv),data:encodeB64(new Uint8Array(encrypted))}));
      storageFailure=false;
      if($('ksSaveState'))$('ksSaveState').textContent='Autosimpan disulitkan pada pelayar ini';
    }).catch(saveError);
    return true;
  }
  async function unlockVault(create){
    const pw=$('ksVaultPassword').value;
    if(pw.length<10){$('ksVaultMessage').textContent='Masukkan kata laluan arkib sekurang-kurangnya 10 aksara.';return;}
    const open=$('ksVaultOpen'),newButton=$('ksVaultCreate');open.disabled=newButton.disabled=true;
    $('ksVaultMessage').textContent='Membuka arkib peribadi…';
    try{
      const derived=await deriveVault(pw);
      const raw=localStorage.getItem(derived.storageKey);
      if(create&&raw){$('ksVaultMessage').textContent='Arkib dengan kata laluan ini sudah wujud. Tekan Buka arkib.';return;}
      if(!create&&!raw){$('ksVaultMessage').textContent='Arkib tidak dijumpai untuk kata laluan ini. Semak kata laluan atau pilih Cipta arkib baharu.';return;}
      let recovered=null,migrate=false;
      if(raw){
        const payload=JSON.parse(raw);
        if(payload.v!==1)throw Error('Versi arkib tidak disokong.');
        const plain=await crypto.subtle.decrypt({name:'AES-GCM',iv:decodeB64(payload.iv)},derived.key,decodeB64(payload.data));
        recovered=normalizeArchive(JSON.parse(new TextDecoder().decode(plain)));
        if(!recovered)throw Error('Arkib tidak dapat dibaca.');
      }else{
        // Arkib lama hanya diambil melalui persetujuan pemilik profil, bukan
        // dipaparkan automatik kepada pengguna Guard yang baharu.
        const old=localStorage.getItem(LOCAL_ARCHIVE_KEY);
        if(old&&confirm('Ada sejarah lama yang belum disulitkan dalam profil pelayar ini.\n\nAdakah anda pemilik sejarah tersebut dan mahu memindahkannya ke arkib peribadi yang baharu?\n\nJangan pilih OK jika ini peranti berkongsi dan sejarah itu bukan milik anda.')){
          recovered=normalizeArchive(JSON.parse(old));migrate=!!recovered;
        }
      }
      vaultKey=derived.key;vaultStorageKey=derived.storageKey;
      if(recovered&&recovered.sessions.length){
        sessions=recovered.sessions;role=recovered.role;active=sessions.some(x=>x.id===recovered.active)?recovered.active:sessions[0].id;
      }else{sessions=[];active='';}
      if(!sessions.length){const s=blank();sessions=[s];active=s.id;}
      if(create){persist();await vaultQueue;if(storageFailure)throw Error('Arkib tidak dapat disimpan.');}
      if(migrate){persist();await vaultQueue;if(!storageFailure)localStorage.removeItem(LOCAL_ARCHIVE_KEY);}
      $('ksVaultPassword').value='';$('ksVault').hidden=true;$('ksAppRoot').classList.remove('ks-vault-locked');
      wire();renderSessions();restoreDraft();renderExampleList();setTab('reply');persist();
    }catch(_){vaultKey=null;vaultStorageKey='';$('ksVaultMessage').textContent='Arkib tidak dapat dibuka atau disimpan. Data asal tidak dipadam.';}
    finally{open.disabled=newButton.disabled=false;}
  }
  // Pemulihan legasi hanya dari dalam arkib peribadi yang dibuka.
  function updateDraft(){const c=current();if(c)c.draft=$('ksMessage').value.slice(0,2800);persist();}
  function restoreDraft(){forcedKind='';const c=current();$('ksMessage').value=c?String(c.draft||''):'';}
  function appendImportedTurn(who,value,timestamp=0){
    const c=current();if(!c)return false;
    const text=String(value||'').trim();if(!text)return false;
    c.history.push({who:who==='agent'?'agent':'prospect',text:text.slice(0,1500),recordedAt:timestamp||Date.now(),sourceTimestamp:timestamp||0,imported:true});
    return true;
  }
  function addManualTurn(){
    const who=$('ksManualWho').value,text=$('ksManualText').value.trim();
    if(!text){notice('Tampal satu mesej WhatsApp dahulu.',true);return;}
    if(pending&&!confirm('Cadangan yang belum selesai akan dibatalkan kerana sejarah berubah. Teruskan?'))return;
    appendImportedTurn(who,text);pending=null;renderProposal();
    $('ksManualText').value='';persist();renderHistory();
    notice('Mesej lama ditambah terus ke sejarah. Tiada cadangan baharu dijana.');
    $('ksManualText').focus();
  }
  // WhatsApp export: [07/12/2026, 10:05:00] Nama: Mesej
  // atau 07/12/26, 10:05 - Nama: Mesej. Mesej bersambung kekal pada bubble sama.
  function whatsappTimestamp(value){
    const t=String(value||'').match(/(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4}),?\s+(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([AP]M)?/i);
    if(!t)return 0;
    let y=Number(t[3]);if(y<100)y+=2000;
    let hh=Number(t[4]);if(t[7])hh=hh%12+(/PM/i.test(t[7])?12:0);
    const m=Number(t[2]),d=Number(t[1]);
    const date=new Date(y,m-1,d,hh,Number(t[5]),Number(t[6]||0));
    return date.getFullYear()===y&&date.getMonth()===m-1&&date.getDate()===d?date.getTime():0;
  }
  function parseExportedChat(raw){
    const result=[];let last=null;
    const time=/^(?:\u200e|\u200f|\ufeff)*\[?\d{1,2}[\/.-]\d{1,2}[\/.-]\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\]?\s*(?:-|–|—)?\s*/i;
    const labeled=/^(Saya|Anda|Me|Prospek|Pelanggan|Agent|Leader|Ejen)\s*:\s*(.+)$/i;
    for(const line of String(raw||'').replace(/\r\n/g,'\n').split('\n')){
      const l=line.trim();if(!l)continue;
      const stamped=time.exec(l);
      if(stamped){
        const body=l.slice(stamped[0].length);
        const split=body.match(/^([^:]{1,100}):\s*(.+)$/);
        if(split&&split[2]){
          last={speaker:split[1].trim(),text:split[2].trim(),who:'prospect',sourceTimestamp:whatsappTimestamp(stamped[0]),timestampLabel:stamped[0].trim()};
          result.push(last);
        }else last=null;
      }else{
        const match=labeled.exec(l);
        if(match){last={speaker:match[1],text:match[2].trim(),who:'prospect',sourceTimestamp:0,timestampLabel:''};result.push(last);}
        else if(last)last.text+='\n'+line;
      }
      if(result.length>=MAX_IMPORT_TURNS)break;
    }
    return result.filter(x=>x.text);
  }
  function previewImport(){
    const raw=$('ksBulkText').value;
    if(!raw.trim()){notice('Tampal transkrip WhatsApp dahulu.',true);return;}
    const items=parseExportedChat(raw);
    if(items.length===MAX_IMPORT_TURNS){notice('Import ini mencapai had 2,000 mesej. Pecahkan eksport kepada beberapa bahagian supaya tiada mesej tertinggal.',true);return;}
    if(!items.length){notice('Format transkrip belum dapat dibaca. Gunakan format eksport WhatsApp atau tambah mesej satu persatu.',true);return;}
    const self=$('ksSelfName').value.trim().toLowerCase();
    importPreview=items.map(x=>({...x,who:/^(saya|anda|me|leader|agent|ejen)$/i.test(x.speaker)||(self&&x.speaker.toLowerCase()===self)?'agent':'prospect'}));
    const host=$('ksBulkPreview');host.replaceChildren();
    const label=document.createElement('p');label.className='ks-help';label.textContent=`Semak ${items.length} mesej dan siapa yang menghantarnya sebelum import. Tiada mesej akan dihantar untuk mendapatkan cadangan.`+(items.some(x=>x.text.length>1500)?' Mesej melebihi 1,500 aksara dipendekkan; semak selepas import.':'');host.appendChild(label);
    const holder=document.createElement('div');holder.className='ks-import-preview-list';
    importPreview.forEach((x,i)=>{
      const row=document.createElement('div');row.className='ks-import-preview-row';
      const speaker=document.createElement('span');speaker.textContent=x.speaker+(x.timestampLabel?' · '+x.timestampLabel.replace(/[-–—\[\]]/g,'').trim():'');row.appendChild(speaker);
      const select=document.createElement('select');select.setAttribute('aria-label','Pengirim mesej '+(i+1));select.dataset.importIndex=i;
      [['prospect','Prospek'],['agent','Saya / Leader']].forEach(([v,t])=>{const o=document.createElement('option');o.value=v;o.textContent=t;select.appendChild(o);});select.value=x.who;
      select.addEventListener('change',()=>{importPreview[i].who=select.value;});row.appendChild(select);
      const body=document.createElement('p');body.textContent=x.text.slice(0,250)+(x.text.length>250?'…':'');row.appendChild(body);holder.appendChild(row);
    });host.appendChild(holder);
    $('ksBulkConfirm').hidden=false;
    $('ksBulkConfirm').textContent=`Import ${items.length} mesej ke sesi ini`;
    notice('Pratonton disediakan. Sila semak pengirim sebelum import.');
  }
  function confirmBulkImport(){
    const c=current();if(!c||!importPreview.length)return;
    if(pending&&!confirm('Cadangan yang belum selesai akan dibatalkan kerana sejarah berubah. Teruskan?'))return;
    const unDated=importPreview.some(x=>!x.sourceTimestamp);
    const warning=`Gabungkan ${importPreview.length} mesej lama ke sesi ${c.name}?\n\nMesej bermasa akan disusun menurut tarikh asal dan pendua bertindih akan dilangkau.`+
      (unDated?'\n\nAda mesej tanpa masa; ia akan diletakkan pada hujung sejarah. Semak urutannya selepas import.':'');
    if(!confirm(warning))return;
    const existing=new Set(c.history.filter(x=>x.sourceTimestamp).map(x=>x.who+'|'+x.sourceTimestamp+'|'+x.text));
    let added=0,skipped=0;
    for(const x of importPreview){
      const who=x.who==='agent'?'agent':'prospect',text=String(x.text).trim().slice(0,1500);
      const timestamp=x.sourceTimestamp||0,key=who+'|'+timestamp+'|'+text;
      if(timestamp&&existing.has(key)){skipped++;continue;}
      c.history.push({who,text,recordedAt:timestamp||Date.now()+added,sourceTimestamp:timestamp,imported:true});
      if(timestamp)existing.add(key);
      added++;
    }
    c.history=c.history.map((x,i)=>({...x,_order:i})).sort((a,b)=>(a.recordedAt||0)-(b.recordedAt||0)||a._order-b._order).map(({_order,...x})=>x);
    pending=null;renderProposal();persist();renderHistory();
    importPreview=[];$('ksBulkText').value='';$('ksBulkPreview').replaceChildren();$('ksBulkConfirm').hidden=true;
    notice(`${added} mesej diimport mengikut kronologi. ${skipped} pendua bermasa dilangkau. Semak semula urutan jika terdapat mesej tanpa tarikh.`);
  }
  function legacyCandidates(){
    const list=[];
    try{for(let i=0;i<localStorage.length;i++){const key=localStorage.key(i);if(key&&key.startsWith(OLD_ARCHIVE_PREFIX)){
      try{const data=normalizeArchive(JSON.parse(localStorage.getItem(key)));if(data&&data.sessions.length)list.push({key,data});}catch(_){}
    }}}catch(_){}
    return list;
  }
  async function recoverLegacy(){
    const old=legacyCandidates();
    if(!old.length){notice('Tiada arkib sesi lama yang pernah disimpan ditemui dalam pelayar ini. Sejarah yang tidak pernah disimpan tidak dapat dipulihkan.',true);return;}
    if(!confirm(`Ditemui ${old.length} simpanan lama pada profil pelayar ini.\n\nPemulihan hanya patut dibuat pada peranti dan profil pelayar sendiri. Arkib lama tidak mempunyai pengesahan identiti kekal.\n\nAdakah ini pelayar peribadi anda dan anda mahu memulihkan sesi yang mungkin milik anda?`))return;
    let added=0;
    for(const block of old)for(const oldSession of block.data.sessions){
      if(!sessions.some(s=>s.id===oldSession.id)&&sessions.length<MAX_LOCAL_SESSIONS){sessions.push(oldSession);added++;}
    }
    if(!added){notice('Tiada sesi baharu untuk ditambahkan, atau had maksimum sesi telah dicapai. Arkib lama tidak dipadam.');return;}
    persist();await vaultQueue;if(storageFailure){sessions=sessions.slice(0,-added);notice('Pemulihan tidak dapat disimpan. Arkib lama kekal.',true);return;}
    renderSessions();
    const allCopied=old.every(block=>block.data.sessions.every(item=>sessions.some(s=>s.id===item.id)));
    if(allCopied&&confirm('Semua sesi lama yang dikenal pasti sudah disalin ke arkib peribadi yang disulitkan.\n\nSalinan lama tanpa penyulitan masih berisiko jika peranti dikongsi. Padam salinan lama yang tidak disulitkan sekarang?')){
      try{old.forEach(block=>localStorage.removeItem(block.key));notice(`${added} sesi lama dipulihkan. Salinan tanpa penyulitan telah dipadam atas persetujuan anda.`);}
      catch(_){notice('Sesi dipulihkan, tetapi sebahagian salinan lama tidak dapat dipadam. Semak storan pelayar.',true);}
    }else notice(`${added} sesi lama ditambah ke arkib selamat. Salinan asal dikekalkan.`);
  }
  function encodeB64(bytes){let result='';for(const x of bytes)result+=String.fromCharCode(x);return btoa(result);}
  function decodeB64(text){return Uint8Array.from(atob(String(text||'')),c=>c.charCodeAt(0));}
  async function backupKey(password,salt){
    const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
    return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:200000,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
  }
  async function exportBackup(){
    const password=$('ksBackupPassword').value;
    if(password.length<8){notice('Gunakan kata laluan sandaran sekurang-kurangnya 8 aksara.',true);return;}
    if(!crypto.subtle){notice('Pelayar ini tidak menyokong sandaran dilindungi kata laluan.',true);return;}
    const button=$('ksExportBackup');button.disabled=true;
    try{
      const salt=crypto.getRandomValues(new Uint8Array(16));const iv=crypto.getRandomValues(new Uint8Array(12));
      const key=await backupKey(password,salt);
      const plaintext=new TextEncoder().encode(JSON.stringify(serializedArchive()));
      const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv},key,plaintext);
      const wrapped={format:'KS_LOCAL_BACKUP',v:1,cipher:'AES-256-GCM',kdf:'PBKDF2-SHA256',iterations:200000,
        salt:encodeB64(salt),iv:encodeB64(iv),data:encodeB64(new Uint8Array(ciphertext))};
      const blob=new Blob([JSON.stringify(wrapped)],{type:'application/json'});const url=URL.createObjectURL(blob);
      const a=document.createElement('a');a.href=url;a.download='Sales-KickStart-sandaran-peribadi.json';document.body.appendChild(a);a.click();a.remove();
      setTimeout(()=>URL.revokeObjectURL(url),15000);
      notice('Fail sandaran telah disediakan. Simpan sendiri bersama kata laluan yang anda ingat.');
    }catch(_){notice('Sandaran tidak dapat disediakan. Cuba pelayar yang menyokong penyulitan.',true);}
    finally{button.disabled=false;}
  }
  async function importBackup(){
    const file=$('ksBackupFile').files?.[0],password=$('ksBackupPassword').value;
    if(!file){notice('Pilih fail sandaran dahulu.',true);return;}
    if(!password){notice('Masukkan kata laluan sandaran.',true);return;}
    if(file.size>30*1024*1024){notice('Fail sandaran terlalu besar untuk diperiksa.',true);return;}
    try{
      const payload=JSON.parse(await file.text());
      if(payload?.format!=='KS_LOCAL_BACKUP'||payload.v!==1||payload.cipher!=='AES-256-GCM'||payload.iterations!==200000)throw Error('format');
      const key=await backupKey(password,decodeB64(payload.salt));
      const decrypted=await crypto.subtle.decrypt({name:'AES-GCM',iv:decodeB64(payload.iv)},key,decodeB64(payload.data));
      const result=normalizeArchive(JSON.parse(new TextDecoder().decode(decrypted)));
      if(!result?.sessions?.length)throw Error('empty');
      const available=Math.max(0,MAX_LOCAL_SESSIONS-sessions.length);
      const toAdd=result.sessions.filter(x=>!sessions.some(s=>s.id===x.id)).slice(0,available);
      if(!toAdd.length){notice('Tiada sesi baharu untuk dipulihkan. Arkib semasa tidak diubah.');return;}
      if(!confirm(`Pulihkan ${toAdd.length} sesi daripada fail ini ke pelayar semasa? Sesi yang sudah ada akan dikekalkan.`))return;
      sessions.push(...toAdd);
      persist();await vaultQueue;if(storageFailure){sessions.splice(-toAdd.length);return;}
      renderSessions();notice(`${toAdd.length} sesi telah dipulihkan daripada sandaran peribadi.`);
    }catch(_){notice('Sandaran tidak dapat dibuka. Semak fail dan kata laluan. Tiada sesi semasa dipadam.',true);}
  }
  function sessionSelect(){const el=$('ksSession');el.replaceChildren();sessions.forEach(s=>{const o=document.createElement('option');o.value=s.id;o.textContent=(s.demo?'LATIHAN · ':'')+s.name;el.appendChild(o);});el.value=active;el.title='Setiap prospek mempunyai konteks berasingan.';}
  function roleRender(){$('ksBA').classList.toggle('selected',role==='BA');$('ksBL').classList.toggle('selected',role==='BL');$('ksBA').setAttribute('aria-pressed',role==='BA'?'true':'false');$('ksBL').setAttribute('aria-pressed',role==='BL'?'true':'false');}
  // Sejarah mencerminkan mesej sebenar, bukan cadangan yang belum dihantar.
  function renderHistory(){
    const el=$('ksHistory'),c=current(),all=c&&c.history||[];
    const offset=!showAllHistory&&all.length>120?all.length-120:0,h=all.slice(offset);
    if(!h.length){el.innerHTML='<p class="ks-quiet">Belum ada mesej direkodkan. Cadangan belum dianggap dihantar sehingga anda mengesahkan teks sebenar.</p>';return;}
    el.innerHTML=(offset?`<button type="button" class="ks-btn ks-outline ks-history-more" data-show-all>Temui ${offset} mesej lebih awal · Paparkan semua</button>`:'')+h.map((x,i)=>`<div class="ks-chat ${x.who==='agent'?'mine':'theirs'}" data-history-index="${offset+i}">
      <div class="ks-chat-meta"><span>${x.who==='agent'?'Anda hantar':'Mesej diterima'}</span><div class="ks-chat-actions"><button type="button" class="ks-inline-edit" data-edit-message="${offset+i}" aria-label="Ubah mesej ini">Ubah</button><button type="button" class="ks-inline-delete" data-delete-message="${offset+i}" aria-label="Padam mesej ini daripada sejarah">Padam</button></div></div>
      <p>${linkify(x.text)}</p>${x.editedAt?'<small class="ks-edited">Teks telah dibetulkan</small>':''}
    </div>`).join('');
    el.querySelectorAll('[data-show-all]').forEach(b=>b.addEventListener('click',()=>{showAllHistory=true;renderHistory();}));
    el.querySelectorAll('[data-edit-message]').forEach(b=>b.addEventListener('click',()=>editHistory(Number(b.dataset.editMessage))));
    el.querySelectorAll('[data-delete-message]').forEach(b=>b.addEventListener('click',()=>deleteHistoryMessage(Number(b.dataset.deleteMessage))));
  }
  function deleteHistoryMessage(index){
    const c=current();
    if(!c||!Number.isInteger(index)||index<0||index>=c.history.length)return;
    const item=c.history[index];
    const warning='Padam mesej '+(item.who==='agent'?'yang anda hantar':'yang diterima')+' ini daripada sejarah Kick-Start?\n\nMesej di WhatsApp tidak akan terpadam.'+
      (pending&&pending.sessionId===c.id?'\n\nCadangan yang belum selesai direkodkan juga akan dibatalkan.':'');
    if(!confirm(warning))return;
    c.history.splice(index,1);
    // Cadangan yang dijana sebelum pembetulan sejarah tidak lagi boleh dianggap sah.
    if(pending&&pending.sessionId===c.id){pending=null;renderProposal();}
    persist();
    renderHistory();
    notice('Mesej dipadam daripada sejarah sesi ini. Cadangan seterusnya akan menggunakan kronologi yang dikemas kini.');
  }
  function editHistory(index){
    const c=current(),item=c&&c.history[index];if(!item)return;
    const wrap=$('ksHistory').querySelector(`[data-history-index="${index}"]`);if(!wrap)return;
    wrap.innerHTML=`<label for="ksEditHistory">Betulkan teks yang sebenarnya ${item.who==='agent'?'dihantar':'diterima'}</label>
      <textarea id="ksEditHistory" class="ks-edit-history" maxlength="1500" aria-label="Edit mesej sebenar">${esc(item.text)}</textarea>
      <div class="ks-action-row"><button type="button" class="ks-btn ks-primary" id="ksEditSave">Simpan pembetulan</button><button type="button" class="ks-btn ks-minor" id="ksEditCancel">Batal</button></div>`;
    const input=$('ksEditHistory');input.focus();input.setSelectionRange(input.value.length,input.value.length);
    $('ksEditCancel').addEventListener('click',renderHistory);
    $('ksEditSave').addEventListener('click',()=>{
      const actual=input.value.trim();if(!actual){notice('Teks mesej tidak boleh dikosongkan.',true);input.focus();return;}
      if(maybeInjection(actual)&&!confirm('Teks mungkin mengandungi maklumat peribadi. Sila padamkan sebelum disimpan. Teruskan?'))return;
      if(actual!==item.text){item.text=actual;item.editedAt=Date.now();persist();
        if(pending){pending=null;renderProposal();}
        notice('Kronologi dikemas kini. Cadangan seterusnya akan merujuk teks yang dibetulkan.');
      }
      renderHistory();
    });
  }
  function replyParts(result){
    const parts=Array.isArray(result&&result.messages)?result.messages.filter(x=>typeof x==='string'&&x.trim()).slice(0,3):[];
    // Jangan guna susunan berasingan jika semakan gaya telah mengubah teks akhir.
    return parts.length>1&&parts.join('\n\n')===String(result.reply||'')?parts:[String(result&&result.reply||'')];
  }
  function renderProposal(){
    const el=$('ksProposal');if(!pending){el.hidden=true;el.innerHTML='';return;}el.hidden=false;
    const r=pending.result,method=r.mode==='panduan'?'Panduan Asas':'Cadangan Disediakan';
    const parts=replyParts(r),multiple=parts.length>1;
    const recordHint=pending.internal?'Ini soalan kerja sendiri. Jangan rekod sebagai mesej keluar jika anda belum benar-benar menghantarnya.':'Ubah ayat di bawah jika berbeza daripada WhatsApp. Hanya mesej yang anda sahkan telah dihantar akan masuk ke sejarah.';
    if(!Array.isArray(pending.actualParts)||pending.actualParts.length!==parts.length){
      pending.actualParts=parts.map(x=>terms(x).slice(0,1500));pending.partStatus=parts.map(()=>null);
    }
    const head=`<div class="ks-reply-heading"><div><span class="ks-label">CADANGAN RESPONS</span><h2>Apa patut saya balas?</h2></div><span class="ks-tag">${esc(method)}</span></div>`;
    const details=`${r.warning?`<p class="ks-inline-note">${esc(r.mode==='panduan'?'Cadangan sementara dipaparkan. Sila semak sebelum dihantar.':'Sila semak cadangan sebelum dihantar.')}</p>`:''}
      <details class="ks-explain"><summary>Kenapa balas begini? Apa langkah seterusnya?</summary><p><b>Sebab:</b> ${esc(terms(r.why||'Respons disesuaikan dengan soalan semasa.'))}</p><p><b>Selepas ini:</b> ${esc(terms(r.next||'Tunggu respons sebenar prospek sebelum meneruskan.'))}</p></details>`;
    if(!multiple){
      el.innerHTML=head+`<div class="ks-reply-text" id="ksReplyText">${linkify(terms(r.reply||''))}</div>
        <div class="ks-action-row"><button class="ks-btn ks-primary" id="ksCopy">Salin Balasan</button><button class="ks-btn ks-minor" id="ksRegenerate">Jana Semula</button><button class="ks-btn ks-minor" id="ksDiscard">Batalkan Cadangan</button></div>
        <div class="ks-actual-box"><label for="ksActualReply">Jika anda sudah membalas, apa mesej sebenar yang dihantar?</label>
        <p class="ks-help">${esc(recordHint)}</p>
        <textarea id="ksActualReply" maxlength="1500" rows="4" aria-label="Mesej sebenar dihantar">${esc(pending.actualReply||pending.actualParts[0])}</textarea>
        <button class="ks-btn ks-outline" id="ksSent">Rekod mesej sebenar</button><p class="ks-help">Hanya rekod jika mesej ini benar-benar dihantar melalui WhatsApp.</p></div>`+details;
      $('ksCopy').addEventListener('click',()=>copyText(terms(r.reply||'')));
      $('ksActualReply').addEventListener('input',e=>{pending.actualReply=e.target.value;pending.actualParts[0]=e.target.value;});
      $('ksSent').addEventListener('click',()=>{
        const actual=$('ksActualReply').value.trim();if(!actual){notice('Tampal atau tulis mesej sebenar yang dihantar dahulu.',true);$('ksActualReply').focus();return;}
        if(!confirmActual(actual))return;
        saveOutgoing(actual);pending=null;$('ksMessage').value='';const cDone=current();if(cDone)cDone.draft='';persist();renderProposal();renderHistory();
        notice('Mesej sebenar telah direkodkan. Balasan seterusnya akan menyambung sesi ini.');$('ksMessage').focus();
      });
    }else{
      const status=pending.partStatus||parts.map(()=>null);
      el.innerHTML=head+`<p class="ks-help">Cadangan dipecahkan supaya mudah dihantar. Hantar dan rekod setiap mesej mengikut turutan. Jika pelanggan membalas sebelum semua mesej dihantar, hanya rekod yang benar-benar dihantar.</p>`+
        parts.map((part,i)=>`<div class="ks-reply-segment" data-part="${i}">
          <div class="ks-part-title">Mesej ${i+1}${status[i]==='sent'?' · Direkod':status[i]==='skipped'?' · Tidak dihantar':''}</div>
          <div class="ks-reply-text">${linkify(terms(part))}</div>
          ${status[i] ? '' : `<div class="ks-action-row"><button type="button" class="ks-btn ks-primary" data-part-copy="${i}">Salin mesej ini</button></div>
            <label for="ksActualPart${i}">Teks sebenar yang dihantar (boleh ubah)</label>
            <textarea class="ks-actual-part" id="ksActualPart${i}" rows="3" maxlength="1500">${esc(pending.actualParts[i])}</textarea>
            <div class="ks-action-row"><button class="ks-btn ks-outline" data-part-record="${i}">Rekod mesej ini</button><button class="ks-btn ks-minor" data-part-skip="${i}">Tidak dihantar</button></div>`}
        </div>`).join('')+
        `<div class="ks-action-row">${!status.some(x=>x==='sent')?'<button class="ks-btn ks-minor" id="ksRegenerate">Jana Semula</button>':''}<button class="ks-btn ks-minor" id="ksDiscard">${status.some(x=>x==='sent')?'Selesaikan tanpa hantar baki':'Batalkan Cadangan'}</button></div>`+details;
      const nextIndex=status.findIndex(x=>!x);
      el.querySelectorAll('[data-part-copy]').forEach(b=>b.addEventListener('click',()=>copyText(terms(parts[Number(b.dataset.partCopy)]))));
      el.querySelectorAll('.ks-actual-part').forEach(area=>area.addEventListener('input',e=>{pending.actualParts[Number(e.target.id.replace('ksActualPart',''))]=e.target.value;}));
      el.querySelectorAll('[data-part-record]').forEach(b=>b.addEventListener('click',()=>{
        const i=Number(b.dataset.partRecord);if(i!==nextIndex){notice('Rekod atau tandakan tidak dihantar pada mesej sebelumnya dahulu supaya turutan tepat.',true);return;}
        const actual=$('ksActualPart'+i).value.trim();if(!actual){notice('Tulis mesej sebenar yang dihantar dahulu.',true);return;}
        if(!confirmActual(actual))return;
        saveOutgoing(actual);pending.partStatus[i]='sent';persist();renderHistory();
        if(pending.partStatus.every(Boolean)){pending=null;$('ksMessage').value='';const cDone=current();if(cDone)cDone.draft='';persist();renderProposal();notice('Semua mesej yang dihantar sudah direkodkan.');$('ksMessage').focus();}
        else{renderProposal();notice('Mesej '+(i+1)+' direkodkan. Teruskan hanya jika mesej berikutnya benar-benar dihantar.');}
      }));
      el.querySelectorAll('[data-part-skip]').forEach(b=>b.addEventListener('click',()=>{
        const i=Number(b.dataset.partSkip);if(i!==nextIndex){notice('Selesaikan mesej sebelumnya dahulu.',true);return;}
        pending.partStatus[i]='skipped';
        if(pending.partStatus.every(Boolean)){pending=null;$('ksMessage').value='';const cDone=current();if(cDone)cDone.draft='';persist();renderProposal();notice('Cadangan selesai. Hanya mesej yang disahkan dihantar direkodkan.');}
        else{renderProposal();notice('Mesej '+(i+1)+' tidak direkodkan kerana tidak dihantar.');}
      }));
    }
    const regen=$('ksRegenerate');
    if(regen)regen.addEventListener('click',()=>regenerateProposal());
    $('ksDiscard').addEventListener('click',()=>{
      if(loading){notice('Cadangan sedang disediakan. Selesaikan proses dahulu.',true);return;}
      const statuses=Array.isArray(pending.partStatus)?pending.partStatus:[];
      const alreadySent=statuses.some(x=>x==='sent');
      const promptText=alreadySent
        ?'Selesaikan cadangan ini tanpa menghantar mesej selebihnya?\n\nMesej yang telah direkod akan KEKAL dalam sejarah.'
        :'Batalkan cadangan yang belum dihantar?\n\nSejarah perbualan tidak akan dipadam dan mesej WhatsApp tidak akan berubah.';
      if(!confirm(promptText))return;
      const incomingRecorded=!!pending.incomingRecorded;
      pending=null;renderProposal();
      notice(alreadySent?'Cadangan selebihnya dibatalkan. Mesej sebenar yang sudah dihantar kekal.':
        incomingRecorded?'Cadangan dibatalkan. Mesej diterima masih berada dalam sejarah.':'Cadangan dibatalkan. Sejarah tidak berubah.');
    });
  }
  function regenerateProposal(){
    if(loading){notice('Cadangan masih sedang disediakan.',true);return;}
    if(!pending)return;
    const statuses=Array.isArray(pending.partStatus)?pending.partStatus:[];
    if(statuses.some(x=>x==='sent')){notice('Ada mesej yang sudah dihantar. Jangan jana semula cadangan lama; sambung daripada mesej sebenar dalam sejarah.',true);return;}
    const editedInput=$('ksMessage').value.trim();
    if(editedInput&&editedInput!==pending.message&&!confirm('Teks input sekarang berbeza. Jana semula untuk mesej asal yang sedang dicadangkan?'))return;
    const originalParts=replyParts(pending.result);
    if(pending.actualParts&&pending.actualParts.some((t,i)=>t!==terms(originalParts[i]||'').slice(0,1500))&&
       !confirm('Anda sudah mengubah teks cadangan. Jana Semula akan menggantikannya. Teruskan?'))return;
    const oldSuggestion=pending.result.reply;
    $('ksMessage').value=pending.message;
    generate({alternativeToAvoid:oldSuggestion});
  }
  function confirmActual(actual){
    if(maybeInjection(actual)&&!confirm('Mesej mengandungi data peribadi. Sila padam butiran sensitif sebelum merekodkan. Teruskan?'))return false;
    if(/\[[A-Z][A-Z0-9 \/-]{2,65}\]/.test(actual)&&!confirm('Mesej masih mengandungi penanda seperti [LINK ...] atau [SYARAT ...]. Adakah itu benar-benar teks yang telah dihantar?'))return false;
    return true;
  }
  function saveOutgoing(actual){
    const c=current();if(!c)return;
    c.history.push({who:'agent',text:actual,recordedAt:Date.now()});
  }
  async function copyText(text){try{await navigator.clipboard.writeText(text);notice('Balasan telah disalin. Semak sebelum dihantar dalam WhatsApp.');}catch(_){const el=document.createElement('textarea');el.value=text;document.body.appendChild(el);el.select();try{document.execCommand('copy');notice('Balasan telah disalin.');}catch(_){notice('Pelayar tidak membenarkan salinan automatik. Sila salin teks secara manual.',true);}el.remove();}}
  function renderSessions(){sessionSelect();renderHistory();renderProposal();roleRender();if($('ksSaveState'))$('ksSaveState').textContent=storageFailure?'Simpanan pelayar gagal':'Autosimpan aktif pada pelayar ini';}
  function setRole(next){if(next===role)return;if(pending&&!confirm('Cadangan yang belum dihantar akan dibuang apabila menukar peranan. Teruskan?'))return;const old=current();if(old)old.draft=$('ksMessage').value.slice(0,2800);role=next;pending=null;const c=current();if(c&&c.history.length){if(sessions.length>=MAX_LOCAL_SESSIONS){role=c.role;notice('Had 12 sesi telah dicapai. Padam sesi tidak diperlukan atau buat sandaran sendiri sebelum menambah sesi.',true);return;}const n=blank();n.role=role;sessions.unshift(n);active=n.id;}else if(c)c.role=role;persist();renderSessions();restoreDraft();renderExampleList();}
  function setTab(next){tab=next;for(const x of ['reply','examples']){$('ksTab_'+x).classList.toggle('on',x===next);$('ksTab_'+x).setAttribute('aria-selected',x===next?'true':'false');$('ksPanel_'+x).hidden=x!==next;}}
  function newSession(){showAllHistory=false;if(sessions.length>=MAX_LOCAL_SESSIONS){notice('Had 12 sesi telah dicapai. Simpan sandaran sendiri dan padam sesi tidak diperlukan sebelum menambah sesi baharu.',true);return;}if(pending&&!confirm('Cadangan belum disahkan hantar. Mulakan sesi baharu?'))return;const previous=current();if(previous)previous.draft=$('ksMessage').value.slice(0,2800);const c=blank();sessions.unshift(c);active=c.id;pending=null;$('ksMessage').value='';persist();renderSessions();notice('Sesi baharu dibuat untuk prospek yang berbeza.');}
  function rename(){const c=current();if(!c)return;const newName=prompt('Nama ringkas sesi (elakkan nama penuh/telefon pelanggan):',c.name);if(newName==null)return;c.name=String(newName).trim().slice(0,60)||c.name;persist();sessionSelect();}
  function removeSession(){showAllHistory=false;if(!confirm('Padam sesi ini daripada Kick-Start pada peranti ini?'))return;sessions=sessions.filter(s=>s.id!==active);if(!sessions.length)sessions=[blank()];active=sessions[0].id;pending=null;restoreDraft();persist();renderSessions();notice('Sesi dipadam.');}
  function isWorkQuestion(raw){
    const m=String(raw||'').trim().toLowerCase();
    // Sengaja ketat: jangan tersalah klasifikasi mesej pelanggan biasa sebagai soalan dalaman.
    return /^(?:(?:agent|ejen|customer|pelanggan|prospek|team|pasukan)\s+saya\b|(?:agent|ejen)\s+(?:baharu|baru)\s+(?:bertanya|tanya|nak\s+tahu|meminta)\b|(?:saya|aku)\s+(?:nak\s+(?:guide|bimbing|latih)\s+(?:agent|ejen)|tak\s+tahu\s+(?:nak\s+balas|nak\s+guide|nak\s+reply)|patut\s+balas|perlu\s+balas)|(?:macam mana|bagaimana|apa)\s+(?:saya\s+(?:patut|perlu|kena|boleh)\s+(?:balas|bimbing|guide|reply)|nak\s+saya\s+balas|perlu\s+saya\s+buat)\b|tolong\s+(?:guide|ajar|bantu)\s+saya\b)/i.test(m);
  }
  function maybeInjection(raw){return /password|kata laluan|OTP|no\.?(?: kad| ic| kp)|mykad|[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}|\b(?:\+?60|0)1\d[\s-]?(?:\d[\s-]?){7,9}\b|\b\d{6}-?\d{2}-?\d{4}\b/i.test(raw);}
  function trainingExcerpt(text,kind,history){
    const example=sourceExamples.find(e=>e.role===role);
    if(!example)return '';
    const input=([String(text||'')].concat((Array.isArray(history)?history:[]).slice(-3).map(t=>String(t&&t.text||'')))).join(' ').toLowerCase();
    const stage=/(?:daftar|pendaftaran|jemputan|invitation|e-mel|email)/i.test(input)?'registration':
      /(?:harga|bulanan|berapa|kontrak|bayaran|mahal)/i.test(input)?'presentation':
      /(?:dah lulus|onboard|group|vault|orientasi)/i.test(input)?'onboarding':'';
    if(!stage)return '';
    const turn=example.turns.filter(t=>t.who==='agent'&&t.stage===stage).slice(0,2);
    return turn.map(t=>'Contoh latihan ('+stage+'): '+t.text+'\nNota: '+(t.note||'Bukan prosedur rasmi.')).join('\n\n').slice(0,1050);
  }
  async function generate(options={}){if(loading)return;const c=current();const text=$('ksMessage').value.trim();if(text.length<1){notice('Tampal mesej atau soalan kerja terlebih dahulu.',true);return;}if(text.length>2800){notice('Mesej terlalu panjang. Had maksimum ialah 2,800 aksara.',true);return;}
    if(maybeInjection(text)){
      if(!confirm('Mesej mungkin mengandungi data peribadi atau sensitif. Pastikan maklumat tersebut dibuang sebelum diproses. Teruskan?'))return;
    }
    // Jangan membuang cadangan lama secara senyap jika pengguna sudah membalas di WhatsApp
    // tetapi terlupa merekod teks sebenar. Kronologi lebih penting daripada kemudahan palsu.
    if(pending&&pending.sessionId===c.id&&!pending.internal&&pending.message!==text){
      const proceed=confirm('Balasan sebelumnya belum direkodkan. Jika anda SUDAH menghantarnya dalam WhatsApp, tekan Batal dan rekod mesej sebenar dahulu. Jika belum menghantar apa-apa, tekan OK untuk meneruskan.');
      if(!proceed)return;
    }
    const startedSession=c.id,startedRole=role,kind=(forcedKind==='internal'||forcedKind==='message')?forcedKind:(isWorkQuestion(text)?'internal':'message');
    // Menjana semula cadangan untuk mesej terakhir tidak menggandakan mesej masuk.
    const tail=c.history[c.history.length-1];
    const sameIncoming=kind==='message'&&!!tail&&tail.who==='prospect'&&tail.text===text;
    const originalHistory=JSON.stringify(c.history);
    const context=contextFor(sameIncoming?c.history.slice(0,-1):c.history);
    loading=true;$('ksGenerate').disabled=true;$('ksGenerate').textContent='Sedang menyediakan…';showProgress('Membaca kronologi sesi dan menyediakan balasan…');notice('');
    try{
      const r=await window.KS_API.call('apiKSReply',[window.KS_guardSession,{
        role:startedRole,business:'Singer',inputKind:kind,message:text,history:context.history,
        historyTotal:context.total,historyOmitted:context.omitted,
        alternativeToAvoid:typeof options.alternativeToAvoid==='string'?options.alternativeToAvoid.slice(0,1100):'',
        trainingExample:trainingExcerpt(text,kind,c.history)
      }]);
      // Cadangan tidak tersedia bukan bubble yang boleh disalin atau direkod.
      // Simpan mesej masuk sebenar supaya kronologi tidak hilang walaupun
      // servis tidak dapat menjana balasan. Input kekal untuk cuba semula.
      if(r&&(r.mode==='unavailable'||r.status==='unavailable')){
        if(active!==startedSession||role!==startedRole||JSON.stringify(c.history)!==originalHistory){
          notice('Sesi berubah semasa permintaan diproses. Semak sesi dan cuba lagi.',true);return;
        }
        if(kind==='message'&&!sameIncoming){
          c.history.push({who:'prospect',text,recordedAt:Date.now()});
                persist();renderHistory();
        }
        forcedKind='';pending=null;renderProposal();
        notice('Cadangan belum dapat disediakan. Mesej diterima telah disimpan dalam sejarah. Cuba tekan Cadangkan Balasan sekali lagi.',true);
        return;
      }
      if(!r||!r.reply)throw Error('Respons kosong.');
      // Elakkan balasan daripada satu sesi masuk ke sesi lain apabila pengguna bertukar sesi ketika proses berjalan.
      if(active!==startedSession||role!==startedRole||JSON.stringify(c.history)!==originalHistory){
        notice('Sesi atau sejarah telah berubah semasa cadangan disediakan. Semak sesi dan cuba sekali lagi.',true);return;
      }
      if(kind==='message'&&!sameIncoming){
        // Simpan mesej diterima SEBAIK sahaja cadangan berjaya, tanpa menunggu mesej keluar.
        c.history.push({who:'prospect',text,recordedAt:Date.now()});
            persist();renderHistory();
      }
      forcedKind='';pending={message:text,sessionId:startedSession,incomingRecorded:kind==='message',result:r,
        actualReply:kind==='internal'?'':terms(r.reply||'').slice(0,1500),actualParts:null,partStatus:null,internal:kind==='internal'};
      renderProposal();showProgress('');$('ksProposal').scrollIntoView({behavior:'smooth',block:'start'});
    }catch(err){
      showProgress('');
      const msg=String(err&&err.message||'');
      // Sambungan/API mungkin gagal sebelum backend sempat mengembalikan 'unavailable'.
      // Simpan mesej prospek yang benar-benar diterima walaupun tiada respons dijana.
      if(active===startedSession&&role===startedRole&&JSON.stringify(c.history)===originalHistory&&kind==='message'&&!sameIncoming){
        c.history.push({who:'prospect',text,recordedAt:Date.now()});
        persist();renderHistory();
      }
      forcedKind='';
      if(/^RG Access Guard:/i.test(msg)){
        notice('Sesi anda memerlukan pengesahan semula. Mesej diterima dikekalkan dalam arkib jika simpanan berjaya.',true);
        if(typeof window.KS_accessDenied==='function')window.KS_accessDenied(msg);
      }else notice('Cadangan belum dapat disediakan. Mesej diterima telah direkod jika berkaitan. Cuba sekali lagi atau hubungi pentadbir jika masalah berulang.',true);
    }
    finally{showProgress('');loading=false;$('ksGenerate').disabled=false;$('ksGenerate').textContent='Cadangkan Balasan';}
  }
  // Setiap tahap dipaparkan dalam bahasa Melayu sahaja, sebagai penerangan praktikal.
  const PHASES={
    approach:['Pendekatan','Memulakan perbualan dengan sopan.'],
    rapport:['Membina hubungan','Mewujudkan keselesaan dan kepercayaan.'],
    discovery:['Mengenal pasti keperluan','Memahami masalah, tujuan dan kemampuan.'],
    presentation:['Penerangan produk','Mengaitkan penyelesaian dengan keperluan.'],
    objection:['Menjawab bantahan','Memahami keraguan tanpa memaksa.'],
    closing:['Mendapatkan persetujuan','Mengesahkan keputusan dan kefahaman.'],
    registration:['Pendaftaran dan proses','Mengikuti saluran rasmi yang relevan.'],
    onboarding:['Bimbingan awal','Membantu Agent memulakan tindakan.'],
    coaching:['Bimbingan berterusan','Menyesuaikan bantuan dengan keadaan Agent.'],
    followup:['Susulan','Menyambung perbualan pada masa yang sesuai.'],
    aftersales:['Selepas jualan','Memastikan urusan dan sokongan diteruskan.']
  };
  function exampleHTML(value){return esc(terms(value)).replace(/\[([A-Z][A-Z0-9 ]{2,40})\]/g,(_,name)=>`<span class="ks-placeholder">[${name}]</span>`).replace(/\n/g,'<br>');}
  function phaseBadge(stage){const p=PHASES[stage]||PHASES.approach;return `<span class="ks-phase-pill ks-stage-${esc(stage)}" title="${esc(p[1])}">${esc(p[0])}</span>`;}
  function storyTurnHTML(t,i,labelMain,labelOther,copyAttr){
    const phase=PHASES[t.stage]?t.stage:'approach';
    if(t.who==='action')return `<div class="ks-story-action ks-phase-border ks-stage-${esc(phase)}">${phaseBadge(phase)}<strong>Perkembangan situasi</strong><p>${exampleHTML(t.text)}</p></div>`;
    const mine=t.who==='agent';
    return `<div class="ks-story-row ks-phase-border ks-stage-${esc(phase)} ${mine?'own':''}"><div class="ks-story-meta"><span>${mine?esc(labelMain):esc(labelOther)}</span>${phaseBadge(phase)}</div><div class="ks-story-bubble">${exampleHTML(t.text)}</div>${mine?`<button type="button" class="ks-inline-copy" ${copyAttr}="${i}">Salin mesej</button>`:''}${t.note?`<details class="ks-story-why"><summary>Mengapa ayat ini?</summary><p>${esc(terms(t.note))}</p></details>`:''}</div>`;
  }
  async function copyScenarioText(input){
    let text=terms(input);
    const tokens=[...new Set((text.match(/\[[A-Z][A-Z0-9 ]{2,40}\]/g)||[]))];
    for(const token of tokens){
      const value=prompt('Untuk menyalin mesej ini, gantikan '+token+' dengan maklumat sebenar yang telah disahkan. Tekan Batal jika bahan belum tersedia:','');
      if(value===null){notice('Salinan dibatalkan. Jangan hantar mesej dengan penanda yang belum diganti.',true);return;}
      if(!value.trim()){notice('Penanda '+token+' belum diisi. Salinan dibatalkan untuk mengelakkan mesej tidak lengkap.',true);return;}
      text=text.split(token).join(value.trim());
    }
    await copyText(text);
  }
  function renderExampleList(){
    const root=$('ksExampleList'),view=$('ksExampleContent');
    const example=sourceExamples.find(e=>e.role===role);
    const branches=sourceBranches.filter(e=>e.role===role);
    if(!example){root.replaceChildren();view.innerHTML='<p>Contoh belum tersedia bagi peranan ini.</p>';return;}
    root.replaceChildren();
    const used=[...new Set(example.turns.map(t=>t.stage).filter(s=>PHASES[s]))];
    const guide=`<details class="ks-label-guide"><summary>Fahami penanda peringkat</summary><div class="ks-stage-legend">${used.map(stage=>`<span class="ks-legend-item">${phaseBadge(stage)}</span>`).join('')}</div><p>Peringkat boleh berulang apabila pelanggan atau Agent mengemukakan soalan baharu. Warna hanyalah bantuan membaca, bukan susunan wajib.</p></details>`;
    const labelMain=role==='BL'?'Leader':'Agent';
    const labelOther=role==='BL'?'Calon / Agent':'Pelanggan';
    const alt=branches.length?`<details class="ks-alternatives"><summary><span>Bagaimana jika jawapannya berbeza?</span><small>${branches.length} situasi alternatif · Buka apabila diperlukan</small></summary><p class="ks-alt-intro">Ini laluan alternatif, bukan sambungan kronologi utama. Pilih hanya keadaan yang benar-benar berlaku.</p><div class="ks-alt-list">${branches.map((b,j)=>`<details class="ks-alt-item"><summary>${esc(terms(b.title))}</summary><p class="ks-alt-subtitle">${esc(terms(b.subtitle))}</p><div class="ks-story ks-alt-story">${b.turns.map((t,k)=>storyTurnHTML(t,k,labelMain,labelOther,`data-branch-${j}-copy`)).join('')}</div></details>`).join('')}</div></details>`:'';
    view.innerHTML=`<div class="ks-example-head"><h2>${esc(terms(example.title))}</h2><p>${esc(terms(example.subtitle))}</p></div>
      ${guide}
      ${example.statusNote?`<p class="ks-example-status">${esc(terms(example.statusNote))}</p>`:''}
      <div class="ks-story">${example.turns.map((t,i)=>storyTurnHTML(t,i,labelMain,labelOther,'data-example-copy')).join('')}</div>
      ${alt}
      <div class="ks-example-finish"><p><strong>Pengajaran utama:</strong> ${esc(terms(example.outcome))}</p><p>Contoh perbualan ini bukan SOP rasmi. Isi penanda seperti [LINK CATALOGUE], [GAMBAR] dan [VIDEO] sendiri dalam WhatsApp selepas menyalin teks.</p><button type="button" class="ks-btn ks-outline" id="ksTryExample">Cuba situasi ini di Balas Sekarang</button></div>`;
    view.querySelectorAll('[data-example-copy]').forEach(b=>b.addEventListener('click',()=>{
      const item=example.turns[Number(b.dataset.exampleCopy)];if(item)copyScenarioText(item.text);
    }));
    branches.forEach((branch,j)=>view.querySelectorAll(`[data-branch-${j}-copy]`).forEach(b=>b.addEventListener('click',()=>{
      const item=branch.turns[Number(b.getAttribute(`data-branch-${j}-copy`))];if(item)copyScenarioText(item.text);
    })));
    $('ksTryExample').addEventListener('click',()=>{
      if(sessions.length>=MAX_LOCAL_SESSIONS){notice('Had 12 sesi telah dicapai. Selesaikan atau buang sesi latihan lama sebelum mencuba contoh.',true);return;}
      if(pending&&!confirm('Cadangan yang belum direkodkan akan dibuang. Sesi prospek sebenar tidak akan diubah. Teruskan?'))return;
      const first=example.turns.find(t=>t.who==='prospect');if(!first)return;
      const previous=current();if(previous)previous.draft=$('ksMessage').value.slice(0,2800);
      const demo=blank();demo.demo=true;demo.name=example.title.slice(0,50);demo.role=role;
      sessions.unshift(demo);active=demo.id;
      pending=null;renderProposal();$('ksMessage').value=first.text;forcedKind='message';updateDraft();renderSessions();setTab('reply');
      $('ksMessage').focus();$('ksMessage').scrollIntoView({behavior:'smooth',block:'center'});
      notice('Sesi LATIHAN berasingan dicipta. Sejarah prospek sebenar tidak disentuh.');
    });
  }
  function wire(){
    if(wired)return; wired=true;
    $('ksBA').addEventListener('click',()=>setRole('BA'));$('ksBL').addEventListener('click',()=>setRole('BL'));
    $('ksTab_reply').addEventListener('click',()=>setTab('reply'));$('ksTab_examples').addEventListener('click',()=>setTab('examples'));
    $('ksGenerate').addEventListener('click',generate);$('ksNew').addEventListener('click',newSession);$('ksRename').addEventListener('click',rename);$('ksDelete').addEventListener('click',removeSession);
    $('ksSession').addEventListener('change',e=>{showAllHistory=false;const old=current();if(old)old.draft=$('ksMessage').value.slice(0,2800);active=e.target.value;pending=null;role=current().role;persist();renderSessions();restoreDraft();renderExampleList();notice('Sesi prospek telah ditukar.');});
    $('ksManualAdd').addEventListener('click',addManualTurn);
    $('ksBulkParse').addEventListener('click',previewImport);
    $('ksBulkConfirm').addEventListener('click',confirmBulkImport);
    $('ksRecoverOld').addEventListener('click',recoverLegacy);
    $('ksExportBackup').addEventListener('click',exportBackup);
    $('ksImportBackup').addEventListener('click',importBackup);
    let draftTimer=null;
    $('ksMessage').addEventListener('input',()=>{forcedKind='';clearTimeout(draftTimer);draftTimer=setTimeout(updateDraft,200);});
    window.addEventListener('pagehide',()=>{clearTimeout(draftTimer);const c=current();if(c)c.draft=$('ksMessage').value.slice(0,2800);persist();});
    $('ksMessage').addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='Enter'){e.preventDefault();generate();}});
    $('ksPrivacy').addEventListener('click',()=>{$('ksPrivacyPanel').hidden=!$('ksPrivacyPanel').hidden;});
    document.querySelectorAll('[data-sample]').forEach(b=>b.addEventListener('click',()=>{forcedKind=b.dataset.sampleKind||'message';$('ksMessage').value=b.dataset.sample;updateDraft();$('ksMessage').focus();setTab('reply');}));
  }
  let started=false;
  // Dipanggil apabila Access Guard mengunci portal. Semua kandungan sesi dalam
  // memori disembunyikan SEBELUM orang lain boleh disahkan pada tab yang sama.
  // Tidak mengubah keputusan keselamatan Access Guard sendiri.
  window.KS_archiveLocked=()=>{
    if(vaultKey){const c=current();if(c&&$('ksMessage'))c.draft=$('ksMessage').value.slice(0,2800);persist();}
    vaultKey=null;vaultStorageKey='';sessions=[];active='';pending=null;forcedKind='';showAllHistory=false;
    $('ksVaultPassword').value='';$('ksVault').hidden=false;
    $('ksAppRoot').classList.add('ks-vault-locked');
  };
  window.KS_boot=async prefetched=>{
    if(started)return;started=true;
    $('ksAppRoot').classList.add('ks-vault-locked');
    $('ksVault').hidden=false;
    $('ksVaultOpen').addEventListener('click',()=>unlockVault(false));
    $('ksVaultCreate').addEventListener('click',()=>unlockVault(true));
    $('ksVaultPassword').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();unlockVault(false);}});
    $('ksAppRoot').classList.remove('ks-loading');
  };
})();
