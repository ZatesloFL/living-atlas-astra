const accountMessage = 'Connected sources are unavailable in your signed-in world. Sources on this device are available in signed-out TEST MODE.';
const closedMessage = 'Connected sources are unavailable after this session closes.';

let lifetime = new AbortController();
let current = Object.freeze({mode:'local', state:'available', signal:lifetime.signal});

function change(mode, accountId) {
  if (current.mode === mode && current.accountId === accountId) return current;
  const previous = lifetime;
  lifetime = new AbortController();
  current = Object.freeze({mode, ...(mode === 'account' ? {accountId} : {}), signal:lifetime.signal,
    state:mode === 'local' ? 'available' : 'unavailable',
    message:mode === 'account' ? accountMessage : mode === 'closed' ? closedMessage : undefined});
  previous.abort();
  return current;
}

/** Install from the verified session before starting an account world. */
export function setSourceContext({mode, accountId} = {}) {
  if (mode === 'local') return change('local');
  if (mode === 'account' && typeof accountId === 'string' && accountId.trim()) return change('account', accountId);
  throw new TypeError('Choose local sources or provide the verified account ID.');
}

/** Closing or revoking the account never reopens the local source world. */
export function clearSourceContext() {
  return change('closed');
}

export function sourceContext(lens) {
  if (current.mode === 'local' && (lens?.signedIn || lens?.accountId)) {
    return {mode:'account', accountId:lens.accountId, state:'unavailable', message:accountMessage, signal:current.signal};
  }
  return current;
}

export function requireLocalSources(lens) {
  const context = sourceContext(lens);
  if (context.state !== 'available') throw new Error(context.message);
  return context.signal;
}
