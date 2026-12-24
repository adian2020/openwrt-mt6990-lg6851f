'use strict';
'require view';
'require poll';
'require rpc';
'require ui';
'require modem5g.cpe_v3 as C';
'require modem5g.mu_v1 as M';
'require modem5g.dashboard_diagnostics as diagnostics';
'require pwmfan.visual_v1 as F';
'require lg6851f.cells_v20261021_27 as stockCells';
'require fiberhome.common_v20261016_3 as stockDashboard';
'require lg6851f.theme_v20261015_1 as stockTheme';
'require lg6851f.wireless_v20261023_53 as sharedWireless';
'require lg6851f.dashboard_cache_v20261022_44 as displayStore';
// 布局取自 MU300（MIT），数据与控制只接 MT6990 既有接口。
const NR_DISPLAY_MAX_AGE=15*60;
const NR_MODULATION_KEY='lg6851f.dashboard.nr-modulation.v1';
const NR_MODULATION_LABELS=['QPSK','16QAM','64QAM'];
const NR_MODULATION_ROW='NR PCC 调制方式 下/上';
const displayOptions={
 key:'lg6851f.dashboard.mud.display.v1',prefix:'mud-',preserveClass:true,
 prefillRadio:'rat bars op rsrp metric-chips cellline radio-metrics bw qci ambr reg roaming bler'.split(' '),
 radioRetainMs:NR_DISPLAY_MAX_AGE*1000,
 ids:{freqs:'mud-cpu-freq'},
 legacy:'rat bars op rsrp metric-chips cellline radio-metrics lteanchor bw qci ambr reg ip apn sess dns lanip leases wleases carr plmn host uptime temps cpu cpu-bar ram ram-bar ram-sub disk disk-bar model fwos modem fwmodel fw wenc whid wcountry wcl clist imei imsi iccid'.split(' '),
 missing:(id,value)=>/^(?:未获取|未取得状态|正在注册|正在更新|正在读取无线客户端…|小区数据更新中)(?: \/ 未获取)?$/.test(value)
};
const address=rows=>(rows||[]).map(r=>r.address+'/'+r.mask).join(' · ');
const text=v=>v==null||v===''?'未获取':String(v);
const masked=value=>typeof value==='string'&&value?value.length>7?value.slice(0,4)+'****'+value.slice(-3):'****':null;
function percentage(used,total){
 return Number.isFinite(used)&&Number.isFinite(total)&&total>0&&used>=0&&used<=total?100*used/total:null;
}
function rateBetween(previous,current){
 return current&&previous&&current.at-previous.at<=10?C.delta(previous,current):null;
}
const bootstrap=rpc.declare({object:'fiberhomedash',method:'bootstrap',nobatch:true,expect:{'':{}}});
const REGISTRATION_GRACE_S=20;
const MAX_RETAINED_SIGNAL_AGE_S=45;
const wanOnline=wan=>wan?.up===true||wan?.up===1;

function pendingRegistrationCell(stock, previous, now){
 const cell=stock.cell, last=previous?.cell, info=stock.status.info, wan=info?.wan;
 if(!last||cell?.error!=='not_registered'||cell.reg?.stat!==0||(cell.cfun!=null&&cell.cfun!==1)||!wanOnline(wan)||
    !stock.boot_id||stock.boot_id!==previous.bootId||!cell.radio_epoch||cell.radio_epoch!==last.radio_epoch)return null;
 const oldAct=last.operator?.act??last.reg?.act, act=cell.operator?.act??cell.reg?.act;
 const before=previous.wan;
 if((oldAct!=null&&act!=null&&act!==oldAct)||
    (cell.ident?.iccid&&last.ident?.iccid&&cell.ident.iccid!==last.ident.iccid)||
    (previous.device&&info?.net?.mobile?.interface&&previous.device!==info.net.mobile.interface)||
    (before.ip4&&wan.ip4&&before.ip4!==wan.ip4)||
    (before.ip6&&wan.ip6&&before.ip6!==wan.ip6)||
    (Number.isFinite(before.uptime)&&Number.isFinite(wan.uptime)&&wan.uptime<before.uptime))return null;
 const elapsed=(now-previous.at)/1000;
 const age=last.health.age+elapsed;
 if(elapsed<0||elapsed>=REGISTRATION_GRACE_S||!Number.isFinite(last.health.age)||age>MAX_RETAINED_SIGNAL_AGE_S)return null;
 return {...last,display_only:true,registration_pending:true,
  health:{...last.health,age,retained:1,stale:1,delayed:1}};
}

function nrRegistered(cell){
 const act=cell?.operator?.act??cell?.reg?.act;
 return !!cell?.health?.registered&&cell.cfun!==0&&([11,13,18,19].includes(act)||(act==null&&cell.nr?.serving));
}
const withinAge=(age,limit)=>Number.isFinite(age)&&age>=0&&age<=limit;

function activeNrPcc(cell,report){
 if(!nrRegistered(cell))return null;
 const nr=cell?.nr;
 const matches=row=>row?.rat==='nr'&&(!nr?.serving||(row.arfcn===nr.arfcn&&row.pci===nr.pci));
 const age=cell.ca?.age;
 const native=cell.ca?.valid&&withinAge(age,NR_DISPLAY_MAX_AGE)
  ?cell.ca.carriers?.find(r=>r.role==='pcc'&&matches(r)):null;
 const sampled=!report?.stale?report?.parsed?.carriers?.find(r=>r.type==='NR PCC'&&matches(r)):null;
 const fresh=withinAge(age,60)?native:null;
 const retained=!fresh&&!sampled&&nr?.dl_mcs==null&&nr?.ul_mcs==null?native:null;
 if(!fresh&&!sampled&&!retained)return null;
 const primary=fresh??sampled??retained;
 return {
  arfcn:primary.arfcn,pci:primary.pci,
  dl_mcs:fresh?.dl_mcs??sampled?.dl_mcs??retained?.dl_mcs,ul_mcs:fresh?.ul_mcs??sampled?.ul_mcs??retained?.ul_mcs,
  dl_modulation_code:fresh?.dl_modulation_code??sampled?.dl_modulation_code??retained?.dl_modulation_code,
  ul_modulation_code:fresh?.ul_modulation_code??sampled?.ul_modulation_code??retained?.ul_modulation_code,
  retained_age:retained?age:null
 };
}

function activeNrBler(cell,report,snapshot){
 if(!nrRegistered(cell))return null;
 const nowFresh=report?.bler_age==null?!report?.stale:withinAge(report.bler_age,180);
 const current=nowFresh?report?.parsed?.bler?.nr:null;
 if(snapshot?.radio_epoch===cell.radio_epoch&&withinAge(snapshot?.age,NR_DISPLAY_MAX_AGE)&&
    (!current||snapshot.updated>report.bler_updated))return snapshot;
 return current;
}
function mobileSample(net,bootId){
 if(!net?.up||!net.interface||!bootId||![net.sample_ts,net.rx,net.tx].every(Number.isFinite))return null;
 return {device:net.interface,boot_id:bootId,at:net.sample_ts,rx:net.rx,tx:net.tx};
}
function nrModulation(mcs){
 if(mcs==null||mcs===''||!Number.isInteger(Number(mcs))||mcs<0||mcs>28)return null;
 return mcs<=9?'QPSK':mcs<=16?'16QAM':'64QAM';
}
function readNrModulation(){
 try{return JSON.parse(sessionStorage.getItem(NR_MODULATION_KEY));}catch(error){return null;}
}
const bandLabel=row=>(row.rat==='nr'?'NR n':'LTE B')+(row.band??'--');
const action=rpc.declare({object:'luci.modem5g',method:'dashboard_action',params:['operation'],nobatch:true,expect:{'':{}}});
return view.extend({
 async load(){
  if(displayStore.hasStoredDisplay(displayOptions,'rsrp')||displayStore.hasStoredDisplay(displayOptions,'cpu'))return {};
  return {stock:await bootstrap().catch(()=>null)};
 },

 render({data={},stock,fan}={}){
  M.injectCss();stockDashboard.injectCss();this.root=document.createElement('div');this.root.className='mud mud-dashboard-fan';
  this.root.innerHTML=`
<style>
.mud-dashboard-fan .mud-frequency{display:grid;grid-template-columns:auto minmax(20px,1fr) auto;align-items:center;gap:8px;margin:8px 0;font-size:12px}
.mud-dashboard-fan .mud-frequency .mud-meter{margin:0}
.mud-dashboard-fan .mud-frequency i{background:var(--brand,var(--primary,#3b82f6))}
.mud-dashboard-fan .mud-cols{grid-template-columns:repeat(auto-fit,minmax(min(100%,300px),1fr))}
.mud-dashboard-fan .mud-hero{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);grid-template-areas:'info signal fan';gap:12px 16px}
.mud-dashboard-fan .mud-hero-l{grid-area:info}
.mud-dashboard-fan .mud-hero-r{grid-area:signal;justify-self:center;align-items:center;text-align:center}
.mud-dashboard-fan .mud-fan{grid-area:fan;justify-self:end;display:flex;flex-direction:column;align-items:center;gap:7px;width:124px;min-width:0;background:transparent}
.mud-dashboard-fan .mud-fan-label{display:flex;justify-content:center;flex-wrap:wrap;gap:0 2px;font-size:12px;line-height:1.5;color:var(--text,currentColor);text-align:center}
.mud-dashboard-fan .mud-fan-label span{white-space:nowrap}
.mud-dashboard-fan .mud-fan-visual{width:112px;background:transparent}
.mud-dashboard-fan .mud-fan-visual .lgfan{--lgfan-base:var(--brand-subtle,var(--surface,var(--background,#fff)))}
.mud-dashboard-fan .mud-r[hidden]{display:none}
@media(max-width:600px){
 .mud-dashboard-fan .mud-hero{grid-template-columns:minmax(0,1fr) 112px;grid-template-areas:'info fan' 'signal signal';gap:12px;padding:16px}
 .mud-dashboard-fan .mud-hero-meta{padding-right:0}
 .mud-dashboard-fan .mud-fan{width:112px;align-self:start}
 .mud-dashboard-fan .mud-hero-r{width:100%;flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:space-between;justify-self:stretch;text-align:left;gap:6px 10px}
 .mud-dashboard-fan .mud-chips{max-width:100%}
}
@media(max-width:360px){.mud-dashboard-fan .mud-hero{grid-template-columns:minmax(0,1fr) 96px;gap:10px}.mud-dashboard-fan .mud-fan,.mud-dashboard-fan .mud-fan-visual{width:96px}}
</style>
<div class="mud-card mud-hero">
  <div class="mud-hero-l">
    <div class="mud-hero-meta" style="font-size:.78rem;color:var(--text-muted,var(--text-light,#777))">
      <span class="mud-dot" id="mud-dot"></span><b id="mud-host" style="color:var(--text,#222)">--</b>
      <span id="mud-uptime"></span></div>
    <div class="mud-rat" id="mud-rat">--<span class="mud-bars" id="mud-bars"><i style="height:25%"></i><i style="height:45%"></i><i style="height:65%"></i><i style="height:85%"></i><i style="height:100%"></i></span></div>
    <div class="mud-op" id="mud-op">--</div>
    <div class="mud-cellline" id="mud-cellline"></div>
  </div>
  <div class="mud-hero-r">
    <div class="mud-rsrp" id="mud-rsrp">--</div>
    <div class="mud-chips" id="mud-metric-chips"></div>
  </div>
  <div class="mud-fan">
    <div class="mud-fan-label" role="status"><span>风扇状态：</span><span id="mud-fan-name">未获取</span></div>
    <div class="mud-fan-visual" id="mud-fan-visual"></div>
  </div>
</div>

<div class="mud-card mud-body">

<div class="mud-sec">
  <h3>链路与流量</h3>
  <div class="mud-charts">
    <div class="mud-chart" style="color:var(--brand,var(--primary,#2f7bf6))">
      <div class="t"><b id="mud-dl">--</b><span>下行速率</span></div>
      <div class="c" id="mud-spark-dl"></div>
    </div>
    <div class="mud-chart" style="color:var(--success,#2FBF71)">
      <div class="t"><b id="mud-ul">--</b><span>上行速率</span></div>
      <div class="c" id="mud-spark-ul"></div>
    </div>
  </div>
  <div class="mud-kpis">
    <div class="mud-kpi"><b id="mud-rx">--</b><span>累计接收</span></div>
    <div class="mud-kpi"><b id="mud-tx">--</b><span>累计发送</span></div>
    <div class="mud-kpi"><b id="mud-tr-day">--</b><span>今日流量</span></div>
    <div class="mud-kpi"><b id="mud-tr-month">--</b><span>当月流量</span></div>
    <div class="mud-kpi"><b id="mud-tr-left">--</b><span>套餐剩余</span></div>
  </div>
  <p class="mud-note" id="mud-traffic-warning"></p>
  <div class="mud-cols">
    <div>
      <div class="mud-rows">
        <div class="mud-r"><span class="mud-k">IPv4 / IPv6</span><span class="mud-v" id="mud-ip">--</span></div>
        <div class="mud-r"><span class="mud-k">APN</span><span class="mud-v" id="mud-apn">--</span></div>
        <div class="mud-r"><span class="mud-k">数据漫游</span><span class="mud-v" id="mud-roaming" title="当前蜂窝数据注册状态">--</span></div>
        <div class="mud-r"><span class="mud-k">会话时长</span><span class="mud-v" id="mud-sess">--</span></div>
        <div class="mud-r"><span class="mud-k">注册状态</span><span class="mud-v" id="mud-reg">--</span></div>
        <div class="mud-r"><span class="mud-k">DNS</span><span class="mud-v" id="mud-dns">--</span></div>
      </div>
    </div>
    <div>
      <div class="mud-rows" id="mud-lteanchor"></div>
      <div class="mud-rows" id="mud-radio-metrics">
        <div class="mud-r"><span class="mud-k">调制方式 下/上</span><span class="mud-v">-- / --</span></div>
        <div class="mud-r"><span class="mud-k">MCS 下/上</span><span class="mud-v">-- / --</span></div>
      </div>
      <div class="mud-rows">
        <div class="mud-r" id="mud-bler-row" hidden><span class="mud-k">NR BLER 下/上</span><span class="mud-v" id="mud-bler" title="模组报告的BLER原始值">-- / --</span></div>
        <div class="mud-r"><span class="mud-k">频宽</span><span class="mud-v" id="mud-bw">--</span></div>
        <div class="mud-r"><span class="mud-k">QCI</span><span class="mud-v" id="mud-qci">--</span></div>
        <div class="mud-r"><span class="mud-k">AMBR 下/上</span><span class="mud-v" id="mud-ambr">--</span></div>
      </div>
      <p id="mud-nr-sample-note" class="mud-note" hidden></p>
    </div>
  </div>
</div>


<div class="mud-sec">
  <h3>无线 · 局域网 · 设备 · SIM</h3>
  <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap"><div class="mud-temp" id="mud-temps"></div><span id="mud-slot" style="margin-left:auto;font-size:14px;font-weight:600;white-space:nowrap"></span></div>
  <div class="mud-kpis" style="margin-top:8px">
    <div class="mud-kpi"><b id="mud-cpu">--</b><span>CPU 占用</span><div class="mud-meter"><i id="mud-cpu-bar" style="background:var(--brand,var(--primary,#3b82f6))"></i></div></div>
    <div class="mud-kpi"><b id="mud-ram">--</b><span>内存 · <span class="mud-sub" id="mud-ram-sub">--</span></span><div class="mud-meter"><i id="mud-ram-bar" style="background:var(--info,#0ea5e9)"></i></div></div>
    <div class="mud-kpi"><b id="mud-disk">--</b><span>存储</span><div class="mud-meter"><i id="mud-disk-bar" style="background:var(--warning,#f59e0b)"></i></div></div>
  </div>
  <div id="mud-cpu-freq"></div>
  <div class="fhd fhd-dashboard">
    <div class="fhd-cols fhd-detail-cols">
      <div>
        <div class="mud-rows fhd-rows">
          <div class="mud-r"><span class="mud-k">SSID</span><span class="mud-v" id="mud-ssid">--</span></div>
          <div class="mud-r"><span class="mud-k">信道</span><span class="mud-v" id="mud-chan">--</span></div>
          <div class="mud-r"><span class="mud-k">加密</span><span class="mud-v" id="mud-wenc">--</span></div>
          <div class="mud-r"><span class="mud-k">隐藏 SSID</span><span class="mud-v" id="mud-whid">--</span></div>
          <div class="mud-r"><span class="mud-k">国家</span><span class="mud-v" id="mud-wcountry">--</span></div>
          <div class="mud-r"><span class="mud-k">AP 状态</span><span class="mud-v" id="mud-whostapd">--</span></div>
          <div class="mud-r"><span class="mud-k">连接跟踪</span><span class="mud-v" id="mud-conntrack">--</span></div>
          <div class="mud-r"><span class="mud-k">LAN 地址</span><span class="mud-v" id="mud-lanip">--</span></div>
          <div class="mud-r"><span class="mud-k">系统</span><span class="mud-v" id="mud-fwos">--</span></div>
        </div>
        <section class="fhd-lease-box fhd-client-box">
          <div class="fhd-subheading"><b>无线客户端</b><span id="mud-wcl">--</span></div>
          <div id="mud-clist" class="fhd-device-list"></div>
        </section>
      </div>
      <div>
        <div class="mud-rows fhd-rows">
          <div class="mud-r"><span class="mud-k">设备型号</span><span class="mud-v" id="mud-model">--</span></div>
          <div class="mud-r"><span class="mud-k">调制解调器</span><span class="mud-v" id="mud-modem">--</span></div>
          <div class="mud-r"><span class="mud-k">运营商</span><span class="mud-v" id="mud-carr">--</span></div>
          <div class="mud-r"><span class="mud-k">PLMN</span><span class="mud-v" id="mud-plmn">--</span></div>
          <div class="mud-r"><span class="mud-k">IMEI</span><span class="mud-v" id="mud-imei">--</span></div>
          <div class="mud-r"><span class="mud-k">IMSI</span><span class="mud-v" id="mud-imsi">--</span></div>
          <div class="mud-r"><span class="mud-k">ICCID</span><span class="mud-v" id="mud-iccid">--</span></div>
          <div class="mud-r"><span class="mud-k">模组</span><span class="mud-v" id="mud-fwmodel">--</span></div>
          <div class="mud-r"><span class="mud-k">固件</span><span class="mud-v" id="mud-fw">--</span></div>
          <div class="mud-chiprow"><span class="mud-chip" id="mud-reveal">显示卡号信息</span></div>
        </div>
        <section class="fhd-lease-box">
          <div class="fhd-subheading"><b>DHCP 租约</b><span id="mud-wleases">--</span></div>
          <div id="mud-leases" class="fhd-device-list"></div>
        </section>
      </div>
    </div>
  </div>
</div>


<div class="mud-sec">
  <h3>快捷控制</h3>
  <div class="mud-ctl" style="grid-template-columns:repeat(auto-fit,minmax(150px,1fr))">
    <button class="mud-btn" id="mud-btn-data">数据连接</button>
    <button class="mud-btn" id="mud-btn-radio">蜂窝射频</button>
    <button class="mud-btn" id="mud-btn-wifi">Wi-Fi 热点</button>
    <button class="mud-btn warn" id="mud-btn-modem">重启调制解调器</button>
    <button class="mud-btn warn" id="mud-btn-reboot">重启</button>
  </div>
  <div class="mud-note mud-progress" id="mud-slow-progress" role="status"></div>
</div>
<div class="mud-sec fhd fhd-dashboard fhd-current-cells">
  <div class="fhd-sec">
    <h3>当前小区</h3>
    <div class="fhd-scroll">
      <table class="fhd-table"><thead><tr><th>制式/频段</th><th>PCI</th><th>频点</th><th>RSRP</th><th>RSRQ</th><th>SINR / SNR</th></tr></thead>
      <tbody id="fhd-neigh"><tr><td colspan="6" style="color:var(--fhd-muted,var(--fhd-muted,#777))">--</td></tr></tbody></table>
    </div>
  </div>
</div>
<div class="mud-sec">
  <h3>诊断日志</h3>
  <div class="mud-ctl" style="grid-template-columns:repeat(auto-fit,minmax(140px,1fr))">
    <button type="button" class="mud-btn" id="mud-log-toggle" aria-pressed="false">开启自动抓取</button>
    <button type="button" class="mud-btn" id="mud-log-download" disabled>下载日志</button>
  </div>
  <div class="mud-note" id="mud-log-status" role="status"></div>
</div>

</div><!-- /mud-body -->`;
  this.previous=null;this.history={rx:[],tx:[]};this.disposed=false;this.identShown=false;this.identity=null;
  this.details=data;this.traffic=null;this.stock=null;this.rawCell=null;this.nextDetails=0;this.nextSnapshot=0;this.snapshotFailures=0;
  this.detailsFailed=false;
  this.lastRegistered=null;
  this.lastNrModulation=readNrModulation();
  this.cellTable=this.root.querySelector('#fhd-neigh');
  this.detachThemes=[...this.root.querySelectorAll('.fhd-dashboard')].map(node=>stockTheme.attach(node));
  this.root.querySelector('.mud-hero-meta').append(E('span',{'class':'mud-chip',title:'单 SIM，使用 modem5g 数据接口'},'当前 SIM'));
  this.fanVisual=F.create();this.q('fan-visual').append(this.fanVisual);
  this.display=displayStore.create(this.root,displayOptions);
  // Older firmware may have stored a row containing vendor codes in the browser.
  for(const row of this.q('radio-metrics').children){
   if(row.querySelector('.mud-k')?.textContent!==NR_MODULATION_ROW)continue;
   const value=row.querySelector('.mud-v');
   if(!value)continue;
   const labels=value.textContent.split(' / ').map(label=>text(NR_MODULATION_LABELS.includes(label)?label:null)).join(' / ');
   if(value.textContent!==labels)value.textContent=labels;
  }
  this.diagnostics=diagnostics.create(this.root);
  this.diagnostics.toggle.onclick=()=>{
   this.diagnostics.toggleCapture();
   this.recordDiagnostics('manual');
  };
  if(fan?.available)this.paintFan(fan);
  this.unsubscribeWireless=sharedWireless.subscribe(frame=>this.paintClients(frame));
  if(stock?.status){this.diagnostics.request('snapshot','ok');this.paintSnapshot(stock);}
  else {this.paint(data);this.paintClients(sharedWireless.cached());}
  this.recordDiagnostics('initial');
  this.wire();this.paintTraffic();
  this.refreshTask=()=>this.refresh();this.sampleTask=()=>this.sample();this.fanTask=()=>this.refreshFan();this.trafficTask=()=>this.refreshTraffic();
  this.onPageHide=()=>this.display?.flush();window.addEventListener('pagehide',this.onPageHide);
  this.resume=()=>{
   if(document.hidden||this.disposed)return;
   if(this.display.items.rsrp)this.display.pending.rsrp=true;
   this.sample(true);this.refresh(true);this.refreshFan();
  };
  this.onVisibility=()=>{
   if(document.hidden)this.display.flush();
   else this.resume();
  };
  this.onPageShow=ev=>{if(ev.persisted)this.resume();};
  window.addEventListener('pageshow',this.onPageShow);
  document.addEventListener('visibilitychange',this.onVisibility);
  this.startTimer=setTimeout(()=>{
   if(this.disposed)return;
   if(!this.stock)this.sample();
   this.refresh();this.refreshFan();this.refreshTraffic();
   poll.add(this.sampleTask,2);poll.add(this.refreshTask,2);poll.add(this.fanTask,2);poll.add(this.trafficTask,5);
  },0);
  return this.root;
 },
 unload(){
  this.disposed=true;clearTimeout(this.startTimer);
  this.unsubscribeWireless?.();this.detachThemes?.forEach(detach=>detach());
  this.display?.destroy();window.removeEventListener('pagehide',this.onPageHide);
  document.removeEventListener('visibilitychange',this.onVisibility);
  window.removeEventListener('pageshow',this.onPageShow);
  poll.remove(this.refreshTask);poll.remove(this.sampleTask);poll.remove(this.fanTask);poll.remove(this.trafficTask);
 },
 paintFan(data){if(data?.available)this.set('fan-name',F.update(this.fanVisual,data).name);},
 async refreshFan(){
  if(this.fanBusy||this.disposed||document.hidden)return;this.fanBusy=true;
  try{const data=await F.read();if(!this.disposed)this.paintFan(data);}
  catch(error){}
  finally{this.fanBusy=false;}
 },
 async refreshTraffic(){
  if(this.trafficBusy||this.disposed||document.hidden)return;
  this.trafficBusy=true;
  let status;
  try{status=(await M.callTrafficGet(true))?.status;}
  catch(error){}
  finally{this.trafficBusy=false;}
  if(this.disposed)return;
  if(status)this.traffic=status;
  this.paintTraffic(!status);
 },
 paintTraffic(unavailable=false){
  const status=this.traffic,usage=M.trafficUsage(status);
  for(const [field,key] of Object.entries({rx:'rx',tx:'tx','tr-day':'today','tr-month':'month','tr-left':'remaining'}))
   this.set(field,usage[key]);
  const age=Date.now()/1000-status?.updated_at;
  this.q('traffic-warning').textContent=unavailable
   ?(status?'流量账本暂不可用，保留上次读数':'流量账本暂不可用')
   :!status?'正在读取流量账本'
   :status.storage_error?'统计保存失败，请检查可写存储'
   :!status.clock_ok?'系统时间未同步，今日和月度数据尚不能归档'
   :!status.available?'蜂窝统计网卡暂不可用，保留已记录用量'
   :!(age>=0&&age<30)?'流量统计暂未更新，当前显示上次记录':'';
 },
 q(id){return this.root.querySelector('#mud-'+id);},
 paintField(id,value,render){
  if(this.display&&!this.display.allowed(id,value))return;
  render();
  if(!this.identShown||!['imei','imsi','iccid'].includes(id))this.display?.remember(id);
 },
 set(id,value){
  const el=this.q(id),shown=text(value);
  this.paintField(id,value,()=>{if(el.textContent!==shown)el.textContent=shown;});
 },
 pair(a,b,unit=''){return text(a)+(a==null?'':unit)+' / '+text(b)+(b==null?'':unit);},
 nrPccModulation(cell,pcc,dlMcs,ulMcs){
  const primary=cell?.nr?.serving?cell.nr:pcc;
  const scoped=nrRegistered(cell)&&cell.cfun!==4&&cell.radio_epoch&&Number.isInteger(primary?.arfcn)&&Number.isInteger(primary?.pci);
  const scope=scoped?JSON.stringify([cell.radio_epoch,primary.arfcn,primary.pci]):null;
  const saved=this.lastNrModulation;
  if(scope&&saved&&saved.scope!==scope)this.display.forget('radio-metrics');
  const prior=scope&&saved?.scope===scope&&!this.display.clear.cell?saved:null;
  const fallback=label=>NR_MODULATION_LABELS.includes(label)?label:null;
  const dl=nrModulation(dlMcs)??fallback(prior?.dl),ul=nrModulation(ulMcs)??fallback(prior?.ul);
  if(scope&&(scope!==saved?.scope||dl!==saved?.dl||ul!==saved?.ul)){
   this.lastNrModulation={scope,dl,ul};
   try{sessionStorage.setItem(NR_MODULATION_KEY,JSON.stringify(this.lastNrModulation));}catch(error){}
  }else if(!scope&&saved&&(this.display.clear.cell||cell?.reg?.act===7||cell?.cfun===4)){
   this.lastNrModulation=null;
   try{sessionStorage.removeItem(NR_MODULATION_KEY);}catch(error){}
  }
  return {dl,ul};
 },
 recordDiagnostics(trigger){
  if(!this.diagnostics.enabled||this.disposed)return;
  const cell=this.stock?.cell, info=this.stock?.status?.info;
  const report=this.details?.radio_details, scoped=report?.radio_epoch===cell?.radio_epoch?report:null;
  this.diagnostics.observe({trigger,rawCell:this.rawCell,cell,report,request:this.details?.radio_request,
   display:this.display,current:stockCells.current(cell),pcc:activeNrPcc(cell,scoped),
   bler:activeNrBler(cell,scoped,this.stock?.nr_bler),
   wan:info?.wan,firmware:info?.fw,refreshing:this.stock?.refreshing});
 },
 async refresh(force=false){
  if(this.busy||this.disposed||document.hidden||(!force&&Date.now()<this.nextDetails))return;
  this.busy=true;
  let outcome='request_failed',failure;
  try{
   const data=await C.dashboard();
   if(this.disposed)return;
   if(!data||typeof data!=='object'){outcome='invalid_reply';return;}
   outcome='boot_mismatch';
   if(!data.boot_id||!this.stock?.boot_id||data.boot_id===this.stock.boot_id){
    outcome='render_failed';this.details=data;this.paint(data);outcome='ok';
   }
   this.nextDetails=Date.now()+(data.initializing||data.collector_phase!=='complete'?2000:10000);
  }catch(error){failure=error;this.nextDetails=Date.now()+2000;}
  finally{
   this.busy=false;
   if(!this.disposed){
    const recovered=this.detailsFailed&&outcome==='ok';
    this.detailsFailed=outcome==='request_failed';
    this.diagnostics.request('details',outcome,failure);this.recordDiagnostics('details');
    if(recovered&&this.snapshotFailures)this.sample(true);
   }
  }
 },
 async sample(force=false){
  if(this.sampling||this.disposed||document.hidden||(!force&&Date.now()<this.nextSnapshot))return;
  this.sampling=true;
  let outcome='request_failed',failure;
  try{
   const stock=await bootstrap();
   if(this.disposed)return;
   outcome='invalid_reply';
   if(!stock?.status||!stock.cpu||!stock.cell)throw Error('Invalid dashboard snapshot');
   outcome='render_failed';this.paintSnapshot(stock);outcome='ok';
   this.snapshotFailures=0;this.nextSnapshot=0;
  }catch(error){
   if(this.disposed)return;
   failure=error;
   this.nextSnapshot=Date.now()+Math.min(15000,2000*2**Math.min(++this.snapshotFailures,3));
   if(this.display.radioExpired()){
    const cell={error:'no_response',health:{}};
    this.stock=this.stock?{...this.stock,cell}:null;
    this.display.context(cell,null);this.paintCell(this.data);
   }
   else if(this.display.items.rsrp)this.display.pending.rsrp=true;
  }finally{
   this.sampling=false;
   if(!this.disposed){this.diagnostics.request('snapshot',outcome,failure);this.recordDiagnostics('snapshot');}
  }
 },
 paintSnapshot(stock){
  const rebooted=this.stock?.boot_id&&stock.boot_id&&this.stock.boot_id!==stock.boot_id;
  if(rebooted){
   this.details={};this.previous=null;this.history={rx:[],tx:[]};this.identShown=false;this.identity=null;
   for(const id of ['clist','wcl','leases','wleases','dl','ul','spark-dl','spark-ul'])this.display.forget(id);
  }
  const cell=stock.cell;
  this.rawCell=cell;
  const info=stock.status.info,wan=info?.wan,now=Date.now();
  const pending=pendingRegistrationCell(stock,this.lastRegistered,now);
  if(cell?.health?.registered&&cell.health.signal_valid&&!cell.display_only&&wanOnline(wan))
   this.lastRegistered={bootId:stock.boot_id,cell,wan,device:info?.net?.mobile?.interface,at:now};
  else if(!pending)this.lastRegistered=null;
  const prefill=!cell?.health?.signal_valid&&stock.prefill_cell?.health?.signal_valid&&
   stock.prefill_cell.radio_epoch===cell?.radio_epoch&&!['radio_off','not_registered','radio_switching'].includes(cell?.error);
  this.stock=pending?{...stock,cell:pending}:prefill?{...stock,cell:stock.prefill_cell}:stock;
  this.display.context(this.stock.cell,info);
  this.paint(this.details);
  this.paintFrequency(stock.cpu);this.paintDeviceLists({wireless:stock.wireless,lan:info?.lan});
  const net=info?.net?.mobile||info?.net?.sipa_eth0;
  const prior=info?.net_previous?.mobile||info?.net_previous?.sipa_eth0;
  const current=mobileSample(net,stock.boot_id);
  const previous=mobileSample(prior,stock.boot_id);
  const measured=rateBetween(this.previous,current)||rateBetween(previous,current);
  const same=current&&this.previous?.at===current.at&&this.previous?.device===current.device&&this.previous?.boot_id===current.boot_id;
  this.display.clear.traffic=net?.up===0||net?.up===false;
  if(!same)this.paintRates(measured,stock.cpu?.percent);
  else this.paintCpu(stock.cpu?.percent);
  if(net?.up===0||net?.up===false){
   this.history={rx:[],tx:[]};
   for(const id of ['spark-dl','spark-ul']){
    this.display.forget(id);this.q(id).replaceChildren();
   }
  }
  this.previous=current;
  if(!this.display.lastWrite)this.display.flush();
 },
 paintCpu(cpu){
  if(!Number.isFinite(cpu)||cpu<0||cpu>100)return;
  this.set('cpu',cpu.toFixed(1)+'%');
  this.paintField('cpu-bar',cpu,()=>{this.q('cpu-bar').style.width=cpu+'%';});
 },
 paintRates(rate,cpu){
  ['rx','tx'].forEach((key,n)=>{
   const id=n?'ul':'dl',chart=n?'spark-ul':'spark-dl';
   this.set(id,rate?C.bytes(rate[key])+'/s':null);
   if(!rate)return;
   this.history[key].push(rate[key]);if(this.history[key].length>40)this.history[key].shift();
   const values=this.history[key],svg=document.createElementNS('http://www.w3.org/2000/svg','svg'),line=document.createElementNS(svg.namespaceURI,'polyline');
   svg.setAttribute('viewBox','0 0 240 40');svg.style.cssText='width:100%;height:40px';const max=Math.max(1,...values);
   line.setAttribute('points',values.map((v,i)=>(i*240/Math.max(1,values.length-1))+','+(39-v*38/max)).join(' '));line.setAttribute('fill','none');line.setAttribute('stroke','currentColor');svg.append(line);
   this.paintField(chart,rate[key],()=>this.q(chart).replaceChildren(svg));
  });
  this.paintCpu(cpu);
 },
 paintFrequency(cpu){
  const policies=(cpu?.freqs||[]).filter(f=>Number.isFinite(f.cur)&&f.cur>0);
  this.paintField('freqs',policies.length?policies[0].cur:null,()=>this.q('cpu-freq').replaceChildren(...(policies.length?policies:[{}]).map(f=>{
   const max=Number.isFinite(f.max)&&f.max>0?f.max:null;
   const value=f.cur?Math.round(f.cur/1000)+(max?' / '+Math.round(max/1000):'')+' MHz':'--';
   return E('div',{'class':'mud-frequency'},[
    E('span',{},'CPU 频率'+(policies.length>1?' '+(f.cpus||''):'')),
    E('div',{'class':'mud-meter'},E('i',{style:'width:'+(max?Math.min(100,f.cur/max*100):0)+'%'})),
    E('span',{},value)
   ]);
  })));
 },
 paintCell(data){
  const cell=this.stock?.cell, current=stockCells.current(cell);
  const serving=current.find(r=>r.serving), sig=cell?.sig||{};
  const report=cell?.radio_epoch&&data.radio_details?.radio_epoch===cell.radio_epoch?data.radio_details:null;
  const radio=report?.parsed, carriers=radio?.carriers||[];
  const pcc=activeNrPcc(cell,report);
  const hasNR=!!pcc||!!cell?.nr?.band&&(cell.nr.serving||current.some(r=>r.rat==='nr'));
  const rows=carriers.filter(r=>hasNR||(r.rat!=='nr'&&r.type!=='NR PCC'));
  if(hasNR&&!rows.some(r=>r.type==='NR PCC'))rows.unshift({type:'NR PCC'});
  const label=M.qLabel(sig.rsrp,sig.rsrq,sig.sinr),score=M.qScore(sig),color=M.qCol(label);
  const act=cell?.operator?.act??cell?.reg?.act;
  const rat=hasNR?(cell.lte?.serving||act===13?'5G NSA':'5G SA'):act===13?'5G NSA':
   [11,18,19].includes(act)?'5G SA':cell?.lte?.serving||[7,10].includes(act)?'4G':
   cell?.health?.reason==='radio_switching'?'正在切换网络':cell?.cfun===0?'射频已关闭':'正在注册';
  this.paintField('rat',rat,()=>{
   this.q('rat').firstChild.nodeValue=rat;this.q('rat').style.color=color;
   [...(this.q('bars')?.children||[])].forEach((el,i)=>el.classList.toggle('on',score!=null&&i<Math.round(score/2)));
  });
  this.set('op',data.modem?.operator?(data.modem.operator+(score==null?'':' · 信号 '+label+' '+score.toFixed(1)+' 分')):null);
  this.set('cellline',serving?bandLabel(serving)+' · PCI '+text(serving.pci)+' · ARFCN '+text(serving.arfcn):
   data.network?.up===false||data.network?.up===0?'蜂窝未连接':null);
  this.paintField('rsrp',sig.rsrp,()=>{
   this.q('rsrp').replaceChildren(document.createTextNode(Number.isFinite(sig.rsrp)?sig.rsrp.toFixed(1):'未获取'),E('small',{},Number.isFinite(sig.rsrp)?' dBm':''));
   this.q('rsrp').style.color=color;
  });
  this.paintField('metric-chips',sig.rsrp,()=>this.q('metric-chips').replaceChildren(
   ...[['',label],['RSRQ',sig.rsrq],['SINR',sig.sinr]].map(([k,v])=>E('span',{'class':'mud-tag'},k+' '+text(v)))));
  const measuredMcs=(direction)=>pcc?.[direction+'_mcs']??cell?.nr?.[direction+'_mcs'];
  const dlMcs=measuredMcs('dl'),ulMcs=measuredMcs('ul');
  const nrMod=this.nrPccModulation(cell,pcc,dlMcs,ulMcs);
  const metrics=rows.some(r=>r.dl_mcs!=null||r.ul_mcs!=null)||dlMcs!=null||ulMcs!=null||
   nrMod.dl!=null||nrMod.ul!=null||pcc?.dl_modulation_code!=null||pcc?.ul_modulation_code!=null;
  this.paintField('radio-metrics',metrics?'metrics':null,()=>{
   this.q('radio-metrics').replaceChildren(...(rows.length?rows:[{}]).flatMap(r=>{
   const primary=r.type==='NR PCC';
   const dl=primary?dlMcs:r.dl_mcs,ul=primary?ulMcs:r.ul_mcs;
   const modulation=primary?this.pair(nrMod.dl,nrMod.ul):
    this.pair(r.dl_modulation_code,r.ul_modulation_code)+(r.type?'（原始编码）':'');
   return [['调制方式 下/上',modulation],['MCS 下/上',this.pair(dl,ul)]].map(([key,val])=>
    E('div',{'class':'mud-r'},[E('span',{'class':'mud-k'},(r.type?r.type+' ':'')+key),
     E('span',{'class':'mud-v',title:primary&&key==='调制方式 下/上'?'按 MCS 推算，缺值时沿用同一小区上次推算':null},val)]));
   }));
  });
  const registeredNr=nrRegistered(cell),bler=activeNrBler(cell,report,this.stock?.nr_bler);
  this.q('bler-row').hidden=!registeredNr&&!this.display.items.bler;
  this.set('bler',bler?this.pair(bler.dl_raw,bler.ul_raw):null);
  if(!registeredNr&&this.display.clear.cell)this.q('bler-row').hidden=true;
  const sampleNote=this.q('nr-sample-note');
  const ago=age=>Math.floor(age/60)+' 分钟前';
  sampleNote.textContent=[pcc?.retained_age!=null?'NR PCC 上次采样 '+ago(pcc.retained_age):null,
   bler?.age>180?'NR BLER 上次采样 '+ago(bler.age):null].filter(Boolean).join(' · ');
  sampleNote.hidden=!sampleNote.textContent;
  const qos=cell?.qos;
  this.set('qci',qos?.qci??'--');
  this.q('qci').title=qos?.cid!=null?'CID '+qos.cid+' · '+(qos.apn||''):'当前数据承载没有返回可确认的 QoS 等级';
  this.set('reg',cell?.registration_pending?'注册待确认':cell?.health?.registered?'已注册':cell?.health?.alive?'未注册':'--');
  this.q('reg').title=cell?.registration_pending?'暂沿用上次有效的信号和小区数据':'';
  const registration=cell?.health?.registered?cell.reg?.stat:null;
  this.set('roaming',registration===1?'否':[5,10].includes(registration)?'是':null);
  this.paintField('neigh',current.length||(Array.isArray(cell?.current_cells)&&!cell.display_only?'cells':null),()=>this.setMarkup(this.cellTable,stockDashboard.currentCellRows(current)));
 },
 paint(data){
  const stock=this.stock,info=stock?.status?.info,wan=info?.wan,cell=stock?.cell;
  const n=data.network||{},fanout=stock?.wireless?.wifi;
  const plmn=cell?.operator?.plmn||data.modem?.plmn;
  const m={...data.modem,plmn,operator:(plmn&&stockDashboard.PLMN_CN[plmn])||data.modem?.operator||plmn,
   radio:cell?.cfun==null?data.modem?.radio:cell.cfun===0?'STATE_OFF':'STATE_ON'};
  const wireless=fanout?.available?fanout.radios||[]:data.wireless||[];
  const wifiUp=fanout?.available?!!fanout.up:wireless.some(w=>w.up);
  const wanUp=wan?.up??n.up;
  this.data={...data,modem:m,network:{...n,up:wanUp},wifiUp};
  this.set('slot',['A','B'].includes(data.current_slot)?'当前槽位：'+data.current_slot+'槽':null);
  this.set('host',stock?.host||data.hostname||'OpenWrt');
  const uptime=stock?.uptime??data.uptime;
  this.set('uptime',uptime==null?null:'已运行 '+C.elapsed(uptime));
  this.paintField('dot',wanUp,()=>this.q('dot').classList.toggle('on',!!wanUp));
  this.paintCell(this.data);
  const report=cell?.radio_epoch&&data.radio_details?.radio_epoch===cell.radio_epoch?data.radio_details:null;
  const radio=report?.parsed,carriers=radio?.carriers||[];
  const primary=carriers.find(x=>x.type==='NR PCC')||carriers[0];
  const width=cell?.ca?.dl_total_mhz??cell?.nr?.bw_mhz;
  const servingRat=cell?.nr?.serving?'nr':cell?.lte?.serving?'lte':null;
  const sameRat=servingRat?primary?.rat===servingRat:!cell;
  const carrierWidth=sameRat?primary?.dl_bandwidth_mhz:null;
  this.set('bw',width!=null?width+' MHz':carrierWidth!=null && carrierWidth===primary.ul_bandwidth_mhz?carrierWidth+' MHz':this.pair(carrierWidth,sameRat?primary?.ul_bandwidth_mhz:null,' MHz'));
  this.set('ip',(wan?[wan.ip4,wan.ip6]:[address(n['ipv4-address']),data.ipv6_global?.join(' · ')]).filter(Boolean).join(' / ')||null);
  this.set('apn',wan?.apn??data.apn?.apn);this.set('dns',wan?wan.dns:n['dns-server']?.join(' · '));
  this.set('sess',C.elapsed(wan?wan.uptime:n.uptime));
  const qos=cell?.qos,ambr=radio?.ambr?.network;
  const dl=qos?.dl??(ambr?.dl?.bps==null?null:ambr.dl.bps/1e6);
  const ul=qos?.ul??(ambr?.ul?.bps==null?null:ambr.ul.bps/1e6);
  this.set('ambr',this.pair(dl,ul,' Mbps'));
  const lte=cell?.lte;
  const anchors=lte?.band?[{band:lte.band,pci:lte.pci,arfcn:lte.earfcn}]:carriers.filter(r=>r.rat==='lte');
  this.paintField('lteanchor',anchors.length||null,()=>this.q('lteanchor').replaceChildren(...anchors.map(r=>E('div',{'class':'mud-r'},[
   E('span',{'class':'mud-k'},'LTE 链路'),E('span',{'class':'mud-v'},'B'+r.band+' · PCI '+text(r.pci)+' · EARFCN '+text(r.arfcn))
  ]))));
  const mem=stock?.system?.mem,disk=stock?.system?.storage;
  const total=mem?.total_kb>0?mem.total_kb*1024:data.memory?.total;
  const available=mem?.avail_kb!=null?mem.avail_kb*1024:data.memory?.available;
  const ramPct=(available==null?null:percentage(total-available,total))??data.memory?.percent;
  const diskPct=percentage(disk?.used_kb,disk?.total_kb)??data.storage?.percent;
  this.set('ram',C.value(ramPct?.toFixed(1),'%'));this.set('ram-sub',total==null?null:'共 '+C.bytes(total)+' · 余 '+C.bytes(available));
  this.set('disk',C.value(diskPct==null?null:Math.round(diskPct),'%'));
  for(const [id,value] of [['ram-bar',ramPct],['disk-bar',diskPct]])
   this.paintField(id,value,()=>{this.q(id).style.width=(value||0)+'%';});
  const temperatures=data.temperatures||[];
  const groups=[
   ['SoC','hottest',/^soc_max$/i],['CPU','cpu',/^cpu_/i],
   ['WiFi','wifi',/^mt(?:76|79)[a-z0-9_.-]*/i],['调制解调器','modem',/^md[0-9]+$/i]
  ].map(([label,key,pattern])=>{
   const observed=temperatures.filter(t=>pattern.test(t.label||t.name)).map(t=>t.celsius).filter(Number.isFinite);
   const value=observed.length?Math.max(...observed):key!=='hottest'&&info?.temps?.[key]!=null?Number(info.temps[key]):null;
   return [label,Number.isFinite(value)?value:null];
  });
  this.paintField('temps',groups.some(([,v])=>v!=null)?'temperatures':null,()=>this.q('temps').replaceChildren(...groups.map(([label,value])=>
   E('span',{style:'color:#c28d20;background:transparent;padding:2px 5px'},label+' '+(value==null?'未获取':value.toFixed(1)+'°C')))));
  const is5=w=>w?.band==='5 GHz'||w?.band==='5g'||(w?.frequency>=4900&&w?.frequency<5925);
  const preferred=wireless.find(is5)||wireless[0];
  const widthMHz=preferred?.operating_width_mhz;
  const mode=widthMHz?widthMHz+' MHz':preferred?.width;
  this.set('ssid',[...new Set(wireless.map(w=>w.ssid).filter(Boolean))].join(' · '));
  this.set('chan',preferred?.channel?preferred.channel+' ('+(is5(preferred)?'5 GHz':'2.4 GHz')+(mode?'-'+mode:'')+')':null);
  this.set('wenc',preferred?.enc??preferred?.encryption);this.set('whid',preferred?(preferred.hidden?'是':'否'):null);this.set('wcountry',preferred?.country?.toLowerCase());
  this.set('whostapd',fanout?.available||wireless.length?(wifiUp?'运行中':'未运行'):null);
  const connections=stock?.connections;
  this.set('conntrack',this.pair(connections?.count??data.conntrack?.count,connections?.max??data.conntrack?.maximum));
  this.set('lanip',info?.lan?.ip??address(data.lan?.['ipv4-address']));
  this.set('fwos',info?.fw??(data.release?.match(/DISTRIB_DESCRIPTION=['"]([^'"]+)/)?.[1]||data.release));
  this.set('model',data.model||info?.model);this.set('modem',m.updated||cell?.health?.alive?'在线':null);this.set('carr',m.operator);this.set('plmn',m.plmn);
  this.paintIdentity();
  this.q('btn-modem').disabled=data.modem_restart==='running';
  this.q('slow-progress').textContent=data.modem_restart==='failed'?'模组协议栈重启失败，请查看模组重启日志':'';
  this.q('btn-data').classList.toggle('on',!!wanUp);this.q('btn-radio').classList.toggle('on',/STATE_ON/.test(m.radio||''));this.q('btn-wifi').classList.toggle('on',wifiUp);
 },
 setMarkup(node,markup){
  if(node._fhdHtml!==markup){node.innerHTML=markup;node._fhdHtml=markup;}
 },
 paintDeviceLists(stock){
  if(stock?.wireless)sharedWireless.accept(stock.wireless);
  else this.paintClients(sharedWireless.cached());
  const lan=stock?.lan;
  this.set('wleases',lan?.leases==null?'--':lan.leases+' 条');
  this.paintField('leases',lan?'leases':null,()=>this.setMarkup(this.q('leases'),stockDashboard.dhcpLeaseRows(lan)));
 },
 paintClients(frame){
  let wifi=frame?.wifi;
  if(wifi?.boot_id&&this.stock?.boot_id&&wifi.boot_id!==this.stock.boot_id)wifi=null;
  this.set('wcl',wifi?.clients_n==null?null:wifi.clients_n+' 台');
  if(wifi?.confirmed_off)this.display.clear.wifi=true;
  this.paintField('clist',wifi?.clients_n,()=>this.setMarkup(this.q('clist'),stockDashboard.wifiClientRows(wifi)));
 },
 paintIdentity(){
  const m=this.identity||this.data.modem||{};
  const ident=this.stock?.cell?.ident;
  for(const id of ['imei','imsi','iccid'])this.set(id,m[id]??masked(ident?.[id]));
  this.set('fwmodel',this.data.modem?.model??ident?.model);this.set('fw',this.data.modem?.firmware??ident?.fw);
 },
 wire(){
  const confirm=(button,title,body,invoke)=>{button.onclick=async()=>{
   if(this.pending)return;this.pending=true;
   try{if(this.disposed||!await M.confirmBox(title,body)||this.disposed)return;M.busy(button,true);const r=await invoke();if(r?.code||r?.ok===0)throw Error(r.error||r.output||'操作失败');M.toast(r.output||'请求已提交，请确认实际状态');await this.refresh(true);}
   catch(e){M.toast(e.message,{type:'error'});}finally{this.pending=false;M.busy(button,false);}
  };};
  confirm(this.q('btn-data'),'切换数据连接','蜂窝连接会短暂中断。',()=>this.data.network?.up?C.disconnect():C.connect());
  confirm(this.q('btn-radio'),'切换蜂窝射频','关闭射频后无法收发短信或使用蜂窝网络。',()=>C.setRadio(!/STATE_ON/.test(this.data.modem?.radio||'')));
  confirm(this.q('btn-wifi'),'切换 Wi-Fi 热点','关闭后无线客户端会断开，需重新连接才能管理设备。',()=>action(this.data.wifiUp?'wifi_off':'wifi_on'));
  confirm(this.q('btn-reboot'),'重启设备','所有连接会断开，请等待设备重新启动。',()=>action('reboot'));
  confirm(this.q('btn-modem'),'重启调制解调器','将重新启动模组无线协议栈并重建蜂窝连接，期间蜂窝网络会中断。WiFi保持开启。',()=>action('modem_restart'));
  this.q('reveal').onclick=async()=>{if(this.identityBusy)return;this.identityBusy=true;
   try{const reveal=!this.identShown;this.identity=await C.getIdentity(reveal);this.identShown=reveal;this.q('reveal').textContent=reveal?'隐藏卡号信息':'显示卡号信息';this.paintIdentity();}catch(e){M.toast(e.message,{type:'error'});}finally{this.identityBusy=false;}
  };
 }
});
