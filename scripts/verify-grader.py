"""Run in the exact isolated interpreter used by frozen graders."""
import importlib
import importlib.metadata
import sys
from pathlib import Path

modules = {"beautifulsoup4": "bs4", "PyYAML": "yaml", "markdown-it-py": "markdown_it",
           "PyMuPDF": "fitz", "lxml": "lxml.etree"}
errors = []
for line in Path(sys.argv[1]).read_text(encoding="utf8").splitlines():
    name, expected = line.split("==")
    try:
        actual = importlib.metadata.version(name)
        if actual != expected:
            errors.append(f"{line}: installed {actual}")
        importlib.import_module(modules.get(name, name))
    except (ImportError, OSError, importlib.metadata.PackageNotFoundError) as error:
        errors.append(f"{line}: {error}")
if errors:
    sys.exit(f"{sys.executable}: " + " | ".join(errors) +
             f'\n"{sys.executable}" -m pip install -r "{sys.argv[1]}"')
