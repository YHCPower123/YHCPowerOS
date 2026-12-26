"""Bounded integer decision proposal adapter, not storage dispatch or numeric truth.

The DLL searches with binary64. Only exact integral decisions satisfying every
original rational bound/row are returned. Callers still require complete physical
replay and path/objective admission; model status alone is never that admission.
No dependency is loaded on import and no library/policy defaults are supplied.
"""
import ctypes as C
from dataclasses import dataclass
from fractions import Fraction as F
from hashlib import sha256
import math
from pathlib import Path
import re

from .contract import StorageInputError, identity, strict_object
from .numeric import checked, checked_add, checked_integer, checked_multiply, decimal_claim


@dataclass(frozen=True)
class SolverPolicy:
    library_path: str
    library_sha256: str
    library_version: str
    threads: int
    random_seed: int
    time_limit_seconds: F
    iteration_limit: int
    node_limit: int
    max_columns: int
    max_rows: int
    max_nonzeros: int
    mip_relative_gap: F
    mip_absolute_gap: F


def parse_solver_policy(raw, limits):
    code = "SOLVER_POLICY_INVALID"
    fields = ("libraryPath", "librarySha256", "libraryVersion", "threads", "randomSeed",
              "timeLimitSeconds", "iterationLimit", "nodeLimit", "maxColumns", "maxRows", "maxNonzeros",
              "mipRelativeGap", "mipAbsoluteGap")
    v = strict_object(raw, fields, code)
    path = identity(v["libraryPath"], code)
    digest = identity(v["librarySha256"], code)
    version = identity(v["libraryVersion"], code)
    if not Path(path).is_absolute() or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise StorageInputError(code)
    if not re.fullmatch(r"[0-9]+\.[0-9]+\.[0-9]+", version):
        raise StorageInputError(code)
    for name in ("threads", "iterationLimit", "nodeLimit", "maxColumns", "maxRows", "maxNonzeros"):
        value = v[name]
        if type(value) is not int or not 0 < value <= 2147483647:
            raise StorageInputError(code)
        checked_integer(value, limits)
    if (type(v["randomSeed"]) is not int or not 0 <= v["randomSeed"] <= 2147483647
            or v["iterationLimit"] > limits.max_solver_iterations_per_candidate
            or v["nodeLimit"] > limits.max_solver_iterations_per_candidate):
        raise StorageInputError(code)
    checked_integer(v["randomSeed"], limits)
    time = decimal_claim(v["timeLimitSeconds"], limits).internal
    if time <= 0:
        raise StorageInputError(code)
    gaps = tuple(decimal_claim(v[name], limits).exact for name in ("mipRelativeGap", "mipAbsoluteGap"))
    if any(gap != 0 for gap in gaps):
        raise StorageInputError(code)
    return SolverPolicy(path, digest, version, v["threads"], v["randomSeed"], time,
        v["iterationLimit"], v["nodeLimit"], v["maxColumns"], v["maxRows"], v["maxNonzeros"], *gaps)


@dataclass(frozen=True)
class IntegerCandidateModel:
    costs: tuple[F, ...]
    bounds: tuple[tuple[F | None, F | None], ...]
    rows: tuple[tuple[F | None, F | None, tuple[tuple[int, F], ...]], ...]
    maximize: bool
    # (state column, original equality row), in recurrence order. No arbitrary
    # continuous variable: integral constants/coefs and coefficient+1 prove it.
    derived_integer_columns: tuple[tuple[int, int], ...] = ()


@dataclass(frozen=True)
class IntegerCandidateWitness:
    values: tuple[F, ...]
    exact_objective: F
    model_status: int


def _solver_double(value, limits):
    checked(value, limits)
    try:
        result = float(value)
    except (OverflowError, ValueError) as exc:
        raise StorageInputError("SOLVER_NUMERIC_RANGE") from exc
    if not math.isfinite(result) or abs(result) >= 1e30 or (value != 0 and result == 0):
        raise StorageInputError("SOLVER_NUMERIC_RANGE")
    return result


def _bounds(pair, limits):
    if type(pair) is not tuple or len(pair) != 2:
        raise StorageInputError("SOLVER_MODEL_INVALID")
    lo, hi = pair
    for value in pair:
        if value is not None:
            checked(value, limits)
    if lo is not None and hi is not None and lo > hi:
        raise StorageInputError("SOLVER_MODEL_INVALID")
    # HiGHS C API infinity sentinel, NOT a business upper/lower bound.
    return (-1e30 if lo is None else _solver_double(lo, limits),
             1e30 if hi is None else _solver_double(hi, limits))


def _matrix(model, cfg, limits):
    if (type(model) is not IntegerCandidateModel or type(model.costs) is not tuple
            or type(model.bounds) is not tuple or type(model.rows) is not tuple
            or type(model.maximize) is not bool or not model.costs
            or len(model.costs) != len(model.bounds)):
        raise StorageInputError("SOLVER_MODEL_INVALID")
    cols, rows = len(model.costs), len(model.rows)
    if cols > cfg.max_columns or rows > cfg.max_rows:
        raise StorageInputError("SOLVER_RESOURCE_LIMIT")
    cost = [_solver_double(v, limits) for v in model.costs]
    col_bounds = [_bounds(pair, limits) for pair in model.bounds]
    row_bounds, columns, nonzeros = [], [[] for _ in range(cols)], 0
    for r, row in enumerate(model.rows):
        if type(row) is not tuple or len(row) != 3 or type(row[2]) is not tuple:
            raise StorageInputError("SOLVER_MODEL_INVALID")
        row_bounds.append(_bounds(row[:2], limits))
        seen = set()
        for pair in row[2]:
            if type(pair) is not tuple or len(pair) != 2:
                raise StorageInputError("SOLVER_MODEL_INVALID")
            col, coefficient = pair
            if type(col) is not int or not 0 <= col < cols or col in seen:
                raise StorageInputError("SOLVER_MODEL_INVALID")
            seen.add(col)
            value = _solver_double(coefficient, limits)
            if coefficient == 0:
                continue
            nonzeros = checked_integer(nonzeros + 1, limits)
            if nonzeros > cfg.max_nonzeros:
                raise StorageInputError("SOLVER_RESOURCE_LIMIT")
            columns[col].append((r, value))
    _derived_rows(model)
    starts, indices, values = [0], [], []
    for column in columns:
        for index, value in column:
            indices.append(index); values.append(value)
        starts.append(len(indices))
    arrays = [cost, [p[0] for p in col_bounds], [p[1] for p in col_bounds],
              [p[0] for p in row_bounds], [p[1] for p in row_bounds]]
    return cols, rows, nonzeros, arrays, starts, indices, values


def _derived_rows(model):
    """Prove a triangular integer recurrence before changing native markings.

    All other columns stay integer. Integral rhs and coefficients with self+1
    imply an integer state by induction, including initial rhs/aux constants.
    A fractional coefficient/rhs, forward dependency or cycle cannot use this.
    """
    code = "SOLVER_DERIVED_STATE_INVALID"
    metadata = model.derived_integer_columns
    if type(metadata) is not tuple:
        raise StorageInputError(code)
    states = set()
    for item in metadata:
        if (type(item) is not tuple or len(item) != 2
                or any(type(v) is not int for v in item)
                or not 0 <= item[0] < len(model.costs)
                or not 0 <= item[1] < len(model.rows) or item[0] in states):
            raise StorageInputError(code)
        states.add(item[0])
    proven = {}
    for col, row_index in metadata:
        lo, hi, terms = model.rows[row_index]
        if (lo is None or lo != hi or lo.denominator != 1
                or dict(terms).get(col) != 1
                or any(coef.denominator != 1 or (index != col and index in states and index not in proven)
                       for index, coef in terms)):
            raise StorageInputError(code)
        proven[col] = (lo, terms)
    return proven


def _verified_library(cfg):
    try:
        path = Path(cfg.library_path).resolve(strict=True)
        with path.open("rb") as stream:
            digest = sha256()
            while chunk := stream.read(1048576):
                digest.update(chunk)
        if digest.hexdigest() != cfg.library_sha256:
            raise StorageInputError("SOLVER_ARTIFACT_MISMATCH")
        # Windows: explicit verified library directory + System32 only.
        return C.CDLL(str(path), winmode=0x100 | 0x800)
    except (OSError, ValueError) as exc:
        if isinstance(exc, StorageInputError):
            raise
        raise StorageInputError("SOLVER_DEPENDENCY_UNAVAILABLE") from exc


class IntegerSolverSession:
    """One calculation's pinned library; no global cache or shared native model.

    The first valid model verifies and loads the artifact once. Each model still
    owns and destroys its native solver instance, and is checked exactly. Closing
    the calculation discards the reference; another calculation verifies again.
    """
    def __init__(self, cfg, limits):
        if type(cfg) is not SolverPolicy:
            raise StorageInputError("SOLVER_POLICY_INVALID")
        self._cfg, self._limits = cfg, limits
        self._library, self._closed = None, False

    def __enter__(self):
        if self._closed:
            raise StorageInputError("SOLVER_SESSION_CLOSED")
        return self

    def __exit__(self, *_):
        self._library, self._closed = None, True

    def solve(self, model, *, time_limit_seconds=None):
        if self._closed:
            raise StorageInputError("SOLVER_SESSION_CLOSED")
        effective_time = self._cfg.time_limit_seconds if time_limit_seconds is None else time_limit_seconds
        checked(effective_time, self._limits)
        if not 0 < effective_time <= self._cfg.time_limit_seconds:
            raise StorageInputError("SOLVER_TIME_BUDGET_INVALID")
        matrix = _matrix(model, self._cfg, self._limits)
        if self._library is None:
            self._library = _verified_library(self._cfg)
        return _solve_verified_model(model, self._cfg, self._limits, matrix, self._library,
                                     time_limit_seconds=time_limit_seconds)


def solve_integer_candidate(model, cfg, limits, *, session=None, time_limit_seconds=None):
    if session is not None:
        if (type(session) is not IntegerSolverSession or session._cfg != cfg
                or session._limits != limits):
            raise StorageInputError("SOLVER_SESSION_POLICY_MISMATCH")
        return session.solve(model, time_limit_seconds=time_limit_seconds)
    with IntegerSolverSession(cfg, limits) as session:
        return session.solve(model, time_limit_seconds=time_limit_seconds)


def _solve_verified_model(model, cfg, limits, matrix, lib, *, time_limit_seconds=None):
    effective_time = cfg.time_limit_seconds if time_limit_seconds is None else time_limit_seconds
    checked(effective_time, limits)
    if not 0 < effective_time <= cfg.time_limit_seconds:
        raise StorageInputError("SOLVER_TIME_BUDGET_INVALID")
    cols, rows, nz, data, starts, indices, values = matrix
    I, D, V = C.c_int32, C.c_double, C.c_void_p
    IP, DP = C.POINTER(I), C.POINTER(D)

    def bind(name, result, args):
        try:
            fn = getattr(lib, "Highs_" + name)
        except AttributeError as exc:
            raise StorageInputError("SOLVER_ABI_MISMATCH") from exc
        fn.restype, fn.argtypes = result, args
        return fn

    create, destroy = bind("create", V, []), bind("destroy", None, [V])
    version = bind("version", C.c_char_p, [])
    size = bind("getSizeofHighsInt", I, [V])
    set_bool = bind("setBoolOptionValue", I, [V, C.c_char_p, I])
    set_int = bind("setIntOptionValue", I, [V, C.c_char_p, I])
    set_double = bind("setDoubleOptionValue", I, [V, C.c_char_p, D])
    pass_mip = bind("passMip", I, [V, I, I, I, I, I, D, DP, DP, DP, DP, DP, IP, IP, DP, IP])
    run = bind("run", I, [V])
    get_status = bind("getModelStatus", I, [V])
    get_solution = bind("getSolution", I, [V, DP, DP, DP, DP])
    instance = create()
    if not instance:
        raise StorageInputError("SOLVER_RESOURCE_LIMIT")
    try:
        if size(instance) != 4 or version().decode("ascii") != cfg.library_version:
            raise StorageInputError("SOLVER_ABI_MISMATCH")
        for name in (b"output_flag", b"log_to_console"):
            if set_bool(instance, name, 0) != 0:
                raise StorageInputError("SOLVER_OPTION_FAILED")
        options = ((b"threads", cfg.threads), (b"random_seed", cfg.random_seed),
                   (b"simplex_iteration_limit", cfg.iteration_limit),
                   (b"ipm_iteration_limit", cfg.iteration_limit), (b"mip_max_nodes", cfg.node_limit))
        for name, value in options:
            if set_int(instance, name, value) != 0:
                raise StorageInputError("SOLVER_OPTION_FAILED")
        for name, value in ((b"time_limit", effective_time),
                            (b"mip_rel_gap", cfg.mip_relative_gap), (b"mip_abs_gap", cfg.mip_absolute_gap)):
            if set_double(instance, name, _solver_double(value, limits)) != 0:
                raise StorageInputError("SOLVER_OPTION_FAILED")
        arrays = [(D * len(x))(*x) for x in data]
        a_start, a_index, a_value = (I * len(starts))(*starts), (I * len(indices))(*indices), (D * len(values))(*values)
        derived = _derived_rows(model)
        integrality = (I * cols)(*(0 if i in derived else 1 for i in range(cols)))
        if pass_mip(instance, cols, rows, nz, 1, -1 if model.maximize else 1, 0.0,
                    *arrays, a_start, a_index, a_value, integrality) != 0:
            raise StorageInputError("SOLVER_MODEL_REJECTED")
        run_status = run(instance)
        # Official pinned v1.15.1 highs_c_api.h: Error=-1, OK=0,
        # Warning=1; timeout/iteration are MODEL statuses13/14, not run errors.
        # Preserve that actual termination, never read/admit its incumbent.
        if run_status not in (0, 1):
            raise StorageInputError("SOLVER_EXECUTION_FAILED")
        status = get_status(instance)
        if status != 7:
            # No incumbent, timeout, infeasibility or resource failure is promoted
            # to a successful candidate. Domain classification belongs upstream.
            raise StorageInputError("SOLVER_NOT_OPTIMAL:" + str(status))
        if run_status != 0:
            raise StorageInputError("SOLVER_EXECUTION_WARNING")
        col_values, col_duals = (D * cols)(), (D * cols)()
        row_values, row_duals = (D * rows)(), (D * rows)()
        if get_solution(instance, col_values, col_duals, row_values, row_duals) != 0:
            raise StorageInputError("SOLVER_SOLUTION_UNAVAILABLE")
        exact = [None]*cols
        for index, value in enumerate(col_values):
            if index in derived:
                continue  # Never round/admit a native state; derive from actions.
            if not math.isfinite(value) or not value.is_integer() or abs(value) > 9007199254740991:
                raise StorageInputError("SOLVER_NUMERIC_DRIFT")
            exact[index] = checked(F(checked_integer(int(value), limits)), limits)
        for index, (rhs, terms) in derived.items():
            value = rhs
            for col, coefficient in terms:
                if col != index:
                    value = checked_add(value, -checked_multiply(coefficient, exact[col], limits), limits)
            if value.denominator != 1 or abs(value) > 9007199254740991:
                raise StorageInputError("SOLVER_NUMERIC_DRIFT")
            exact[index] = checked(value, limits)
        exact = tuple(exact)
        for value, (lo, hi) in zip(exact, model.bounds):
            if (lo is not None and value < lo) or (hi is not None and value > hi):
                raise StorageInputError("SOLVER_EXACT_CONSTRAINT_FAILED")
        for lo, hi, coefficients in model.rows:
            actual = F(0)
            for col, coefficient in coefficients:
                actual = checked_add(actual, checked_multiply(coefficient, exact[col], limits), limits)
            if (lo is not None and actual < lo) or (hi is not None and actual > hi):
                raise StorageInputError("SOLVER_EXACT_CONSTRAINT_FAILED")
        objective = F(0)
        for coefficient, value in zip(model.costs, exact):
            objective = checked_add(objective, checked_multiply(coefficient, value, limits), limits)
        return IntegerCandidateWitness(exact, objective, status)
    finally:
        destroy(instance)
