/** Prepare the four Docker images used by the shipped Program engineering tasks. */
import {ensureContainerImage} from '../packages/core/dist/execution/containerRunner.js';

for (const image of ['python:3.12-alpine','node:22-alpine','zxbench/go:1.21-gcc','zxbench/cpp:gcc13-valgrind']) {
  await ensureContainerImage(image);
  console.log(image + ' ready');
}
