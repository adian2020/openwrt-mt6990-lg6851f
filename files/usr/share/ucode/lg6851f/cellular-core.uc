// SPDX-License-Identifier: GPL-2.0-only
// Pure SMS parsing. No device I/O in this module.
'use strict';

export function csv(text) {
 let out=[],value='',quoted=false;
 for(let i=0;i<length(text);i++) {
  let ch=substr(text,i,1);
  if(ch=='"')quoted=!quoted;
  else if(ch==',' && !quoted){push(out,trim(value));value='';}
  else value+=ch;
 }
 push(out,trim(value));return out;
}
export function ucs2(text) {
 if(!length(text) || length(text)%4 || !match(text,/^[0-9A-Fa-f]+$/))return text;
 let out='';
 for(let i=0;i<length(text);i+=4) {
  let point=int(substr(text,i,4),16);
  if(point>=0xd800 && point<=0xdbff && i+4<length(text)) {
   let low=int(substr(text,i+4,4),16);
   if(low>=0xdc00 && low<=0xdfff){point=0x10000+(point-0xd800)*1024+low-0xdc00;i+=4;}
  }
  if(point>=0xd800 && point<=0xdfff)point=0xfffd;
  out+=uchr(point);
 }
 return out;
}
export function sms_parse(raw,storage) {
 let rows=[],record=null;
 for(let line in split(replace(raw,'\r',''),'\n')) {
  let header=match(line,/^\+CMGL:\s*(.*)$/);
  if(header) {
   if(record)push(rows,record);
   let f=csv(header[1]);
   let peer=f[2]??'';
   record={index:int(f[0]),state:f[1],number:match(peer,/^(00[0-9A-Fa-f]{2})+$/)?ucs2(peer):peer,time:f[4]??'',body:'',storage:storage};
  }
  else if(record && trim(line)!='OK' && !match(line,/^(ERROR|\+CMS ERROR|\+CME ERROR)/)) record.body+=(length(record.body)?'\n':'')+line;
 }
 if(record)push(rows,record);
 for(let row in rows) {
  let hex=replace(trim(row.body),'\n',''),part=match(hex,/^050003([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})/);
  let wide=match(hex,/^060804([0-9A-Fa-f]{4})([0-9A-Fa-f]{2})([0-9A-Fa-f]{2})/);
  let meta=wide ?? part;
  if(meta){row.ref=meta[1];row.total=int(meta[2],16);row.part=int(meta[3],16);hex=substr(hex,wide?14:12);}
  row.text=ucs2(hex);delete row.body;
  row.direction=index(row.state??'','STO')==0?'out':'in';
  row.fingerprint=row.number+'|'+row.time+'|'+row.text;
 }
 return rows;
}
export function sms_new() {return {version:1,next:1,messages:[],hidden:[],synced:{},updated:0};}
export function sms_merge(pool,records,force) {
 let changed=false,existing={};
 for(let row in pool.messages)existing[row.fingerprint]=true;
 if(force && length(pool.hidden)){pool.hidden=[];changed=true;}
 for(let row in records) {
  if(!row.number || !length(row.text) || existing[row.fingerprint] || (!force && index(pool.hidden,row.fingerprint)>=0))continue;
  if(length(pool.messages)>=2000)break;
  row.id=''+pool.next++;row.read=row.direction=='out';row.received=time();
  push(pool.messages,row);existing[row.fingerprint]=true;changed=true;
 }
 return changed;
}
