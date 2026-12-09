# Firebase browser sign-in

Firebase 13.4.0, built by scripts/vendor-firebase.mjs with esbuild 0.28.2.

Official Firebase JS SDK, Apache-2.0 (license notices retained in auth.js). Only app initialization and Google popup authentication are bundled; loaded on demand, with in-memory persistence. OAuth's own Google/Firebase hosted pages remain external; no runtime SDK CDN.

One explicit client restriction: every accounts:signInWithIdp exchange sends autoCreate:false. This prevents Atlas-first creation in Second Look; no project setting is changed. The build fails if the reviewed upstream patch point changes. Server-side Firebase verification and the one-UID Atlas allowlist remain mandatory.

SHA-256: 7b590f146b763f2b7f977a727d819f482c5b51279b2f09e8da30aca74915dd1e
Bytes: 138841
