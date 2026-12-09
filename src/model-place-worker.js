import {measureModelPlace} from './model-place-geometry.js';

self.onmessage = ({data}) => {
  try { self.postMessage({measurement:measureModelPlace(data)}); }
  catch (error) { self.postMessage({error:error.message}); }
};
