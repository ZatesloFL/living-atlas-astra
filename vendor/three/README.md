# Three.js r181

Vendored from the official `three@0.181.2` npm package. Runtime code loads these files locally; no CDN is required. Both ES module files are needed because `three.module.min.js` imports `three.core.min.js`.

- Package: https://www.npmjs.com/package/three/v/0.181.2
- Source: https://github.com/mrdoob/three.js/tree/r181
- License: MIT, included in `LICENSE`
- Package SHA-512 (verified before extraction): `sha512-k/CjiZ80bYss6Qs7/ex1TBlPD11whT9oKfT8oTGiHa34W4JRd1NiH/Tr1DbHWQ2/vMUypxksLnF2CfmlmM5XFQ==`

The vendored distribution files are unmodified. The GLTFLoader and its
BufferGeometryUtils dependency come from the same package's `examples/jsm`
directory. Their bare `three` imports point to the local build, so they work
in native ES modules without a bundler or runtime CDN.
