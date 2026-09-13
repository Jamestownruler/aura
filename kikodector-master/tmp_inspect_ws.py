import json
from pathlib import Path
p = Path('package-lock.json')
lock = json.loads(p.read_text())
print('lockfileVersion', lock.get('lockfileVersion'))
print('node_modules/ws version', lock.get('packages', {}).get('node_modules/ws', {}).get('version'))
print('node_modules/@expo/cli/node_modules/ws version', lock.get('packages', {}).get('node_modules/@expo/cli/node_modules/ws', {}).get('version'))
print('six-two-six paths')
for path,data in lock['packages'].items():
    if data.get('version') == '6.2.6' and path.endswith('/ws'):
        print(path)
print('eight-two-one-two paths')
for path,data in lock['packages'].items():
    if data.get('version') == '8.21.2' and path.endswith('/ws'):
        print(path)
print('packages requiring ws')
for path,data in lock['packages'].items():
    deps = data.get('dependencies') or {}
    if 'ws' in deps:
        print(path, '->', deps['ws'])
