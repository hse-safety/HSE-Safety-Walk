import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
const storage=new Map(),events=[],listeners=new Map();
let replaced=false;
const context=vm.createContext({navigator:{userAgent:'iPhone',onLine:true},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v)},window:{addEventListener:(k,v)=>listeners.set(k,v)},document:{documentElement:{classList:{remove(){}}},open(){listeners.clear();replaced=true},write(){},close(){}},Date,Set,Promise,console});
const telemetry=new vm.SourceTextModule(readFileSync('sw2/client-version-telemetry.mjs','utf8'),{context});await telemetry.link(()=>{});await telemetry.evaluate();
let release,block=false;
const client={rpc:async(name,args)=>{assert(replaced);events.push(args);if(block){block=false;await new Promise(r=>release=r)}return {error:null}}};
const dependencies={
 './app-session.mjs':{loadPrivateApp:async()=>'<html><head></head><body data-sw2-app-gate>SW2ReportExport.shareSnapshot</body></html>',forgetApproval(){},rememberIdentity:async()=>{},offlineIdentity:async()=>({userId:'test',displayName:'Test User'}),selectModule(){}},
 './prepare-licensed-module.mjs':{prepareLicensedModule:s=>s},
 './client.mjs':{sw2Client:client}
};
const launcher=new vm.SourceTextModule(readFileSync('sw2/launch.mjs','utf8'),{context});
await launcher.link(async spec=>{if(spec==='./client-version-telemetry.mjs')return telemetry;const values=dependencies[spec];return new vm.SyntheticModule(Object.keys(values),function(){for(const [k,v]of Object.entries(values))this.setExport(k,v)},{context})});await launcher.evaluate();
const tick=()=>new Promise(r=>setImmediate(r));
const pending=()=>JSON.parse(storage.get('sw2-pending-version-events')||'[]');
await launcher.namespace.openLicensedOnsite({userId:'test',displayName:'Test User'},'onsite');await tick();
assert.equal(events.length,0,'Module launch made a background auth/RPC request');
assert.equal(pending()[0].device,'iPhone');assert.equal(pending()[0].version,'2.1');assert.equal(pending()[0].module,'On-Site');
context.navigator.onLine=false;context.navigator.userAgent='Macintosh';
await launcher.namespace.openLicensedOnsite({userId:'test',displayName:'Test User'},'facility');assert.equal(events.length,0);
context.navigator.onLine=true;listeners.get('online')?.();await tick();
assert.equal(events.length,0,'Reconnection made a background auth/RPC request');
telemetry.namespace.logClientVersion(client,'login',null,'test');await tick();
assert.equal(events.length,3);assert.equal(events[1].p_device,'Mac');assert.equal(events[1].p_module,'KVI Premises');assert.equal(pending().length,0);
assert(events.every(event=>event.p_version==='2.1'),'Uploaded telemetry used an earlier release version');
// A module event added during login upload stays queued for the next login.
block=true;telemetry.namespace.logClientVersion(client,'login',null,'test');await tick();telemetry.namespace.logClientVersion(client,'module','On-Site','test');release();await tick();
assert.equal(events.length,4);assert.equal(pending().length,1);assert.equal(pending()[0].event,'module');
telemetry.namespace.logClientVersion(client,'login',null,'test');await tick();
assert.equal(events.length,6);assert.equal(events[4].p_event,'module');assert.equal(pending().length,0);
context.navigator.maxTouchPoints=5;assert.equal(telemetry.namespace.deviceLabel(),'iPad');
console.log('PASS: module telemetry queues locally; reconnect never uploads; explicit login flushes iPhone/Mac events; concurrent events survive; iPad recognition');
