const labels={account_linked:'Atlas account linked',session_issued:'Signed in to Atlas',name_confirmed:'Starting name confirmed',world_saved:'Account world saved',session_closed:'Signed out of Atlas',account_link_revoked:'Atlas link revoked'};
export function accountReceiptText(receipt){
 const s=receipt.summary??{};
 const detail=receipt.action==='world_saved'?`Saved revision ${s.revision}.`:
  receipt.action==='name_confirmed'?`Named: ${s.name}. Unverified; no age verification was granted.`:
  receipt.action==='account_link_revoked'?'All Atlas sessions closed. The saved account world is retained.':
  receipt.action==='session_issued'?`This session expires ${new Date(s.expiresAt).toLocaleString()}.`:
  receipt.action==='account_linked'?'Linked through verified Second Look sign-in. Starting presentation: Named. Assurance: Unverified.':
  receipt.action==='session_closed'?'This session closed. Other devices keep their sessions.':'Account record on file.';
 return {title:labels[receipt.action]??'Account record',detail,time:new Date(receipt.time).toLocaleString()};
}
