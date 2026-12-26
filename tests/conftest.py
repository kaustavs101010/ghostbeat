import os
import sys

import numpy as np
import pytest

sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__))))


@pytest.fixture(scope="session")
def practice_dir(tmp_path_factory):
    """Three short practice nights with known head starts (1.0, 2.5, 4.0 s)."""
    from ghostbeat.practice import make_practice_set
    d = tmp_path_factory.mktemp("practice")
    make_practice_set(str(d), minutes=12)
    return str(d)


@pytest.fixture
def rng():
    return np.random.default_rng(0)
