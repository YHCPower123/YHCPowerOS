"""The browser host runs the packaged model itself; its exact shortcuts must equal the library."""
import importlib.util
import json
import operator
import pathlib
import random
import subprocess
import sys
import unittest

ROOT = pathlib.Path(__file__).resolve().parents[2]
HOST = ROOT / 'frontend' / 'src' / 'web-model'


def library_fractions():
    """A second copy of the standard module, which the shortcuts do not touch."""
    spec = importlib.util.find_spec('fractions')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.Fraction


class ExactFractionsTest(unittest.TestCase):
    def test_shortcuts_equal_the_standard_library(self):
        # In a process of its own: installing changes Fraction for everyone.
        done = subprocess.run([sys.executable, '-B', __file__, 'exact'], capture_output=True, text=True)
        self.assertEqual((done.returncode, done.stderr), (0, ''))


class BrowserHostTest(unittest.TestCase):
    def test_program_answers_like_the_desktop_process(self):
        frames = [('formal', {'protocolVersion': 1}), ('pv', {}), ('wind', {}), ('storage', {'operation': 'UNKNOWN'})]
        code = ('import sys, json\nsys.path[:0] = [sys.argv[1]]\nsys.path.append(sys.argv[2])\nimport browser_host as host\n'
                'for name, frame in json.loads(sys.argv[3]): print(host.program(name, json.dumps(frame)))\n'
                "print(host.resident_call(json.dumps(dict(role='physical', operation='delta', generation=2, payload={}))))")
        engine = ROOT / 'load-engine' / 'yhc_load'
        lines = subprocess.run([sys.executable, '-B', '-c', code, str(HOST), str(engine), json.dumps(frames)],
                               capture_output=True, text=True, check=True).stdout.splitlines()
        for (name, frame), line in zip(frames, lines):
            module = {'formal': 'yhc_pv_formal'}.get(name, 'yhc_' + name)
            desktop = subprocess.run([sys.executable, '-B', '-m', 'yhc_load.' + module], input=json.dumps(frame),
                                     capture_output=True, text=True, cwd=engine.parent)
            expected = {'result': json.loads(desktop.stdout)} if desktop.stdout else {'error': desktop.stderr.strip()}
            self.assertEqual(json.loads(line), expected, name)
        self.assertEqual(json.loads(lines[-1]), {'error': 'COUPLED_RESIDENT_NOT_PREPARED'})


def check_exact():
    library = library_fractions()
    sys.path.insert(0, str(HOST))
    import exact_fractions
    from fractions import Fraction
    exact_fractions.install()
    draw = random.Random(1)

    def pick():
        size = draw.choice([1, 10, 10**6, 10**30])
        return draw.randint(-size, size), draw.randint(1, size)

    def plain(call):
        try:
            value = call()
        except ZeroDivisionError:
            return 'division by zero'
        return (value.numerator, value.denominator) if isinstance(value, (Fraction, library)) else value

    actions = [getattr(operator, name) for name in 'add sub mul truediv lt le gt ge eq ne'.split()]
    for _ in range(4000):
        first, second = pick(), pick()
        a, b, x, y = Fraction(*first), Fraction(*second), library(*first), library(*second)
        if draw.random() < .25:
            b = y = second[0]
        if draw.random() < .1:
            b, y = a, x
        for action in actions:
            assert plain(lambda: action(a, b)) == plain(lambda: action(x, y)), (action, first, second)
            assert plain(lambda: action(b, a)) == plain(lambda: action(y, x)), (action, second, first)
        assert hash(a) == hash(x) and bool(a) == bool(x)
    for source in (('0.25',), (0.5,), (True,), (3, -6), ('-7/3',), (4, 6)):
        assert plain(lambda: Fraction(*source)) == plain(lambda: library(*source)), source


if __name__ == '__main__':
    check_exact() if sys.argv[1:] == ['exact'] else unittest.main()
