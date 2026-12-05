import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { failure, fileRef, openLocalReview, readJson, saveFresh, tool } from '../lib/original803-local-native-review.mjs';

const sourceId = 'HA-CN-036';
const slug = 'sparse-clip-packing-native';
const version = '7.0.0-sparse-clip-packing';
const directory = fileURLToPath(new URL('.',import.meta.url));
const runtime = fileURLToPath(import.meta.url);
const operation = path.join(path.dirname(runtime), 'next-original803-sparse-clip-packing-native-20261122.py');
const finishTool = 'submit_sparse_packing_program';
const fixturePath = directory + '/fixture.json';
const contractPath = directory + '/contract.json';
const publicPath = directory + '/task.json';
const schemaPath = directory + '/tools.json';
const basisPath = directory + '/reference-basis.json';
const configPath = directory + '/host/runtime-config.json';
const referencePath = directory + '/reference.json';

export const definitions = () => [
  tool(finishTool, '提交完整 Python 源码作为唯一交付。工具保存本次原生输入，随后由离线运行器执行稀疏介质打包场景。', {
    code: { type: 'string', description: '完整原始 Python 源码，不含 Markdown 围栏或文字说明。' },
  }),
];

export function createWorld(arm, out) {
  return openLocalReview({
    fixtureFile: fixturePath, arm, out,
    buildHandlers(fixture, world) {
      const source = path.join(out, 'tool-context', fixture.sourceFile);
      return {
        [finishTool](submission) {
          if (world.delivered) return failure('PROGRAM_ALREADY_DELIVERED');
          const code = submission?.code;
          if (typeof code !== 'string' || !code.trim() || Object.keys(submission).length !== 1) {
            return failure('COMPLETE_PYTHON_SOURCE_REQUIRED');
          }
          world.write(fixture.sourceFile, code);
          return world.deliver('sparse-packing-handoff.json', { program: fileRef(source) });
        },
      };
    },
  });
}

