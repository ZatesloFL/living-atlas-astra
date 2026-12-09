import {IdentityError} from './firebase-identity.js';
import {AccountFault,ACCOUNT_ORIGIN,MAX_WORLD_BYTES,exact} from './protocol.js';

async function body(request,limit){
  if(request.headers.get('content-type')?.split(';')[0]!=='application/json')throw new AccountFault('INVALID_REQUEST');
  const reader=request.body?.getReader();if(!reader)throw new AccountFault('INVALID_REQUEST');
  let size=0;const chunks=[];
  for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>limit){await reader.cancel();throw new AccountFault('WORLD_TOO_LARGE',413);}chunks.push(value);}
  const joined=new Uint8Array(size);let position=0;for(const chunk of chunks){joined.set(chunk,position);position+=chunk.length;}
  try{return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(joined));}catch{throw new AccountFault('INVALID_REQUEST');}
}
export function createAccountHandler({store,verifyIdentity,origin=ACCOUNT_ORIGIN}){
  return async request=>{
    const headers=new Headers({'Cache-Control':'no-store','Content-Type':'application/json','Vary':'Origin','X-Content-Type-Options':'nosniff'});
    const answer=(value,status=200)=>new Response(JSON.stringify(value),{status,headers});
    if(request.headers.get('origin')!==origin)return answer({code:'ORIGIN_REFUSED',message:'This account request must come from the Atlas.'},403);
    headers.set('Access-Control-Allow-Origin',origin);headers.set('Access-Control-Allow-Headers','authorization, content-type');
    headers.set('Access-Control-Allow-Methods','GET, POST, PUT, OPTIONS');
    if(request.method==='OPTIONS')return new Response(null,{status:204,headers});
    try{
      const url=new URL(request.url),path=url.pathname.split('/atlas-account')[1];
      if(url.search)throw new AccountFault('INVALID_REQUEST');
      const credential=/^Bearer ([^\s]{1,16384})$/.exec(request.headers.get('authorization')??'')?.[1];
      if(path==='/sign-in'&&request.method==='POST'){
        exact(await body(request,512),[]);
        const identity=await verifyIdentity(credential);
        return answer(await store.signIn(identity));
      }
      if(path==='/world'&&request.method==='GET')return answer(await store.read(credential));
      if(path==='/receipts'&&request.method==='GET')return answer(await store.receipts(credential));
      if(path==='/world'&&request.method==='PUT'){
        const data=await body(request,MAX_WORLD_BYTES+1024);exact(data,['revision','requestId','records']);
        return answer(await store.save(credential,data));
      }
      if(path==='/name'&&request.method==='POST'){
        const data=await body(request,512);exact(data,['name']);return answer(await store.confirmName(credential,data.name));
      }
      if(['/sign-out','/revoke'].includes(path)&&request.method==='POST'){
        exact(await body(request,512),[]);return answer(await store[path==='/revoke'?'revoke':'signOut'](credential));
      }
      return answer({code:'NOT_FOUND',message:'This account action was not found.'},404);
    }catch(error){
      if(error instanceof IdentityError)return answer({code:error.code,message:error.message},error.code==='ACCOUNT_NOT_ALLOWED'?403:error.code==='IDENTITY_UNAVAILABLE'||error.code==='IDENTITY_NOT_CONFIGURED'?503:401);
      if(error instanceof AccountFault)return answer({code:error.code,message:error.message},error.status);
      // Never serialize SQL, token claims, request bodies or raw auth errors.
      return answer({code:'ACCOUNT_UNAVAILABLE',message:'Account storage is unavailable. Please try again.'},503);
    }
  };
}
