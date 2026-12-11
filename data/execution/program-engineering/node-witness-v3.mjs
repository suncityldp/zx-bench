import {writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
const [target,receipt,...args]=process.argv.slice(2);
const write=writeFileSync,stringify=JSON.stringify;
process.argv=[process.execPath,target,...args];
await import(pathToFileURL(target).href);
process.once('beforeExit',code=>{
 if(code===0)write(receipt,stringify({completed:true}));
});
