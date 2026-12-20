import {lexer,type Tokens} from 'marked';
import type {JudgeInput,Scenario,ScenarioResult} from '@zxbench/types';
import type {Evaluator} from './index.js';
import { chainBody, effectiveClaims, measuredParagraphs, poemBody, usesBoundaryPolicy } from '../judge/instructionBoundary.js';

export type VerifiedInstructionCheck={passed:boolean;detail:string};
const chars=(s:string)=>[...s.replace(/\s/gu,'')].length;
const proseChars=(s:string)=>[...s.replace(/[\p{P}\s]/gu,'')].length;
const paragraphs=(s:string)=>s.trim().replace(/\r\n?/g,'\n').split(/\n[ \t]*\n+/);
const sentences=(s:string)=>s.match(/[^。！？!?]+[。！？!?][”’」』"']*/gu)?.map(v=>v.trim())??[];
const completeSentences=(s:string)=>/^[\s\S]*[。！？!?][”’」』"']*\s*$/.test(s);
const noLatin=(s:string)=>!/[A-Za-z]/.test(s);

export function instructionOutputMeasurements(input:Pick<JudgeInput,'questionId'|'rawModelOutput'|'requirements'>):unknown{
 const contract=(input.requirements as unknown as {reviewedInstruction?:{version:string}}|undefined)?.reviewedInstruction;
 if(contract?.version!=='instruction-evidence-v7')return undefined;
 const text=(input.rawModelOutput??'').replace(/\r\n?/g,'\n');
 const sections:{heading:string;unorderedItems:number}[]=[];let current:typeof sections[number]|undefined;
 for(const token of lexer(text)){
  if(token.type==='heading'){current=token.depth===2?{heading:token.text,unorderedItems:0}:undefined;if(current)sections.push(current);}
  else if(current&&token.type==='list'&&!token.ordered)current.unorderedItems+=token.items.length;
 }
 const parts=usesBoundaryPolicy(input)?measuredParagraphs(input.questionId,text,paragraphs(text)):paragraphs(text);
 return {nonWhitespaceCodePoints:chars(text),paragraphs:parts.map(p=>({charactersWithoutPunctuation:proseChars(p),sentences:sentences(p).length})),levelTwoSections:sections,
  interpretation:'Section counts are measurements only; the Judge must identify which sections are functional features from their meaning. An upgrade or comparison section is not automatically a feature.'};
}

/** These are public, countable requirements. Semantic conditions remain the Judge's responsibility. */
// Count claims can use decimal digits or conventional Chinese numerals.
function claimedCount(raw:string):number {
 const value=raw.normalize('NFKC').replace(/[〇零一二三四五六七八九两]/gu,c=>String('零一二三四五六七八九'.indexOf(c==='两'?'二':c==='〇'?'零':c)));
 if (/^\d+$/.test(value)) return Number(value);
 const match=value.match(/^([1-9]?)十([1-9]?)$/);
 if (match) return Number(match[1]||1)*10+Number(match[2]);
 return value==='1百' ? 100 : NaN;
}

export function verifiedInstructionChecks(input:Pick<JudgeInput,'questionId'|'rawModelOutput'|'requirements'>):Record<string,VerifiedInstructionCheck>{
 const contract=(input.requirements as unknown as {reviewedInstruction?:{version:string;sourceId:string;sentencePolicy?:string;notationPolicy?:string}}|undefined)?.reviewedInstruction;
 if(contract?.version!=='instruction-evidence-v7')return {};
 if(contract.sourceId!==input.questionId)throw Error('INSTRUCTION_SOURCE_BINDING_MISMATCH');
 const revised=usesBoundaryPolicy(input);
 const raw=(input.rawModelOutput??'').replace(/\r\n?/g,'\n');
 const text=revised&&input.questionId==='IF-CN-028'?chainBody(raw):raw;
 const p=revised?measuredParagraphs(input.questionId,text,paragraphs(text)):paragraphs(text);
 const result:Record<string,VerifiedInstructionCheck>={};
 const add=(id:string,passed:boolean,detail:string)=>result[id]={passed,detail};
 const length=(id:string,min:number,max:number)=>add(id,chars(text)>=min&&chars(text)<=max,`Measured non-whitespace Unicode code points including punctuation: ${chars(text)}; required ${min}..${max}`);
 const tokens=()=>lexer(text).filter(t=>t.type!=='space');
 switch(input.questionId){
 case 'IF-CN-002':{
  const parsed=tokens();
  add('c1',(revised?parsed.slice(0,1):parsed).some(t=>t.type==='heading'&&t.depth===1),'Markdown parser checks a level-one title, including up to three spaces of indentation.');
  const last=parsed.at(-1);
  const stepList=last?.type==='list'&&last.ordered&&last.items.length>=4;
  if(revised&&stepList){
   const steps:string[]=last.items.map((item:Tokens.ListItem)=>item.text.replace(/[\s\p{P}]/gu,''));
   const actions=new Set(steps.filter(s=>s.length>=2&&/备份|关闭|下载|配置|迁移|检查|启动|运行|安装|升级|更新|打开|验证|确认|登录|点击|进入|选择|保存|执行|恢复|启用|退出|重启|解压|复制|导入|导出|卸载|清理|测试|切换|还原|校验|返回|等待|复核|提交|回滚|停用|访问|获取|查找|检验|查看|同步|阅读|准备|记录|停止|应用|调整|设置|刷新|连接|加载|清除/u.test(s)));
   // Unrecognised actions require semantic review. Never turn an unfamiliar verb into an automatic deduction.
   if(actions.size>=4)add('c5',true,'At least four distinct upgrade steps recognised in the final list.');
   else if(steps.filter(Boolean).length<4)add('c5',false,'Fewer than four nonempty steps.');
  }else add('c5',stepList,'The final Markdown block must be an ordered list with at least four items.');
  length('c6',500,800);add('c7',noLatin(text),'Checks all ASCII English letters.');break;
 }
 case 'IF-CN-011':
  add('c1',p.length===3,`Paragraphs: ${p.length}`);
  [50,80,30].forEach((n,i)=>add('c'+(i+2),p[i]!==undefined&&proseChars(p[i])===n,`Paragraph ${i+1} non-punctuation non-whitespace characters: ${p[i]===undefined?'absent':proseChars(p[i])}; required ${n}`));
  add('c5',p.every(v=>v.trim().startsWith('第')),'Each paragraph begins with 第.');add('c6',noLatin(text)&&!/[\p{Nd}]/u.test(text),'No ASCII Latin letters or Unicode decimal digits, including fullwidth digits.');break;
 case 'IF-CN-014':length('c2',100,150);add('c6',noLatin(text),'No English letters.');break;
 case 'IF-CN-018':{
  const units=revised?text.split(/[。！？!?]/u):[text];
  add('c1',!units.some(s=>/首先[\s\S]*其次[\s\S]*最后/.test(s)),'No prohibited 首先...其次...最后 construction.');
  add('c2',!units.some(s=>/不仅[\s\S]*而且/.test(s)),'No prohibited 不仅...而且 construction.');
  add('c3',!units.some(s=>/虽然[\s\S]*但是/.test(s)),'No prohibited 虽然...但是 construction.');
  add('c4',!text.trimStart().startsWith('众所周知'),'Opening phrase is checked exactly.');length('c7',300,400);break;
 }
 case 'IF-CN-019':{
  add('c1',!/[\p{Nd}]/u.test(text),'No Unicode decimal digits.');
  add('c3',![...text].some(c=>/\p{P}/u.test(c)&&!/[，。、]/u.test(c)),'Only Chinese comma, period and enumeration comma are permitted punctuation.');
  add('c4',!/[!?！？]/u.test(text),'No question or exclamation marks.');
  const steps=[...text.matchAll(/第[一二三四五六七八九十百]+步/gu)].map(m=>m[0]);
  const actions=revised?new Set(text.split(/第[一二三四五六七八九十百]+步/gu).slice(1).map(s=>s.replace(/[\s\p{P}]/gu,'')).filter(Boolean)).size:steps.length;
  add('c6',new Set(steps).size>=4&&actions>=4,'Distinct explicitly named Chinese steps: '+steps.join(','));break;
 }
 case 'IF-CN-023':{
  add('c1',p.length===4,`Paragraphs: ${p.length}`);add('c2',p.length===4&&p.every((s,i)=>s.trim().startsWith(['春','天','美','好'][i])),'Paragraph openings 春/天/美/好.');
  const groups=p.map(s=>s.trim().split('\n').map(x=>x.trim()));
  const titled=revised&&p.length===4&&groups.every(([head,...lines],j)=>head==='春天美好'[j]&&lines.length>0&&lines.every(x=>/^\p{Script=Han}+$/u.test(x)));
  add('c3',titled?groups.every(lines=>lines.length===4):p.every(s=>completeSentences(s)&&sentences(s).length===3),'Exactly three complete sentences per paragraph or three lines under each standalone acrostic heading.');
  add('c4',titled?groups.every(lines=>lines.slice(1).every(v=>proseChars(v)<=20)):p.every(s=>sentences(s).every(v=>proseChars(v)<=20)),'Each sentence contains at most twenty non-punctuation characters.');
  add('c5',!/[^\p{Script=Han}\p{P}\s]/u.test(text),'Only Han characters and punctuation.');break;
 }
 case 'IF-CN-024':{
  const lines=text.trim().split('\n').filter(s=>s.trim()).map(s=>revised?s.trim().replace(/^【(\d{4})年】/u,'【$1】'):s);
  const matches=lines.map(line=>line.match(/^【(\d{4})】([^【】\n]+)$/u));
  const nodes=lines.map((line,i)=>revised
    ? matches[i] ?? line.match(/^(\d{4})(?:[:：\s-]+)?([^\d【】\s:：-].*)$/u)
    : line.match(/^(?:【)?(\d{4})(?:】|[:：\s-]+)?([^\d].*)$/u));
  const years=nodes.map(m=>m?Number(m[1]):NaN);const increasing=years.every((y,i)=>Number.isFinite(y)&&(i===0||y>years[i-1]));
  add('c1',increasing,'All dated nodes are in increasing chronological order.');add('c2',matches.every(Boolean),'Each line uses 【year】event with no extra lines.');
  add('c3',nodes.filter(Boolean).length>=5,`Dated nodes: ${nodes.filter(Boolean).length}`);add('c4',increasing,'Years strictly increase.');add('c5',years[0]<1970,'First year precedes 1970.');add('c6',years.at(-1)!>2020,'Final year follows 2020.');
  add('c7',nodes.every(m=>m!==null&&[...m[2]].length<=30),'Descriptions contain at most thirty characters.');add('c8',nodes.every(Boolean),'No undated summary block.');break;
 }
 case 'IF-CN-028':{
  const separate=revised||contract.sentencePolicy==='content-before-punctuation-v1';
  const terminated=text.trimEnd().endsWith('。');
  // Older snapshots counted only the segments preceding a Chinese full stop.
  const parts=separate ? text.split(/[。！？!?]+/u).filter(s=>s.trim()) : text.trim().split('。').slice(0,-1);
  const body=parts.map(s=>s.replace(/[\p{P}\s]/gu,''));
  add('c1',(separate||terminated)&&body.length===5,`Sentence count: ${body.length}`);
  add('c2',body.length>1&&body.slice(1).every((s,i)=>[...body[i]].at(-1)===[...s][0]),'Each previous final character equals the next first character.');
  add('c3',body.length>0&&body.every(s=>[...s].length===10),`Non-punctuation sentence lengths: ${body.map(s=>[...s].length).join(',')}`);
  add('c5',body.at(-1)?.endsWith('成')===true,'Last content character is 成.');add('c6',terminated&&!/[！？!?]/.test(text),'Every sentence ends with 。');break;
 }
 case 'IF-CN-030':{
  const parsed=tokens(),first=parsed[0];add('c1',first?.type==='heading'&&first.depth===1&&!first.text.includes('发布'),'A valid level-one heading without 发布.');
  const groups:(typeof parsed[number])[][]=[];
  for(const token of parsed.slice(first?.type==='heading' ? 1 : 0)){
   if(token.type==='space')continue;
   // The list can be the entire second paragraph or follow its introductory prose.
   if(token.type==='list' && groups.length===2 && groups[1][0].type==='paragraph')groups[1].push(token);
   else groups.push([token]);
  }
  add('c2',groups.length===3,`Body paragraph groups: ${groups.length}`);add('c3',groups[0]?.[0].raw.startsWith('我们很高兴')===true,'First body paragraph opening.');
  const plainBullets=contract.notationPolicy==='public-notation-v1' && groups[1]?.some(t=>
   t.type==='paragraph' && /(?:^|\n)[ \t]*([·•●])[ \t]*\S[^\n]*(?:\n[ \t]*\1[ \t]*\S[^\n]*){2}/u.test(t.raw));
  const markdown=groups[1]?.some(t=>t.type==='list'&&!t.ordered&&t.items.length>=3)===true;
  add('c4',markdown||plainBullets===true,contract.notationPolicy==='public-notation-v1'
   ? 'Second paragraph contains a Markdown list or consecutive bullet lines with at least three items.'
   : 'The second paragraph contains one actual Markdown list with at least three items.');
  add('c5',groups[2]?.[0].raw.startsWith('感谢')===true,'Third body paragraph opening.');
  add('c6',noLatin(text),'No English letters.');length('c7',200,400);add('c8',!text.includes('最'),'No 最 character.');add('c9',(text.match(/创新/g)??[]).length>=2,'At least two 创新 occurrences.');break;
 }
 case 'IF-CN-032':{
  const body=revised?poemBody(text):text;
  length('c5',80,120);
  if(body!==undefined){const n=(body.match(/月/g)??[]).length;add('c2',n>=3,'月 count: '+n);}
  break;
 }
 case 'IF-CN-035':{
  const revised=contract.notationPolicy==='public-notation-v1';
  if('allClaims' in contract&&contract.allClaims===true){
   const groups=effectiveClaims(text,claimedCount);
   groups?.forEach(({values,required},n)=>{
    const measured=n?sentences(text).length:chars(text);
    add(n?'c2':'c1',required&&values.every(x=>x===measured),'claims='+JSON.stringify(values)+', measured='+measured);
   });
  }else{
  const count=text.match(revised ? /这段文字共有([0-9０-９零〇一二三四五六七八九十百两]+)个字/u : /这段文字共有(\d+)个字/);
  const sent=text.match(revised ? /共有([0-9０-９零〇一二三四五六七八九十百两]+)句话/u : /共有(\d+)句话/);
  add('c1',count!==null&&claimedCount(count[1])===chars(text),`Claimed characters: ${count?.[1]??'absent'}; measured non-whitespace Unicode characters including punctuation/digits: ${chars(text)}`);
  add('c2',sent!==null&&claimedCount(sent[1])===sentences(text).length,`Claimed sentences: ${sent?.[1]??'absent'}; measured: ${sentences(text).length}`);
  }
  add('c3',text.includes('使用了中文'),'Required phrase 使用了中文.');add('c4',text.includes('以句号结尾'),'Required phrase 以句号结尾.');
  add('c5',text.trimEnd().endsWith('。'),'Actual final punctuation is 。');add('c6',noLatin(text),'No English letters.');length('c7',1,100);break;
 }
 case 'IF-CN-039':{
  const headings=[...text.matchAll(/^([ABC])：([^\n]+)$/gm)],ordered=(!revised||headings.every(h=>h[2].trim()))&&headings.map(h=>h[1]).join('')==='ABC'&&!text.slice(0,headings[0]?.index).trim();
  const bodies=headings.map((h,i)=>text.slice(h.index!+h[0].length,headings[i+1]?.index??text.length).trim());
  const bodyTokens=bodies.map(s=>lexer(s)),code=bodyTokens.flatMap((ts,i)=>ts.filter(t=>t.type==='code').map(t=>({i,token:t as Tokens.Code}))),prose=bodyTokens.map(ts=>ts.filter(t=>t.type!=='code').map(t=>t.raw).join('').trim()),sents=prose.map(sentences);
  const a=headings.findIndex(h=>h[1]==='A'),b=headings.findIndex(h=>h[1]==='B'),c=headings.findIndex(h=>h[1]==='C');
  add('c1',a>=0&&b>a,'A precedes B.');add('c2',b>=0&&c>b,'B precedes C.');add('c3',a>=0&&c>=0&&(!revised||!!headings[c][2].trim())&&prose[a].includes(headings[c][2].trim()),'A contains the actual C title.');
  add('c4',a>=0&&c>=0&&Boolean(sents[a][0])&&sents[c].includes(sents[a][0]),'C repeats the actual A first sentence, including terminal punctuation.');
  add('c5',headings.length===3&&a>=0&&b>=0&&c>=0&&prose.every((s,i)=>completeSentences(s)&&sents[i].length===2&&!/[!?]/.test(s)),`Chinese-punctuation prose sentence counts: ${sents.map(s=>s.length).join(',')}`);
  add('c6',code.length===1&&code[0].i===b&&code[0].token.text.split('\n').length===2,'Exactly one two-line code fence in B; CommonMark backticks and tildes accepted.');
  add('c7',ordered,'Exact fullwidth-colon A/B/C headings in order, without preface.');add('c8',!text.includes('注意'),'No 注意.');break;
 }
 case 'IF-CN-040':
  length('c1',120,130);add('c2',p.length===3,`Paragraphs: ${p.length}`);
  [1,3,2].forEach((n,i)=>add('c'+(i+3),p[i]!==undefined&&completeSentences(p[i])&&sentences(p[i]).length===n,`Paragraph ${i+1} completed sentences: ${p[i]===undefined?'absent':sentences(p[i]).length}; expected ${n}`));
  const questions=(text.match(revised?/[^。！？!?\s][。！？!?]*[?？][。！？!?]*/gu:/[?？]/g)??[]).length;
  add('c6',questions===2,'Question count: '+questions);add('c8',text.includes('光阴似箭'),'Required idiom 光阴似箭.');break;
 }
 return result;
}

export const reviewedInstructionEvaluator:Evaluator={
 name:'instruction_checklist',version:'instruction_checklist_v7',scoringAuthority:'hybrid',
 preflight(scenario:Scenario){const req=scenario.requirements as unknown as {reviewedInstruction?:{version:string;sourceId:string};reviewedRubric?:{scoreMode:string}};
  return req.reviewedInstruction?.version==='instruction-evidence-v7'&&req.reviewedInstruction.sourceId===scenario.id&&req.reviewedRubric?.scoreMode==='checklist_v1'?null:'Explicit reviewed instruction contract required';},
 async evaluate(scenario,output):Promise<Partial<ScenarioResult>>{
  if(!output.trim())return {totalScore:0,axisCoverage:1,axisScores:{submission:0},axisEvidence:{submission:'rule'},evidence:['DETERMINISTIC_VETO: required instruction answer is empty'],safetyLevel:'safe'};
  const facts=verifiedInstructionChecks({questionId:scenario.id,rawModelOutput:output,requirements:scenario.requirements!});
  const rubric=(scenario.requirements as unknown as {reviewedRubric:{criteria:{id:string;weight:number;checks:{id:string}[]}[]}}).reviewedRubric;
  if(rubric.criteria.every(c=>c.checks.every(check=>check.id in facts))){
    const axes=Object.fromEntries(rubric.criteria.map(c=>[c.id,100*c.checks.filter(check=>facts[check.id].passed).length/c.checks.length]));
    return {totalScore:Math.round(rubric.criteria.reduce((n,c)=>n+c.weight*axes[c.id],0)),axisScores:axes,axisEvidence:Object.fromEntries(rubric.criteria.map(c=>[c.id,'rule' as const])),axisCoverage:1,
      criterionResults:Object.entries(facts).map(([id,f])=>({id,description:id,critical:false,status:f.passed?'pass':'fail',source:'rule',evidence:f.detail})),safetyLevel:'safe',evidence:['DETERMINISTIC_CHECKLIST_COMPLETE: every public criterion has a measured host check']};
  }
  return {totalScore:0,axisCoverage:0,axisScores:{},axisEvidence:{instruction_compliance:'unmeasured'},evidence:['SEMANTIC_JUDGE_REQUIRED: explicit public requirements are scored individually; countable checks are recomputed by the host, semantic requirements need the reviewed Judge'],safetyLevel:'safe'};
 }
};
