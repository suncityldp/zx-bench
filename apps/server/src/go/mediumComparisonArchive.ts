import path from 'node:path';
import {pathToFileURL} from 'node:url';
/** Dedicated worker, immutable evidence checks, explicit public projection. */
export class GoMediumComparisonArchive{
 constructor(private root:string){}
 async list(){const module=await import(pathToFileURL(path.join(this.root,'scripts/go-medium-public-view-v2.mjs')).href);return module.readMediumView(this.root);}
}
