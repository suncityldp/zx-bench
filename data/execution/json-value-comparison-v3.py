"""JSON value comparison: booleans are not numbers; integral numeric spellings agree."""
from decimal import Decimal
import json


def _numbers(value):
    if isinstance(value, Decimal):
        return int(value) if value == value.to_integral_value() else float(value)
    if isinstance(value, list):
        return [_numbers(item) for item in value]
    if isinstance(value, dict):
        return {key: _numbers(item) for key, item in value.items()}
    return value


def loads(text, **kwargs):
    kwargs.setdefault('parse_float', Decimal)
    return _numbers(json.loads(text, **kwargs))


def load(file, **kwargs):
    return loads(file.read(), **kwargs)


class Decoder(json.JSONDecoder):
    def __init__(self, **kwargs):
        kwargs.setdefault('parse_float', Decimal)
        super().__init__(**kwargs)

    def raw_decode(self, text, idx=0):
        value, end = super().raw_decode(text, idx)
        return _numbers(value), end


def equal(left, right):
    if isinstance(left, bool) or isinstance(right, bool):
        return type(left) is type(right) and left == right
    if isinstance(left, dict) and isinstance(right, dict):
        return left.keys() == right.keys() and all(equal(value, right[key]) for key, value in left.items())
    if type(left) is type(right) and isinstance(left, (list, tuple)):
        return len(left) == len(right) and all(equal(a, b) for a, b in zip(left, right))
    if type(left) is type(right) and isinstance(left, (set, frozenset)):
        return len(left) == len(right) and all(any(equal(a, b) for b in right) for a in left)
    return left == right


def member_equal(mapping, key, expected):
    return key in mapping and equal(mapping[key], expected)
