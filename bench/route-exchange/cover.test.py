"""Check the bounded search against exhaustive tiny set partitions."""
import functools
import itertools
import random
import subprocess
import sys

rng = random.Random(197)
for n in range(2,10):
    for _ in range(4):
        columns = []
        for k in range(1, min(n,4)+1):
            for r in itertools.combinations(range(1,n+1),k):
                if k==1 or rng.random() < .55:
                    columns.append((rng.randint(1,80),r))

        @functools.cache
        def exact(remaining):
            if not remaining:
                return 0
            pivot = min(remaining)
            return min(c+exact(remaining.difference(r)) for c,r in columns
                       if pivot in r and remaining.issuperset(r))

        expected = exact(frozenset(range(1,n+1)))
        # Zero dual prices are feasible, so each route's reduced cost is its full cost.
        raw = [f'{n} 2000000 1000 0 {len(columns)}']
        raw.extend(' '.join(map(str,[c,rng.random(),c,len(r),*r])) for c,r in columns)
        solution = subprocess.check_output([sys.argv[1]],input='\n'.join(raw)+'\n',text=True,timeout=10)
        chosen = [columns[int(i)] for i in solution.split()]
        assert sorted(v for c,r in chosen for v in r)==list(range(1,n+1))
        assert sum(c for c,r in chosen)==expected
print('Exact agreement on 32 small set-partitioning instances')
