"""Content keys decide what an edit may take over; they must tell every JSON value apart."""
import pathlib
import sys
import unittest

sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1] / 'yhc_load'))
from yhc_coupled_formal import contract  # noqa: E402
from yhc_coupled_formal.resident_kernel import EpochReuse  # noqa: E402


class Kernel:
    def __init__(self, inputs, assets):
        self.input_key, self.assets_sha, self.closed = inputs, assets, False

    def close(self):
        self.closed = True


class EpochReuseTest(unittest.TestCase):
    def test_equal_content_has_one_key_and_types_stay_apart(self):
        hours = [[60, 0, 0, 0, 0]] * 8760
        self.assertEqual(contract.fingerprint({'a': hours, 'b': '1'}), contract.fingerprint({'b': '1', 'a': [list(r) for r in hours]}))
        for left, right in ((hours, [[60.0, 0, 0, 0, 0]] * 8760), ([[1]] * 1000, [[True]] * 1000), (['1'] * 1000, [1] * 1000),
                            ([1.0] * 1000, [1] * 1000), ([0.0] * 1000, [-0.0] * 1000), ([None] * 1000, ['null'] * 1000), (1, True), (1, 1.0), (['1'], ['1', None])):
            self.assertNotEqual(contract.fingerprint(left), contract.fingerprint(right))

    def test_one_changed_hour_changes_the_key(self):
        load = [str(i % 97) for i in range(8760)]
        changed = list(load)
        changed[8000] = '1000'
        self.assertNotEqual(contract.fingerprint(load), contract.fingerprint(changed))
        self.assertNotEqual(contract.fingerprint({'x': '1', 'requestId': 'a'}), contract.fingerprint({'x': '1', 'requestId': 'b'}))
        self.assertEqual(contract.fingerprint({'x': '1', 'requestId': 'a'}, without=('requestId',)), contract.fingerprint({'x': '1', 'requestId': 'b'}, without=('requestId',)))

    def test_the_identity_does_not_depend_on_what_was_spelled_before(self):
        value = {'models': [{'modelCode': 'PV', 'input': {'installedCapacityKw': '10', 'loadKwh': ['1.5'] * 8760, 'ghi': [0, 1.25] * 4380}}], 'name': '合成'}
        for _ in range(2):
            sink = []
            self.assertEqual(contract.coupled_identity_digest(value, _preimage_sink=sink), contract.coupled_identity_digest(value))
            changed = {**value, 'models': [{'modelCode': 'PV', 'input': {**value['models'][0]['input'], 'installedCapacityKw': '12.5'}}]}
            self.assertEqual(sink[0].capacities_digest({'PV': '12.5'}), contract.coupled_identity_digest(changed))

    def test_a_loaded_workspace_is_handed_over_once_and_only_when_equal(self):
        reuse, first, second = EpochReuse(), Kernel('inputs', 'assets'), Kernel('other', 'assets')
        reuse.keep_kernel(('PV',), first)
        self.assertIsNone(reuse.take_kernel(('PV',), inputs='changed'))
        self.assertIsNone(reuse.take_kernel(('PV', 'STORAGE'), inputs='inputs'))
        self.assertIs(reuse.take_kernel(('PV',), assets='assets'), first)
        self.assertIsNone(reuse.take_kernel(('PV',), inputs='inputs'))
        reuse.keep_kernel(('PV',), first)
        reuse.keep_kernel(('PV',), second)
        self.assertTrue(first.closed)
        reuse.close()
        self.assertTrue(second.closed)


if __name__ == '__main__':
    unittest.main()
