import {describe,expect,it} from 'vitest';
import {extractSubmittedScript} from './cliCommand.js';

describe('versioned complete shell script carrier',()=>{
 it('keeps inert Markdown fences inside a real shell here-document',()=>{
  const raw="#!/bin/sh\ncat <<'DOC' >/dev/null\n```sh\nexit 1\n```\nDOC\nprintf ok\n";
  expect(extractSubmittedScript(raw,'complete-script-v2')).toBe(raw);
  expect(extractSubmittedScript(raw)).toBe('exit 1\n');
 });
 it('preserves leading and terminal whitespace with shell meaning',()=>{
  const raw="  : <<'END'\nignored\nEND\nprintf ' x '\n";
  expect(extractSubmittedScript(raw,'complete-script-v2')).toBe(raw);
 });
 it('unwraps only a whole-response shell fence',()=>{
  expect(extractSubmittedScript('```sh\nprintf ok\n```','complete-script-v2')).toBe('printf ok\n');
  const raw='Explanation that is not shell\n```sh\nprintf ok\n```';
  expect(extractSubmittedScript(raw,'complete-script-v2')).toBe(raw);
 });
});
