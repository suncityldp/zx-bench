from base64 import b64decode as _probe_decode
import json as _probe_json
from pathlib import Path as _ProbePath
from tempfile import TemporaryDirectory as _ProbeDirectory


def observe_medium(specimen):
    with _ProbeDirectory(dir="/tmp") as directory:
        root = _ProbePath(directory)
        inputs, output = root / "source", root / "output"
        inputs.mkdir()
        output.mkdir()
        source = root / "recipe.json"
        document = {"size": specimen["size"], "clips": []}
        input_files = {}
        for ident, encoded, options in specimen["clips"]:
            path = inputs / ident
            content = _probe_decode(encoded)
            path.write_bytes(content)
            input_files[path] = content
            document["clips"].append([ident, "source/" + ident, options])
        saved = _probe_json.dumps(document).encode("utf-8")
        source.write_bytes(saved)
        input_files[source] = saved
        pack_medium(source, output)
        if any(not path.is_file() or path.read_bytes() != before
               for path, before in input_files.items()):
            return {"sourceChanged": True}
        image = output / "medium.img"
        try:
            claims = _probe_json.loads((output / "placements.json").read_text(encoding="utf-8"))
        except (OSError, ValueError) as error:
            return {"placementArtifactError": type(error).__name__}
        if claims is None and not image.exists():
            return {"feasible": False, "allocated": None}
        if not isinstance(claims, dict) or claims.keys() != {row[0] for row in document["clips"]}:
            return {"invalidPlacements": claims}
        if not image.is_file():
            return {"imageMissing": True}
        acquired = image.read_bytes()
        if len(acquired) != document["size"]:
            return {"imageSize": len(acquired)}
        target = bytearray(document["size"])
        for ident, raw, options in document["clips"]:
            start = claims[ident]
            if type(start) is not int or start not in options:
                return {"illegalPosition": ident}
            payload = input_files[root / raw]
            end = start + len(payload)
            if acquired[start:end] != payload:
                return {"mismatchedClip": ident, "position": start}
            target[start:end] = payload
        if acquired != target:
            return {"nonzeroOutsidePlacedClips": True}
        return {"feasible": True, "allocated": image.stat().st_blocks * 512}
