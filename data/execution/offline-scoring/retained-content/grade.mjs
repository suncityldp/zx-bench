import fs from 'node:fs';
import {structuredContractV2Evaluator as evaluator} from '../../../../packages/core/released-evaluators/structured-v2/structuredContractV2.js';
const [scenario, answer, output] = process.argv.slice(2);
const task = JSON.parse(fs.readFileSync(scenario,'utf8'));
const text = new TextDecoder('utf-8',{fatal:true}).decode(fs.readFileSync(answer));
const grade = await evaluator.evaluate(task,text,{truncated:false,incomplete:false,finishReason:'manual_file_content_only'});
const unknown = grade.environmentError === true;
const state = unknown ? 'scoring_unavailable' : 'normal_scored';
fs.writeFileSync(output, JSON.stringify({state,score:unknown?null:grade.totalScore,full:unknown?null:grade.structuredContractMetrics.complete,businessObserved:!unknown,sourceGrade:grade,structuredContractMetrics:grade.structuredContractMetrics}),{flag:'wx'});
