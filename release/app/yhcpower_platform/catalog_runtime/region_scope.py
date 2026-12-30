"""On-demand administrative regions: provinces first, one province's tree later."""


def scope_regions(regions, *, provinces_only=False, province_object_id=None):
    """Filter already projected region options; ordering and row values are unchanged."""
    if provinces_only:
        return [row for row in regions if row['level'] == 'PROVINCE']
    if province_object_id is None:
        return regions
    children = {}
    for row in regions:
        children.setdefault(row['parentRegionObjectId'], []).append(row['regionObjectId'])
    included = {province_object_id}
    pending = [province_object_id]
    while pending:
        for child in children.get(pending.pop(), ()):
            if child not in included:
                included.add(child)
                pending.append(child)
    return [row for row in regions if row['regionObjectId'] in included]
