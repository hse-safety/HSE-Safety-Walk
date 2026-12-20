import {loadPrivateApp,forgetApproval,offlineIdentity,selectModule} from './app-session.mjs';
import {prepareLicensedModule} from './prepare-licensed-module.mjs';
import {sw2Client} from './client.mjs';
import {logClientVersion} from './client-version-telemetry.mjs';
export async function openLicensedOnsite(identity,module){
 if(!module){const previous=localStorage.getItem('sw2-last-module');module=['onsite','facility'].includes(previous)?previous:'onsite';}
 selectModule(module);
 if(!identity)identity=await offlineIdentity();
 if(!String(identity?.displayName||'').trim())throw Error('The user profile is missing a full name. Contact the App Administrator.');
 let html=prepareLicensedModule(await loadPrivateApp(module,identity));
 const json=JSON.stringify(identity).replace(/</g,'\\u003c');
 const draftSetup=module==='facility'?"if(!document.documentElement.dataset.auditStorageKey)document.documentElement.dataset.auditStorageKey='facility-current';":'';
 const script='<scr'+'ipt>window.__HSE_SW_IDENTITY='+json+';'+draftSetup+'</scr'+'ipt>';
 html=html.replace('</head>',script+'</head>');
 document.documentElement.classList.remove('login-locked');document.open();document.write(html);document.close();
 // document.open cancels pending imports/requests and removes window listeners.
 // Queue telemetry after replacement; upload only at the next explicit login.
 try{
  logClientVersion(sw2Client,'module',module==='onsite'?'On-Site':'KVI Premises',identity?.userId);
 }catch{/* Reporting must never prevent inspection use. */}
}
export function attachLogout(button){button?.addEventListener('click',()=>void forgetApproval(),true);}
