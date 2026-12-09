import {AccountFault,ACCOUNT_OWNER,SESSION_MS,digest,secretToken,opaque,uuid,validateWorld,nameValue} from './protocol.js';

const canonical=value=>Array.isArray(value)?'['+value.map(canonical).join(',')+']':
  value&&typeof value==='object'?'{'+Object.keys(value).sort().map(key=>JSON.stringify(key)+':'+canonical(value[key])).join(',')+'}':JSON.stringify(value);
const accountView=link=>({id:link.account_id,assurance:'unverified',startingPresentation:'real',confirmedName:link.confirmed_name});

export class AccountStore {
  constructor(sql){this.sql=sql;}
  async receipt(tx,link,action,summary,requestId=null){
    const sequence=Number(link.receipt_sequence)+1,time=new Date().toISOString(),id=crypto.randomUUID();
    const payload={id,accountId:link.account_id,sequence,action,time,summary,previousHash:link.receipt_hash};
    const hash=await digest(canonical(payload));
    await tx`INSERT INTO atlas_account.receipts(id,account_id,sequence,action,time,summary,previous_hash,hash,request_id)
      VALUES(${id},${link.account_id},${sequence},${action},${time},${tx.json(summary)},${link.receipt_hash},${hash},${requestId})`;
    await tx`UPDATE atlas_account.links SET receipt_sequence=${sequence},receipt_hash=${hash} WHERE account_id=${link.account_id}`;
    Object.assign(link,{receipt_sequence:sequence,receipt_hash:hash});return {...payload,hash};
  }
  async signIn(identity){
    if(identity.accountId!==ACCOUNT_OWNER)throw new AccountFault('ACCOUNT_NOT_ALLOWED',403);
    const credential=secretToken(),hash=await digest(credential),sessionId=crypto.randomUUID();
    return this.sql.begin(async tx=>{
      const [allowed]=await tx`SELECT account_id FROM atlas_account.allowlist WHERE account_id=${identity.accountId} AND enabled FOR UPDATE`;
      if(!allowed)throw new AccountFault('ACCOUNT_NOT_ALLOWED',403);
      const created=await tx`INSERT INTO atlas_account.links(account_id) VALUES(${identity.accountId}) ON CONFLICT DO NOTHING RETURNING account_id`;
      const [link]=await tx`SELECT * FROM atlas_account.links WHERE account_id=${identity.accountId} FOR UPDATE`;
      // A stolen ID token from before revocation cannot reconnect the link,
      // including after the owner has since reconnected on another device.
      if(link.reauth_after&&identity.authTime<=Math.floor(new Date(link.reauth_after).getTime()/1000))throw new AccountFault('REAUTH_REQUIRED',401);
      const now=Date.now();if(identity.expiresAt*1000<=now)throw new AccountFault('SESSION_CLOSED',401);
      if(created.length||link.revoked_at){
        await tx`UPDATE atlas_account.links SET revoked_at=NULL WHERE account_id=${link.account_id}`;
        await this.receipt(tx,link,'account_linked',{origin:created.length?'first sign-in':'holder reconnected after fresh authentication',assurance:'unverified',startingPresentation:'real'});
      }
      const expiresAt=new Date(now+SESSION_MS).toISOString();
      await tx`INSERT INTO atlas_account.sessions(id,account_id,generation,token_sha256,expires_at)
        VALUES(${sessionId},${link.account_id},${link.generation},${hash},${expiresAt})`;
      await tx`INSERT INTO atlas_account.worlds(account_id) VALUES(${link.account_id}) ON CONFLICT DO NOTHING`;
      const receipt=await this.receipt(tx,link,'session_issued',{sessionId,expiresAt});
      return {session:credential,expiresAt,account:accountView(link),proposedName:identity.proposedName,receipt};
    });
  }
  async session(credential,work){
    if(!opaque(credential))throw new AccountFault('SESSION_CLOSED',401);
    const hash=await digest(credential);
    return this.sql.begin(async tx=>{
      const [row]=await tx`SELECT l.*,s.id AS session_id,s.expires_at AS session_expires_at FROM atlas_account.sessions s
        JOIN atlas_account.links l ON l.account_id=s.account_id JOIN atlas_account.allowlist a ON a.account_id=l.account_id
        WHERE s.token_sha256=${hash} AND a.enabled AND a.account_id=${ACCOUNT_OWNER}
          AND s.revoked_at IS NULL AND l.revoked_at IS NULL AND s.generation=l.generation AND s.expires_at>clock_timestamp()
        FOR UPDATE OF l,s`;
      if(!row)throw new AccountFault('SESSION_CLOSED',401);
      return work(tx,row);
    });
  }
  read(credential){return this.session(credential,async(tx,link)=>{
    const [world]=await tx`SELECT revision,records,updated_at FROM atlas_account.worlds WHERE account_id=${link.account_id}`;
    return {account:accountView(link),expiresAt:link.session_expires_at,revision:Number(world.revision),records:world.records,updatedAt:world.updated_at};
  });}
  confirmName(credential,name){name=nameValue(name);return this.session(credential,async(tx,link)=>{
    if(link.confirmed_name&&link.confirmed_name!==name)throw new AccountFault('WORLD_CHANGED',409);
    if(link.confirmed_name)return {account:accountView(link),receipt:null};
    await tx`UPDATE atlas_account.links SET confirmed_name=${name} WHERE account_id=${link.account_id}`;
    link.confirmed_name=name;
    const receipt=await this.receipt(tx,link,'name_confirmed',{name,confirmedBy:link.account_id,startingPresentation:'real',assurance:'unverified'});
    return {account:accountView(link),receipt};
  });}
  save(credential,{records,revision,requestId}){
    if(!Number.isSafeInteger(revision)||revision<0||!uuid(requestId))throw new AccountFault('INVALID_REQUEST');
    return this.session(credential,async(tx,link)=>{
      validateWorld(records,link.account_id,link.confirmed_name);
      const hash=await digest(canonical(records));
      const [prior]=await tx`SELECT id,summary,time FROM atlas_account.receipts WHERE account_id=${link.account_id} AND request_id=${requestId}`;
      if(prior){if(prior.summary.contentHash!==hash)throw new AccountFault('WORLD_CHANGED',409);return {revision:prior.summary.revision,receiptId:prior.id,savedAt:prior.time};}
      const [world]=await tx`UPDATE atlas_account.worlds SET records=${tx.json(records)},revision=revision+1,updated_at=clock_timestamp()
        WHERE account_id=${link.account_id} AND revision=${revision} RETURNING revision,updated_at`;
      if(!world)throw new AccountFault('WORLD_CHANGED',409);
      const receipt=await this.receipt(tx,link,'world_saved',{revision:Number(world.revision),recordKeys:Object.keys(records).sort(),contentHash:hash},requestId);
      return {revision:Number(world.revision),receiptId:receipt.id,savedAt:world.updated_at};
    });
  }
  receipts(credential){return this.session(credential,async(tx,link)=>{
    const rows=await tx`SELECT id,sequence,action,time,summary,previous_hash AS "previousHash",hash FROM atlas_account.receipts
      WHERE account_id=${link.account_id} ORDER BY sequence DESC LIMIT 100`;
    return {account:accountView(link),receipts:rows.map(row=>({...row,sequence:Number(row.sequence)}))};
  });}
  signOut(credential){return this.session(credential,async(tx,link)=>{
    await tx`UPDATE atlas_account.sessions SET revoked_at=clock_timestamp() WHERE id=${link.session_id}`;
    return {receipt:await this.receipt(tx,link,'session_closed',{sessionId:link.session_id,reason:'holder signed out'})};
  });}
  revoke(credential){return this.session(credential,async(tx,link)=>{
    await tx`UPDATE atlas_account.links SET revoked_at=clock_timestamp(),reauth_after=clock_timestamp(),generation=generation+1 WHERE account_id=${link.account_id}`;
    await tx`UPDATE atlas_account.sessions SET revoked_at=clock_timestamp() WHERE account_id=${link.account_id} AND revoked_at IS NULL`;
    return {receipt:await this.receipt(tx,link,'account_link_revoked',{scope:'all Atlas sessions for this account',world:'retained',revokedBy:link.account_id})};
  });}
}
