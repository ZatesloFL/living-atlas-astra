import {SECOND_LOOK_FIREBASE} from './second-look-config.js';

const authMessages={
 'auth/popup-closed-by-user':'Sign-in was cancelled. Nothing was linked.',
 'auth/cancelled-popup-request':'Another sign-in window is already open.',
 'auth/popup-blocked':'Your browser blocked the sign-in window. Allow popups for the Atlas, then try again.',
 'auth/unauthorized-domain':'This Atlas address is not authorized for Second Look sign-in. Use the published Atlas link.',
 'auth/network-request-failed':'Second Look sign-in could not connect. Check your connection and try again.',
 'auth/user-not-found':'Use an existing Second Look account. The Atlas cannot create one here.',
 'auth/account-exists-with-different-credential':'This Second Look account uses a different sign-in method. Google sign-in cannot open it here.',
 'auth/operation-not-allowed':'This sign-in method is not available for this Second Look account.',
 'auth/user-disabled':'This Second Look account cannot sign in.'
};
let prepared,attempt=0;
export function prepareSecondLookSignIn(){
 // A failed module download is cached by browsers. A later explicit retry
 // needs a fresh module URL, while still loading the pinned local artifact.
 return prepared??=import('../vendor/firebase/auth.js'+(attempt++?'?retry='+attempt:'')).then(sdk=>{
  const app=sdk.initializeApp(SECOND_LOOK_FIREBASE,'atlas-second-look-signin');
  const auth=sdk.initializeAuth(app,{persistence:sdk.inMemoryPersistence,popupRedirectResolver:sdk.browserPopupRedirectResolver});
  const provider=new sdk.GoogleAuthProvider();provider.setCustomParameters({prompt:'select_account'});
  return {sdk,auth,provider};
 }).catch(()=>{prepared=null;throw new Error('The sign-in screen could not load. Check your connection and try again.');});
}
// Prepare while the panel opens; the actual popup is called on the user's tap.
// Neither the Firebase user nor its ID/refresh token is written to storage.
export async function signInSecondLook(session,ready){
 const {sdk,auth,provider}=ready;
 try{
  const result=await sdk.signInWithPopup(auth,provider);
  const token=await result.user.getIdToken();
  return await session.signIn(token);
 }catch(error){
  if(error?.code?.startsWith('auth/'))throw new Error(authMessages[error.code]??'Second Look could not finish sign-in. Please try again.');
  throw error;
 }finally{await sdk.signOut(auth);}
}
