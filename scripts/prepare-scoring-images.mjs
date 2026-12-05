import {execFileSync, spawnSync} from 'node:child_process';

const images = [
  ['postgres:15-alpine', 'sha256:fe0737ba566a2c5b2a28f34433c0a423261900ec17b9bf7ad115e1aae7e57f1b'],
  ['php:8.2-cli-alpine', 'sha256:6d3dcc922fa36d06d6eefba5697a0aee599cf2f306b3cc2700a6526bc8fd5c09'],
  ['eclipse-temurin:17-jdk-alpine', 'sha256:638937c54b6d63f0973a20501973e7c433a36b1f22262bd2b25afa7be5ff8c4a'],
  ['node:20-slim', 'sha256:2cf067cfed83d5ea958367df9f966191a942351a2df77d6f0193e162b5febfc0'],
  ['node:20-alpine', 'sha256:fb4cd12c85ee03686f6af5362a0b0d56d50c58a04632e6c0fb8363f609372293'],
];

for (const [tag, digest] of images) {
  const options = {encoding: 'utf8', windowsHide: true};
  const inspect = image => spawnSync('docker', ['image', 'inspect', image, '--format', '{{.Id}}'], options);
  if (inspect(tag).stdout?.trim() !== digest) {
    const repository = tag.slice(0, tag.lastIndexOf(':'));
    const pinned = repository + '@' + digest;
    if (inspect(pinned).stdout?.trim() !== digest) {
      execFileSync('docker', ['pull', '--platform', 'linux/amd64', pinned], {stdio: 'inherit', windowsHide: true});
    }
    if (inspect(pinned).stdout?.trim() !== digest) throw new Error('Docker image ID mismatch for ' + pinned);
    execFileSync('docker', ['tag', pinned, tag], {stdio: 'inherit', windowsHide: true});
  }
  console.log(tag + ' ' + digest);
}
