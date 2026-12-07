// Offline browser test: production dashboard/helpers, synthetic data, no router.
const fs=require('fs'),path=require('path'),assert=require('assert');
const {chromium}=require('playwright');
const root=path.resolve(__dirname,'../..');
const assets=path.join(root,'package/vendor/luci-app-5gmodem/htdocs/luci-static/resources');
const files={};
for(const name of ['modem5g/cellular_v3','modem5g/cpe_v3','modem5g/mu_v1','view/modem5g/dashboard_v5'])
 files[name]=fs.readFileSync(path.join(assets,name+'.js'),'utf8');
files.fan=fs.readFileSync(path.join(root,'package/vendor/luci-app-pwmfan/htdocs/luci-static/resources/pwmfan/visual_v1.js'),'utf8');
files.stockCells=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/cells_v20261021_27.js'),'utf8');
files.stockDashboard=fs.readFileSync(path.join(root,'files/www/luci-static/resources/fiberhome/common_v20261016_3.js'),'utf8');
files.stockTheme=fs.readFileSync(path.join(root,'files/www/luci-static/resources/lg6851f/theme_v20261015_1.js'),'utf8');
const css=fs.readFileSync(path.join(root,'files/www/luci-static/aurora/main.css'),'utf8');
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROMIUM||undefined,headless:true,args:['--no-sandbox']});
 try{
  for(const width of [360,390,1280])for(const dark of [false,true]){
   const page=await browser.newPage({viewport:{width,height:900}}),errors=[];
   page.on('pageerror',e=>errors.push(e.message));
   await page.setContent(`<html data-darkmode="${dark}"><meta name="viewport" content="width=device-width,initial-scale=1"><body><main style="padding:12px"></main></body></html>`);
   await page.addStyleTag({content:css});
   await page.evaluate(files=>{
    window.E=(tag,attrs={},children=[])=>{const el=document.createElement(tag);for(const[k,v]of Object.entries(attrs)){if(typeof v==='function')el.addEventListener(k,v);else if(v!=null)el.setAttribute(k,v);}const add=v=>{if(Array.isArray(v))v.forEach(add);else if(v!=null)el.append(v instanceof Node?v:document.createTextNode(String(v)));};add(children);return el;};
    window.L={url:p=>'/'+p,hasViewPermission:()=>true,env:{}};
    window._=value=>value;
    const baseclass={extend:x=>x},rpc={declare:spec=>async()=>{
     if(spec.method==='realtime')return structuredClone(window.stock);
     if(spec.method==='get_rates')return null;
     throw Error('Unexpected RPC '+spec.method);
    }},ui={};
    const cellular=new Function('baseclass',files['modem5g/cellular_v3'])(baseclass);
    const C=new Function('baseclass','rpc','ui','cellular',files['modem5g/cpe_v3'])(baseclass,rpc,ui,cellular);
    const M=new Function('baseclass','rpc','ui',files['modem5g/mu_v1'])(baseclass,rpc,ui);
    const F=new Function('baseclass','rpc',files.fan)(baseclass,rpc);
    const stockCells=new Function('baseclass',files.stockCells)(baseclass);
    const stockDashboard=new Function('baseclass','rpc',files.stockDashboard)(baseclass,rpc);
    const stockTheme=new Function('baseclass',files.stockTheme)(baseclass);
    window.vm=new Function('view','poll','rpc','ui','C','M','F','stockCells','stockDashboard','stockTheme',files['view/modem5g/dashboard_v5'])(
     {extend:x=>x},{add:()=>{},remove:()=>{}},rpc,ui,C,M,F,stockCells,stockDashboard,stockTheme);
    window.originalRows=cell=>{const body=document.createElement('tbody');body.innerHTML=stockCells.current(cell).map(row=>{
     const markup=stockDashboard.neighborRows({neigh:[{...row,serving:true}]});
     return row.serving?markup:markup.replace(' ★','');
    }).join('');return body.innerHTML;};
    window.stock={cpu:{freqs:[{cpus:'0-3',cur:1492000,max:2200000}]},
      cell:{nr:{band:78,serving:true,dl_mcs:7,ul_mcs:17},health:{registered:true},qos:{qci:8,cid:2,apn:'3gnet'},
        current_cells:[{rat:'nr',band:78,serving:true,arfcn:633984,pci:17,rsrp:-91.5,rsrq:-10,sinr:19.5},
                       {rat:'nr',band:78,arfcn:627264,pci:590}],
        neigh:[{rat:'nr',band:78,arfcn:640000,pci:99}]}};

    window.data={current_slot:'B',modem:{},network:{},temperatures:[],memory:{},boot_confirmation:{state:'pending'}};
    document.querySelector('main').append(vm.render({data,current:null,rate:null,cpu:null,cached:false,fan:null,stock}));
   },files);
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
   const currentCells=page.locator('.fhd-current-cells');
   const cellRows=page.locator('#fhd-neigh');
   assert.equal(await currentCells.locator('h3').textContent(),'当前小区');
   assert.equal(await currentCells.locator('button').count(),0);
   assert.equal(await page.getByRole('button',{name:'读取无线参数',exact:true}).count(),0);
   assert.deepEqual(await currentCells.locator('th').allTextContents(),['制式/频段','PCI','频点','RSRP','RSRQ','SINR']);
   assert.equal(await cellRows.innerHTML(),await page.evaluate(()=>originalRows(stock.cell)));
   assert.deepEqual(await cellRows.locator('tr').first().locator('td').allTextContents(),['NR n78 ★','17','633984','-91.5','-10.0','19.5']);
   assert.deepEqual(await cellRows.locator('tr td:first-child').allTextContents(),['NR n78 ★','NR n78']);
   const scroll=currentCells.locator('.fhd-scroll');
   if(width<480){
    assert(await scroll.evaluate(el=>el.scrollWidth>el.clientWidth),'previous table scrolls within the mobile panel');
    await scroll.evaluate(el=>{el.scrollLeft=100;});
    await page.evaluate(()=>vm.sample());
    assert.equal(await scroll.evaluate(el=>el.scrollLeft),100);
   }
   assert(await currentCells.evaluate(el=>el.style.getPropertyValue('--fhd-surface').startsWith('rgb(')));
   assert.equal(await page.locator('#mud-fan-visual .lgfan').count(),1);
   await page.evaluate(async()=>{
    window.stock={cpu:{freqs:[{cur:1300000}]},cell:{lte:{band:3,serving:true},reg:{act:7},
      health:{registered:true},current_cells:[{rat:'lte',band:3,serving:true,arfcn:1550,pci:284}],
      neigh:[{rat:'nr',band:78,arfcn:640000,pci:99}]}};
    vm.data.radio_details={parsed:{carriers:[{type:'NR PCC',rat:'nr',dl_modulation_code:4}]}};
    await vm.sample();
   });
   assert((await page.locator('#mud-cpu-freq').textContent()).includes('1300 MHz'));
   assert.equal(await page.locator('#mud-qci').textContent(),'--');
   assert(!(await page.locator('#mud-radio-metrics').textContent()).includes('NR PCC'));
   assert.deepEqual(await cellRows.locator('tr td:first-child').allTextContents(),['LTE B3 ★']);
   await page.evaluate(async()=>{
    window.stock.cell.current_cells=[];
    await vm.sample();
    vm.unload();
   });
   assert.equal(await cellRows.textContent(),'暂无服务小区测量数据');
   assert.deepEqual(errors,[]);await page.close();
  }
  console.log('PASS dashboard v5: A/B slots, fan, CPU frequency, NR modulation and QCI, original current-cell table, LTE transition, phone/desktop');
 }finally{await browser.close();}
})().catch(e=>{console.error(e);process.exit(1);});
