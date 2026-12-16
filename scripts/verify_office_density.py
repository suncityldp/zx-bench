"""Runs inside the frozen 2.1.3 verifier image."""
import sys
from pathlib import Path
sys.path.insert(0, '/review')
from density_lib import Presentation, pptx_inspect

for n in (949, 950, 951):
    deck = Presentation()
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    table = slide.shapes.add_table(1, 3, 0, 0, 5000000, 2000000).table
    table.cell(0, 0).text = 'A | B'
    table.cell(0, 1).text = '字' * (n - 5)
    file = Path('/tmp/test.pptx')
    deck.save(file)
    result = pptx_inspect(file)
    assert result['max_slide_chars'] == n
    assert len(result['full_text']) == n + 6
    assert (result['max_slide_chars'] > 950) == (n == 951)
print('Slide density controls passed')
