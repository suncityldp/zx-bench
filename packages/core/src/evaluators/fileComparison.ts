import {isDeepStrictEqual} from 'node:util';
export const FILE_COMPARISON_MODES = ['exact','line-endings','csv','terminal-newline-optional','workspace-paths','ini-assignment-spacing','json-two-space'] as const;
export type FileComparison = typeof FILE_COMPARISON_MODES[number];

/** CSV cell values remain exact, including whitespace and newlines inside quotes. */
export function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [], cell = '', quoted = false, closed = false, started = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]; started = true;
    if (quoted) {
      if (ch === '"' && text[i+1] === '"') { cell += '"'; i++; }
      else if (ch === '"') { quoted = false; closed = true; }
      else cell += ch;
    } else if (ch === ',' || ch === '\r' || ch === '\n') {
      row.push(cell); cell = ''; closed = false;
      if (ch !== ',') { rows.push(row); row = []; started = false; if(ch==='\r' && text[i+1]==='\n') i++; }
    } else if (ch === '"' && cell === '' && !closed) quoted = true;
    else { if(closed || ch==='"') throw Error('INVALID_CSV'); cell += ch; }
  }
  if (quoted) throw Error('INVALID_CSV');
  if (started || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function compareFileContent(actual: string, expected: string, mode: FileComparison = 'exact'): boolean {
  if(mode==='json-two-space') {
    let value:unknown,reference:unknown;
    try {value=JSON.parse(actual);reference=JSON.parse(expected);} catch {return false;}
    if(!isDeepStrictEqual(value,reference))return false;
    const lines=actual.replace(/\r\n/g,'\n').split('\n');
    if(lines.length<2)return false;
    let depth=0,quoted=false,escaped=false;
    for(const line of lines){
      if(!line.trim())continue;
      const indent=line.match(/^ */)![0].length;
      if(indent!==2*(depth-(/^[\]}]/.test(line.slice(indent))?1:0)))return false;
      for(const char of line){
        if(quoted){if(escaped)escaped=false;else if(char==='\\')escaped=true;else if(char==='"')quoted=false;}
        else if(char==='"')quoted=true;else if(char==='{'||char==='[')depth++;else if(char==='}'||char===']')depth--;
      }
    }
    return true;
  }
  // Only horizontal whitespace around the first INI assignment separator.
  // Keep order, comments, line endings, key/value text and embedded '=' exact.
  if(mode==='ini-assignment-spacing') {
    const normalize=(text:string)=>text.replace(/^([\t ]*[A-Za-z_][A-Za-z0-9_.-]*)[\t ]*=[\t ]*/gm,'$1=');
    return normalize(actual)===normalize(expected);
  }
  if(mode==='terminal-newline-optional')return actual.replace(/\r?\n$/,'')===expected.replace(/\r?\n$/,'');
  if(mode==='workspace-paths')return actual.replace(/\t\/workspace\//g,'\t')===expected.replace(/\t\/workspace\//g,'\t');
  if(mode==='line-endings') return actual.replace(/\r\n/g,'\n')===expected.replace(/\r\n/g,'\n');
  if(mode==='csv') { try { return JSON.stringify(parseCsvRows(actual))===JSON.stringify(parseCsvRows(expected)); } catch { return false; } }
  return actual === expected;
}
