import {prepareModelFile} from './model-prep.js';

self.onmessage=async ({data})=>{
  try {
    const preparation=await prepareModelFile(data.file,data.contentType);
    self.postMessage({preparation});
  } catch (error) {
    self.postMessage({error:error.message});
  }
};
