// Offline browser test: production dashboard/helpers, synthetic data, no router.
const fs=require('fs'),path=require('path'),assert=require('assert');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const assets=path.join(root,'package/vendor/luci-app-5gmodem/htdocs/luci-static/resources');
const files={};
for(const name of ['modem5g/cellular_v3','modem5g/cpe_v3','modem5g/mu_v1','modem5g/dashboard_diagnostics','view/modem5g/dashboard_v5'])
 files[name]=fs.readFileSync(path.join(assets,name+'.js'),'utf8');
files.fan=fs.readFileSync(path.join(root,'package/vendor/luci-app-pwmfan/htdocs/luci-static/resources/pwmfan/visual_v1.js'),'utf8');
files.stockCells=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/cells_v20261021_27.js'),'utf8');
files.stockDashboard=fs.readFileSync(path.join(root,'files/www/luci-static/resources/fiberhome/common_v20261016_3.js'),'utf8');
files.cellStatus=fs.readFileSync(path.join(root,'files/www/luci-static/resources/view/modem5g/status_cells_ca_v20261021_27.js'),'utf8');
files.carriers=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/carriers_v20261020_24.js'),'utf8');
files.stockTheme=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/theme_v20261015_1.js'),'utf8');
files.sharedWireless=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/wireless_v20261023_53.js'),'utf8');
files.displayStore=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/dashboard_cache_v20261022_44.js'),'utf8');
const css=fs.readFileSync(path.join(root,'files/www/luci-static/aurora/main.css'),'utf8');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 try{
  for(const width of [360,390,1280])for(const dark of [false,true]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('http://dashboard.test/',route=>route.fulfill({contentType:'text/html',
    body:`<html data-darkmode="${dark}"><meta name="viewport" content="width=device-width,initial-scale=1"><body><main style="padding:12px"></main></body></html>`}));
   await page.goto('http://dashboard.test/');
   await page.addStyleTag({content:css});
   await page.evaluate(async files=>{
    window.E=(tag,attrs={},children=[])=>{const el=document.createElement(tag);for(const[k,v]of Object.entries(attrs)){if(typeof v==='function')el.addEventListener(k,v);else if(v!=null)el.setAttribute(k,v);}const add=v=>{if(Array.isArray(v))v.forEach(add);else if(v!=null)el.append(v instanceof Node?v:document.createTextNode(String(v)));};add(children);return el;};
    window.L={url:p=>'/'+p,resource:p=>'/resources/'+p,hasViewPermission:()=>true,env:{}};
    window._=value=>value;
    window.deviceRequests=[];
    const baseclass={extend:x=>x},rpc={declare:spec=>async(...args)=>{
     if(spec.method==='bootstrap'){
      deviceRequests.push(args);if(window.snapshotError)throw window.snapshotError;
      return structuredClone(window.stock);
     }
     if(spec.method==='get_dashboard'){
      if(window.detailsError)throw window.detailsError;
      if(window.detailsReply)return structuredClone(window.detailsReply);
      return new Promise(resolve=>{window.resolveDetails=resolve;});
     }
     if(spec.method==='get_status')return null;
     if(spec.method==='traffic_get'){
      if(args[0]!==true)throw Error('Dashboard must request only the ledger summary');
      return {status:structuredClone(window.ledgerStatus)};
     }
     throw Error('Unexpected RPC '+spec.method);
    }},ui={createHandlerFn:(view,fn)=>fn.bind(view)};
    const cellular=new Function('baseclass',files['modem5g/cellular_v3'])(baseclass);
    const C=new Function('baseclass','rpc','ui','cellular',files['modem5g/cpe_v3'])(baseclass,rpc,ui,cellular);
    const M=new Function('baseclass','rpc','ui',files['modem5g/mu_v1'])(baseclass,rpc,ui);
    const F=new Function('baseclass','rpc',files.fan)(baseclass,rpc);
    const stockCells=new Function('baseclass',files.stockCells)(baseclass);
    const stockDashboard=new Function('baseclass','rpc',files.stockDashboard)(baseclass,rpc);
    const stockTheme=new Function('baseclass',files.stockTheme)(baseclass);
    const carriers=new Function('baseclass',files.carriers)(baseclass);
    window.cellStatus=new Function('view','sharedCells','CA','theme','rpc','ui','M',files.cellStatus)(
     {extend:x=>x},stockCells,carriers,stockTheme,rpc,ui,stockDashboard);
    window.sharedWireless=new Function('baseclass','rpc',files.sharedWireless)(baseclass,rpc);
    const displayStore=new Function('baseclass',files.displayStore)(baseclass);
    const diagnostics=new Function('baseclass',files['modem5g/dashboard_diagnostics'])(baseclass);
    window.vm=new Function('view','poll','rpc','ui','C','M','F','stockCells','stockDashboard','stockTheme','sharedWireless','displayStore','diagnostics',files['view/modem5g/dashboard_v5'])(
     {extend:x=>x},{add:()=>{},remove:()=>{}},rpc,ui,C,M,F,stockCells,stockDashboard,stockTheme,sharedWireless,displayStore,diagnostics);
    window.originalRows=cell=>{const body=document.createElement('tbody');body.innerHTML=stockCells.current(cell).map(row=>{
     const markup=stockDashboard.neighborRows({neigh:[{...row,serving:true}]});
     return row.serving?markup:markup.replace(' ★','');
    }).join('');return body.innerHTML;};
    const clients=[{host:'测试手机',ip:'192.168.1.20',mac:'02:00:00:00:00:10',band:'5 GHz',ifname:'rai0',signal:-61,tx:'480 Mbit/s',rx:'240 Mbit/s'}];
    const leases=Array.from({length:9},(_,i)=>({host:'设备 '+i,ip:'192.168.1.'+(20+i),mac:'02:00:00:00:00:1'+i,left:7200-i*500}));
    const net={interface:'ccmni2',up:1,sample_ts:12,rx:4096,tx:2048};
    window.stock={boot_id:'first-boot',host:'OpenWrt',uptime:12,cpu:{percent:7.5,freqs:[{cpus:'0-3',cur:1492000,max:2200000}]},
      wireless:{sample_id:'1',wifi:{available:true,boot_id:'first-boot',clients,clients_n:1,up:1,
       radios:[{ssid:'LG6851F-Pro',band:'5 GHz',channel:44,operating_width_mhz:160}]}},
      system:{mem:{total_kb:102400,avail_kb:71680},storage:{used_kb:25600,total_kb:102400}},
      status:{info:{host:'OpenWrt',ts:100,info_ts:100,model:'LG6851F',fw:'OpenWrt fixture',
       lan:{leases:9,list:leases,ip:'192.168.1.1/24'},wan:{up:1,ip4:'192.0.2.20/29',apn:'3gnet',dns:'192.0.2.53'},
       net:{mobile:net},net_previous:{mobile:{...net,sample_ts:10,rx:2048,tx:1024}}}},
      cell:{radio_epoch:'nr-epoch',sig:{rsrp:-91.5,rsrq:-10,sinr:19.5},reg:{act:11},
        nr:{band:78,serving:true,dl_mcs:7,ul_mcs:17},health:{registered:true,alive:true,signal_valid:true},qos:{qci:8,cid:2,apn:'3gnet'},
        current_cells:[{rat:'nr',band:78,serving:true,arfcn:633984,pci:17,rsrp:-91.5,rsrq:-10,sinr:19.5},
                       {rat:'nr',band:78,arfcn:627264,pci:590}],
        neigh:[{rat:'nr',band:78,arfcn:640000,pci:99}]}};

    window.ledgerStatus={totals:{rx:12e9,tx:3e9},clock_ok:true,available:true,
     today_used:5e8,month_used:15e9,remaining:85e9,updated_at:Date.now()/1000};
    window.data={current_slot:'B',modem:{},network:{},temperatures:[],memory:{},boot_confirmation:{state:'pending'},
     clients:[{mac:'02:00:00:00:00:ff'}],leases:[{hostname:'旧采集结果'}]};
    document.querySelector('main').append(vm.render(await vm.load()));
   },files);
   assert.equal(await page.locator('#mud-cpu').textContent(),'7.5%');
   assert.equal(await page.locator('#mud-ram').textContent(),'30.0%');
   assert.equal(await page.locator('#mud-ip').textContent(),'192.0.2.20/29');
   assert.equal(await page.locator('#mud-ssid').textContent(),'LG6851F-Pro');
   assert.equal(await page.locator('#mud-dl').textContent(),'1.00 KiB/s');
   assert.match(await page.locator('#mud-rsrp').textContent(),/-91.5/);
   assert.deepEqual(await page.evaluate(()=>deviceRequests),[[]]);
   await page.waitForFunction(()=>window.resolveDetails);
   await page.waitForFunction(()=>document.querySelector('#mud-tr-day').textContent==='500 MB');
   assert.deepEqual(await page.locator('#mud-tr-day,#mud-tr-month,#mud-tr-left,#mud-rx,#mud-tx').allTextContents(),
    ['12 GB','3 GB','500 MB','15 GB','85 GB']);
   await page.evaluate(async()=>{
    ledgerStatus.clock_ok=false;
    await vm.refreshTraffic();
   });
   assert.equal(await page.locator('#mud-tr-left').textContent(),'--');
   await page.evaluate(async()=>{
    Object.assign(ledgerStatus,{clock_ok:true,today_used:0,month_used:0,remaining:100e9,totals:{rx:0,tx:0}});
    await vm.refreshTraffic();
   });
   assert.equal(await page.locator('#mud-tr-month').textContent(),'0 B');
   assert.equal(await page.locator('#mud-tr-left').textContent(),'100 GB');
   await page.evaluate(()=>resolveDetails(data));
   await page.evaluate(()=>vm.paint({...data,collector_stale:true,cells:{stale:true},
    radio_request:{status:'reading',updated:Date.now()/1000,message:'更新中'}}));
   assert.equal(await page.locator('#mud-live-state').count(),0);
   assert.equal(await page.locator('#mud-slow-progress').textContent(),'');
   for(const state of ['pending','waiting','confirmed','failed','unknown']){
    await page.evaluate(state=>vm.paint({...data,boot_confirmation:{state,exit_code:state==='failed'?75:0}}),state);
    assert.equal(await page.locator('#mud-boot-confirm').count(),0);
    assert.equal(await page.locator('#mud-slot').textContent(),'当前槽位：B槽');
    const slot=await page.locator('#mud-slot').boundingBox();
    assert(slot.x+slot.width<=width,`slot exceeds viewport: ${width}/${dark}`);
   }
   assert.equal(await page.locator('#mud-slot').evaluate(el=>getComputedStyle(el).fontSize),'14px');
   await page.evaluate(()=>vm.paint({...data,current_slot:'A',boot_confirmation:{state:'confirmed',exit_code:0}}));
   assert.equal(await page.locator('#mud-slot').textContent(),'当前槽位：A槽');
   assert((await page.locator('#mud-cpu-freq').textContent()).includes('1492 / 2200 MHz'));
   assert(await page.locator('#mud-cpu').evaluate(el=>Boolean(el.compareDocumentPosition(document.querySelector('#mud-cpu-freq')) & Node.DOCUMENT_POSITION_FOLLOWING)));
   assert.equal(await page.locator('#mud-qci').textContent(),'8');
   assert.equal(await page.locator('#mud-qci').getAttribute('title'),'CID 2 · 3gnet');
   assert((await page.locator('#mud-radio-metrics').textContent()).includes('QPSK / 64QAM'));
   await page.evaluate(()=>{
    window.originalStock=structuredClone(stock);
    Object.assign(stock.cell.nr,{arfcn:633984,pci:17,dl_mcs:0,ul_mcs:0});
    Object.assign(stock.cell,{reg:{act:11,stat:1},ca:{valid:1,age:8,dl_total_mhz:200,
     carriers:[{role:'pcc',rat:'nr',arfcn:633984,pci:17,dl_mcs:0,ul_mcs:17}]}});
    Object.assign(stock.cell.qos,{dl:512,ul:102.4});
    window.radioDetails={radio_epoch:'nr-epoch',bler_age:1,stale:true,parsed:{bler:{nr:{dl_raw:6,ul_raw:10}}}};
    vm.details={...data,radio_details:radioDetails};
    vm.paintSnapshot(stock);
    vm.display.flush();
    const key='lg6851f.dashboard.mud.display.v1';
    const saved=JSON.parse(localStorage.getItem(key));
    for(const entry of Object.values(saved.items))entry.at-=5*60*1000;
    localStorage.setItem(key,JSON.stringify(saved));
    vm.display.dirty=false;
    vm.unload();
   });
   await page.evaluate(async()=>{
    window.fullStock=structuredClone(stock);
    window.stock={...stock,cell:{radio_epoch:'nr-epoch',error:'stale_signal',sig:{},health:{alive:0,signal_valid:0}}};
    document.querySelector('main').replaceChildren(vm.render(await vm.load()));
    await vm.sample(true);
   });
   assert.match(await page.locator('#mud-rsrp').textContent(),/-91.5/);
   assert.match(await page.locator('#mud-radio-metrics').textContent(),/MCS 下\/上0 \/ 17/);
   assert.equal(await page.locator('#mud-bler').textContent(),'6 / 10');
   assert.equal(await page.locator('#mud-bler-row').isVisible(),true);
   assert.deepEqual(await page.locator('#mud-roaming,#mud-reg,#mud-qci,#mud-bw,#mud-ambr').allTextContents(),
    ['否','已注册','200 MHz','8','512 Mbps / 102.4 Mbps']);
   await page.evaluate(async()=>{
    window.stock=fullStock;
    stock.cell.sig.rsrp=-93;
    stock.cell.ca.carriers[0].ul_mcs=19;
    await vm.sample(true);
   });
   assert.match(await page.locator('#mud-rsrp').textContent(),/-93/);
   assert.match(await page.locator('#mud-radio-metrics').textContent(),/MCS 下\/上0 \/ 19/);
   await page.evaluate(()=>{
    window.stock=originalStock;
    vm.details=data;
    vm.paintSnapshot(stock);
   });
   const currentCells=page.locator('.fhd-current-cells');
   const cellRows=page.locator('#fhd-neigh');
   assert.equal(await currentCells.locator('h3').textContent(),'当前小区');
   assert.equal(await currentCells.locator('button').count(),0);
   assert.equal(await page.getByRole('button',{name:'读取无线参数',exact:true}).count(),0);
   assert.deepEqual(await currentCells.locator('th').allTextContents(),['制式/频段','PCI','频点','RSRP','RSRQ','SINR']);
   assert.equal(await cellRows.innerHTML(),await page.evaluate(()=>originalRows(stock.cell)));
   assert.deepEqual(await cellRows.locator('tr').first().locator('td').allTextContents(),['NR n78 ★','17','633984','-91.5','-10.0','19.5']);
   assert.deepEqual(await cellRows.locator('tr td:first-child').allTextContents(),['NR n78 ★','NR n78']);
   if(width===360&&!dark){
    await page.evaluate(()=>{
     window.stock=structuredClone(originalStock);
     Object.assign(stock.cell.current_cells[1],{pci:112,rsrp:-102,rsrp_from_ssb:true,
      ssb_signal:{rx:0,rsrp:-102,snr:4,age:300},ca_signal_ages:{rsrp:300}});
     vm.paintSnapshot(stock);
     document.querySelector('main').append(cellStatus.render([stock,{raw:''}]));
     cellStatus.unload();
    });
    assert.deepEqual(await cellRows.locator('tr').nth(1).locator('td').allTextContents(),['NR n78','112','627264','-102.0 上次','--','--']);
    const statusRow=page.locator('#lg-cells tr').nth(1);
    assert.deepEqual(await statusRow.locator('td').allTextContents(),['NR · n78','112','627264','-102 上次','--','--']);
    assert.equal(await statusRow.locator('td').nth(3).getAttribute('title'),'SSB RSRP');
    assert.equal(await page.locator('#lg-neighbors').locator('..').locator('th').last().textContent(),'SINR');
    await page.evaluate(()=>{
     Object.assign(stock.cell.current_cells[1],{rsrp:-101,rsrq:-11.5,sinr:6,rsrp_from_ssb:false,
      ca_signal_ages:{rsrp:300,rsrq:300,sinr:300}});
     vm.paintSnapshot(stock);
     cellStatus.paintStatus(stock);
    });
    assert.deepEqual(await cellRows.locator('tr').nth(1).locator('td').allTextContents(),['NR n78','112','627264','-101.0 上次','-11.5 上次','6.0 上次']);
    assert.deepEqual(await statusRow.locator('td').allTextContents(),['NR · n78','112','627264','-101 上次','-11.5 上次','6 上次']);
    await page.evaluate(()=>{cellStatus.root.remove();window.stock=originalStock;vm.paintSnapshot(stock);});
   }
   const scroll=currentCells.locator('.fhd-scroll');
   if(width<480){
    assert(await scroll.evaluate(el=>el.scrollWidth>el.clientWidth),'previous table scrolls within the mobile panel');
    await scroll.evaluate(el=>{el.scrollLeft=100;});
    await page.evaluate(()=>vm.sample());
    assert.equal(await scroll.evaluate(el=>el.scrollLeft),100);
   }
   assert(await currentCells.evaluate(el=>el.style.getPropertyValue('--fhd-surface').startsWith('rgb(')));
   assert.equal(await page.locator('#mud-fan-visual .lgfan').count(),1);
   const wifiCards=page.locator('#mud-clist .fhd-client');
   const leaseCards=page.locator('#mud-leases .fhd-lease');
   assert.equal(await page.locator('#mud-wcl').textContent(),'1 台');
   assert.equal(await page.locator('#mud-wleases').textContent(),'9 条');
   assert.equal(await wifiCards.count(),1);
   assert.equal(await leaseCards.count(),8);
   assert.deepEqual(await wifiCards.locator(':scope > div').allTextContents(),[
    '测试手机192.168.1.20','02:00:00:00:00:10-61 dBm','↑ 480 Mbit/s / ↓ 240 Mbit/s5G · rai0'
   ]);
   assert.deepEqual(await leaseCards.first().locator(':scope > div').allTextContents(),[
    '设备 0192.168.1.20','02:00:00:00:00:10DHCP','剩余租期2 小时'
   ]);
   assert.equal(await page.getByText('旧采集结果').count(),0);
   const wifiBox=await page.locator('.fhd-client-box').boundingBox();
   const dhcpBox=await page.locator('#mud-leases').locator('..').boundingBox();
   if(width>=721)assert.equal(wifiBox.y,dhcpBox.y);
   else assert(wifiBox.y<dhcpBox.y);
   await page.evaluate(async()=>{
    window.stock.wireless={wifi:{available:false,boot_id:'first-boot',clients:[],clients_n:null}};
    await vm.sample();
   });
   assert.equal(await wifiCards.count(),1,'incomplete same-boot wireless sample keeps the shared cache');
   assert.deepEqual(await page.evaluate(()=>deviceRequests.at(-1)),[]);

   await page.evaluate(async()=>{
    window.stock={boot_id:'second-boot',cpu:{freqs:[{cur:1300000}]},
      wireless:{wifi:{available:false,boot_id:'second-boot',clients:[],clients_n:null}},status:{info:{}},cell:{lte:{band:3,serving:true},reg:{act:7},
      radio_epoch:'lte-epoch',health:{registered:true},current_cells:[{rat:'lte',band:3,serving:true,arfcn:1550,pci:284}],
      neigh:[{rat:'nr',band:78,arfcn:640000,pci:99}]}};
    vm.data.radio_details={parsed:{carriers:[{type:'NR PCC',rat:'nr',dl_modulation_code:4}]}};
    await vm.sample();
   });
   assert((await page.locator('#mud-cpu-freq').textContent()).includes('1300 MHz'));
   assert.equal(await page.locator('#mud-qci').textContent(),'--');
   assert(!(await page.locator('#mud-radio-metrics').textContent()).includes('NR PCC'));
   assert.deepEqual(await cellRows.locator('tr td:first-child').allTextContents(),['LTE B3 ★']);
   assert.equal(await wifiCards.count(),0,'old wireless clients are dropped after reboot');
   assert.equal(await leaseCards.count(),0);
   assert.equal(await page.locator('#mud-wcl').textContent(),'未获取');
   await page.evaluate(async()=>{
    window.stock.cell.current_cells=[];
    window.stock.wireless={sample_id:'2',wifi:{available:true,boot_id:'second-boot',clients:[],clients_n:0}};
    window.stock.status.info.lan={leases:0,list:[]};
    await vm.sample();
   });
   assert.equal(await page.locator('#mud-clist').textContent(),'当前没有已关联的无线客户端。');
   assert.equal(await page.locator('#mud-wleases').textContent(),'0 条');
   await page.evaluate(()=>{
    vm.unload();
    sharedWireless.accept({sample_id:'3',wifi:{available:true,boot_id:'second-boot',clients_n:1,clients:[{host:'卸载后'}]}});
   });
   assert.equal(await wifiCards.count(),0,'unloaded dashboard has no wireless listener');
   assert.equal(await cellRows.textContent(),'暂无服务小区测量数据');
   await page.evaluate(async()=>{
    const calls=deviceRequests.length;
    document.querySelector('main').replaceChildren(vm.render(await vm.load()));
    if(deviceRequests.length!==calls)throw Error('warm entry blocked on a router request');
   });
   assert((await page.locator('#mud-cpu-freq').textContent()).includes('1300 MHz'));
   await page.evaluate(()=>vm.unload());
   await page.evaluate(async()=>{
    // A browser which previously ran the stock view can also paint immediately.
    localStorage.removeItem('lg6851f.dashboard.mud.display.v1');
    const at=Date.now();
    localStorage.setItem('lg6851f.dashboard.display.v1',JSON.stringify({version:1,scope:{},
     items:{cpu:{at,tree:{n:'B',c:[{t:'11%'}]}},ram:{at,tree:{n:'B',c:[{t:'25%'}]}}}}));
    const calls=deviceRequests.length;
    document.querySelector('main').replaceChildren(vm.render(await vm.load()));
    if(deviceRequests.length!==calls)throw Error('legacy cache waited for an RPC');
   });
   assert.equal(await page.locator('#mud-cpu').textContent(),'11%');
   assert.equal(await page.locator('#mud-ram').textContent(),'25%');
   await page.evaluate(()=>vm.unload());
   await page.evaluate(async()=>{
    localStorage.removeItem('lg6851f.dashboard.mud.display.v1');
    localStorage.removeItem('lg6851f.dashboard.display.v1');
    localStorage.removeItem('lg6851f.sharedWireless.v3');
    window.readyStock=stock;
    window.stock={boot_id:'cold-no-info',host:'OpenWrt',uptime:2,cpu:{percent:4},system:{
     mem:{total_kb:102400,avail_kb:76800},storage:{total_kb:102400,used_kb:51200}},
     status:{info:{}},cell:{health:{signal_valid:false}}};
    document.querySelector('main').replaceChildren(vm.render(await vm.load()));
   });
   assert.equal(await page.locator('#mud-cpu').textContent(),'4.0%');
   assert.equal(await page.locator('#mud-ram').textContent(),'25.0%');
   assert.equal(await page.locator('#mud-disk').textContent(),'50%');
   assert.equal(await page.locator('#mud-wcl').textContent(),'未获取');
   await page.evaluate(async()=>{
    window.stock=readyStock;
    await vm.sample();
    vm.unload();
   });
   assert((await page.locator('#mud-cpu-freq').textContent()).includes('1300 MHz'));
   if(width===360&&!dark){
    await page.evaluate(async()=>{
     window.stock=structuredClone(fullStock);
     stock.status.info.fw='OpenWrt SNAPSHOT r0-0895a68';
     stock.cell.nr.band='78';
     stock.cell.ca.carriers[0].ul_mcs=0;
     stock.cell.health.age=11;
     stock.status.info.wan.uptime=300;
     stock.cell.ident={imei:'test-private-imei',imsi:'test-private-imsi',iccid:'test-private-iccid'};
     window.logDetails={...data,radio_details:{radio_epoch:stock.cell.radio_epoch,bler_age:1,stale:false,
      parsed:{bler:{nr:{dl_raw:0,ul_raw:0}}},output:'test-secret-raw-modem-output'},
      network:{apn:'test-private-apn'},radio_request:{status:'complete',updated:Date.now()/1000}};
     window.logStock=structuredClone(stock);
     document.querySelector('main').replaceChildren(vm.render(await vm.load()));
     vm.details=logDetails;
     await vm.sample(true);
    });
    assert.equal(await page.locator('#mud-bler').textContent(),'0 / 0');
    await page.evaluate(async()=>{
     window.registrationGap=structuredClone(logStock);
     registrationGap.cell={...registrationGap.cell,cfun:null,reg:{act:11,stat:0},error:'not_registered',
      health:{alive:true,registered:false,signal_valid:false,source:'vendor-status',reason:'not_registered'},
      nr:null,current_cells:[],sig:{},ca:{valid:false,reason:'offline'},qos:null};
     window.stock=registrationGap;
     await vm.sample(true);
    });
    assert.equal(await page.locator('#mud-reg').textContent(),'注册待确认');
    assert.match(await page.locator('#mud-rsrp').textContent(),/-93/);
    assert.deepEqual(await cellRows.locator('tr td:first-child').allTextContents(),['NR n78 ★','NR n78']);
    assert.deepEqual(await page.locator('#mud-bler,#mud-qci,#mud-bw,#mud-ambr').allTextContents(),
     ['0 / 0','200 MHz','8','512 Mbps / 102.4 Mbps']);
    await page.evaluate(async()=>{window.stock=structuredClone(logStock);await vm.sample(true);});
    assert.equal(await page.locator('#mud-reg').textContent(),'已注册');
    for(const stop of ['timeout','wan_down','radio_off','rf_disabled','radio_epoch_changed','bearer_restarted']){
     await page.evaluate(async why=>{
      window.stock=structuredClone(logStock);await vm.sample(true);
      window.stock=structuredClone(registrationGap);
      if(why==='timeout')vm.lastRegistered.at-=31000;
      if(why==='wan_down')stock.status.info.wan.up=0;
      if(why==='radio_off'){stock.cell.cfun=0;stock.cell.error='radio_off';}
      if(why==='rf_disabled')stock.cell.cfun=4;
      if(why==='radio_epoch_changed')stock.cell.radio_epoch='changed-session';
      if(why==='bearer_restarted')stock.status.info.wan.uptime=1;
      await vm.sample(true);
     },stop);
     assert.equal(await page.locator('#mud-rsrp').textContent(),'未获取',stop);
     assert.equal(await cellRows.textContent(),'暂无服务小区测量数据',stop);
    }
    await page.evaluate(async()=>{
     window.stock=structuredClone(logStock);stock.cell.ca.carriers[0].ul_mcs=12;
     await vm.sample(true);
    });
    assert(await page.getByRole('button',{name:'下载日志',exact:true}).isDisabled());
    await page.getByRole('button',{name:'开启自动抓取',exact:true}).click();
    assert.equal(await page.getByRole('button',{name:'停止自动抓取',exact:true}).getAttribute('aria-pressed'),'true');
    assert(await page.getByRole('button',{name:'下载日志',exact:true}).isDisabled(),'zero and valid readings do not create missing events');
    await page.evaluate(async()=>{
     Object.assign(stock.cell.ca.carriers[0],{dl_mcs:2,ul_mcs:30});
     await vm.sample(true);
    });
    const nrMetrics=page.locator('#mud-radio-metrics');
    assert.match(await nrMetrics.textContent(),/QPSK \/ 16QAM/);
    assert.match(await nrMetrics.textContent(),/MCS 下\/上2 \/ 30/);
    assert(await page.getByRole('button',{name:'下载日志',exact:true}).isDisabled(),'a reported MCS outside the approximation is not lost data');
    await page.evaluate(async()=>{
     stock.cell.ca.carriers[0].ul_modulation_code=4;
     await vm.sample(true);
    });
    assert.match(await nrMetrics.textContent(),/QPSK \/ 16QAM/);
    assert.doesNotMatch(await nrMetrics.textContent(),/原始编码/);
    assert(await page.getByRole('button',{name:'下载日志',exact:true}).isDisabled());
    await page.evaluate(()=>{
     window.logStock=structuredClone(stock);logStock.cell.ca.carriers[0].ul_mcs=12;
    });
    await page.evaluate(async()=>{
     vm.unload();document.querySelector('main').replaceChildren(vm.render());
     if(!vm.diagnostics.enabled||vm.diagnostics.events.length)
      throw Error('Warm render paused capture before receiving the first snapshot');
     vm.details=logDetails;
     await vm.sample(true);
    });
    await page.evaluate(async()=>{
     stock.cell={radio_epoch:'new-radio-epoch',reg:{act:11,stat:1},health:{registered:true,alive:true,signal_valid:false,
      age:46,reason:'stale_signal'},error:'stale_signal',sig:{},current_cells:[],
      registration_readings:{selected:'vendor',at_stat:1,at_rat:'nr',at_age:29,vendor_stat:1,vendor_age:26,
       at_queries:{primary:{rat:'nr',stat:null,responded:false},alternate:{rat:'lte',stat:0,responded:true}}},
      measurement:{state:'scope_changed',age:null,attempt_age:null}};
     await vm.sample(true);
    });
    assert.equal(await page.getByRole('button',{name:'停止自动抓取',exact:true}).getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('#mud-log-status').textContent(),'已检测到缺值 · 继续抓取直到数值恢复');
    assert(await page.getByRole('button',{name:'下载日志',exact:true}).isEnabled());
    assert.equal(await page.locator('#mud-rsrp').textContent(),'未获取');
    assert.equal(await cellRows.textContent(),'暂无服务小区测量数据');
    await page.evaluate(async()=>{
     vm.unload();document.querySelector('main').replaceChildren(vm.render(await vm.load()));
     if(vm.diagnostics.outage?.type!=='missing')throw Error('The active capture was lost on reload');
     await vm.sample(true);
     window.stock=structuredClone(logStock);
     vm.details={...logDetails,radio_details:{...logDetails.radio_details,
      parsed:{bler:{nr:{dl_raw:0,ul_raw:null}}}}};
     await vm.sample(true);
    });
    assert.equal(await page.getByRole('button',{name:'停止自动抓取',exact:true}).getAttribute('aria-pressed'),'true');
    assert.match(await page.locator('#mud-rsrp').textContent(),/-93/);
    assert.match(await page.locator('#mud-bler').textContent(),/^0 \/ 未获取$/);
    await page.evaluate(async()=>{
     vm.details=logDetails;
     await vm.sample(true);
     await vm.sample(true);
     vm.unload();document.querySelector('main').replaceChildren(vm.render(await vm.load()));
    });
    assert.equal(await page.getByRole('button',{name:'开启自动抓取',exact:true}).getAttribute('aria-pressed'),'false');
    assert.equal(await page.locator('#mud-log-status').textContent(),'数值已恢复 · 日志已保存 · 已自动暂停');
    const downloadPromise=page.waitForEvent('download');
    await page.getByRole('button',{name:'下载日志',exact:true}).click();
    const download=await downloadPromise;
    assert.match(download.suggestedFilename(),/^LG6851F-状态看板-.*\.json$/);
    const logText=fs.readFileSync(await download.path(),'utf8'),log=JSON.parse(logText);
    assert.equal(log.events[0].type,'missing');
    assert(log.events.slice(1,-1).every(e=>e.type==='pending'));
    assert.equal(log.events.at(-1).type,'recovered');
    assert.deepEqual(log.events.at(-1).sample.missing,{});
    assert.deepEqual(log.events.at(-2).sample.missing.nr_bler.directions,['ul']);
    const outage=log.events[0];
    assert.equal(outage.before.inputs.signal.rsrp,-93);
    assert.equal(outage.before.radio.nr.band,78);
    assert.equal(outage.before.inputs.pcc_modulation_codes.ul,4);
    assert.equal(outage.sample.missing.rsrp.reason,'信号样本已过期');
    assert.equal(outage.sample.radio.measurement.state,'scope_changed');
    assert.deepEqual(outage.sample.radio.registration_readings.at.primary,{rat:'nr',code:null,replied:false});
    assert.deepEqual(outage.sample.radio.registration_readings.at.alternate,{rat:'lte',code:0,replied:true});
    assert.equal(outage.sample.display_cache.clear_reason,'radio_epoch_changed');
    assert.deepEqual(outage.sample.missing.nr_bler.directions,['dl','ul']);
    assert.deepEqual(Object.keys(outage.sample.missing).sort(),[
     'ambr','bandwidth','current_cells','nr_bler','nr_mcs','nr_modulation','qci','rsrp','rsrq','sinr'
    ]);
    for(const value of ['test-private','test-secret','192.0.2.20','first-boot','new-radio-epoch'])
     assert(!logText.includes(value),`export leaked ${value}`);
    await page.evaluate(async()=>{vm.details=logDetails;await vm.sample(true);});
    await page.getByRole('button',{name:'开启自动抓取',exact:true}).click();
    await page.evaluate(async()=>{
     vm.details={...logDetails,radio_details:{...logDetails.radio_details,
      parsed:{bler:{nr:{dl_raw:0,ul_raw:null}}}}};
     await vm.sample(true);
     for(let i=0;i<85;i++)vm.recordDiagnostics('snapshot');
    });
    assert.equal(await page.getByRole('button',{name:'停止自动抓取',exact:true}).getAttribute('aria-pressed'),'true');
    const stored=await page.evaluate(()=>JSON.parse(sessionStorage.getItem('lg6851f.dashboard.diagnostics.v1')));
    assert.equal(stored.enabled,true);
    assert.equal(stored.events.length,80);
    assert(stored.dropped>0);
    assert.equal(stored.events[0].type,'missing');
    assert.deepEqual(stored.events[0].sample.missing.nr_bler.directions,['ul']);
    assert.equal(stored.events.at(-1).type,'pending');
    await page.getByRole('button',{name:'停止自动抓取',exact:true}).click();
    assert(await page.getByRole('button',{name:'下载日志',exact:true}).isEnabled());
    await page.evaluate(()=>resolveDetails(logDetails));
    await page.waitForFunction(()=>!vm.busy&&!vm.sampling);
    const rpcRecovery=await page.evaluate(async()=>{
     window.stock=structuredClone(logStock);
     await vm.sample(true);
     window.snapshotError=new Error('XHR request timed out');
     window.detailsError=Object.assign(new Error('RPC call to luci.modem5g/get_dashboard failed with HTTP error 503: test-secret-address'),
      {name:'RPCError'});
     await vm.sample(true);
     await vm.refresh(true);
     const failed=structuredClone(vm.diagnostics.rpc);
     vm.nextSnapshot=Date.now()+15000;
     window.snapshotError=null;
     window.detailsError=null;
     window.detailsReply=logDetails;
     const before=deviceRequests.length;
     await vm.refresh(true);
     return {failed,requests:deviceRequests.length-before};
    });
    assert.deepEqual(rpcRecovery.failed.snapshot.error,{kind:'timeout'});
    assert(Number.isFinite(rpcRecovery.failed.snapshot.lastOk));
    assert.deepEqual(rpcRecovery.failed.details.error,{kind:'http',code:503});
    assert.equal(rpcRecovery.requests,1,'the first successful details call retries the snapshot during backoff');
    await page.waitForFunction(()=>!vm.sampling);
    await page.evaluate(async()=>{
     vm.unload();localStorage.clear();sessionStorage.clear();window.detailsReply=null;
     window.stock=structuredClone(logStock);
     stock.cell.nr=null;stock.cell.ca.age=302;
     Object.assign(stock.cell.ca.carriers[0],{dl_mcs:0,ul_mcs:2});
     stock.nr_bler={radio_epoch:stock.cell.radio_epoch,updated:100,age:301,dl_raw:0,ul_raw:16};
     document.querySelector('main').replaceChildren(vm.render(await vm.load()));
    });
    assert.match(await nrMetrics.textContent(),/调制方式 下\/上QPSK \/ QPSK/);
    assert.match(await nrMetrics.textContent(),/MCS 下\/上0 \/ 2/);
    assert.equal(await page.locator('#mud-bler').textContent(),'0 / 16');
    assert.match(await page.locator('#mud-nr-sample-note').textContent(),/NR PCC 上次采样 5 分钟前 · NR BLER 上次采样 5 分钟前/);
    await page.evaluate(async()=>{
     const previous=stock.nr_bler;
     window.stock=structuredClone(logStock);
     Object.assign(stock.cell.ca.carriers[0],{dl_mcs:1,ul_mcs:3});
     stock.nr_bler={...previous,updated:400,age:1,ul_raw:14};
     await vm.sample(true);
    });
    assert.match(await nrMetrics.textContent(),/MCS 下\/上1 \/ 3/);
    assert.equal(await page.locator('#mud-bler').textContent(),'0 / 14');
    assert(await page.locator('#mud-nr-sample-note').isHidden());
    const warmModulation=await page.evaluate(async()=>{
     Object.assign(stock.cell.ca.carriers[0],{dl_mcs:12,ul_mcs:19});
     await vm.sample(true);
     const label=[...vm.q('radio-metrics').children].find(row=>row.querySelector('.mud-k').textContent==='NR PCC 调制方式 下/上');
     label.querySelector('.mud-v').textContent='16QAM / 原始编码 3';
     vm.display.remember('radio-metrics');
     vm.unload();
     stock.cell.nr.dl_mcs=null;stock.cell.nr.ul_mcs=null;
     Object.assign(stock.cell.ca.carriers[0],{dl_mcs:null,ul_mcs:30,dl_modulation_code:1,ul_modulation_code:3});
     document.querySelector('main').replaceChildren(vm.render(await vm.load()));
     const prefill=vm.q('radio-metrics').textContent;
     await vm.sample(true);
     return {prefill,after:vm.q('radio-metrics').textContent};
    });
    assert.doesNotMatch(warmModulation.prefill,/原始编码/);
    assert.match(warmModulation.after,/调制方式 下\/上16QAM \/ 64QAM/);
    assert.match(warmModulation.after,/MCS 下\/上未获取 \/ 30/);
    await page.evaluate(async()=>{stock.cell.ca.carriers[0].dl_mcs=0;await vm.sample(true);});
    assert.match(await nrMetrics.textContent(),/NR PCC 调制方式 下\/上QPSK \/ 64QAM/);
    await page.evaluate(async()=>{
     stock.cell.nr.pci=45;stock.cell.ca.carriers[0].pci=45;
     stock.cell.ca.carriers[0].dl_mcs=null;
     await vm.sample(true);
    });
    assert.match(await nrMetrics.textContent(),/NR PCC 调制方式 下\/上未获取 \/ 未获取/);
    assert.doesNotMatch(await nrMetrics.textContent(),/原始编码/);
    await page.evaluate(async()=>{
     vm.unload();localStorage.clear();
     stock.cell.nr=null;stock.cell.ca.age=901;stock.nr_bler.radio_epoch='other-session';
     document.querySelector('main').replaceChildren(vm.render(await vm.load()));
    });
    assert.doesNotMatch(await nrMetrics.textContent(),/QPSK/);
    assert.equal(await page.locator('#mud-bler').textContent(),'未获取');
    await page.evaluate(()=>vm.unload());
   }
   assert.deepEqual(errors,[]);await page.close();
  }
  console.log('PASS dashboard v5: A/B slots, fan, CPU frequency, NR modulation and QCI, cold and warm first paint, shared Wi-Fi clients and DHCP leases, LTE transition, phone/desktop');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
