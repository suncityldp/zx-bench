import {parentPort,workerData} from 'node:worker_threads';
import {loadGoCatalog} from './catalog.js';
try{const data=await loadGoCatalog(workerData.root);parentPort?.postMessage({ok:true,data});}
catch(error){const raw=(error as {code?:string}).code,code=/^GO_[A-Z0-9_]+$/.test(raw??'')?raw:'GO_CATALOG_VERIFICATION_FAILED';parentPort?.postMessage({ok:false,code});}
finally{parentPort?.close();}
