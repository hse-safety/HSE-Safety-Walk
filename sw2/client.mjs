import {createClient} from './vendor/supabase-client.mjs';
import {SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY} from './config.mjs';
// Even with autoRefreshToken disabled, constructing the SDK subscribes to an
// initial session event that can refresh an expired token. Cached app startup
// must not construct it: only login or an explicit online operation needs it.
let client;
export const sw2Client=new Proxy({}, {
 get(_target,property){
  client ||= createClient(SUPABASE_URL,SUPABASE_PUBLISHABLE_KEY,{
   auth:{persistSession:true,autoRefreshToken:false,detectSessionInUrl:false}
  });
  const value=Reflect.get(client,property,client);
  return typeof value==='function'?value.bind(client):value;
 }
});
