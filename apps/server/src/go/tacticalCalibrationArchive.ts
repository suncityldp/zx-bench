import path from 'node:path';
import {pathToFileURL} from 'node:url';
export class GoTacticalCalibrationArchive{
 constructor(private root:string){}
 async list(){const m=await import(pathToFileURL(path.join(this.root,'scripts/go-tactical-public-view-v9.mjs')).href);return m.readTacticalView(this.root);}
}
