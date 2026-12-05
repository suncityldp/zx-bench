import sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).resolve().parent))
ROOT=Path(__file__).resolve().parent
import sys

from pathlib import Path

from importlib.util import module_from_spec, spec_from_file_location

spec = spec_from_file_location(
    'longevity_scorer', Path(__file__).with_name('next-original803-longevity-evidence-worlds-20261118.py')
)

scorer = module_from_spec(spec)

spec.loader.exec_module(scorer)

if __name__ == '__main__':
    contract_path, answer_path, output_path = map(Path, sys.argv[1:])
    contract = scorer.read(contract_path)
    result = scorer.evaluate(answer_path.read_text('utf-8-sig'), contract)
    result['sourceVersion'] = contract['sourceVersion']
    scorer.save(output_path, result)
