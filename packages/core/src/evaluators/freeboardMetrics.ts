export function movePoints(status:string,losses:number[]|undefined,interval:boolean):number|undefined {
  if(interval && losses?.length===2){
    const score=(n:number)=>n<=1?100:n>=3?0:50;
    return (score(losses[0])+score(losses[1]))/2;
  }
  if(status==='full')return 100;
  if(status==='partial')return 50;
  if(status==='material'||status==='illegal')return 0;
  return undefined;
}
export function averageLossRange(pairs:number[][]):[number,number] {
  return [pairs.reduce((s,p)=>s+Math.min(...p),0)/pairs.length,pairs.reduce((s,p)=>s+Math.max(...p),0)/pairs.length];
}
