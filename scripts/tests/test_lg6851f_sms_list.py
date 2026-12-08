#!/usr/bin/env python3
"""Execute the installed shell collector; AT is a strict argument recorder."""
import json
import os
import pathlib
import shutil
import subprocess
import tempfile
import unittest
ROOT=pathlib.Path(__file__).resolve().parents[2]
UCODE=os.environ.get('UCODE') or shutil.which('ucode')
class ListTest(unittest.TestCase):
 def test_exact_at_bytes_without_literal_shell_escapes(self):
  with tempfile.TemporaryDirectory() as folder:
   p=pathlib.Path(folder);at=p/'at';log=p/'calls'
   at.write_text('''#!/usr/bin/python3
import os,sys,json
with open(os.environ['AT_LOG'],'a') as f:f.write(json.dumps(sys.argv[1])+'\\n')
if sys.argv[1] not in ['AT+CMGF=1','AT+CSCS="UCS2"','AT+CMGL="ALL"']:raise SystemExit(7)
print('\\r\\nOK\\r\\n')
''');at.chmod(0o700)
   source=(ROOT/'package/vendor/lg6851f-modem-chain-only/files/usr/bin/lg6851f-sms-list').read_text().replace('/var/lock/lg6851f-sms-operation.lock',str(p/'lock')).replace('/usr/bin/modem5g-at',str(at))
   script=p/'collect';script.write_text(source)
   result=subprocess.run(['sh',str(script)],env=dict(os.environ,AT_LOG=str(log)),capture_output=True,text=True)
   self.assertEqual(result.returncode,0,result.stderr)
   self.assertEqual([json.loads(v) for v in log.read_text().splitlines()],['AT+CMGF=1','AT+CSCS="UCS2"','AT+CMGL="ALL"'])
   self.assertIn('OK',result.stdout)
 def test_explicit_busy_is_bounded_but_modem_error_is_not_retried(self):
  for fail_code,expected_calls in [(75,3),(7,1)]:
   with tempfile.TemporaryDirectory() as folder:
    p=pathlib.Path(folder);at=p/'at';log=p/'calls'
    at.write_text('#!/bin/sh\necho x >> "'+str(log)+'"\nexit '+str(fail_code)+'\n');at.chmod(0o700)
    source=(ROOT/'package/vendor/lg6851f-modem-chain-only/files/usr/bin/lg6851f-sms-list').read_text().replace('/var/lock/lg6851f-sms-operation.lock',str(p/'lock')).replace('/usr/bin/modem5g-at',str(at)).replace('sleep 1',':')
    script=p/'collect';script.write_text(source)
    result=subprocess.run(['sh',str(script)],capture_output=True,text=True)
    self.assertEqual(result.returncode,fail_code);self.assertEqual(len(log.read_text().splitlines()),expected_calls)
    self.assertIn('SMS_STAGE=text_mode RC='+str(fail_code),result.stderr)

@unittest.skipUnless(UCODE, 'native ucode is required')
class InboxTest(unittest.TestCase):
    def test_background_scan_restores_modem_and_imports_both_stores_once(self):
        with tempfile.TemporaryDirectory() as name:
            root=pathlib.Path(name)
            for path in ['etc', 'tmp', 'var/lock']:
                (root/path).mkdir(parents=True)
            modules=ROOT/'files/usr/share/ucode/lg6851f'
            shutil.copyfile(modules/'cellular-core.uc', root/'cellular-core.uc')
            engine=(modules/'cellular-engine.uc').read_text()
            for prefix in ['/tmp/', '/etc/', '/var/lock/']:
                engine=engine.replace(prefix, str(root/prefix.strip('/'))+'/')
            (root/'cellular-engine.uc').write_text(engine.replace('/usr/bin/modem5g-at', str(root/'at')))
            (root/'tmp/lg6851f-modem-status.state').write_text('ICCID=test-sim\n')
            (root/'state').write_text(json.dumps({'store':'MT','mode':'0','charset':'IRA'}))
            at=root/'at'
            at.write_text("""#!/usr/bin/python3
import json, pathlib, sys
root=pathlib.Path(__file__).parent
path=root/'state'
state=json.loads(path.read_text())
command=sys.argv[1]
with (root/'calls').open('a') as log:
    log.write(command+'\\n')
incoming=(root/'incoming').read_text() if (root/'incoming').exists() else ''
if command=='AT+CPMS?':
    used=7+bool(incoming)
    print(f'+CPMS: "{state["store"]}", {used}, 100, "SM", {used}, 50, "SM", {used}, 50')
elif command=='AT+CMGF?':
    print('+CMGF: '+state['mode'])
elif command=='AT+CSCS?':
    print(f'+CSCS: "{state["charset"]}"')
elif command=='AT+CMGL="ALL"':
    assert state['mode']=='1' and state['charset']=='UCS2'
    rows=[(1,'SIM')]
    if state['store']=='ME':
        rows.append((2,'Device'))
    elif incoming:
        rows.append((3,incoming))
    for index, content in rows:
        print(f'+CMGL: {index},"REC UNREAD","10086","","26/12/08,12:00:00+00"')
        print(content.encode('utf-16-be').hex())
else:
    prefix, value=command.split('=',1)
    state[{'AT+CPMS':'store','AT+CMGF':'mode','AT+CSCS':'charset'}[prefix]]=value.strip('"')
    path.write_text(json.dumps(state))
print('OK')
""")
            at.chmod(0o700)
            script=root/'run.uc'
            script.write_text("""import * as E from './cellular-engine.uc';
                import { readfile, writefile, unlink } from 'fs';
                let state={}, result=E.sms_auto_sync(state);
                if (!result.ok || result.skipped) die('Initial scan failed');
                writefile(CALLS,'');
                if (!E.sms_auto_sync(state).skipped || trim(readfile(CALLS))!='AT+CPMS?')
                    die('Unchanged counts should only query CPMS');
                writefile(INCOMING,'New SIM message');
                result=E.sms_auto_sync(state);
                if (!result.ok || result.skipped) die('Changed counts must trigger a full scan');
                writefile(INCOMING,'Same count replacement');
                if (!E.sms_auto_sync(state).skipped) die('Equal counts should use the fallback');
                state.synced-=30;
                writefile(CONTROL,'1');
                writefile(CALLS,'');
                if (!E.sms_auto_sync(state).skipped || readfile(CALLS)!='')
                    die('Modem control must suspend background SMS queries');
                unlink(CONTROL);
                result=E.sms_auto_sync(state);
                if (!result.ok || result.skipped) die('The periodic full scan must catch equal-count updates');
                printf('%J', E.sms_get(''));
""")
            cmd=[UCODE]
            if os.environ.get('UCODE_LIBRARY'):
                cmd+=['-L',os.environ['UCODE_LIBRARY']]
            for key,path in {'CALLS':'calls','INCOMING':'incoming','CONTROL':'tmp/lg6851f-modem-control.active'}.items():
                cmd+=['-D',key+'='+json.dumps(str(root/path))]
            result=subprocess.run(cmd+[str(script)],capture_output=True,text=True,timeout=15)
            self.assertEqual(result.returncode,0,result.stderr)
            inbox=json.loads(result.stdout)
            self.assertEqual([(v['storage'],v['text']) for v in inbox['messages']],
                             [('SM','SIM'),('ME','Device'),('SM','New SIM message'),('SM','Same count replacement')])
            snapshot=root/'tmp/lg6851fcell-jobs/inbox.json'
            self.assertEqual(set(json.loads(snapshot.read_text())['mailboxes']),{'ME','SM'})
            self.assertEqual(snapshot.stat().st_mode&0o777,0o600)
            self.assertEqual(json.loads((root/'state').read_text()),{'store':'MT','mode':'0','charset':'IRA'})

if __name__=='__main__':unittest.main()
