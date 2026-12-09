export function runtimeResource(input:string):string;
export function localBenchmarkWorkspace():string|undefined;
export function localFrozenBenchmarkWorkspace():string|undefined;
export function boundRuntimeResource(ref:{path:string;sha256:string}):string;
export function runtimeOutput(input:string):string;
