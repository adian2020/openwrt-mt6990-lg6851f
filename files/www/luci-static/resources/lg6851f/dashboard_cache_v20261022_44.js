'use strict';
'require baseclass';

// Display-only browser cache. No RPC, hardware query, router file or timer
// survives leaving this view. Stored markup is reconstructed from safe nodes.
var KEY='lg6851f.dashboard.display.v1', LIMIT=262144, RADIO_MAX_AGE=45000;
var groups={
 signal:'rat bars op rsrp metric-chips',
 cell:'cellline radio-metrics lteanchor bw ca qci ambr reg roaming bler',
 traffic:'dl ul spark-dl spark-ul',
 network:'ip apn sess dns lanip leases wleases carr plmn',
 system:'host uptime dot temps cpu cpu-bar ram ram-bar ram-sub disk disk-bar freqs ppe connections batt batt-l batt-kpi model fwos modem fwmodel fw slot fan-name',
 wifi:'ssid5 ssid24 chan5 chan24 txpower5 txpower24 wenc whid wcountry wcl clist ssid chan whostapd',
 identity:'imei imsi iccid', power:'plug-power'
};
var groupOf=Object.create(null);Object.keys(groups).forEach(function(g){groups[g].split(' ').forEach(function(id){groupOf[id]=g;});});
function isRadio(id){return groupOf[id]==='signal'||groupOf[id]==='cell';}
var tags=/^(DIV|SPAN|B|I|SMALL|BR|TABLE|TBODY|TR|TD|TH|SVG|G|PATH|POLYLINE|LINE|RECT)$/;
var svgTags=/^(SVG|G|PATH|POLYLINE|LINE|RECT)$/;
var attrs=/^(class|title|role|colspan|aria-[a-z-]+|d|points|viewBox|width|height|fill|stroke|stroke-width|x|y|x1|x2|y1|y2)$/;
var styles=['color','background','width','height','display','white-space'];
function serial(node,budget){
 if(--budget.n<0)return null;
 if(node.nodeType===3)return {t:String(node.nodeValue||'').slice(0,8192)};
 if(node.nodeType!==1||!tags.test(node.tagName.toUpperCase()))return null;
 var out={n:node.tagName.toUpperCase(),a:{},s:{},c:[]};
 Array.prototype.forEach.call(node.attributes||[],function(a){if(attrs.test(a.name))out.a[a.name]=a.value.slice(0,2048);});
 // Only the hero's fixed bar identifier is needed inside a cached subtree.
 if(node.id==='fhd-bars'||node.id==='mud-bars')out.a.id=node.id;
 styles.forEach(function(k){var v=node.style.getPropertyValue(k);if(v&&!/url\s*\(|expression|@import/i.test(v))out.s[k]=v;});
 Array.prototype.forEach.call(node.childNodes||[],function(c){var item=serial(c,budget);if(item)out.c.push(item);});
 return out;
}
function material(item,budget){
 if(!item||--budget.n<0)return null;
 if(typeof item.t==='string')return document.createTextNode(item.t.slice(0,8192));
 if(!tags.test(item.n||''))return null;
 var el=svgTags.test(item.n)?document.createElementNS('http://www.w3.org/2000/svg',item.n.toLowerCase()):document.createElement(item.n.toLowerCase());
 Object.keys(item.a||{}).forEach(function(k){var value=String(item.a[k]);if((attrs.test(k)||(k==='id'&&/^(fhd|mud)-bars$/.test(value)))&&!/url\s*\(|javascript:/i.test(value))el.setAttribute(k,value.slice(0,2048));});
 styles.forEach(function(k){var v=item.s&&item.s[k];if(typeof v==='string'&&!/url\s*\(|expression|@import/i.test(v))el.style.setProperty(k,v);});
 (Array.isArray(item.c)?item.c:[]).slice(0,1000).forEach(function(child){var n=material(child,budget);if(n)el.appendChild(n);});
 return el;
}
function readSaved(options){
 try{
  var raw=localStorage.getItem(options.key||KEY),legacy=false;
  if(!raw&&options.legacy){raw=localStorage.getItem(KEY);legacy=true;}
  if(!raw||raw.length>LIMIT)return null;
  var saved=JSON.parse(raw);
  if(saved?.version!==1)return null;
  if(legacy){
   var items={};
   options.legacy.forEach(function(id){if(saved.items?.[id])items[id]=saved.items[id];});
   saved.items=items;
  }
  return saved;
 }catch(e){return null;}
}
function Cache(root,options){
 this.root=root;this.options=options||{};this.items=Object.create(null);this.pending={};this.missing={};this.stamps={};this.clear={};this.scope={};this.signalFallback=false;this.dirty=false;this.lastWrite=0;this.dead=false;
 var saved=readSaved(this.options);
 if(saved){
  var scope=saved.scope;
  if(scope&&typeof scope==='object'&&!Array.isArray(scope)){
   ['device','sim','wifiSample','radioEpoch','radioRat'].forEach(function(k){if(typeof scope[k]==='string'||typeof scope[k]==='number')this.scope[k]=scope[k];},this);
   this.scope.temps={};['CPU','蜂窝模组','WIFI温度'].forEach(function(k){var r=scope.temps?.[k];if(r&&Number.isFinite(r.value)&&r.value>=-50&&r.value<=200&&Number.isFinite(r.at)&&r.at>0&&r.at<=Date.now()+60000)this.scope.temps[k]=r;},this);
  }
  Object.keys(saved.items||{}).forEach(function(id){
   var r=saved.items[id],radioValid=!isRadio(id)||(this.scope.radioEpoch&&
    Date.now()-r?.at<=(this.options.prefillRadio?.includes(id)?this.options.radioRetainMs??Infinity:RADIO_MAX_AGE));
   if(groupOf[id]&&r&&Number.isFinite(r.at)&&r.at>0&&r.at<=Date.now()+60000&&r.tree&&radioValid)this.items[id]=r;
  },this);
 }
 Object.keys(this.items).forEach(function(id){this.restore(id);this.pending[id]=true;},this);
 // One fallback source per entry: keep the restored hero until a current
 // sample replaces it, rather than stepping through another retained cache.
 this.browserSignal=!!this.items.rsrp&&/-?\d+(?:\.\d+)?/.test(this.node('rsrp')?.textContent||'');
 this.holdSignal=this.browserSignal;
 this.prefillUntil=this.browserSignal&&this.options.prefillRadio?Date.now()+5000:0;
}
Cache.prototype.node=function(id){return this.root.querySelector('#'+(this.options.ids?.[id]||((this.options.prefix||'fhd-')+id)));};
Cache.prototype.restore=function(id){
 var e=this.node(id),r=this.items[id];if(!e||!r)return;
 var tree=material(r.tree,{n:1200});if(!tree)return;
 while(e.firstChild)e.removeChild(e.firstChild);
 while(tree.firstChild)e.appendChild(tree.firstChild);
 if(id==='rat'&&this.options.prefix){
  var bars=e.querySelector('#fhd-bars,#mud-bars');if(bars)bars.id=this.options.prefix+'bars';
 }
 if(tree.className&&!this.options.preserveClass)e.className=tree.className;
 if(id==='plug-power')e.hidden=false;
 if(id==='bler'&&this.options.prefix==='mud-'&&this.node('bler-row'))this.node('bler-row').hidden=false;
 styles.forEach(function(k){e.style.setProperty(k,tree.style.getPropertyValue(k));});
 delete e._fhdHtml;
};
Cache.prototype.allowed=function(id,value){
 if(!groupOf[id])return true;
 if(this.holdSignal&&(groupOf[id]==='signal'||(!this.options.radioRetainMs&&isRadio(id))))return false;
 var plain=value==null?'':String(value).replace(/<[^>]*>/g,'').trim();
 var missing=!plain||/^--(?:\s*\/\s*--)*$/.test(plain)||!!this.options.missing?.(id,plain);
 if(id==='cellline'&&!this.cell?.nr?.band&&!this.cell?.lte?.band)missing=true;
 if(id==='temps'&&this.info&&!['cpu','modem','wifi'].some(function(k){return this.info.temps?.[k]!=null&&Number.isFinite(Number(this.info.temps[k]));},this))missing=true;
 if(id==='radio-metrics'&&!this.options.radioRetainMs&&!['nr','lte'].some(function(k){return this.cell?.[k]?.dl_mcs!=null||this.cell?.[k]?.ul_mcs!=null;},this))missing=true;
 if(id==='metric-chips'&&!this.cell?.health?.signal_valid)missing=true;
 if(['lanip','leases','wleases'].includes(id)&&this.info&&!this.info.lan)missing=true;
 if(['ip','dns','apn','sess'].includes(id)&&this.info&&!this.info.wan)missing=true;
 if(id==='modem'&&this.info&&!this.info.modem)missing=true;
 this.missing[id]=missing;
 if(this.clear[groupOf[id]])return true;
 if(missing&&this.items[id]){this.pending[id]=true;return false;}
 return true;
};
Cache.prototype.remember=function(id){
 if(!groupOf[id]||this.missing[id])return;
 var el=this.node(id);if(!el)return;
 var at=this.stamps[groupOf[id]]||Date.now(),tree=serial(el,{n:1200});if(!tree)return;
 // SIM identifiers remain masked on disk even while the user reveals them.
 if(groupOf[id]==='identity'){
  var t=el.textContent||'';if(t.length>7&&!t.includes('*'))tree.c=[{t:t.slice(0,4)+'****'+t.slice(-3)}];
 }
 this.items[id]={at:at,tree:tree};this.pending[id]=false;this.dirty=true;
 if(!this.saveTimer&&!this.dead)this.saveTimer=setTimeout(function(){this.saveTimer=null;this.flush();}.bind(this),Math.max(1000,15000-(Date.now()-this.lastWrite)));
};
Cache.prototype.forget=function(id){
 if(this.items[id])this.dirty=true;
 delete this.items[id];delete this.pending[id];delete this.missing[id];
};
Cache.prototype.radioExpired=function(){
 var signal=this.items.rsrp||this.items.rat;
 return !!signal&&Date.now()>=this.prefillUntil&&Date.now()-signal.at>(this.options.radioRetainMs??RADIO_MAX_AGE);
};
Cache.prototype.context=function(cell,info){
 var now=Date.now();this.cell=cell||null;this.info=info||null;this.clear={};this.radioClearReason=null;
 if(cell){
  var reason=cell.cfun===0?'radio_off':['radio_off','not_registered','radio_switching'].includes(cell.error)?cell.error:null;
  var epoch=cell.radio_epoch,act=cell.reg?.act;
  var rat=cell.health?.registered?(act===7?'lte':[11,13,18,19].includes(act)?'nr':null):null;
  if(epoch){if(this.scope.radioEpoch&&this.scope.radioEpoch!==epoch)reason=reason||'radio_epoch_changed';this.scope.radioEpoch=epoch;}
  if(rat){if(this.scope.radioRat&&this.scope.radioRat!==rat)reason=reason||'radio_rat_changed';this.scope.radioRat=rat;}
  if(!cell.health?.signal_valid&&this.radioExpired())reason=reason||'display_cache_expired';
  var sim=cell.ident?.iccid,device=cell.ident?.imei;
  function fingerprint(s){var h=2166136261;for(var n=0;n<s.length;n++)h=Math.imul(h^s.charCodeAt(n),16777619);return String(h>>>0);}
  if(sim){var key=fingerprint(String(sim));if(this.scope.sim&&this.scope.sim!==key)reason=reason||'sim_changed';this.scope.sim=key;}
  if(device){var key=fingerprint(String(device));if(this.scope.device&&this.scope.device!==key){this.items=Object.create(null);this.pending={};this.browserSignal=false;}this.scope.device=key;}
  var confirmed=!!reason;
  this.radioClearReason=reason;
  this.clear.cell=confirmed;this.clear.signal=confirmed;
  // An ordinary current sample may come through the shared backend cache.
  // Only restored/retained/delayed fallback is labelled, never every RPC.
  this.signalFallback=!confirmed&&!!(cell.display_only||cell.health?.retained||cell.health?.delayed||cell.health?.stale||!cell.health?.signal_valid);
  this.holdSignal=!!(this.options.radioRetainMs?this.items.rsrp:this.browserSignal)&&this.signalFallback;
  if(confirmed||!this.signalFallback){this.browserSignal=false;this.prefillUntil=0;}
  var age=cell.health?.age;
  this.stamps.signal=Number.isFinite(age)&&age>=0?now-age*1000:now;
  var slow=Number(cell.metadata_ts||cell.ts),server=Number(info?.ts);
  this.stamps.cell=slow>0&&server>=slow?now-(server-slow)*1000:now;
  if(confirmed){
   Object.keys(groupOf).filter(isRadio).forEach(this.forget,this);
   this.dirty=true;
  }
 }
 if(info){
  var age=Number(info.ts)-Number(info.info_ts||info.ts),at=now-Math.max(0,age||0)*1000;
  this.stamps.system=at;this.stamps.network=at;this.stamps.identity=at;
  this.clear.network=info.wan?.up===0||info.wan?.up===false;
 }
};
Cache.prototype.note=function(ids,label){
 var entries=ids.split(' ').map(function(id){return this.items[id];},this).filter(Boolean);
 if(!entries.length)return '';
 var oldest=Math.min.apply(null,entries.map(function(e){return e.at;}));
 var age=Math.max(0,Math.floor((Date.now()-oldest)/1000));
 var pending=ids.split(' ').some(function(id){return this.pending[id];},this);
 return label+' '+age+' 秒前'+(pending||age>35?' · 更新中':'');
};
Cache.prototype.paintNotes=function(){
 clearTimeout(this.ageTimer);this.ageTimer=null;
 var el=this.node('live-state'),numeric=/-?\d+(?:\.\d+)?/.test(this.node('rsrp')?.textContent||'');
 var fallback=this.signalFallback||this.pending.rsrp||this.pending['metric-chips']||
  (this.options.radioRetainMs&&Object.keys(this.pending).some(id=>isRadio(id)&&this.pending[id]));
 // Age remains internal; one updating label covers either fallback source.
 var text=numeric&&fallback?'更新中':'';
 var label=this.node('live-text');if(label)label.textContent=text;
 if(el){el.hidden=!text;el.setAttribute('aria-busy',text?'true':'false');
  if(this.options.radioRetainMs)el.title=text?this.note('rsrp','上次有效信号'):'';
 }
 // The text is now constant while pending; the existing snapshot lane
 // updates it. CSS animates the dots without a one-second JS age timer.
};
Cache.prototype.start=function(){this.paintNotes();};
Cache.prototype.flush=function(){
 if(!this.dirty)return;
 try{var text=JSON.stringify({version:1,scope:this.scope||{},items:this.items});if(text.length<=LIMIT)localStorage.setItem(this.options.key||KEY,text);this.dirty=false;this.lastWrite=Date.now();}catch(e){}
};
Cache.prototype.destroy=function(){this.dead=true;clearTimeout(this.ageTimer);clearTimeout(this.saveTimer);this.flush();};

// A cold browser must obtain the device display frame before rendering an
// empty dashboard. Inspect storage only; no RPC, DOM or persistence here.
function hasStoredDisplay(options,requiredId){
 try{
  var saved=readSaved(options||{});if(!saved)return false;
  return (requiredId?[requiredId]:Object.keys(saved.items||{})).some(function(id){
   var r=saved.items?.[id];return !!(groupOf[id]&&r&&(!isRadio(id)||saved.scope?.radioEpoch)&&Number.isFinite(r.at)&&r.at>0&&r.at<=Date.now()+60000&&r.tree&&tags.test(r.tree.n||'')&&Array.isArray(r.tree.c)&&r.tree.c.length);
  });
 }catch(e){return false;}
}
return baseclass.extend({create:function(root,options){return new Cache(root,options);},hasStoredDisplay:hasStoredDisplay});
