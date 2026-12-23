"""Pure day classification from the project's explicit calendar snapshot."""
def classify_day(day, config, holidays, adjusted_workdays=frozenset()):
    if day in adjusted_workdays:
        return 'WORKDAY'
    if day in holidays:
        ids = config.get('holidayGroupsByDate', {}).get(day.isoformat(), [])
        selected = any(config.get('holidaySelections', {}).get(key, config['statutoryHolidayEnabled'])
                       for key in ids) if ids else config['statutoryHolidayEnabled']
        return 'HOLIDAY' if selected else 'WORKDAY'
    if (config['weekendMode'] == '双休' and day.weekday() >= 5) or (config['weekendMode'] == '单休' and day.weekday() == 6):
        return 'WEEKEND'
    return 'WORKDAY'
