import unittest
from decimal import Decimal

from yhc_load.core import _year_axis, simulate


class MeasuredProfileTest(unittest.TestCase):
    def test_observed_night_peak_drives_other_months_without_changing_month_targets(self):
        axis = _year_axis(2026)
        parameters = {
            'year': 2026, 'inputMode': 'ANNUAL_ENERGY', 'annualEnergyKwh': '12000',
            'monthlyRatiosPercent': ['1'] * 12,
            'productionSchedule': {'shiftType': '白班', 'weekendMode': '双休',
                                   'weekendLoadRatio': '0.3', 'normalHourlyVariation': '0',
                                   'normalDailyVariation': '0'},
            'calendar': {'holidays': []}, 'variationSeed': 'measured-test',
        }
        def generate(options):
            result = simulate(options, classify_tou=False)
            return {row[0]: Decimal(row[1]) for row in result['hours']}

        night, day = '2026-02-02T01:00:00', '2026-02-02T10:00:00'
        original = generate(parameters)
        self.assertLess(original[night], original[day])
        for days in (1, 7, 30):
            with self.subTest(observed_days=days):
                observed = [str(10 if t.hour == 1 else 1) if t.month == 1 and 2 <= t.day < 2 + days else None for t in axis]
                hours = generate({**parameters, 'observedLoadKw': observed})
                self.assertEqual(len(hours), 8760)
                self.assertGreater(hours[night], hours[day] * 8)
                self.assertEqual(sum(hours.values()), Decimal('12000'))
