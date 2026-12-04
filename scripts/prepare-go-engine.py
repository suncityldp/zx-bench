"""Install the KataGo runtime used by the independent Go benchmark."""
import hashlib
import os
from pathlib import Path
import shutil
import tempfile
from urllib.request import urlopen
from zipfile import ZipFile


ROOT = Path(__file__).resolve().parent.parent
BASE = Path(os.environ.get("ZXBENCH_GO_ENGINE_ROOT", ROOT / "work/go-phase5/runtime-gpu")).resolve()
MODEL_URL = "https://media.katagotraining.org/uploaded/networks/models_extra/kata9x9-b18c384nbt-20231025.bin.gz"
MODEL_SHA = "a1298ce1adc1dad7bd868ca962b2384cc8388ed373a00e6bae1114fa6f9e2d61"
WINDOWS_URL = "https://github.com/lightvector/KataGo/releases/download/v1.18.1/katago-v1.18.1-opencl-windows-x64.zip"
WINDOWS_SHA = "1710db1903ab921aa6837a9599c8474f8a59f057650217c5d9bc125ee393a9ff"
CONFIG = """numAnalysisThreads = 1
numSearchThreadsPerAnalysisThread = 1
nnMaxBatchSize = 2
nnCacheSizePowerOfTwo = 12
nnMutexPoolSizePowerOfTwo = 8
nnRandomize = false
maxBoardXSizeForNNBuffer = 9
maxBoardYSizeForNNBuffer = 9
openclUseFP16 = false
openclDeviceToUse = 0
logToStderr = true
logAllRequests = false
logAllResponses = false
logSearchInfo = false
"""


def digest(path):
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()


def download(url, target, expected):
    if target.is_file() and digest(target) == expected:
        return
    with tempfile.TemporaryDirectory(dir=BASE) as temporary:
        staged = Path(temporary) / target.name
        with urlopen(url, timeout=60) as response, staged.open("wb") as output:
            shutil.copyfileobj(response, output)
        if digest(staged) != expected:
            raise ValueError(f"Download checksum mismatch: {target.name}")
        staged.replace(target)


def install():
    BASE.mkdir(parents=True, exist_ok=True)
    explicit = os.environ.get("ZXBENCH_GO_ENGINE_EXE")
    default = BASE / ("opencl/katago.exe" if os.name == "nt" else "opencl/katago")
    executable = Path(explicit) if explicit else default
    if not executable.is_file():
        if explicit or os.name != "nt":
            raise SystemExit("Install KataGo OpenCL and set ZXBENCH_GO_ENGINE_EXE to the executable.")
        archive_file = BASE / "opencl.zip"
        download(WINDOWS_URL, archive_file, WINDOWS_SHA)
        with ZipFile(archive_file) as archive:
            with tempfile.TemporaryDirectory(dir=BASE) as temporary:
                archive.extractall(temporary)
                source = next(Path(temporary).rglob("katago.exe")).parent
                shutil.copytree(source, default.parent, dirs_exist_ok=True)
    download(MODEL_URL, BASE / "network-9x9.bin.gz", MODEL_SHA)
    config = BASE / "opencl-fp32.cfg"
    if not config.exists():
        config.write_text(CONFIG, encoding="utf8")
    print(f"KataGo ready: {executable}")


if __name__ == "__main__":
    install()
