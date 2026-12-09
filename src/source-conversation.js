import {personId} from './permissions.js';
import {atlasActionBoundary} from './atlas-action-policy.js';
import {uploadScoreBasis} from './upload-scores.js';
import {requireLocalSources} from './source-context.js';

export const SOURCE_CONVERSATION_KEY = 'living-atlas.source-conversation.v1';
export const SOURCE_GRANT_COMMAND = 'Give Atlas standing edit access for my sources';
const actions = {declaration:'declare-upload',mapping:'connect-and-map',placement:'place-source',publication:'publish-draft'};
const requested = {requested:true};
const needsBuild = kind => kind === 'placement' || kind === 'publication';

export function sourceAssessmentEdge(item,file) {
  const basis=uploadScoreBasis(item.contentType);
  if (basis==='image') return 'Send this photo and your optional description to the Atlas’s AI provider? Live assessment can use the Atlas’s metered AI budget.';
  if (basis==='audio-transcript') return 'Send this WAV for transcription, then send the transcript and your optional description for assessment? Both steps can use the Atlas’s metered AI budget.';
  if (basis==='text'&&!file) return 'Retrieve the hosted text for a local review? This uses metered storage transfer. The text stays in your browser during scoring.';
  return null;
}

export async function requireSourceScope(records,lens,scope = 'suggest',kind) {
  const signal = requireLocalSources(lens);
  if (!records) throw new Error('Ask the Atlas is unavailable here. You can use the Source inspector.');
  const areas = needsBuild(kind) ? ['sources','build'] : ['sources'];
  const command = needsBuild(kind) ? `${SOURCE_GRANT_COMMAND} and Build` : SOURCE_GRANT_COMMAND;
  for (const area of areas) {
    try { await records.requireInitiative(lens,area,scope,requested); }
    catch (error) {
      if (!String(error.message).includes(`active ${scope} grant`)) throw error;
      throw new Error(`Atlas needs your active ${scope} grant for ${area}. Say “${command}” and confirm the grant. You can also use the Source inspector.`);
    }
    signal.throwIfAborted();
  }
}

/** Maps the source panels to the owner's shared Atlas proposals. */
export class SourceConversation {
  constructor(records) {
    this.records = records;
    this.pending = null;
    this.grantProposal = null;
  }

  begin(room,lens) {
    const signal = requireLocalSources(lens);
    if (!room?.id || !lens || lens.isAgent || lens.preview || room.ownerId !== personId(lens) || !room.ownerId) {
      throw new Error('Open a Place you own to ask the Atlas to change its sources.');
    }
    this.context?.signal.removeEventListener('abort',this.context.retire);
    const retire = () => { this.context = this.grantProposal = this.pending = null; };
    this.context = {placeId:room.id,lens,signal,retire};
    signal.addEventListener('abort',retire,{once:true});
  }

  current() {
    requireLocalSources(this.context?.lens);
    if (!this.context || !this.records) throw new Error('Ask the Atlas is unavailable here. You can use the Source inspector.');
    this.context.signal.throwIfAborted();
    return this.context;
  }

  requireScope(scope = 'suggest',kind) {
    const {lens} = this.current();
    return requireSourceScope(this.records,lens,scope,kind);
  }

  async propose(kind,data,summary,{supersedes,words=summary} = {}) {
    const {lens,placeId,signal} = this.current();
    if (!Object.hasOwn(actions,kind)) throw new Error('Choose an action for this Place’s sources.');
    if (this.pending && !supersedes) throw new Error('Confirm or dismiss the open proposal first.');
    const proposal = await this.records.proposeExtension(lens,{area:'sources',action:actions[kind],placeId,payload:data},words,{...requested,supersedes});
    signal.throwIfAborted();
    return this.pending = {id:proposal.id,kind,data:structuredClone(data),summary,receipt:proposal.receipt,value:proposal.value};
  }

  boundary() {
    return this.pending ? atlasActionBoundary(this.pending.value,this.current().lens) : null;
  }

  amend(data,summary) {
    const prior = this.pending;
    if (!prior) throw new Error('There is no proposal to edit.');
    return this.propose(prior.kind,data,summary ?? prior.summary,{supersedes:prior.id});
  }

  async confirm(apply,{fromRequest=false} = {}) {
    const context = this.current();
    const proposal = this.pending;
    if (!proposal) throw new Error('There is no proposal to confirm.');
    await this.requireScope('edit',proposal.kind);
    const {lens,placeId,signal} = context;
    signal.throwIfAborted();
    let result,confirmationReceipt;
    try {
      const confirm=fromRequest?'confirmRequested':'confirm';
      const confirmed = await this.records[confirm](lens,proposal.id,async (value,refs) => {
        signal.throwIfAborted();
        confirmationReceipt = refs.confirmationReceipt;
        if (this.context !== context || value.area !== 'sources' || value.action !== actions[proposal.kind] || value.placeId !== placeId) {
          throw new Error('The proposal is outside this Place’s active conversation.');
        }
        result = await apply({kind:proposal.kind,data:value.payload,...refs});
        signal.throwIfAborted();
        return {appliedReceipt:result?.receipt?.id ?? result?.receiptId ?? null};
      });
      signal.throwIfAborted();
      return {result,confirmationReceipt,receipt:confirmed.receipt};
    } finally {
      if (confirmationReceipt && this.context === context) this.pending = null;
    }
  }

  async proposeGrant(value,words) {
    const {lens,signal} = this.current();
    if (value.kind !== 'grant' || !value.areas.some(area => ['sources','build'].includes(area))) throw new Error('Ask for a grant that includes Sources or Build.');
    if (this.grantProposal) throw new Error('Confirm or dismiss the open grant proposal first.');
    const proposal = await this.records.propose(lens,value,words);
    signal.throwIfAborted();
    this.grantProposal = proposal;
  }

  async confirmGrant() {
    const {lens,signal} = this.current();
    const result = await this.records.confirm(lens,this.grantProposal.id);
    signal.throwIfAborted();
    this.grantProposal = null;
    return result;
  }

  async dismiss() {
    const {lens,signal} = this.current();
    const next = this.grantProposal ? 'grantProposal' : 'pending';
    if (!this[next]) return;
    await this.records.decline(lens,this[next].id);
    signal.throwIfAborted();
    this[next] = null;
  }

  async end() {
    const context = this.context;
    const proposals = [this.grantProposal,this.pending];
    this.context = this.grantProposal = this.pending = null;
    if (!context) return;
    context.signal.removeEventListener('abort',context.retire);
    for (const proposal of proposals) {
      if (proposal && !context.signal.aborted) await this.records.decline(context.lens,proposal.id);
    }
  }
}
