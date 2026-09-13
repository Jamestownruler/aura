import json
from pathlib import Path
lock = json.loads(Path('package-lock.json').read_text())
for key in [
    'node_modules/@react-native-community/cli-server-api',
    'node_modules/@react-native-community/cli-server-api/node_modules/ws',
    'node_modules/@expo/cli',
    'node_modules/@expo/cli/node_modules/ws',
    'node_modules/@react-native/dev-middleware',
    'node_modules/@react-native/dev-middleware/node_modules/ws',
    'node_modules/metro',
    'node_modules/metro/node_modules/ws',
    'node_modules/react-devtools-core',
    'node_modules/react-devtools-core/node_modules/ws',
    'node_modules/react-native',
    'node_modules/react-native/node_modules/ws',
    'node_modules/ws'
]:
    if key in lock['packages']:
        pkg = lock['packages'][key]
        print('===', key)
        for field in ['version','dependencies','requires','dev','resolved','integrity','peerDependencies','optionalDependencies']:
            if field in pkg:
                print(field, pkg[field])
