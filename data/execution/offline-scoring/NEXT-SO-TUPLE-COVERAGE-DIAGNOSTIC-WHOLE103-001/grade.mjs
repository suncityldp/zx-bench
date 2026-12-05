import {score as scoreCore} from './score-core.mjs';
import {errorsFromReceipt} from './receipt-errors.mjs';

export function score(content) {
  let text=content.trim();
  const fence=/^```(?:json)?\s*\n([\s\S]*)\n```$/i.exec(text);if(fence)text=fence[1];
  let document;
  try{document=JSON.parse(text);}catch{return scoreCore(text);}
  let errors=errorsFromReceipt(document);
  if(Array.isArray(errors))errors=errors.filter(pair=>!(Array.isArray(pair)&&pair.length===2&&pair.every(x=>typeof x==='string')&&pair[1].trim().toLowerCase()==='additionalproperties'));
  return scoreCore(JSON.stringify({...document,errors}));
}
