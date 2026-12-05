from datetime import datetime, timezone
from app import reserved_units


def time(hour):
    return datetime(2026, 11, 3, hour, tzinfo=timezone.utc)


def test_revision_order_uses_ledger_version():
    events = [('o1', 4, time(10), 'A', 9), ('o1', 2, time(11), 'B', 7),
              ('o2', 1, time(12), 'A', 5), ('o1', 5, time(13), 'A', 20)]
    assert reserved_units(iter(events), time(12)) == {'A': 14}


def test_duplicate_does_not_cancel_a_real_conflict():
    events = [('o1', 1, time(9), 'A', 5), ('o1', 2, time(10), 'A', 2),
              ('o1', 2, time(11), 'A', 2), ('o1', 2, time(12), 'B', 6),
              ('o2', 1, time(12), 'C', 0)]
    assert reserved_units(iter(events), time(12)) == {'C': 0}
