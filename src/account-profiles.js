import {ProfileStore,makeProfile} from './profiles.js';
import {appendEntry} from './ledger.js';

// Construct only after AccountSession has loaded a server-verified account.
// No browser profile is consulted or claimed. Local TEST MODE is a separate
// ProfileStore with its original storage, including when the account closes.
export class AccountProfiles extends ProfileStore{
  constructor(session){
    if(session.state!=='saved'||!session.account?.id||session.account.assurance!=='unverified')throw new Error('A verified Atlas session is required.');
    super(()=>session.storage);this.session=session;this.account=session.account;
    this.profiles=this.profiles.filter(p=>p.id===this.account.id&&!p.isTest&&!p.isAgent&&p.identity.backing==='none'&&!p.groups.length&&p.playAs==='visitor');
    this.activeId=this.profiles.length?this.account.id:null;this.regularId=this.activeId;this.completed=!!this.activeId&&this.completed;this.override=null;
  }
  proposedProfile(){return makeProfile(this.account.confirmedName??this.session.proposedName??'My space',{id:this.account.id,age:0});}
  async record(action,diff){return appendEntry(this.entries,this.account.id,action,diff);}
  async setup(input){
    if(input.id&&input.id!==this.account.id)throw new Error('This profile belongs to the signed-in account.');
    if(!Number.isInteger(input.age)||input.age<13||input.age>120)throw new Error('Enter an age from 13 to 120. This does not verify your age.');
    if(!this.session.account.confirmedName)await this.session.confirmName(input.name);
    this.account=this.session.account;
    const profile=await super.setup({...input,id:this.account.id,name:this.active()?.name??this.account.confirmedName});
    await this.session.flush();return profile;
  }
  current(){const result=this.active()?super.current():{...this.proposedProfile(),profileId:this.account.id,profileName:this.account.confirmedName??'Name not confirmed'};return {...result,signedIn:true,accountId:this.account.id,testMode:false};}
  testActive(){return false;}
  setOverride(){throw new Error('Simulated identity and access belong to signed-out TEST MODE.');}
  saveAs(){throw new Error('This account has one profile. Sign out to use local TEST MODE profiles.');}
  remove(){throw new Error('Use Revoke Atlas link to close this account connection. Its saved world is retained.');}
  switchProfile(id){if(id!==this.account.id)throw new Error('Only the signed-in account can be selected.');return super.switchProfile(id);}
  async exitTest(){this.override=null;}
}
