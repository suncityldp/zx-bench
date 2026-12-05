from datetime import datetime
from zoneinfo import ZoneInfo
from app import reserved_units


ZONE = ZoneInfo('America/New_York')
UTC = ZoneInfo('UTC')


def local(minute, fold=0):
    return datetime(2026, 11, 1, 1, minute, tzinfo=ZONE, fold=fold)


def test_first_0145_is_before_second_0120():
    cutoff = local(20, 1)
    events = [('o1', 1, local(5), 'A', 7), ('o1', 2, local(45), 'B', 9),
              ('o1', 3, local(30, 1), 'C', 11), ('o2', 1, local(20, 1), 'B', 2)]
    assert reserved_units(iter(events), cutoff) == {'B': 11}


def test_second_0120_is_not_visible_at_first_0145():
    cutoff = local(45)
    events = [('o1', 1, local(30), 'A', 7), ('o1', 2, local(20, 1), 'A', None),
              ('o2', 1, datetime(2026, 11, 1, 5, 40, tzinfo=UTC), 'B', 3)]
    assert reserved_units(iter(events), cutoff) == {'A': 7, 'B': 3}


def test_more_recent_valid_revision_replaces_conflict_across_folds():
    events = [('o1', 1, local(35), 'A', 1), ('o1', 1, local(55), 'A', 2),
              ('o1', 2, local(10, 1), 'B', 4), ('o1', 3, local(15, 1), 'B', None)]
    assert reserved_units(iter(events), local(58)) == {}
    assert reserved_units(iter(events), local(12, 1)) == {'B': 4}
    assert reserved_units(iter(events), local(16, 1)) == {}
