import {describe,expect,it} from 'vitest';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {OfficeLoopGuard,budgetObservation} from '../../../scripts/office-loop-guard.mjs';

const empty={index:{},changed:{},removed:false};
const hour=3600000;

describe('Office exploration',()=>{
  it('warns before stopping an alternating loop',()=>{
    const guard=new OfficeLoopGuard();
    const steps=Array.from({length:13},(_,i)=>guard.observe(String(i%2),'same',0,empty,hour));
    expect(steps[6].reason).toBe('repeat');
    expect(steps.slice(0,-1).some(x=>x.finalizing)).toBe(false);
    expect(steps[12].reason).toBe('stalled');
  });

  it('keeps useful work open, even after a checkpoint',()=>{
    const guard=new OfficeLoopGuard();
    for(let i=1;i<=48;i++){
      const step=guard.observe('read',String(i),0,empty,hour);
      expect(step.reason).toBe(i%24===0?'checkpoint':'continue');
    }
    expect(guard.finalizing).toBe(false);
  });

  it('clears repetitions on new content, deletion or missing evidence',()=>{
    for(const change of [null,{...empty,removed:true},{...empty,changed:{a:'new'}}]){
      const guard=new OfficeLoopGuard();
      for(let i=0;i<6;i++)guard.observe('read','same',0,empty,hour);
      guard.observe('read','same',0,change,hour);
      expect(guard.observe('read','same',0,empty,hour).hits).toBe(1);
    }
  });

  it('reserves only the end of the hour for submission',()=>{
    const guard=new OfficeLoopGuard();
    expect(guard.toolTime(hour)).toBe(52*60000);
    expect(guard.observe('a','',0,empty,900000).reason).toBe('time-warning');
    expect(guard.observe('b','',0,empty,480001).finalizing).toBe(false);
    expect(guard.observe('c','',0,null,480000).reason).toBe('time-reserve');
    expect(guard.finalizing).toBe(true);
  });

  it('compares Office parts regardless of ZIP metadata and generated filenames',()=>{
    const dir=mkdtempSync(join(tmpdir(),'office-loop-'));
    const python=process.platform==='win32'?'python':'python3';
    const guard=new OfficeLoopGuard();
    try{
      for(let i=0;i<=8;i++){
        execFileSync(python,['-I','-B','-c',`
import sys,zipfile
i=int(sys.argv[2])
with zipfile.ZipFile(sys.argv[1],'w') as z:
 for name in (['a','b'] if i%2 else ['b','a']):
  z.writestr(zipfile.ZipInfo(name,(2020+i,1,1,0,0,0)), 'revised' if i==1 else 'same')
`,join(dir,'draft'+i+'.pptx'),String(i)]);
        const step=guard.observe('save'+i,'done',0,guard.scan(python,dir,hour),hour);
        expect(step.scanned).toBe(true);
        expect(step.duplicate).toBe(i>=2);
        expect(step.finalizing).toBe(i===8);
        expect(guard.scan(python,dir,hour)?.changed).toEqual({});
      }
    }finally{rmSync(dir,{recursive:true,force:true});}
  },20000);
});

describe('Office context reserve',()=>{
  it('leaves small tool replies alone and does not invent a window',()=>{
    expect(budgetObservation(262144,100000,'正常').context.finalize).toBe(false);
    expect(budgetObservation(null,300000,'x'.repeat(35000)).output).toHaveLength(32000);
    expect(budgetObservation(null,300000,'ok').context.finalize).toBe(false);
  });
  it('counts escaped UTF-8 tool bytes and requests delivery before context exhaustion',()=>{
    const {context,truncated,output}=budgetObservation(262144,230000,'预算\n'.repeat(10000));
    expect(truncated&&context.finalize).toBe(true);
    expect(Buffer.byteLength(JSON.stringify(output))+230000+512+context.reserve!).toBeLessThanOrEqual(262144);
    expect(budgetObservation(262144,260000,'too late').output).toBe('');
  });
});
