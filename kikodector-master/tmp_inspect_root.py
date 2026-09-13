import json
from pathlib import Path
lock = json.loads(Path('package-lock.json').read_text())
root = lock['packages']['']
print('root dependencies:', root.get('dependencies'))
print('root devDependencies:', root.get('devDependencies'))
print('root requires:', root.get('requires'))
for key in ['node_modules/ws', 'node_modules/@expo/cli', 'node_modules/@expo/cli/node_modules/ws']:
    print('\n===', key)
    pkg = lock['packages'].get(key)
    if not pkg:
        print('missing')
        continue
    for field in ['version', 'dependencies', 'requires', 'dev', 'resolved', 'integrity']:
        if field in pkg:
            print(field, pkg[field])
