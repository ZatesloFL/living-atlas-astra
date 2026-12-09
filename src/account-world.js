import {setSourceContext} from './source-context.js';
// The verified account boundary is installed before any world/catalog imports.
// Sources stay unavailable in this context; browser-held sources remain local.
export const ACCOUNT_WORLD_READY=true;

export async function accountStores(session){
 if(!session.connected||session.state!=='saved'||!session.account?.id||session.account.assurance!=='unverified')throw new Error('A verified Atlas session is required.');
 setSourceContext({mode:'account',accountId:session.account.id});
 const [{AccountProfiles},{ArrivalRecords},{AccessStore}]=await Promise.all([
  import('./account-profiles.js'),import('./arrival-records.js'),import('./access-store.js')
 ]);
 const storage=()=>session.storage,profiles=new AccountProfiles(session);
 await profiles.ready;profiles.arrivalRecords=new ArrivalRecords(storage);
 await profiles.arrivalRecords.ready;
 const access=new AccessStore(storage);await access.ready;
 return {profiles,access,storage,session};
}
