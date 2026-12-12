#!/usr/bin/env python3
"""Freeze public failed SWE-bench Verified submissions. Python 3.10+, stdlib only.

Run python3 verified50.py to write verified50.json beside this script. Use --check to
rebuild and compare with the saved file. No candidate code is executed or
archived here. Only S3 metadata, original report JSON and patch bytes are read.
Trajectories are linked only. Abort on a network or schema error instead of
silently replacing a missing candidate with another problem.
"""
import argparse
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from hashlib import sha256
import json
from pathlib import Path
import re
import time
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import urlopen
import xml.etree.ElementTree as ET

RUN = '20260219_mini-v2.0.0_gpt-5-2-codex'
COMMIT = 'a3e196eff25666f7fe6364918d2553420ec77520'
META = f'https://raw.githubusercontent.com/SWE-bench/experiments/{COMMIT}/evaluation/verified/{RUN}/metadata.yaml'
METAHASH = '2917707ed49e50c15af7e676aad60051dfa274c2882f2a43db645a01c11ace00'
BUCKET = 'https://swe-bench-submissions.s3.amazonaws.com/'
PREFIX = f'bash-only/{RUN}/'
URL = BUCKET + PREFIX
N = 50
SALT = 'starling-verified50-v1/'
FILE = Path(__file__).with_name('verified50.json')


def digest(data):
    return sha256(data).hexdigest()


def fetch(url):
    for delay in [0, 1, 3]:
        time.sleep(delay)
        try:
            with urlopen(url, timeout=20) as res:
                data = res.read(16 * 1024 * 1024 + 1)
                if len(data) > 16 * 1024 * 1024:
                    raise ValueError('Unexpected object size ' + url)
                return data
        except HTTPError as exc:
            if exc.code not in (500, 502, 503, 504) or delay == 3:
                raise
        except (URLError, TimeoutError):
            if delay == 3:
                raise


def listing():
    # List the submission, including trajectory names and sizes only.
    params = {'list-type': 2, 'prefix': PREFIX}
    result = {}
    while True:
        xml = ET.fromstring(fetch(BUCKET + '?' + urlencode(params)))
        for obj in xml.findall('{*}Contents'):
            key = obj.findtext('{*}Key')
            if not key.startswith(PREFIX) or key[len(PREFIX):] in result:
                raise ValueError('Unexpected key ' + key)
            result[key[len(PREFIX):]] = int(obj.findtext('{*}Size'))
        if xml.findtext('{*}IsTruncated') == 'false':
            return result
        token = xml.findtext('{*}NextContinuationToken')
        if not token:
            raise ValueError('Missing S3 continuation token')
        params['continuation-token'] = token


def report(instance):
    raw = fetch(f'{URL}logs/{instance}/report.json')
    obj = json.loads(raw)
    if obj.get('resolved') not in (True, False, None):
        raise ValueError('Unexpected result schema: ' + instance)
    return raw, obj


def tests(status, category, kind):
    result = status[category][kind]
    if not isinstance(result, list) or not all(isinstance(k, str) and k.strip() for k in result):
        raise ValueError('Unexpected test IDs')
    return sorted(set(result))


def build():
    if digest(fetch(META)) != METAHASH:
        raise ValueError('Pinned experiment metadata changed')
    objects = listing()
    ids = [k.split('/')[1] for k in objects if re.fullmatch(r'logs/[\w.-]+/report\.json', k)]
    if len(set(ids)) != 500:
        raise ValueError(f'Expected 500 distinct instance reports, found {len(set(ids))}')
    ids.sort(key=lambda i: (digest((SALT+i).encode('utf8')), i))
    with ThreadPoolExecutor(max_workers=6) as pool:
        reports = list(pool.map(report, ids))
    eligible = []
    resolved = 0
    for instance, (raw, obj) in zip(ids, reports):
        if obj.get('resolved') is True:
            resolved += 1
            continue
        if (obj.get('resolved') is not False or obj.get('patch_exists') is not True
                or obj.get('patch_is_None') is not False
                or obj.get('patch_successfully_applied') is not True):
            continue
        status = obj['tests_status']
        failed = tests(status,'FAIL_TO_PASS','failure')
        preserved = tests(status,'PASS_TO_PASS','success')
        patch_key = f'logs/{instance}/patch.diff'
        context_key = f'trajs/{instance}/{instance}.traj.json'
        if not failed or not preserved or min(objects[patch_key], objects[context_key]) <= 0:
            continue
        eligible.append((instance, raw, status, patch_key, context_key))
    if resolved != 364:
        raise ValueError(f'Expected 364 solved per pinned run, found {resolved}')
    cohort = []
    for instance, raw, status, patch_key, context_key in eligible:
        patch = fetch(URL + patch_key)
        if len(patch) != objects[patch_key]:
            raise ValueError('S3 size mismatch ' + patch_key)
        if not patch.strip() or b'@@ ' not in patch:
            continue
        cohort.append(dict(
            instance_id=instance, report_url=f'{URL}logs/{instance}/report.json',
            report_sha256=digest(raw), patch_url=URL+patch_key, patch_bytes=len(patch),
            patch_sha256=digest(patch), context_url=URL+context_key,
            failed_test_ids=tests(status, 'FAIL_TO_PASS', 'failure'),
            regression_ids=tests(status, 'PASS_TO_PASS', 'failure'),
            passed_target_tests=len(tests(status, 'FAIL_TO_PASS', 'success')),
            preserved_tests=len(tests(status, 'PASS_TO_PASS', 'success')),
        ))
        if len(cohort) == N:
            break
    if len(cohort) != N:
        raise ValueError('Insufficient qualifying issues')
    return {
        'name': 'Starling Verified 50, historical failures only',
        'benchmark': 'SWE-bench Verified',
        'model': 'GPT-5.2-Codex', 'agent': 'mini-SWE-agent v2.0.0',
        'run': RUN, 'metadata_url': META, 'metadata_sha256': METAHASH,
        'reports': len(ids), 'historically_solved': resolved,
        'eligible_before_patch_hunk_check': len(eligible),
        'selection': f'First {N} distinct qualifying IDs by ascending SHA256 of UTF-8 "{SALT}" + instance_id, ties by ID. Require explicitly unresolved, non-null present applied patch, at least one failed FAIL_TO_PASS and one successful PASS_TO_PASS, nonempty archived trajectory, and a nonempty patch with a unified diff hunk.',
        'scope': 'Historical upstream failures only. Trajectory links verified via S3 listing. No candidate execution, continuation or repair results.',
        'repository_counts': dict(sorted(Counter(t['instance_id'].rsplit('-',1)[0].replace('__','/') for t in cohort).items())),
        'count': len(cohort), 'cases': cohort,
    }


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    manifest = build()
    payload = (json.dumps(manifest, sort_keys=True, indent=2, ensure_ascii=False)+'\n').encode('utf8')
    if args.check:
        if FILE.read_bytes() != payload:
            raise SystemExit('Manifest mismatch')
    else:
        FILE.write_bytes(payload)
    print(FILE.name, len(payload), digest(payload), manifest['repository_counts'])
