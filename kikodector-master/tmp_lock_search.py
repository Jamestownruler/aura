import json
from pathlib import Path
lock = json.loads(Path('package-lock.json').read_text())
needed = [
    '@testing-library/dom', '@types/aria-query', 'aria-query', 'dom-accessibility-api',
    'lz-string', 'pretty-format', '@react-native/metro-config', '@react-native/metro-babel-transformer',
    '@react-native/babel-preset', 'hermes-parser', 'ws'
]
for name in needed:
    matches = [path for path in lock['packages'].keys() if path == f'node_modules/{name}' or path.endswith(f'/{name}') or path.endswith(f'/{name}/') or f'/{name}/' in path]
    print(name, len(matches))
    for path in matches[:20]:
        print('  ', path)
    if len(matches) > 20:
        print('  ...')
