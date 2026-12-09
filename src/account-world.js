// Lane B has not yet published the account/local source context requested in
// lane/proposals/account-source-guard-2026-12-09.md. Do not enter the catalog with account identity:
// it currently refreshes the anonymous upload inventory for any owned room.
// Replace this readiness gate only when that supported boundary is consumed.
export const ACCOUNT_WORLD_READY=false;
export const ACCOUNT_WORLD_HOLD='Your account is linked. Opening your account world is waiting for the source isolation update. Your local TEST MODE world has not been copied or changed.';

export async function accountStores(session){
 const [{AccountProfiles},{ArrivalRecords},{AccessStore}]=await Promise.all([
  import('./account-profiles.js'),import('./arrival-records.js'),import('./access-store.js')
 ]);
 const storage=()=>session.storage,profiles=new AccountProfiles(session);
 await profiles.ready;profiles.arrivalRecords=new ArrivalRecords(storage);
 await profiles.arrivalRecords.ready;
 const access=new AccessStore(storage);await access.ready;
 return {profiles,access,storage,session};
}
