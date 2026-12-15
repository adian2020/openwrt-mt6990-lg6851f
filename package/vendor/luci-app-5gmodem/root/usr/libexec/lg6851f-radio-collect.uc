import * as fs from 'fs';
import * as radio from 'lg6851f.radio';
const boot_id=trim(fs.readfile('/proc/sys/kernel/random/boot_id') || '');
function publish(path,data){
 let dir=fs.mkdtemp('/tmp/lg6851f-radio.XXXXXX');if(!dir)return false;
 let file=dir+'/value.json',text=sprintf('%J\n',data);
 let ok=fs.writefile(file,text)==length(text)&&fs.rename(file,path);
 fs.unlink(file);fs.rmdir(dir);return ok;
}
function state(status,message){
 return publish('/tmp/lg6851f-radio-request.json',{status,message,boot_id,radio_epoch,updated:time()});
}
function capture(command){let p=fs.popen(command+' 2>&1','r');let output=p?.read?.('all')||'',code=p?.close?.();return {output,code:code ?? 5};}
let automatic=ARGV[0]=='--auto',radio_epoch=automatic?ARGV[1]:null;
const generation=fs.readfile('/tmp/lg6851f-modem-radio-generation');
let netraw=capture("/bin/ubus -t 2 call network.interface.modem5g status"),net;
try{net=json(netraw.output);}catch(e){}
if(!net?.up || (net.uptime ?? 0)<5)exit(0);
if(fs.stat('/tmp/lg6851f-modem-control.active') || fs.stat('/var/lock/lg6851f-modem-recovery.lock'))exit(75);
let scope=(net.l3_device||'')+':'+(net.data?.cid||'')+':'+(net.data?.apn||'');
let old=null;try{old=json(fs.readfile('/tmp/lg6851f-modem-radio-details.json')||'null');}catch(e){}
if(old?.scope && old.scope!=scope){for(let name in ['cells','radio-details','qos'])fs.unlink('/tmp/lg6851f-modem-'+name+'.json');old=null;}
if(automatic) {
 if(!radio_epoch||(net.uptime??0)<30)exit(0);
 if(old?.boot_id==boot_id&&old.radio_epoch==radio_epoch&&old.scope==scope&&
    time()-(old.bler_updated??0)>=0&&time()-(old.bler_updated??0)<120)exit(0);
} else {
 // The stock sampler already owns these AT reads when the dashboard is open.
 let cells=capture("/usr/bin/timeout 12 /usr/bin/modem5g-at 'AT+ECELL'");
 if(cells.code==0 && match(cells.output,/\+ECELL:/))publish('/tmp/lg6851f-modem-cells.json',{serving:cells,updated:time(),boot_id,scope});
 // 直接读取当前上网CID，禁止用IMS承载或常量8填充。
 let cid=int(net.data?.cid);
 if(cid>0 && cid<=32 && net.data?.apn!='ims'){
  let r=capture('/usr/bin/timeout 12 /usr/bin/modem5g-at '+"'AT+C5GQOSRDP="+cid+"'");
  let parsed=r.code==0?radio.parse_qos(r.output,cid):null;
  if(parsed)publish('/tmp/lg6851f-modem-qos.json',{...parsed,updated:time(),boot_id,scope});
 }
}
// 自动轮询复用同一个厂商采集器；新数据失败时不覆盖旧结果。
if(!state('reading','正在后台读取无线参数'))exit(1);
let result=capture('/usr/bin/timeout -k 10 120 /usr/bin/lg6851f-modem-details --with-bler'),parsed=radio.parse(result.output);
if(fs.stat('/tmp/lg6851f-modem-control.active')||generation!=fs.readfile('/tmp/lg6851f-modem-radio-generation')){
 state('error','采样期间无线配置发生变化，将重新采集');exit(75);
}
// The scoped NR callback is usable on its own when optional CA/EN-DC
// getters fail. It is still published only after the SDK releases cleanly.
let bler=parsed.bler?.nr?parsed.bler:null;
if(!bler&&automatic&&parsed.session&&
    (!parsed.data_registration.ok||index(['QL_NW_RADIO_TECH_NR5G','QL_NW_RADIO_TECH_NSA5G'],parsed.data_registration.radio_tech)>=0)){
 let callback=radio.parse_bler(result.output);
 if(callback.nr)bler=callback;
}
if(result.code || (!parsed.complete&&!bler)){
 state('error',result.code==75?'模组通道忙，将自动重试':'无线参数读取未完成，保留上次成功数据');exit(1);
}
if(old?.boot_id!=boot_id||old.radio_epoch!=radio_epoch||old.scope!=scope)old=null;
let updated=time();
result={...result,parsed:{...(parsed.complete?parsed:old?.parsed??{}),bler:bler??old?.parsed?.bler},
 updated:parsed.complete?updated:old?.updated??updated,bler_updated:bler?updated:old?.bler_updated,
 boot_id,scope,radio_epoch};
if(!publish('/tmp/lg6851f-modem-radio-details.json',result)){state('error','保存无线参数失败');exit(1);}
state(bler?'complete':'no_bler',bler?'NR BLER 已更新':'模组暂未返回 NR BLER，将继续采集');
