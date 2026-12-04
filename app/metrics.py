"""Agreement metrics between human labels and LLM-judge scores on a 1-5 scale."""

from collections.abc import Sequence
from typing import Literal

import numpy as np
import pandas as pd

Weights = Literal["linear", "quadratic"] | None


def percent_agreement(a: Sequence[int], b: Sequence[int]) -> float:
    return float(np.mean(np.asarray(a) == np.asarray(b)))


def within_one_agreement(a: Sequence[int], b: Sequence[int]) -> float:
    return float(np.mean(np.abs(np.asarray(a) - np.asarray(b)) <= 1))


def mean_absolute_error(a: Sequence[int], b: Sequence[int]) -> float:
    return float(np.mean(np.abs(np.asarray(a) - np.asarray(b))))


def cohen_kappa(a: Sequence[int], b: Sequence[int], labels: Sequence[int], weights: Weights = None) -> float:
    """Cohen's kappa; ``weights`` penalises near-misses less than far misses on ordinal scales."""
    labels = list(labels)
    k = len(labels)
    position = {label: i for i, label in enumerate(labels)}

    observed = np.zeros((k, k))
    for x, y in zip(a, b, strict=True):
        observed[position[x], position[y]] += 1
    observed /= observed.sum()
    expected = np.outer(observed.sum(axis=1), observed.sum(axis=0))

    i, j = np.indices((k, k))
    if weights is None:
        w = (i != j).astype(float)
    elif weights == "linear":
        w = np.abs(i - j) / (k - 1)
    else:
        w = ((i - j) / (k - 1)) ** 2

    expected_disagreement = (w * expected).sum()
    if expected_disagreement == 0:
        # Both raters used a single identical label: perfect agreement, kappa undefined.
        return 1.0
    return float(1 - (w * observed).sum() / expected_disagreement)


def spearman(a: Sequence[int], b: Sequence[int]) -> float | None:
    """Spearman rank correlation, or None when either side is constant."""
    ranks_a = pd.Series(a, dtype=float).rank()
    ranks_b = pd.Series(b, dtype=float).rank()
    if ranks_a.std() == 0 or ranks_b.std() == 0:
        return None
    return float(np.corrcoef(ranks_a, ranks_b)[0, 1])
