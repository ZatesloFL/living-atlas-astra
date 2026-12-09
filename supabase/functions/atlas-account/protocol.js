export const ACCOUNT_ORIGIN = 'https://zateslofl.github.io';
export const ACCOUNT_OWNER = 'Q5yb8QxUFsXd8IpTtnBGtdof4L63';
export const RECORD_KEYS = Object.freeze([
  'living-atlas.profiles.v4','living-atlas.arrival.v1','living-atlas.access.v4',
  'living-atlas.atlas-records.v1','living-atlas.builder.v1'
]);
export const MAX_WORLD_BYTES = 5*1024*1024;
export const SESSION_MS = 12*60*60*1000;
const messages = {
  INVALID_REQUEST:'This account request could not be used.',
  SESSION_CLOSED:'Your Atlas session has closed. Sign in with your Second Look account again.',
  REAUTH_REQUIRED:'The Atlas link was revoked. Sign in with Second Look again to reconnect it.',
  WORLD_CHANGED:'Your world changed in another session. Load that version before making more changes.',
  WORLD_TOO_LARGE:'These account records are too large to save together.',
  NAME_REQUIRED:'Confirm the name you want to use before creating your account profile.',
  ACCOUNT_UNAVAILABLE:'Account storage is unavailable. Your local TEST MODE world has not been changed.',
  ACCOUNT_NOT_ALLOWED:"Atlas sign-in is open to the owner's account while we prove it",
  ORIGIN_REFUSED:'This account request must come from the Atlas.',
};
export class AccountFault extends Error {
  constructor(code,status=400){super(messages[code]??messages.ACCOUNT_UNAVAILABLE);this.code=code;this.status=status;}
}
export const isRecord = value => value && typeof value==='object' && !Array.isArray(value) && Object.getPrototypeOf(value)===Object.prototype;
export function exact(value,keys) {
  if(!isRecord(value)||Object.keys(value).some(key=>!keys.includes(key))||keys.some(key=>!Object.hasOwn(value,key)))throw new AccountFault('INVALID_REQUEST');
}
export function nameValue(value) {
  if(typeof value!=='string'||!value.trim()||value.trim().length>40||/[\u0000-\u001f\u007f]/.test(value))throw new AccountFault('INVALID_REQUEST');
  return value.trim();
}
export async function digest(value) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return [...new Uint8Array(bytes)].map(n=>n.toString(16).padStart(2,'0')).join('');
}
export function secretToken(){return [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join('');}
export const opaque = value => typeof value==='string'&&/^[a-f0-9]{64}$/.test(value);
export const uuid = value => typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(value);
export function validateWorld(records,accountId,confirmedName) {
  if(!isRecord(records)||Object.keys(records).some(key=>!RECORD_KEYS.includes(key)))throw new AccountFault('INVALID_REQUEST');
  if(new TextEncoder().encode(JSON.stringify(records)).length>MAX_WORLD_BYTES)throw new AccountFault('WORLD_TOO_LARGE',413);
  const parsed={};
  for(const [key,value] of Object.entries(records)) {
    if(typeof value!=='string')throw new AccountFault('INVALID_REQUEST');
    try{parsed[key]=JSON.parse(value);}catch{throw new AccountFault('INVALID_REQUEST');}
    if(!isRecord(parsed[key]))throw new AccountFault('INVALID_REQUEST');
  }
  const profiles=parsed['living-atlas.profiles.v4'];
  if(profiles){
    if(!confirmedName)throw new AccountFault('NAME_REQUIRED',409);
    if(profiles.version!==1||!Array.isArray(profiles.profiles)||profiles.profiles.length!==1||
      profiles.activeId!==accountId||profiles.regularId!==accountId||profiles.completed!==true)throw new AccountFault('INVALID_REQUEST');
    const p=profiles.profiles[0];
    if(!isRecord(p)||p.id!==accountId||p.isTest||p.isAgent||p.seed||p.identity?.backing!=='none'||p.playAs!=='visitor'||
      !['real','pseudonym','anonymous'].includes(p.identity?.display)||!Number.isInteger(p.age)||p.age<13||p.age>120||
      !Array.isArray(p.groups)||p.groups.length||!Array.isArray(profiles.entries))throw new AccountFault('INVALID_REQUEST');
    nameValue(p.name);
  }
  const arrival=parsed['living-atlas.arrival.v1'];
  if(arrival&&(!Array.isArray(arrival.starters)||arrival.starters.some(s=>s.holderId!==accountId||s.projection?.rootPlaceId!=='home/'+accountId)))throw new AccountFault('INVALID_REQUEST');
  return records;
}
