import pytest

from app.metrics import cohen_kappa, mean_absolute_error, percent_agreement, spearman, within_one_agreement

LABELS = range(1, 6)


def test_perfect_agreement():
    a = [1, 2, 3, 4, 5]
    assert percent_agreement(a, a) == 1.0
    assert cohen_kappa(a, a, LABELS) == pytest.approx(1.0)
    assert cohen_kappa(a, a, LABELS, weights="quadratic") == pytest.approx(1.0)
    assert spearman(a, a) == pytest.approx(1.0)


def test_unweighted_kappa_known_value():
    # Two raters, binary labels: po = 0.7, pe = 0.5*0.6 + 0.5*0.4 = 0.5, kappa = 0.4
    a = [1, 1, 1, 1, 1, 2, 2, 2, 2, 2]
    b = [1, 1, 1, 1, 2, 2, 2, 2, 1, 1]
    assert cohen_kappa(a, b, [1, 2]) == pytest.approx((0.7 - 0.5) / 0.5)


def test_weighted_kappa_rewards_near_misses():
    human = [1, 2, 3, 4, 5, 3]
    near = [2, 3, 4, 5, 4, 3]
    far = [5, 5, 1, 1, 1, 3]
    assert cohen_kappa(human, near, LABELS, "quadratic") > cohen_kappa(human, far, LABELS, "quadratic")
    assert cohen_kappa(human, near, LABELS, "quadratic") > cohen_kappa(human, near, LABELS)


def test_single_shared_label_is_perfect():
    assert cohen_kappa([3, 3, 3], [3, 3, 3], LABELS) == 1.0


def test_simple_rates():
    a, b = [1, 2, 3, 4], [1, 3, 5, 4]
    assert percent_agreement(a, b) == 0.5
    assert within_one_agreement(a, b) == 0.75
    assert mean_absolute_error(a, b) == 0.75


def test_spearman_undefined_for_constant_input():
    assert spearman([3, 3, 3], [1, 2, 3]) is None


def test_spearman_inverse():
    assert spearman([1, 2, 3, 4], [4, 3, 2, 1]) == pytest.approx(-1.0)
