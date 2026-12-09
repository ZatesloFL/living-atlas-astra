import {build} from 'esbuild';
import {readFile,mkdir,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';

// The official popup implementation owns OAuth state, origin and event checks.
// Phase 1 accepts existing Second Look accounts ONLY. Firebase's normal popup
// exchange can create an account, so this pinned build forces autoCreate:false
// on its IdP exchange. Fail the build if the upstream patch point changes.
const root=new URL('../',import.meta.url),out=new URL('vendor/firebase/',root);
const version=JSON.parse(await readFile(new URL('node_modules/firebase/package.json',root))).version;
if(version!=='13.4.0')throw new Error('Review the existing-account restriction before upgrading Firebase.');
let patches=0;
await mkdir(out,{recursive:true});
const result=await build({stdin:{contents:`export {initializeApp} from 'firebase/app';
export {initializeAuth,inMemoryPersistence,browserPopupRedirectResolver,GoogleAuthProvider,signInWithPopup,signOut} from 'firebase/auth';`,resolveDir:root.pathname},
 bundle:true,format:'esm',platform:'browser',target:'es2022',minify:true,legalComments:'eof',write:false,
 plugins:[{name:'existing-second-look-accounts-only',setup(build){build.onLoad({filter:/@firebase\/auth\/dist\/esm\/index-.*\.js$/},async({path})=>{
  const original=await readFile(path,'utf8'),needle='async function signInWithIdp(auth, request) {';
  if(!original.includes(needle))return;
  if(original.split(needle).length!==2)throw new Error('Ambiguous Firebase IdP exchange.');
  patches++;
  return {contents:original.replace(needle,needle+'\n    request = { ...request, autoCreate: false };'),loader:'js'};
 });}}]});
if(patches!==1)throw new Error('Firebase existing-account restriction was not applied exactly once.');
const bytes=result.outputFiles[0].contents;
await writeFile(new URL('auth.js',out),bytes);
await writeFile(new URL('NOTICE.md',out),`# Firebase browser sign-in\n\nFirebase ${version}, built by scripts/vendor-firebase.mjs with esbuild 0.28.2.\n\nOfficial Firebase JS SDK, Apache-2.0 (license notices retained in auth.js). Only app initialization and Google popup authentication are bundled; loaded on demand, with in-memory persistence. OAuth's own Google/Firebase hosted pages remain external; no runtime SDK CDN.\n\nOne explicit client restriction: every accounts:signInWithIdp exchange sends autoCreate:false. This prevents Atlas-first creation in Second Look; no project setting is changed. The build fails if the reviewed upstream patch point changes. Server-side Firebase verification and the one-UID Atlas allowlist remain mandatory.\n\nSHA-256: ${createHash('sha256').update(bytes).digest('hex')}\nBytes: ${bytes.length}\n`);
console.log(`Vendored Firebase ${version}: ${bytes.length} bytes, one existing-account restriction.`);
