"""Replay the frozen analysis. Compare JSON values, including the seed list."""
import json
import math
from pathlib import Path
import sys
import study


def compare(actual, expected):
    if isinstance(actual, dict):
        study.require(actual.keys() == expected.keys(), 'Summary fields differ')
        for k in expected:
            compare(actual[k], expected[k])
    elif isinstance(actual, list):
        for a, b in zip(actual, expected, strict=True):
            compare(a, b)
    elif type(actual) is float:
        # Python 3.12 changed float summation. Permit roundoff only.
        study.require(type(expected) is float and math.isclose(actual, expected, rel_tol=1e-13,
                      abs_tol=1e-13), 'Summary number differs')
    else:
        study.require(type(actual) is type(expected) and actual == expected, 'Summary value differs')


if __name__ == '__main__':
    study.check_freeze()
    root = Path(sys.argv[1]) if len(sys.argv) > 1 else study.HERE
    # The frozen standalone verify command compares a Python tuple to a JSON list.
    # Match the run command's JSON encoding before comparing.
    results = json.loads(study.compact(study.summarize(root)))
    compare(results, json.loads((root/'summary.json').read_text()))
    print('Verified', results['verifiedPlans'], 'plans and reproduced all summary values')
