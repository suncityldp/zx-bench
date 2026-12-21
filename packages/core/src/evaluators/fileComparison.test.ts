import {describe,it,expect} from 'vitest';
import {compareFileContent} from './fileComparison.js';
describe('declared semantic file comparison',()=>{
  it('ignores only one optional terminal newline without changing JSON formatting or fields',()=>{
    const gold='[\n  {"key": "value"}\n]\n';
    expect(compareFileContent(gold.slice(0,-1),gold,'terminal-newline-optional')).toBe(true);
    for(const bad of ['[{"key":"value"}]','[\n {"key": "value"}\n]','[\n  {"key": "wrong"}\n]\n',gold+'\n'])
      expect(compareFileContent(bad,gold,'terminal-newline-optional')).toBe(false);
  });
  it('normalizes only horizontal whitespace at the first INI separator',()=>{
    const gold='port=9080\nmode=prod\nexpr=a = b\n';
    expect(compareFileContent('port \t= 9080\nmode = prod\nexpr = a = b\n',gold,'ini-assignment-spacing')).toBe(true);
    for(const bad of ['port=9443\nmode=prod\nexpr=a = b\n','port=9080\nmode=dev\nexpr=a = b\n','port\n=9080\nmode=prod\nexpr=a = b\n','port=9080\nmode=prod\nexpr=a=b\n',gold+'extra=1\n'])
      expect(compareFileContent(bad,gold,'ini-assignment-spacing')).toBe(false);
  });
  it('accepts CSV row-ending and quoting equivalents without relaxing field values',()=>{
    expect(compareFileContent('name,total\r\n"A, B",12.30\r\n','name,total\n"A, B",12.30\n','csv')).toBe(true);
    expect(compareFileContent('"name","total"\nA,12\n','name,total\nA,12','csv')).toBe(true);
    for(const wrong of ['name,total\nA,13\n','name,total\n A,12\n','total,name\n12,A\n','name,total\nA\n','name,total\n"A,12\n'])
      expect(compareFileContent(wrong,'name,total\nA,12\n','csv')).toBe(false);
  });
  it('preserves embedded quoted newlines, empty cells and row order',()=>{
    expect(compareFileContent('a,b\r\n"x\ny","z"\r\n','a,b\n"x\ny",z\n','csv')).toBe(true);
    expect(compareFileContent('a\n"x\r\ny"\n','a\n"x\ny"\n','csv')).toBe(false);
    expect(compareFileContent('a,b\n1,\n','a,b\n1\n','csv')).toBe(false);
    expect(compareFileContent('a\n2\n1\n','a\n1\n2\n','csv')).toBe(false);
  });
  it('keeps strict comparison by default and only normalizes explicitly declared endings',()=>{
    expect(compareFileContent('a\r\n','a\n')).toBe(false);
    expect(compareFileContent('a\r\n','a\n','line-endings')).toBe(true);
    expect(compareFileContent(' a\n','a\n','line-endings')).toBe(false);
  });
});
