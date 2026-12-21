import{expect,it}from'vitest';import{parseFileBlocks}from'./patchParser.js';
it('extracts explicitly labelled unfenced source without editing its body',()=>{const r=parseFileBlocks('ANSWER:\n### file: a.py\n# comment\nx=1\n\n### file: b.sql\nSELECT 1;');expect(r).toEqual({'a.py':'# comment\nx=1','b.sql':'SELECT 1;'});});
it('preserves Markdown document sections and embedded example fences',()=>{const body='# Guide\n\n## Lock impact\nExample:\n```sql\nSELECT 1;\n```\nDone.';expect(parseFileBlocks('### file: docs/guide.md\n'+body)['docs/guide.md']).toBe(body);});
it('does not treat unlabelled explanatory headings as unfenced source',()=>expect(parseFileBlocks('### a.py\nThis describes a possible fix.')).toEqual({}));
