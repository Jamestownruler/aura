import json
from pathlib import Path
path = Path('package-lock.json')
lock = json.loads(path.read_text())
print('lockfileVersion', lock.get('lockfileVersion'))
print('root ws version', lock.get('packages', {}).get('node_modules/ws', {}).get('version'))
print('root ws package keys', list(lock.get('packages', {}).get('node_modules/ws', {}).keys())[:10])
print('\nPackages that depend on ws:')
for path, pkg in sorted(lock['packages'].items()):
    deps = pkg.get('dependencies', {})
    if 'ws' in deps:
        print(path, '->', deps['ws'], 'dev' if pkg.get('dev') else 'prod')
print('\nPackages named ws:')
for path,pkg in sorted(lock['packages'].items()):
    if path.endswith('/ws') or path == 'node_modules/ws':
        print(path, pkg.get('version'), 'dev' if pkg.get('dev') else 'prod')
