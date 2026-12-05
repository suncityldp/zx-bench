"""Read actual top-level CommonMark headings or grade the local edit."""
import json
from pathlib import Path
import shutil
import subprocess
import sys

if sys.argv[1] == 'headings':
    from markdown_it import MarkdownIt, __version__

    tokens = MarkdownIt('commonmark').parse(sys.stdin.read())
    sections = []
    for index, token in enumerate(tokens):
        if token.type != 'heading_open' or token.tag != 'h2' or token.level != 0:
            continue
        inline = tokens[index + 1]
        start = index + 3
        end = next((n for n in range(start, len(tokens)) if tokens[n].level == 0
                    and tokens[n].type == 'heading_open' and tokens[n].tag in ('h1', 'h2')), len(tokens))
        contents = tokens[start:end]
        body = [item.content for item in contents if item.type == 'inline']
        sections.append(dict(title=inline.content, body=body))
    print(json.dumps(dict(version=__version__, sections=sections)))
