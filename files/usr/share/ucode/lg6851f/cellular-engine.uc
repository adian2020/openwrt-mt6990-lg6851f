// SPDX-License-Identifier: GPL-2.0-only
'use strict';
import {readfile,open,rename,unlink,mkdir,chmod,glob,popen,access,stat} from 'fs';
import * as C from './cellular-core.uc';

const DATA='/etc/lg6851f-cellular';
const POOL=DATA+'/sms.json';
const JOBS='/tmp/lg6851fcell-jobs';
const SMS_STATUS='/tmp/lg6851fcell-sms-status.json';
const SMS_SNAPSHOT=JOBS+'/inbox.json';
const SMS_FULL_INTERVAL=30;
const SELF='/usr/libexec/lg6851f-cellular';
function directories() {
 for(let path in [DATA,JOBS]) {
  if(stat(path)?.mode==0700)continue;
  mkdir(path,0700);chmod(path,0700);
 }
}
function quote(v) {return "'"+replace(''+v,"'","'\\''")+"'";}
function read_json(path,fallback) {
 let raw=readfile(path);if(raw==null)return fallback;
 if(length(raw)>8388608)die('Stored data exceeds the supported size');
 let value;try{value=json(raw);}catch(e){die('Stored data is damaged: '+path);}
 if(type(value)!='object')die('Invalid stored data: '+path);
 return value;
}
function atomic(path,data) {
 let f=open(path+'.new','w',0600);if(!f)die('Cannot write '+path);
 if(!f.write(sprintf('%J',data))){f.close();die('Write failed: '+path);}
 f.close();if(!rename(path+'.new',path))die('Cannot replace '+path);
 chmod(path,0600);
}
function with_lock(name,fn,wait,path) {
 directories();let guard=open(path ?? '/tmp/lg6851fcell-'+name+'.lock','a',0600);
 if(!guard || !guard.lock(wait?'x':'xn'))return {ok:0,error:'操作正在进行，请稍后重试'};
 let result;try{result=fn();}catch(e){result={ok:0,error:''+e};}
 guard.lock('u');guard.close();return result;
}
function capture(argv,seconds) {
 let p=popen('/usr/bin/timeout '+(seconds??15)+' '+join(' ',map(argv,quote))+' 2>&1','r');
 let output=p?.read('all')??'',code=p?.close()??1;
 return {output:output,code:code};
}
function at(command) {return capture(['/usr/bin/modem5g-at',command],18);}
function at_ok(result) {return result.code==0 && !!match(result.output,/(^|\n)OK\s*(\n|$)/) && !match(result.output,/(\+CMS ERROR|\+CME ERROR|\nERROR)/);}
export function sms_get(revision) {
 let pool=read_json(POOL,C.sms_new()),job=read_json(SMS_STATUS,{});
 let rev=''+pool.updated+':'+pool.next+':'+length(pool.messages);
 return {ok:1,messages:revision==rev?null:pool.messages,not_modified:revision==rev,revision:rev,updated:pool.updated,synced:pool.synced,job:job,capacity:2000};
}
export function sms_delete(id,clear) {
 return with_lock('sms',function(){
  let pool=read_json(POOL,C.sms_new()),retained=[],found=false;
  for(let row in pool.messages) {
   if(clear || row.id==id){if(index(pool.hidden,row.fingerprint)<0)push(pool.hidden,row.fingerprint);found=true;}
   else push(retained,row);
  }
  if(!found)return {ok:1};
  // Tombstones prevent the auto-refresh from immediately importing deleted
  // SIM/device messages again. Explicit SIM sync can import them again.
  if(length(pool.hidden)>4000)return {ok:0,error:'本地删除标记已达上限，请先从 SIM 同步后再清理'};
  pool.messages=retained;pool.updated=time();atomic(POOL,pool);return {ok:1};
 });
}
function sms_identity() {
 return match(readfile('/tmp/lg6851f-modem-status.state')??'',/(^|\n)ICCID=([^\r\n]+)/)?.[2] ?? null;
}
function collect_sms(storages,poll) {
 let previous=at('AT+CPMS?');
 let reading=match(previous.output,/(^|\n)\+CPMS:[ \t]*("[A-Z]+"[^\r\n]*)/)?.[2];
 let fields=reading ? C.csv(reading) : [];
 let storage=fields[0],counts=null;
 if(!at_ok(previous) || !match(storage??'',/^[A-Z]+$/))return {ok:0,error:'无法读取原短信存储位置'};
 if(length(fields)==9 && match(join(',',fields),/^([A-Z]+,[0-9]+,[0-9]+,){2}[A-Z]+,[0-9]+,[0-9]+$/))
  counts=join(',',fields);
 // Compare the configured read, write and receive stores without selecting
 // another mailbox. An incomplete reply still permits the periodic full scan.
 if(poll && (counts==null || counts==poll.counts))return {ok:1,skipped:true};
 let mode=at('AT+CMGF?'),charset=at('AT+CSCS?');
 let old_mode=match(mode.output,/\+CMGF:\s*([01])/),old_charset=match(charset.output,/\+CSCS:\s*"([A-Za-z0-9_-]+)"/);
 if(!at_ok(mode) || !at_ok(charset) || !old_mode || !old_charset)
  return {ok:0,error:'无法读取模组短信模式'};
 let mailboxes={};
 try {
  if(at_ok(at('AT+CMGF=1')) && at_ok(at('AT+CSCS="UCS2"'))) {
   for(let name in storages) {
    // With a single CPMS argument only the read/delete store is selected.
    if(!at_ok(at('AT+CPMS="'+name+'"')))continue;
    let result=at('AT+CMGL="ALL"');
    if(at_ok(result))mailboxes[name]=result.output;
   }
  }
 } catch(e) { mailboxes={}; }
 let restored=[at('AT+CPMS="'+storage+'"'),at('AT+CSCS="'+old_charset[1]+'"'),at('AT+CMGF='+old_mode[1])];
 if(!at_ok(restored[0]) || !at_ok(restored[1]) || !at_ok(restored[2]))
  return {ok:0,error:'模组未确认恢复原短信设置'};
 return length(keys(mailboxes)) ? {ok:1,mailboxes,counts} : {ok:0,error:'暂时无法读取短信存储'};
}
function sms_sync(storage,force,poll) {
 let sim=sms_identity(),automatic=storage=='AUTO';
 let now=clock(true)[0],age=now-(poll?.synced??-SMS_FULL_INTERVAL);
 let probe=poll && poll.sim==sim && age>=0 && age<SMS_FULL_INTERVAL ? poll : null;
 let scan=with_lock('sms-modem',() => collect_sms(automatic?['SM','ME']:[storage],probe),false,'/var/lock/lg6851f-sms-operation.lock');
 if(!scan.ok || scan.skipped)return scan;
 if(sim!=sms_identity())return {ok:0,error:'SIM 身份已变化，请稍后同步'};
 if(automatic)atomic(SMS_SNAPSHOT,{sim,sampled:clock(true)[0],mailboxes:scan.mailboxes});
 let pool=read_json(POOL,C.sms_new()),rows=[];
 for(let name,raw in scan.mailboxes) {
  for(let row in C.sms_parse(raw,name))push(rows,row);
  pool.synced[name]=time();
 }
 if(C.sms_merge(pool,rows,force)) {
  pool.updated=time();
  atomic(POOL,pool);
 }
 if(poll) {
  poll.sim=sim;
  poll.counts=scan.counts;
  // Sampled before the scan so arrivals during its AT reads are seen again.
  poll.synced=now;
 }
 return {ok:1,storage,found:length(rows),total:length(pool.messages),full:length(pool.messages)>=2000};
}
export function sms_auto_sync(poll) {
 if(access('/tmp/lg6851f-modem-control.active') ||
    access('/var/lock/lg6851f-modem-recovery.lock'))return {ok:1,skipped:true};
 return with_lock('sms',() => sms_sync('AUTO',false,poll),false);
}
function sms_send(number,text) {
 let pool=read_json(POOL,C.sms_new());
 if(length(pool.messages)>=2000)return {ok:0,error:'短信本地池已满，请先清理'};
 // Preserve this board's verified stock libqlril transport. AT+CMGS body
 // mode is unreliable through its atcid queue; never silently fall back.
 if(!match(number,/^\+?[0-9]{3,20}$/) || !match(text,/^[\x20-\x7e\r\n]{1,160}$/))
  return {ok:0,error:'当前原厂发送接口支持 1–160 个 ASCII 可打印字符'};
 let r=capture(['/usr/bin/modem5g-sms-send',number,text],25);
 if(r.code!=0 || index(r.output,'official qlril API')<0)return {ok:0,error:'模组未确认短信提交，请检查后再手动发送',detail:substr(trim(r.output),0,160)};
 let stamp=localtime(time());
 let row={id:''+pool.next++,number:number,text:text,direction:'out',time:sprintf('%04d-%02d-%02d %02d:%02d:%02d',stamp.year,stamp.mon,stamp.mday,stamp.hour,stamp.min,stamp.sec),received:time(),read:true,status:'已提交模组',fingerprint:'sent|'+time()+'|'+number+'|'+text};
 push(pool.messages,row);pool.updated=time();atomic(POOL,pool);return {ok:1,id:row.id,status:'已提交模组'};
}
export function job_get(id) {
 if(!match(id??'',/^[0-9]+-[0-9]+$/))return {ok:0,error:'无效任务'};
 return read_json(JOBS+'/'+id+'.result',{ok:1,pending:true});
}
export function queue(op,args) {
 directories();
 if(index(['sync','send'],op)<0)return {ok:0,error:'无效操作'};
 let status=read_json(SMS_STATUS,{});
 if(status.busy && time()-C.number(status.started,0)<120)return {ok:0,error:'短信操作正在进行'};
 if(op=='sync' && !args.force && time()-C.number(status.synced_me,0)<30)return {ok:1,cached:true};
 if(op=='sync' && index(['AUTO','ME','SM'],args.storage)<0)return {ok:0,error:'无效存储位置'};
 if(op=='send' && (!match(args.number??'',/^\+?[0-9]{3,20}$/) || !match(args.text??'',/^[\x20-\x7e\r\n]{1,160}$/)))
  return {ok:0,error:'当前原厂发送接口支持 1–160 个 ASCII 可打印字符'};
 let pid=split(readfile('/proc/self/stat')??'0',' ')[0],id=''+time()+'-'+pid+sprintf('%09d',clock(true)[1]);
 for(let path in glob(JOBS+'/[0-9]*')??[]) {
  let name=substr(path,length(JOBS)+1),stamp=C.number(split(name,'-')[0],0);
  if(time()-stamp>600)unlink(path);
 }
 atomic(JOBS+'/'+id+'.request',{op:op,args:args});
 let pending={...status,busy:true,id:id,started:time(),finished:null,error:null};
 atomic(SMS_STATUS,pending);
 let command=join(' ',map(['/usr/libexec/lg6851f-detach','/usr/bin/ucode',SELF,'sms-job',id],quote));
 if(system(command+' >/dev/null 2>&1 </dev/null')!=0) {
  unlink(JOBS+'/'+id+'.request');
  let error='短信后台任务启动失败';
  atomic(SMS_STATUS,{...pending,busy:false,finished:time(),error:error});
  return {ok:0,error:error};
 }
 return {ok:1,id:id,pending:true};
}
export function job_run(id) {
 if(!match(id??'',/^[0-9]+-[0-9]+$/))return;
 let request=read_json(JOBS+'/'+id+'.request',null);if(!request)return;
 let result=with_lock('sms',function(){
  if(request.op=='sync')
   return sms_sync(request.args.storage,request.args.force);
  return sms_send(request.args.number,request.args.text);
 });
 let status=read_json(SMS_STATUS,{});
 if(status.id==id) {
  status.busy=false;status.error=result.ok?null:result.error;status.finished=time();
  if(result.ok && request.op=='sync' && request.args.storage!='SM')status.synced_me=time();
  atomic(SMS_STATUS,status);
 }
 atomic(JOBS+'/'+id+'.result',result);unlink(JOBS+'/'+id+'.request');
}
