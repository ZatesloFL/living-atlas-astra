import {connectedSources} from './connected-sources.js';
import {videoReference} from './source-media.js';
import {isStarterArchive} from './arrival-archive.js';
import {ROOMS} from './data.js';
import {AXES, DIMENSIONS, scores, validPair} from './scores.js';
import {formatRecordDate,formatRecordDateTime,placeAddressLabel} from './record-display.js';
import {directUploadType, uploadAccept, uploadLimitLabel} from './upload-client.js';
import {PHOTO_DESCRIPTION_LIMIT, PHOTO_SCORE_MODEL, uploadScoreBasis, validPhotoObservation, validPhotoRecordId} from './upload-scores.js';
import {SourceConversationUI, confirmedSourceScores} from './source-conversation-ui.js';
import {requireSourceScope,sourceAssessmentEdge} from './source-conversation.js';
import {isModelMime} from './model-intake.js';
import {formatSourceBytes,MODEL_DECLARATION,modelDeclarationPrompt,modelMeasurementsHTML} from './model-source-view.js';
import {suggestFileTitle} from './template-pieces.js';
import {requireLocalSources,sourceContext} from './source-context.js';

const proposalKey = 'living-atlas.upload-proposals.v1';
const preparationKey = 'living-atlas.model-preparation.v1';
const modeLabels = {live: 'Live reference', indexed: 'Fed by the source', snapshot: 'Snapshot'};
const recipes = {'collection-db': 'gallery-plinths', drive: 'drive-alcoves'};
const states = {reserved: 'Upload pending', uploaded: 'Unpublished', published: 'Published', deleting: 'Deleting', deleted: 'Hosted copy deleted'};
const escapes = {'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'};
const esc = value => String(value ?? '').replace(/[&<>"']/g, character => escapes[character]);
const sourceDigest = /^[a-f0-9]{64}$/;
const uploadTitle = item => item.title || suggestFileTitle(item.filename);
const filenameRecord = item => `<details class="source-details"><summary>Ledger · original filename</summary><p><code>${esc(item.filename)}</code></p></details>`;
const pairsValid = scores => scores && DIMENSIONS.every(([key]) => validPair(scores[key]));
const hasLiveReview = proposal => ['image','audio-transcript'].includes(proposal?.basis) && proposal.model === PHOTO_SCORE_MODEL &&
  validPhotoRecordId(proposal.proposalReceiptId) && validPhotoObservation(proposal.observation) &&
  (proposal.basis !== 'audio-transcript' || validPhotoRecordId(proposal.transcriptionReceiptId)) &&
  typeof proposal.descriptionDisagrees === 'boolean';

export {formatSourceBytes};

function styleSheet() {
  if (document.querySelector('[data-sources-styles]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = new URL('../sources.css', import.meta.url).href;
  link.dataset.sourcesStyles = '';
  document.head.append(link);
}

function ownerContext({room, lens} = {}) {
  const actorId = lens?.profileId ?? lens?.id;
  return room?.id && actorId && actorId === room.ownerId && !lens.isAgent && !lens.preview
    ? {room, lens, actorId, placeId: room.id} : null;
}

function command(name, label, {sourceId, itemId} = {}) {
  return `<button type="button" data-command="${name}"${sourceId ? ` data-source-id="${esc(sourceId)}"` : ''}${itemId ? ` data-item-id="${esc(itemId)}"` : ''}>${esc(label)}</button>`;
}

function rightsLabel(rights) {
  const label = (typeof rights === 'string' ? rights : rights?.label) ?? 'unavailable';
  return {'public-domain': 'Public domain', 'rights-reserved': 'Rights reserved', private: 'Private', unavailable: 'Rights unavailable'}[label] ?? label;
}

function viewStatus(source) {
  if (source.status === 'deleted') return 'Source unavailable';
  const date = formatRecordDateTime(source.lastSync);
  const sync = date ? 'Last synced ' + date : source.lastSync ? 'Sync time unavailable' : 'Awaiting first sync';
  return `${source.simulated ? 'Simulated source · ' : ''}${modeLabels[source.syncMode] ?? 'Source'} · ${sync}`;
}

function scoreInputs(scores) {
  return DIMENSIONS.map(([key, label]) => `<div class="source-score">
    <h5>${esc(label)}</h5>
    ${AXES.map(axis => `<label>${axis === 'amount' ? 'Amount' : 'Graphicness'}
      <select name="${key}.${axis}" aria-label="${esc(label)} ${axis}">
        ${[0, 1, 2, 3].map(value => `<option value="${value}"${value === scores[key][axis] ? ' selected' : ''}>${value}</option>`).join('')}
      </select>
    </label>`).join('')}
  </div>`).join('');
}

function uploadUsage(result) {
  const usage = result?.usage;
  if (!usage || !Number.isSafeInteger(usage.usedBytes) || !Number.isSafeInteger(usage.allotmentBytes) || usage.allotmentBytes <= 0) {
    return '<p class="source-caption">Hosted storage usage is unavailable.</p>';
  }
  const {usedBytes, allotmentBytes, reservedBytes} = usage;
  return `<div class="source-usage"><p>You've used <strong>${formatSourceBytes(usedBytes)}</strong> of your <strong>${formatSourceBytes(allotmentBytes)}</strong> upload allotment.</p>
    <progress value="${usedBytes}" max="${allotmentBytes}" aria-label="Hosted upload space used"></progress>
    ${reservedBytes > 0 ? `<p class="source-caption">${formatSourceBytes(reservedBytes)} reserved for pending uploads.</p>` : ''}
  </div>`;
}

export class SourcesUI {
  constructor({sources = connectedSources, uploads, proposeScores, onChange, records, arrivalRecords, storage} = {}) {
    this.sources = sources;
    this.uploads = uploads;
    this.proposeScores = proposeScores;
    this.onChange = onChange;
    this.records = records;
    this.assessmentApprovals = new WeakMap();
    this.localTextFiles = new Map();
    this.arrivalRecords = arrivalRecords;
    this.sourceStorage = storage;
    this.proposals = {};
    this.modelPreparations = {};
    this.openSources = new Set();
  }

  localScope() {
    const signal = requireLocalSources(this.context?.lens);
    if (this.sourcesLifetime === signal) return signal;
    this.sourcesLifetime = signal;
    try {
      this.storage = this.sourceStorage ?? globalThis.localStorage;
      const saved = JSON.parse(this.storage?.getItem(proposalKey) ?? '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.proposals = saved;
    } catch { /* Proposals can be recreated from the owner’s upload. */ }
    try {
      const saved = JSON.parse(this.storage?.getItem(preparationKey) ?? '{}');
      if (saved && typeof saved === 'object' && !Array.isArray(saved)) this.modelPreparations = saved;
    } catch { /* Atlas measurements remain available without device history. */ }
    signal.addEventListener('abort', () => {
      if (this.conversation) this.conversation.messages = [];
      this.endConversation();
      this.openSources.clear();
      this.hosted = this.storage = this.sourcesLifetime = this.verifiedArrivalRecords = null;
      this.editor = this.pendingFile = this.context = null;
      this.assessmentApprovals = new WeakMap();
      this.proposals = {};
      this.modelPreparations = {};
      this.clearReview();
      this.busy = false;
      if (this.dialog) {
        this.dialog.close();
        this.dialog.querySelector('[data-current-place]').textContent = '';
        this.content.replaceChildren();
        this.content.inert = false;
        this.content.removeAttribute('aria-busy');
        this.status('');
      }
    },{once:true});
    return signal;
  }

  createDialog() {
    styleSheet();
    const dialog = document.createElement('dialog');
    dialog.className = 'sources-ui sources-dialog';
    dialog.setAttribute('aria-labelledby', 'sources-dialog-title');
    dialog.innerHTML = `<header class="sources-header">
      <div><h2 id="sources-dialog-title">Connected sources</h2><p data-current-place></p></div>
      <button type="button" data-command="close" aria-label="Close connected sources">Close</button>
    </header><nav class="source-nav" aria-label="Connected sources views">
      <button type="button" data-sources-tab="conversation">Ask the Atlas</button>
      <button type="button" data-sources-tab="inspector">Source inspector</button>
    </nav><p class="source-feedback" role="status" aria-live="polite" data-feedback></p>
    <input type="file" data-source-attachment accept="${uploadAccept}" hidden>
    <div class="sources-content"></div>`;
    this.dialog = dialog;
    this.content = dialog.querySelector('.sources-content');
    this.feedback = dialog.querySelector('[data-feedback]');
    this.fileInput = dialog.querySelector('[data-source-attachment]');
    this.fileInput.addEventListener('change', () => {
      const [file] = this.fileInput.files;
      this.fileInput.value = '';
      if (file && this.tab==='conversation' && this.uploadAvailable) {
        void this.runChat(() => this.conversation.attach(file), 'Checking the attachment…');
      }
    });
    dialog.addEventListener('click', event => {
      const tab = event.target.closest('button[data-sources-tab]');
      if (tab && !this.busy && tab.dataset.sourcesTab !== this.tab) {
        this.tab = tab.dataset.sourcesTab;
        this.clearReview();
        this.editor = null;
        this.render();
        return;
      }
      if (event.target.closest('[data-source-attach]')) {
        if (!this.busy && this.uploadAvailable) this.fileInput.click();
        return;
      }
      const button = event.target.closest('button[data-command]');
      if (button && dialog.contains(button)) void this.handleCommand(button);
    });
    dialog.addEventListener('submit', event => {
      event.preventDefault();
      if (event.target.matches('[data-source-chat]')) {
        const message = new FormData(event.target).get('message');
        if (typeof message === 'string' && message.trim()) void this.runChat(() => this.conversation.ask(message));
      } else void this.handleForm(event.target);
    });
    dialog.addEventListener('toggle', event => {
      const sourceId = event.target.dataset?.sourceDetail;
      if (!sourceId) return;
      if (event.target.open) this.openSources.add(sourceId);
      else this.openSources.delete(sourceId);
    }, true);
    dialog.addEventListener('cancel', event => {
      if (this.busy) event.preventDefault();
    });
    dialog.addEventListener('close', () => {
      if (dialog.open) return;
      this.editor = null;
      this.pendingFile = null;
      this.clearReview();
      this.endConversation();
    });
    document.body.append(dialog);
    return dialog;
  }

  open(input) {
    const context = ownerContext(input);
    if (!context) return false;
    const {state,signal} = sourceContext(context.lens);
    if (this.busy) return true;
    const dialog = this.dialog ?? this.createDialog();
    if (dialog.open && this.context?.placeId === context.placeId && this.context?.actorId === context.actorId &&
        this.dialogScope === signal && this.dialogState === state) return true;
    this.endConversation();
    if (context.actorId !== this.context?.actorId) this.hosted = null;
    this.context = context;
    this.dialogScope = signal;
    this.dialogState = state;
    this.verifiedArrivalRecords = null;
    this.tab = 'conversation';
    if (state === 'available') {
      this.localScope();
      const archive = this.arrivalRecords?.();
      if (archive) void Promise.resolve(archive.ready).then(ready => {
        if (signal.aborted || !ready || this.context !== context || !dialog.open) return;
        this.verifiedArrivalRecords = archive;
        if (this.tab === 'inspector' && !this.busy) this.render();
      }, () => {});
      this.conversation = new SourceConversationUI(this);
      this.conversation.begin(context.room,context.lens);
    }
    this.editor = null;
    this.pendingFile = null;
    this.clearReview();
    this.status('');
    this.dialog.querySelector('[data-current-place]').textContent = context.room.title;
    this.render();
    if (!dialog.open) dialog.showModal();
    if (this.uploadAvailable) void this.run(async () => {
      await this.refreshUploads();
      return '';
    }, 'Checking hosted storage…');
    return true;
  }

  endConversation() {
    this.assessmentController?.abort();
    this.localTextFiles.clear();
    const previous = this.conversation;
    this.conversation = null;
    void previous?.end().catch(() => { /* The session cannot authorize further actions. */ });
  }

  status(message, error = false) {
    this.feedback.textContent = message;
    this.feedback.classList.toggle('source-error', error);
  }

  async run(action, progress = 'Saving…') {
    if (this.busy || sourceContext(this.context?.lens).state !== 'available') return;
    const signal = this.localScope();
    this.busy = true;
    this.content.inert = true;
    this.content.setAttribute('aria-busy', 'true');
    this.status(progress);
    try {
      const result = await action();
      if (!signal.aborted) this.status(result ?? '');
    } catch (error) {
      if (!signal.aborted) this.status(error?.message ?? 'The source action could not be completed.', true);
    } finally {
      if (!signal.aborted) {
        this.busy = false;
        this.content.inert = false;
        this.content.removeAttribute('aria-busy');
        if (this.dialog.open) this.render();
      }
    }
  }

  async runChat(action, progress = 'The Atlas is working…') {
    const conversation = this.conversation;
    await this.run(async () => {
      try { await action(); }
      catch (error) { conversation.respond(error?.message ?? 'The source action could not be completed.'); }
      return '';
    },progress);
    if (this.dialog.open) this.content.querySelector('[data-source-chat] input[name="message"]')?.focus();
  }

  emit(type, details = {}) {
    if (type !== 'source-preview-clear') requireLocalSources(this.context?.lens);
    return this.onChange?.({type, room: this.context.room, lens: this.context.lens, ...details});
  }

  get actor() {
    return {actorId: this.context.actorId};
  }

  get uploadAvailable() {
    return sourceContext(this.context?.lens).state === 'available' && !!this.uploads && this.uploads.available?.() !== false;
  }

  get hostedItems() {
    if (sourceContext(this.context?.lens).state !== 'available') return [];
    return (this.hosted?.items ?? []).filter(item => item.placeId === this.context.placeId);
  }

  hostedItem(id) {
    return this.hostedItems.find(item => item.id === id);
  }

  storageUsageLabel() {
    const context = sourceContext(this.context?.lens);
    if (context.state !== 'available') return context.message;
    const {usedBytes,allotmentBytes,reservedBytes} = this.hosted?.usage ?? {};
    if (!Number.isSafeInteger(usedBytes) || !Number.isSafeInteger(allotmentBytes) || allotmentBytes <= 0) return 'Hosted storage usage unavailable';
    return `${formatSourceBytes(usedBytes)} of ${formatSourceBytes(allotmentBytes)} used${reservedBytes > 0 ? ` · ${formatSourceBytes(reservedBytes)} reserved` : ''}`;
  }

  async refreshUploads() {
    const signal = this.localScope();
    const hosted = await this.uploads.list();
    signal.throwIfAborted();
    this.hosted = hosted;
    await this.emit('uploads-listed', {items: this.hosted.items ?? []});
  }

  updateHostedItem(response) {
    this.localScope();
    if (!response?.item) throw new Error('Hosted storage returned an incomplete upload record.');
    const {item,modelPreparation} = response;
    if (item.state === 'deleted' && item.placeId === this.context?.placeId) this.saveModelPreparation(item, null);
    else if (modelPreparation?.before && sourceDigest.test(item.sha256 ?? '') && isModelMime(item.contentType) && item.placeId === this.context?.placeId &&
        modelPreparation.sha256 === item.sha256) this.saveModelPreparation(item, modelPreparation);
    const items = (this.hosted?.items ?? []).filter(candidate => candidate.id !== item.id);
    this.hosted = {...this.hosted, items: [...items, item], usage: response.usage ?? this.hosted?.usage};
    return item;
  }

  saveModelPreparation(item, preparation) {
    this.localScope();
    const {actorId,placeId} = this.context;
    if (preparation) {
      const {fileBytes,triangleCount,textureCount} = preparation.before;
      this.modelPreparations[item.id] = {actorId,placeId,sha256:item.sha256,before:{fileBytes,triangleCount,textureCount},
        changes:preparation.changes,notes:preparation.notes};
    } else {
      const saved = this.modelPreparations[item.id];
      if (saved?.actorId !== actorId || saved.placeId !== placeId) return;
      delete this.modelPreparations[item.id];
    }
    try { this.storage?.setItem(preparationKey, JSON.stringify(this.modelPreparations)); } catch { /* Keep this tab’s preparation history. */ }
  }

  renderModelMeasurements(item) {
    if (sourceContext(this.context?.lens).state !== 'available') return '';
    this.localScope();
    const {actorId,placeId} = this.context;
    const saved = this.modelPreparations[item.id];
    const matched = saved && saved.actorId === actorId && saved.placeId === placeId && item.placeId === placeId && saved.sha256 === item.sha256;
    const {fileBytes,triangleCount,textureCount} = (matched ? saved.before : null) ?? {};
    const measured = modelMeasurementsHTML(item.modelMeasurements);
    if (item.state === 'reserved') return `<p class="source-caption">Awaiting storage confirmation.</p>${measured}`;
    if (![fileBytes,triangleCount,textureCount].every(value=>Number.isSafeInteger(value)&&value>=0)) {
      return `<p class="source-caption">Stored model, measured by the Atlas</p>${measured}`;
    }
    const changes = [saved.changes,saved.notes].flat().filter(note=>typeof note==='string');
    return `<section aria-label="Model preparation" data-model-preparation>
      <p><strong>Before</strong> · Measured on this device</p>
      <p>${formatSourceBytes(fileBytes)} · ${triangleCount.toLocaleString()} ${triangleCount===1?'triangle':'triangles'} · ${textureCount} ${textureCount===1?'texture':'textures'}</p>
      <p><strong>After</strong> · Stored copy, measured by the Atlas</p>
      ${measured}
      <details class="source-details"><summary>What changed</summary>
        ${changes.length?`<ul>${changes.map(note=>`<li>${esc(note)}</li>`).join('')}</ul>`:'<p>No changes were needed.</p>'}
      </details>
    </section>`;
  }

  saveProposal(id, proposal) {
    this.localScope();
    if (proposal) this.proposals[id] = {
      actorId: this.context.actorId,
      basis: proposal.basis,
      scores: structuredClone(proposal.scores),
      model: typeof proposal.model === 'string' ? proposal.model : null,
      provenance: typeof proposal.provenance === 'string' ? proposal.provenance.slice(0, 300) : 'Simulated proposal.',
      ...(hasLiveReview(proposal) ? {proposalReceiptId: proposal.proposalReceiptId, observation: proposal.observation,
        descriptionDisagrees: proposal.descriptionDisagrees,
        ...(proposal.basis==='audio-transcript'?{transcriptionReceiptId:proposal.transcriptionReceiptId}:{})} : {}),
    };
    else delete this.proposals[id];
    try { this.storage?.setItem(proposalKey, JSON.stringify(this.proposals)); } catch { /* This tab retains the pending declaration. */ }
  }

  approveAssessment(item,file) {
    requireLocalSources(this.context?.lens);
    if (!sourceAssessmentEdge(item,file)) return undefined;
    const approval = {};
    this.assessmentApprovals.set(approval,{context:this.context,itemId:item.id,contentType:item.contentType,file});
    return approval;
  }

  async score(item,file,description='',{approval} = {}) {
    const sourceSignal = this.localScope();
    const context = this.context;
    const permitted = this.assessmentApprovals.get(approval);
    this.assessmentApprovals.delete(approval);
    await requireSourceScope(this.records,context.lens);
    sourceSignal.throwIfAborted();
    const current = this.hostedItem(item.id);
    if (this.context!==context || current?.state!=='uploaded' || current.contentType!==item.contentType ||
        current.placeId!==context.placeId) throw new Error('This upload is no longer available for review.');
    if (sourceAssessmentEdge(item,file) && (permitted?.context!==context || permitted.itemId!==item.id ||
        permitted.contentType!==item.contentType || permitted.file!==file)) throw new Error('Confirm this metered review before it starts.');
    if (isModelMime(current.contentType)) {
      if (!current.modelMeasurements) throw new Error('Model measurements are unavailable. Refresh hosted storage before declaring this copy.');
      this.saveProposal(item.id,{basis:MODEL_DECLARATION,scores:scores(),provenance:modelDeclarationPrompt});
      return;
    }
    if (!this.proposeScores) throw new Error('The proposal is unavailable. Your upload is still unpublished.');
    const basis = uploadScoreBasis(item.contentType);
    if (!basis) throw new Error('Use a photo, text file, or short PCM WAV with speech for review.');
    const controller = new AbortController();
    this.assessmentController?.abort();
    this.assessmentController = controller;
    const {signal} = controller;
    try {
      const bytes = basis==='text'&&!file ? await this.uploads.media(item.id,'original',{signal}) : file;
      if (basis==='text'&&!file) await requireSourceScope(this.records,context.lens);
      signal.throwIfAborted();
      const proposal = await this.proposeScores({file:bytes,item:current,description,room:context.room,lens:context.lens,signal});
      signal.throwIfAborted();
      if (!pairsValid(proposal?.scores)) throw new Error('The proposal is missing one or more dials. Your upload is still unpublished.');
      if (basis!=='text'&&(!hasLiveReview(proposal)||proposal.basis!==basis)) {
        throw new Error('A live proposal and its Receipts are required. Your upload is still unpublished.');
      }
      this.saveProposal(item.id,proposal);
    } finally {
      if (this.assessmentController===controller) this.assessmentController=null;
    }
  }

  proposalFor(item) {
    if (sourceContext(this.context?.lens).state !== 'available') return null;
    this.localScope();
    const proposal = this.proposals[item.id];
    if (proposal?.actorId !== this.context.actorId || !pairsValid(proposal.scores)) return null;
    if (isModelMime(item.contentType)) return item.modelMeasurements && proposal.basis===MODEL_DECLARATION ? proposal : null;
    const basis = uploadScoreBasis(item.contentType);
    if (basis === 'image' || basis === 'audio-transcript') return proposal.basis===basis && hasLiveReview(proposal) ? proposal : null;
    return basis === 'text' && (proposal.basis ?? 'text') === 'text' ? proposal : null;
  }

  async publishUpload(itemId, scores, {assessmentReceiptId,transcriptionReceiptId} = {}) {
    const signal = this.localScope();
    const pending = this.hostedItem(itemId);
    const proposal = pending?.state === 'uploaded' && this.proposalFor(pending);
    if (!proposal) throw new Error('Request a score proposal before confirming.');
    if (assessmentReceiptId && proposal.proposalReceiptId !== assessmentReceiptId) throw new Error('The review changed. Request a fresh proposal before publishing.');
    if (transcriptionReceiptId && proposal.transcriptionReceiptId!==transcriptionReceiptId) throw new Error('The transcription changed. Request a fresh proposal before publishing.');
    if (!pairsValid(scores)) throw new Error('Choose amount and graphicness for every dimension.');
    let item;
    try {
      const result = proposal.proposalReceiptId
        ? await this.uploads.publish(itemId, scores, {proposalReceiptId:proposal.proposalReceiptId})
        : await this.uploads.publish(itemId, scores);
      signal.throwIfAborted();
      item = this.updateHostedItem(result);
    } catch (error) {
      if (proposal.proposalReceiptId && ['PHOTO_ASSESSMENT_REQUIRED','PHOTO_ASSESSMENT_MISMATCH','AUDIO_ASSESSMENT_REQUIRED','AUDIO_ASSESSMENT_MISMATCH'].includes(error?.code)) {
        this.saveProposal(itemId, null);
        throw new Error('Request a fresh proposal before publishing. Your upload is still unpublished.');
      }
      throw error;
    }
    this.saveProposal(item.id,null);
    await this.emit('upload-published',{item});
    // Publishing has committed. Project the returned record even if a usage reload fails.
    await this.emit('uploads-listed',{items:this.hosted.items});
    return item;
  }

  render() {
    const context = sourceContext(this.context?.lens);
    this.dialog.querySelector('.source-nav').hidden = context.state !== 'available';
    if (context.state !== 'available') {
      this.dialog.classList.remove('sources-conversation-view');
      this.content.innerHTML = `<p class="source-empty" role="status">${esc(context.message)}</p>`;
      return;
    }
    const scroll = this.content.scrollTop;
    const conversation = this.tab === 'conversation';
    for (const button of this.dialog.querySelectorAll('[data-sources-tab]')) {
      button.setAttribute('aria-pressed', String(button.dataset.sourcesTab === this.tab));
    }
    this.dialog.classList.toggle('sources-conversation-view',conversation);
    if (conversation) {
      this.content.innerHTML = this.conversation.render();
      const log = this.content.querySelector('[data-source-chat-log]');
      log.scrollTop = log.scrollHeight;
      return;
    }
    if (this.editor) {
      this.content.innerHTML = this.renderEditor();
    } else if (this.review) {
      this.content.innerHTML = this.renderReview();
    } else {
      const views = this.sources.list(this.context.placeId, this.actor)
        .map(source => this.sources.view(source.id, {...this.actor,includeExcluded:true})).filter(Boolean);
      this.content.innerHTML = `${this.renderArrivalSources()}${this.renderSources(views)}${this.renderUploads()}${this.renderOperator()}`;
    }
    this.content.scrollTop = scroll;
  }

  renderArrivalSources() {
    const context = ownerContext(this.context);
    const records = this.verifiedArrivalRecords;
    if (!context?.room.arrivalSeed || !records) return '';
    const {actorId, placeId} = context;
    const rootId = records.starter(actorId)?.projection?.rootPlaceId;
    if (!rootId) return '';
    const driveId = rootId + '/drive';
    if (placeId !== rootId && placeId !== driveId) return '';
    const drive = ROOMS[driveId];
    if (!isStarterArchive(drive) || drive.ownerId !== actorId || drive.parentPlaceId !== rootId) return '';
    const references = records.data.archive.filter(source => source?.holderId === actorId);
    if (!references.length) return '';
    return `<section class="source-panel" data-arrival-sources aria-labelledby="arrival-source-title">
      <h3 id="arrival-source-title">${placeId === rootId ? 'Saved for your Drive room' : 'Saved during arrival'}</h3>
      <ul class="source-items">${references.map(source => `<li data-arrival-source-ref="${esc(source.id)}">
        <strong>${esc(source.url)}</strong>
        <small>${esc(source.collection)} · ${source.state === 'not connected' ? 'Not connected' : esc(source.state)}</small>
      </li>`).join('')}</ul>
    </section>`;
  }

  renderSources(views) {
    return `<section class="source-panel" aria-labelledby="source-feeds-title">
      <h3 id="source-feeds-title">Sources for this Place</h3>
      <div class="source-actions">${command('add-gallery', 'Connect mock gallery')}${command('add-drive', 'Connect mock Drive')}</div>
      ${views.length ? views.map(view => this.renderSource(view)).join('') : '<p class="source-caption">No feeds are connected to this Place.</p>'}
      <details class="source-details"><summary>Add a video reference</summary>
        <form data-form="video">
          <label>Video link<input name="url" type="url" inputmode="url" required placeholder="https://www.youtube.com/watch?v=…"></label>
          <label>Title<input name="title" maxlength="100" required></label>
          <button type="submit">Add video reference</button>
          <p class="source-caption">YouTube and Vimeo host these videos. A video reference uses no Atlas upload space.</p>
        </form>
      </details>
    </section>`;
  }

  renderSource({source, mapping, pendingMapping, items = [], snapshot}) {
    const id = source.id;
    const recipe = recipes[source.kind];
    const snapshotDate = formatRecordDate(snapshot?.capturedAt);
    const options = Object.entries(modeLabels).map(([value, label]) =>
      `<option value="${value}"${source.syncMode === value ? ' selected' : ''}>${label}</option>`).join('');
    return `<details class="source-details" data-source-detail="${esc(id)}"${this.openSources.has(id) ? ' open' : ''}>
      <summary>${esc(source.label ?? 'Connected source')}</summary>
      <p class="source-caption">${esc(viewStatus(source))} · ${esc(rightsLabel(source.rightsDefault))}</p>
      ${snapshot ? `<p class="source-caption">${snapshotDate?`Simulated snapshot, as of ${esc(snapshotDate)}`:'Simulated snapshot · capture date unavailable'}</p>
        <details class="source-details source-record-details"><summary>Snapshot record</summary><p>Captured <code>${esc(snapshot.capturedAt)}</code></p><p>SHA-256 <code>${esc(snapshot.hash)}</code></p></details>` : ''}
      ${recipe && source.status !== 'deleted' ? `
        <form data-form="mode" data-source-id="${esc(id)}" class="source-inline">
          <label>Feeding mode<select name="mode">${options}</select></label>
          <button type="submit"${mapping ? '' : ' disabled'}>Apply mode</button>
          ${mapping && source.syncMode !== 'snapshot' ? command('sync', 'Sync source', {sourceId:id}) : ''}
        </form>
        <p>${mapping ? 'Approved mapping · ' + esc(mapping.recipe === 'gallery-plinths' ? 'One plinth per record' : 'Folders become alcoves') : 'Mapping approval needed.'}</p>
        <div class="source-actions">
          ${!mapping && !pendingMapping ? command('propose-mapping', 'Propose mapping', {sourceId:id}) : ''}
          ${pendingMapping && !mapping ? command('approve-mapping', 'Approve mapping', {sourceId:id}) : ''}
          ${mapping && source.kind === 'drive' && source.syncMode !== 'snapshot' && !source.writeEnabled ? command('grant-write', 'Grant mock write-back for one hour', {sourceId:id}) : ''}
        </div>
        ${pendingMapping && !mapping ? `<p>${recipe === 'gallery-plinths' ? 'One plinth per gallery record.' : 'Folders become alcoves, with file previews inside.'}</p>` : ''}
        ${source.writeEnabled ? '<p class="source-caption">Scoped mock write-back is active. Edits write a Receipt.</p>' : ''}
      ` : ''}
      ${items.length ? `<ul class="source-items">${items.map(item => this.renderItem(source, item, items)).join('')}</ul>` : '<p class="source-caption">No source items are available.</p>'}
      ${source.owner === this.context.actorId ? command('disconnect-source', 'Disconnect source', {sourceId:id}) : ''}
    </details>`;
  }

  renderItem(source, item, items) {
    const folder = items.find(candidate => candidate.id === item.folderId);
    const owner = source.owner === this.context.actorId;
    const reference = {sourceId:source.id,itemId:item.id};
    if (item.excluded) return `<li><strong>${esc(item.title)}</strong>
      <small>Excluded from this Place</small>
      ${owner ? command('include-item', 'Include in this Place', reference) : ''}
    </li>`;
    const permittedEdits = ['rename','move','comment'].filter(op => source.writeOperations?.includes(op));
    return `<li><strong>${esc(item.title)}</strong>
      <small>${esc(folder?.title ?? item.kind ?? '')} · ${esc(rightsLabel(item.rights))}</small>
      ${item.preview ? `<p>${esc(typeof item.preview === 'string' ? item.preview : item.preview?.text)}</p>` : ''}
      ${item.kind==='video' && item.available ? command('place-video','Place in this room',{sourceId:source.id,itemId:item.id}) : ''}
      ${item.editorURL ? command('open-editor', 'Open in Google Docs · simulation', {sourceId: source.id, itemId: item.id}) : ''}
      ${source.simulated && source.syncMode !== 'snapshot' && item.kind !== 'folder' ?
        command('availability', item.available === false ? 'Restore simulated reference' : 'Simulate unavailable reference', {sourceId:source.id,itemId:item.id}) : ''}
      ${owner ? command('exclude-item', 'Exclude from this Place', reference) : ''}
      ${source.kind === 'drive' && permittedEdits.length && item.available !== false && item.kind !== 'folder' && item.editorURL ? `
        <details class="source-details"><summary>Write back to this mock file</summary>
          <form data-form="edit" data-source-id="${esc(source.id)}" data-item-id="${esc(item.id)}">
            <label>Operation<select name="op">${permittedEdits.map(op=>`<option value="${op}">${op[0].toUpperCase()+op.slice(1)}</option>`).join('')}</select></label>
            <label>New name or comment<input name="value" maxlength="280"></label>
            <label>Folder for a move<select name="folder"><option value="">Source root</option>${items.filter(entry=>entry.kind==='folder'&&entry.available!==false).map(entry=>`<option value="${esc(entry.id)}">${esc(entry.title)}</option>`).join('')}</select></label>
            <button type="submit">Apply scoped edit</button>
          </form>
        </details>` : ''}
    </li>`;
  }

  renderEditor() {
    const {sourceId, itemId} = this.editor;
    const view = this.sources.view(sourceId, this.actor);
    const item = view?.items.find(candidate => candidate.id === itemId);
    if (!item?.editorURL) return `<div class="source-panel"><h3>Source unavailable</h3>${command('return-editor', 'Return to room')}</div>`;
    return `<section class="source-panel"><p class="source-caption">Simulated Google Docs editor</p>
      <h3>${esc(item.title)}</h3><p>${esc(typeof item.preview === 'string' ? item.preview : item.preview?.text)}</p>
      ${(item.comments ?? []).map(comment => `<p class="source-caption">${esc(comment.text ?? comment)}</p>`).join('')}
      ${command('return-editor', 'Return to room')}
    </section>`;
  }

  clearReview() {
    if (this.review?.url) URL.revokeObjectURL(this.review.url);
    this.review = null;
  }

  renderReview() {
    const {item, url, text} = this.review;
    const title = uploadTitle(item);
    const model = isModelMime(item.contentType);
    const downloadName = item.contentType==='model/gltf-binary' && !/\.glb$/i.test(item.filename)
      ? item.filename.replace(/\.gltf$/i,'')+'.glb' : item.filename;
    const media = item.contentType.startsWith('image/')
      ? `<img class="source-upload-review" src="${esc(url)}" alt="${esc(title)}">`
      : item.contentType.startsWith('audio/')
        ? `<audio controls src="${esc(url)}"></audio>`
        : model ? this.renderModelMeasurements(item) : `<pre class="source-preview-text">${esc(text)}</pre>`;
    return `<section class="source-panel"><h3>${esc(title)}</h3>${media}${filenameRecord(item)}
      <a href="${esc(url)}" download="${esc(downloadName)}">${model?'Save stored model':'Save original'}</a>
      ${command('close-review', 'Return to uploads')}</section>`;
  }

  renderUploads() {
    if (!this.uploadAvailable) return '<section class="source-panel"><h3>Hosted uploads</h3><p>Hosted uploads are unavailable in this session.</p></section>';
    const items = (this.hosted?.items ?? []).filter(item => item.placeId === this.context.placeId);
    return `<section class="source-panel" aria-labelledby="source-upload-title">
      <h3 id="source-upload-title">Hosted uploads</h3>
      <p class="source-caption">Dev storage uses this browser’s holder. Second Look account connection is unavailable in this build.</p>
      ${uploadUsage(this.hosted)}
      ${command('refresh-uploads', 'Refresh storage usage')}
      <form data-form="upload" class="source-upload-form">
        <label>Choose a photo, text, audio or 3D model file<input type="file" name="file" accept="${uploadAccept}" required></label>
        <p class="source-caption">Uploads use your Atlas storage allotment. Models are prepared on this device. Each stored copy can be up to ${uploadLimitLabel} and stays unpublished until you confirm its declaration.</p>
        <button type="submit">Upload to Atlas storage</button>
      </form>
      ${this.pendingFile ? command('retry-upload', 'Retry upload: ' + this.pendingFile.file.name) : ''}
      ${items.length ? `<ul class="source-items">${items.map(item => this.renderUpload(item)).join('')}</ul>` : ''}
    </section>`;
  }

  renderUpload(item) {
    const proposal = this.proposalFor(item);
    const basis = uploadScoreBasis(item.contentType);
    const model = isModelMime(item.contentType);
    const reviewEdge=sourceAssessmentEdge(item,this.localTextFiles.get(item.id));
    const date = formatRecordDate(item.uploadedAt);
    const readable = ['uploaded','published'].includes(item.state);
    const deletable = ['reserved','uploaded','published','deleting'].includes(item.state);
    const deleteLabel = item.state === 'reserved' ? 'Cancel pending upload' : item.state === 'deleting' ? 'Retry deletion' : 'Delete hosted copy';
    return `<li data-upload-id="${esc(item.id)}">
      <strong>${esc(uploadTitle(item))}</strong>
      <small>${esc(states[item.state] ?? 'Upload state unavailable')}${date && item.state!=='deleted' ? ' · uploaded copy, as of ' + date : ''}</small>
      ${item.state !== 'deleted' ? (model ? this.renderModelMeasurements(item) : `<p>${formatSourceBytes((item.originalBytes ?? 0) + (item.previewBytes ?? 0))} including preview</p>`) : ''}
      ${filenameRecord(item)}
      ${readable ? command('review-upload', 'Open copy for review', {itemId:item.id}) : ''}
      ${item.state==='published' && item.contentType.startsWith('image/') ? command('place-photo','Place in this room',{itemId:item.id}) : ''}
      ${item.state==='published' && model ? command('place-model','Place in this room',{itemId:item.id}) : ''}
      ${item.state==='published' && basis==='text' ? command('place-page','Place in this room',{itemId:item.id}) : ''}
      ${item.declarationReceiptId && pairsValid(item.scores) ? `<details class="source-details" data-confirmed-declaration><summary>Confirmed declaration</summary>
        ${confirmedSourceScores(item.scores)}<p>Declaration Receipt <code>${esc(item.declarationReceiptId)}</code></p>
      </details>` : ''}
      ${item.state === 'uploaded' ? (proposal ? `
        <form data-form="publish" data-item-id="${esc(item.id)}">
          <fieldset class="source-standing"><legend>Confirm declaration</legend>
            <p class="source-caption">${esc(proposal.provenance)} Review the file and check both dials for each dimension.</p>
            ${basis==='image' || basis==='audio-transcript' ? `
              <p><strong>${basis==='image'?'What the Atlas saw':'What the Atlas heard'}</strong> ${esc(proposal.observation)}</p>
              ${proposal.descriptionDisagrees ? `<p class="source-error"><strong>${basis==='image'?'Image':'Speech'} and description disagree.</strong></p>` : ''}
            ` : ''}
            ${scoreInputs(proposal.scores)}
          </fieldset>
          <button type="submit">Confirm declaration and publish</button>
        </form>` : model ? `<form data-form="score" data-item-id="${esc(item.id)}"><button type="submit">Prepare model declaration</button></form>` : basis ? `
        <form data-form="score" data-item-id="${esc(item.id)}">
          ${basis !== 'text' ? `<label>${basis==='image'?'Photo':'Audio'} description <span>(optional)</span><textarea name="description" maxlength="${PHOTO_DESCRIPTION_LIMIT}" rows="2"></textarea></label>` : ''}
          ${reviewEdge ? `<p class="source-caption" data-assessment-disclosure>${esc(reviewEdge)}</p>` : ''}
          <button type="submit">${basis==='image'?'Run metered photo review':basis==='audio-transcript'?'Run metered audio review':reviewEdge?'Retrieve and review text':'Review text locally'}</button>
        </form>` : '<p class="source-caption">Live assessment requires a short PCM WAV with speech. This upload remains unpublished.</p>') : ''}
      ${deletable ? `<details class="source-details"><summary>${deleteLabel}</summary>
        <p>Deletes the stored file and preview. The Thing’s record retains a Receipt of the deletion.</p>
        ${command('delete-upload', item.state === 'reserved' ? 'Cancel upload and release reservation' : 'Delete file and preview', {itemId:item.id})}
      </details>` : ''}
    </li>`;
  }

  renderOperator() {
    const remote = this.hosted?.metrics?.served ?? [];
    const local = this.sources.meters?.(this.actor) ?? [];
    const rows = [...remote.map(row=>({...row,hosted:true})),...local];
    const places = new Map(Object.values(ROOMS).filter(room=>room.ownerId===this.context.actorId).map(room=>[room.id,room]));
    return `<section class="source-panel source-operator">
      <details class="source-details"><summary>Source usage and served bytes</summary>
        ${uploadUsage(this.hosted)}
        <p class="source-caption">Measured by Place and source. Embedded video plays from its host.</p>
        ${rows.length ? `<ul class="source-items">${rows.map(row=>{
          const source=row.hosted?'Atlas Storage':this.sources.list(row.placeId,this.actor).find(entry=>entry.id===row.sourceId)?.label??'Connected source';
          return `<li><strong>${formatSourceBytes(row.servedBytes)}</strong><small>${esc(placeAddressLabel(places.get(row.placeId)))} · ${esc(source)}${row.simulated?' · simulated source':''}</small>
            <details class="source-details"><summary>Record identifiers</summary><p>Place <code>${esc(row.placeId)}</code></p><p>Source <code>${esc(row.sourceId)}</code></p></details></li>`;
        }).join('')}</ul>`
        : '<p class="source-caption">No served bytes have been reported.</p>'}
      </details>
    </section>`;
  }

  async uploadPending() {
    const signal = this.localScope();
    const pending = this.pendingFile;
    if (!pending || !this.uploads) throw new Error('Choose a file to upload.');
    if (isModelMime(directUploadType(pending.file))) this.status('Preparing the model for phone viewing…');
    let upload;
    try {
      upload = await this.uploads.upload({file: pending.file, id: pending.id, placeId: this.context.placeId});
    } catch (error) {
      if (error?.code === 'MODEL_PREPARATION_FAILED') this.pendingFile = null;
      throw error;
    }
    signal.throwIfAborted();
    const item = this.updateHostedItem(upload);
    this.pendingFile = null;
    if (item.state !== 'uploaded') return 'Upload received.';
    const basis = uploadScoreBasis(item.contentType);
    if (!basis && !isModelMime(item.contentType)) return 'Audio uploaded. This copy stays unpublished. Live assessment requires a short PCM WAV with speech.';
    if(basis==='text')this.localTextFiles.set(item.id,pending.file);
    return 'Upload received. Review this copy when you’re ready. It is still unpublished.';
  }

  handleCommand(button) {
    const {command: action, sourceId, itemId} = button.dataset;
    if (this.busy) return;
    if (action === 'close') {
      this.dialog.close();
      return;
    }
    if (sourceContext(this.context?.lens).state !== 'available') return;
    if (action === 'close-review') {
      this.clearReview();
      this.render();
      this.content.querySelector('button')?.focus();
      return;
    }
    if (action === 'return-editor') {
      const editedSourceId = this.editor?.sourceId;
      this.dialog.close();
      void this.emit('sources-changed', {sourceId:editedSourceId});
      return;
    }
    if (action === 'open-editor') {
      this.editor = {sourceId, itemId};
      this.render();
      (this.content.querySelector('button') ?? button).focus();
      return;
    }
    return this.run(async () => {
      if (action === 'add-gallery' || action === 'add-drive') {
        const kind = action === 'add-gallery' ? 'collection-db' : 'drive';
        const source = await this.sources.create({
          placeId: this.context.placeId, owner: this.context.actorId, kind,
          label: kind === 'drive' ? 'Mock Drive' : 'Mock gallery',
        }, this.actor);
        this.openSources.add(source.id);
        await this.emit('sources-changed', {sourceId: source.id});
        return 'Simulated source attached. Propose and approve its mapping.';
      }
      if (action === 'propose-mapping') {
        const source = this.sources.view(sourceId,this.actor).source;
        await this.sources.proposeMapping(sourceId, recipes[source.kind], this.actor);
        return 'Review the mapping and approve it to place the source items.';
      }
      if (action === 'approve-mapping') {
        const proposal = this.sources.view(sourceId,this.actor)?.pendingMapping;
        await this.sources.approveMapping(sourceId, proposal?.id, this.actor);
        await this.emit('sources-changed', {sourceId});
        return 'Mapping approved and receipted.';
      }
      if (action === 'sync') {
        await this.sources.sync(sourceId, this.actor);
        await this.emit('sources-changed', {sourceId});
        return 'Source sync checked.';
      }
      if (['exclude-item','include-item','disconnect-source'].includes(action)) {
        const source = this.sources.list(this.context.placeId,this.actor).find(item=>item.id===sourceId);
        if (source?.owner !== this.context.actorId) throw new Error('Choose a source you own in this Place.');
        if (action === 'disconnect-source') {
          await this.sources.remove(sourceId,this.actor);
          this.openSources.delete(sourceId);
        } else {
          await this.sources.setItemExcluded(sourceId,itemId,action==='exclude-item',this.actor);
        }
        await this.emit('sources-changed',{sourceId});
        if (action === 'disconnect-source') return 'Source disconnected. A Receipt records the change.';
        return action === 'exclude-item' ? 'Item excluded from this Place.' : 'Item included in this Place.';
      }
      if (action === 'availability') {
        const item = this.sources.view(sourceId,this.actor)?.items.find(candidate=>candidate.id===itemId);
        if (!item) throw new Error('The simulated item is unavailable.');
        await this.sources.setMockAvailability(sourceId,itemId,item.available === false,this.actor);
        await this.emit('sources-changed', {sourceId});
        return item.available === false ? 'Simulated reference restored.' : 'Simulated reference is now unavailable.';
      }
      if (action === 'grant-write') {
        await this.sources.grantWrite(sourceId, {
          holderId: this.context.actorId, operations: ['rename','move','comment'],
          expiresAt: new Date(Date.now() + 60 * 60 * 1000).toISOString(),
        }, this.actor);
        return 'A scoped one-hour grant permits mock rename, move and comment.';
      }
      if (action === 'refresh-uploads') {
        await this.refreshUploads();
        return 'Hosted usage refreshed.';
      }
      if (action === 'retry-upload') return this.uploadPending();
      if (['place-photo','place-model','place-page','place-video'].includes(action)) {
        const matches = {'place-photo':type=>type.startsWith('image/'),'place-model':isModelMime,'place-page':type=>type==='text/plain'};
        const upload=action!=='place-video'&&this.hostedItems.find(item=>item.id===itemId&&item.state==='published'&&matches[action](item.contentType));
        if(action!=='place-video'&&!upload)throw new Error('This published copy is unavailable.');
        const reference={kind:upload?'upload':'video',sourceId:upload?upload.sourceId:sourceId,itemId};
        if (action==='place-model') this.status('Measuring the model and looking for room…');
        const result=await this.emit('source-placed-manual',{reference});
        if (action==='place-model') {
          if (!result?.draft?.pieces?.some(piece=>piece.kind==='hosted-model'&&piece.ref?.thingId===reference.sourceId)) {
            throw new Error('The model was not placed. Open this Place in Build to try again.');
          }
          return 'Placed the model on the nearest open ground in your draft. Review and publish from Build when you are ready.';
        }
        return 'Placed in your draft. Review and publish from Build when you are ready.';
      }
      if (action === 'review-upload') {
        const item = this.hosted?.items?.find(candidate => candidate.id === itemId && candidate.placeId === this.context.placeId);
        if (!item || !['uploaded','published'].includes(item.state)) throw new Error('This upload is unavailable.');
        const bytes = await this.uploads.media(item.id, 'original');
        const text = item.contentType === 'text/plain' ? await bytes.slice(0, 128 * 1024).text() : null;
        this.review = {item, url: URL.createObjectURL(bytes), text};
        return '';
      }
      if (action === 'delete-upload') {
        const current = this.hosted?.items?.find(item=>item.id===itemId && item.placeId===this.context.placeId);
        if (!current || !['reserved','uploaded','published','deleting'].includes(current.state)) throw new Error('This upload is unavailable.');
        let item;
        try {
          item = this.updateHostedItem(await this.uploads.remove(itemId));
        } catch(error) {
          await this.refreshUploads().catch(()=>{ /* Keep the failure message from Storage. */ });
          throw error;
        }
        if (this.pendingFile?.id === item.id) this.pendingFile = null;
        this.saveProposal(item.id, null);
        await this.emit('upload-deleted', {item});
        await this.refreshUploads();
        return 'Hosted copy deleted.';
      }
      return '';
    });
  }

  handleForm(form) {
    const {form: action, sourceId, itemId} = form.dataset;
    const values = new FormData(form);
    return this.run(async () => {
      if (action === 'mode') {
        const mode = values.get('mode');
        await this.sources.setMode(sourceId, mode, this.actor);
        await this.emit('sources-changed', {sourceId});
        return mode === 'snapshot' ? 'Simulated snapshot frozen and receipted.' : 'Feeding mode set.';
      }
      if (action === 'edit') {
        const op = values.get('op');
        const value = op === 'move' ? (values.get('folder') || null) : values.get('value').trim();
        await this.sources.patch(sourceId, itemId, {op, value}, this.actor);
        await this.emit('sources-changed', {sourceId});
        return 'Mock file updated and receipted.';
      }
      if (action === 'video') {
        const reference = videoReference(values.get('url'));
        if (!reference) throw new Error('Choose a YouTube or Vimeo video link.');
        const source = await this.sources.addVideoReference({
          placeId:this.context.placeId, owner:this.context.actorId,
          title:values.get('title').trim(), url:reference.url, visibility:'private',
        }, this.actor);
        this.openSources.add(source.id);
        await this.emit('sources-changed', {sourceId:source.id});
        return 'Video reference added. Atlas stores no video bytes.';
      }
      if (action === 'upload') {
        this.pendingFile = {file: values.get('file'), id: crypto.randomUUID()};
        return this.uploadPending();
      }
      if (action === 'score') {
        const item = this.hosted?.items?.find(candidate => candidate.id === itemId && candidate.state === 'uploaded');
        if (!item || item.placeId !== this.context.placeId) throw new Error('This upload is unavailable.');
        const basis = uploadScoreBasis(item.contentType);
        if (!basis && !isModelMime(item.contentType)) throw new Error('Live assessment requires a short PCM WAV with speech. This upload remains unpublished.');
        const file=this.localTextFiles.get(item.id);
        const approval=this.approveAssessment(item,file);
        await this.score(item,file,values.get('description')?.trim() ?? '',{approval});
        this.localTextFiles.delete(item.id);
        await this.refreshUploads();
        return 'Review both dials for each dimension, then confirm your declaration.';
      }
      if (action === 'publish') {
        const scores = Object.fromEntries(DIMENSIONS.map(([key]) =>
          [key,Object.fromEntries(AXES.map(axis=>[axis,Number(values.get(key+'.'+axis))]))]));
        await this.publishUpload(itemId,scores);
        return 'Declaration confirmed. The uploaded copy is published to this Place.';
      }
      return '';
    });
  }
}
