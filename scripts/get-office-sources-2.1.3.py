"""Fetch and verify the optional ZXBench 2.1.3 image sources, or join local parts."""
from concurrent.futures import ThreadPoolExecutor
from hashlib import file_digest
from pathlib import Path
from shutil import copyfileobj
from tempfile import NamedTemporaryFile
from urllib.request import urlopen

BASE = 'https://github.com/suncityldp/zx-bench/releases/download/v0.4.2/'
OUTPUT = Path('zxbench-office-images-2.1.3-sources.zip')
DIGEST = '388aea0523778dee67d58c3a7b97e97249eabfc7339a7617247dec2db3fed6c6'
PARTS = [
    '5d6caa2518ec46d7988f33bee9ff39082ecbee6f40a5cba421121d859c00f8a2',
    '12e16534d49dad84539b79cffafbdb459fbeab70fc494efa8260bfc40df99609',
    '329c00d32f9c5e712c99a3804ebf9978d854054ad3dcf32c421cc597cf7c327a',
    '89249f37a1c512dfef623a8bfd1b7d705217bdc9ff6b9a2e25ad2e9e578771b7',
    '3bda6a8a668016cbe6371f606f0de864b8075af4a3656bed370284b5c33597e1',
    '9169f280afa0702ddc710b19756ce44be8be33d8cd1a90718934f8cd965f3af6',
    'f86dd642e170fc18ddb94ad57f6bdd9fb1b8092be304ed17724de5477c2fd6e5',
    '1f153bf2085fb505bdf9d6da0079cfaa7458b3d53bfceb1689b0ef11d23becb6',
]


def verify(path, expected):
    with path.open('rb') as stream:
        if file_digest(stream, 'sha256').hexdigest() != expected:
            raise ValueError(f'Incorrect SHA-256 for {path}')
    return path


def fetch(index):
    path = Path(f'{OUTPUT}.{index+1:03d}')
    if path.exists():
        return verify(path, PARTS[index])
    with NamedTemporaryFile(dir='.', delete=False) as temp:
        tmp = Path(temp.name)
        try:
            with urlopen(BASE + path.name, timeout=90) as response:
                copyfileobj(response, temp, 1024 * 1024)
            temp.close()
            verify(tmp, PARTS[index])
            if path.exists():
                return verify(path, PARTS[index])
            tmp.rename(path)
        finally:
            temp.close()
            tmp.unlink(missing_ok=True)
    print('Verified', path)
    return path


def main():
    if not OUTPUT.exists():
        with ThreadPoolExecutor(max_workers=3) as pool:
            files = list(pool.map(fetch, range(len(PARTS))))
        with NamedTemporaryFile(dir='.', delete=False) as target:
            tmp = Path(target.name)
            try:
                for file in files:
                    with file.open('rb') as source:
                        copyfileobj(source, target, 1024 * 1024)
                target.close()
                verify(tmp, DIGEST)
                if not OUTPUT.exists():
                    tmp.rename(OUTPUT)
            finally:
                target.close()
                tmp.unlink(missing_ok=True)
    print('Verified', verify(OUTPUT, DIGEST), DIGEST)


if __name__ == '__main__':
    main()
