import postgres from 'postgres';
import {AccountStore} from './store.js';
import {createAccountHandler} from './handler.js';
import {createFirebaseVerifier} from './firebase-identity.js';
import {ACCOUNT_ORIGIN,ACCOUNT_OWNER} from './protocol.js';
import {FIREBASE_PROJECT_ID} from './identity-config.js';

let handler:ReturnType<typeof createAccountHandler>|undefined;
Deno.serve(async(request:Request)=>{
  try{
    if(!handler){
      // Existing Supabase platform binding. No new secret or public RPC.
      // The connection value is never logged, returned, or copied to a client.
      const connection=Deno.env.get('SUPABASE_DB_URL');
      if(!connection)throw new Error('Account storage unavailable');
      const sql=postgres(connection,{prepare:false,ssl:'verify-full',max:2,idle_timeout:20,connect_timeout:5,onnotice:()=>{},debug:false});
      handler=createAccountHandler({store:new AccountStore(sql),verifyIdentity:createFirebaseVerifier({projectId:FIREBASE_PROJECT_ID,ownerUid:ACCOUNT_OWNER})});
    }
    return await handler(request);
  }catch{
    const headers=new Headers({'Content-Type':'application/json','Cache-Control':'no-store','Vary':'Origin'});
    if(request.headers.get('origin')===ACCOUNT_ORIGIN)headers.set('Access-Control-Allow-Origin',ACCOUNT_ORIGIN);
    return new Response(JSON.stringify({code:'ACCOUNT_UNAVAILABLE',message:'Account storage is unavailable. Please try again.'}),{status:503,headers});
  }
});
