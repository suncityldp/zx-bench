def reserved_units(events, cutoff):
    selected = {}
    for order, revision, received, sku, amount in events:
        if received <= cutoff:
            selected[order] = sku, amount
    totals = {}
    for sku, amount in selected.values():
        if amount is not None:
            totals[sku] = totals.get(sku, 0) + amount
    return totals
