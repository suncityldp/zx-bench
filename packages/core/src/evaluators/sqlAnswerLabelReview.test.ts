import{expect,it}from'vitest';import{extractSql}from'./sandbox.js';
it('removes only the standalone benchmark answer heading',()=>expect(extractSql('ANSWER:\nWITH x AS (SELECT 1) SELECT * FROM x;')).toBe('WITH x AS (SELECT 1) SELECT * FROM x;'));
it('preserves a query literal containing ANSWER',()=>expect(extractSql("SELECT 'ANSWER:';")).toBe("SELECT 'ANSWER:';"));
