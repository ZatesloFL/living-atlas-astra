import test from 'node:test';import assert from 'node:assert/strict';
import {accountStores,ACCOUNT_WORLD_READY} from '../src/account-world.js';
import {setSourceContext,sourceContext,clearSourceContext} from '../src/source-context.js';

test('Account storage and dynamic catalog imports start inside the verified account source context',async()=>{
 assert.equal(ACCOUNT_WORLD_READY,true);setSourceContext({mode:'local'});
 const records=new Map(),seen=[];
 const session={connected:true,state:'saved',account:{id:'synthetic-master-account',assurance:'unverified',confirmedName:'Example'},
  storage:{getItem:key=>{seen.push(sourceContext().mode);assert.equal(sourceContext().accountId,session.account.id);return records.get(key);},setItem:(key,value)=>{assert.equal(sourceContext().mode,'account');records.set(key,value);}}};
 try{const stores=await accountStores(session);assert.equal(stores.session,session);assert.equal(stores.profiles.current().accountId,session.account.id);assert.ok(seen.length);assert.ok(seen.every(mode=>mode==='account'));}
 finally{clearSourceContext();}
});
test('An unverified session boundary cannot open the account stores or choose a client account ID',async()=>{
 setSourceContext({mode:'local'});
 for(const session of [{connected:false,state:'saved',account:{id:'claimed',assurance:'unverified'}},{connected:true,state:'error',account:{id:'claimed',assurance:'unverified'}},{connected:true,state:'saved',account:null}])await assert.rejects(accountStores(session),/verified Atlas session/);
 assert.equal(sourceContext().mode,'local');
});
