"""Negative tests for the verifier and simple hand-checkable analysis examples."""
from collections import Counter
import copy
import json
from unittest import TestCase, main
from unittest.mock import patch

import study


class StudyTests(TestCase):
    def test_generator_and_order(self):
        study.check_freeze()
        data = list(study.cases())
        self.assertEqual(len({name for name, *_ in data}), 120)
        self.assertEqual(len({key for _, key, *_ in data}), 120)
        self.assertEqual(len({study.compact(pts) for *_, pts in data}), 120)
        for _, _, _, points in data:
            self.assertEqual(len({(x,y) for x,y,_ in points}), len(points))
        for arm in study.ARMS:
            self.assertEqual(set(Counter(study.order(i).index(arm) for i in range(360)).values()), {72})

    def test_rescore(self):
        points = [(0,0,0), (3,4,3), (4,3,2)]
        self.assertEqual(study.verify_cost(5, points, [[1,2]]), 11)
        self.assertEqual(study.verify_cost(3, points, [[1],[2]]), 20)
        for bad in ([[1,2]], [[1],[1]], [[1],[2],[]], [[0],[2]], [[1],[3]], [[2]], [[True],[2]]):
            with self.assertRaises(ValueError):
                study.verify_cost(3, points, bad)

    def test_stratified_se_and_sign(self):
        # Cell means 1 and 4. Their sample variances are 2 and 8.
        mean, se = study.estimate([[0, 2], [2, 6]])
        self.assertEqual(mean, 2.5)
        self.assertAlmostEqual(se, 5**.5/2)
        self.assertEqual(study.sign_test(5, 0), 1/16)
        self.assertEqual(study.sign_test(0, 5), 1/16)
        self.assertEqual(study.sign_test(0, 0), 1)

    def test_bootstrap_orientation(self):
        # Same resampling indices must give reflected limits after sign reversal.
        with patch.object(study, 'DRAWS', 1000):
            cells = [[(x+i) / 8 for i in range(10)] for x in range(12)]
            m, (lo, hi), p = study.bootstrap(cells)
            m2, (lo2, hi2), p2 = study.bootstrap([[-v for v in cell] for cell in cells])
            self.assertTrue(0 < lo < m < hi)
            self.assertEqual((m2, lo2, hi2, p2), (-m, -hi, -lo, p))
            with self.assertRaises(ValueError):
                study.bootstrap([[0] * 10] * 12)

    def test_reject_tampering(self):
        row = json.loads((study.HERE/'trials.jsonl').read_text().splitlines()[0])
        spec = study.tasks()[0]
        study.check(row, 0, spec)
        with self.assertRaises(ValueError):
            study.check(row, 1, spec)
        for arm, key, value in [('merge','cost', 0), ('serial','firstDigest','bad'),
                                ('filtered','losingSplices',1), ('winner','proposals',383),
                                ('winner','history',[]), ('solo','wallMs',float('nan'))]:
            altered = copy.deepcopy(row)
            altered['arms'][arm][key] = value
            with self.assertRaises(ValueError):
                study.check(altered, 0, spec)


if __name__ == '__main__':
    main()
