const fs = require('fs');
const path = require('path');

const patterns = [
    { name: 'namespace', regex: /^(\s*)namespace\s+(['"][\w.]+['"])/m, replace: '$1namespace = $2' },
    { name: 'compileSdk', regex: /^(\s*)compileSdk\s+(\d+|rootProject\.ext\.\w+|[\w.]+)/m, replace: '$1compileSdk = $2' },
    { name: 'minSdkVersion', regex: /^(\s*)minSdkVersion\s+(\d+|rootProject\.ext\.\w+|[\w.]+)/m, replace: '$1minSdkVersion = $2' },
    { name: 'targetSdkVersion', regex: /^(\s*)targetSdkVersion\s+(\d+|rootProject\.ext\.\w+|[\w.]+)/m, replace: '$1targetSdkVersion = $2' },
    { name: 'versionCode', regex: /^(\s*)versionCode\s+(\d+|rootProject\.ext\.\w+|[\w.]+)/m, replace: '$1versionCode = $2' },
    { name: 'versionName', regex: /^(\s*)versionName\s+(['"][\w.-]+['"]|rootProject\.ext\.\w+)/m, replace: '$1versionName = $2' },
    { name: 'ndkVersion', regex: /^(\s*)ndkVersion\s+(['"][\w.-]+['"]|rootProject\.ext\.\w+|[\w.]+)/m, replace: '$1ndkVersion = $2' },
    { name: 'buildToolsVersion', regex: /^(\s*)buildToolsVersion\s+(['"][\w.-]+['"]|rootProject\.ext\.\w+|[\w.]+)/m, replace: '$1buildToolsVersion = $2' },
    { name: 'ignoreAssetsPattern', regex: /^(\s*)ignoreAssetsPattern\s+(['"][^'"]+['"])/m, replace: '$1ignoreAssetsPattern = $2' },
    { name: 'minifyEnabled', regex: /^(\s*)minifyEnabled\s+(\w+)/m, replace: '$1minifyEnabled = $2' },
    { name: 'shrinkResources', regex: /^(\s*)shrinkResources\s+(\w+)/m, replace: '$1shrinkResources = $2' },
    { name: 'crunchPngs', regex: /^(\s*)crunchPngs\s+(\w+)/m, replace: '$1crunchPngs = $2' },
    { name: 'testInstrumentationRunner', regex: /^(\s*)testInstrumentationRunner\s+(['"][\w.]+['"])/m, replace: '$1testInstrumentationRunner = $2' },
    { name: 'canBePublished', regex: /^(\s*)canBePublished\s+(\w+)/m, replace: '$1canBePublished = $2' },
    { name: 'ndkPath', regex: /^(\s*)ndkPath\s+([\w.]+)/m, replace: '$1ndkPath = $2' },
    { name: 'buildConfig', regex: /^(\s*)buildConfig\s+(\w+)/m, replace: '$1buildConfig = $2' },
    { name: 'prefab', regex: /^(\s*)prefab\s+(\w+)/m, replace: '$1prefab = $2' },
    { name: 'compose', regex: /^(\s*)compose\s+([\w.]+)/m, replace: '$1compose = $2' },
    { name: 'prefabPublishing', regex: /^(\s*)prefabPublishing\s+(\w+)/m, replace: '$1prefabPublishing = $2' },
    { name: 'abortOnError', regex: /^(\s*)abortOnError\s+(\w+)/m, replace: '$1abortOnError = $2' },
    { name: 'compileSdkVersion', regex: /^(\s*)compileSdkVersion\s+([\w.\(\)'"]+)/m, replace: '$1compileSdk = $2' },
    { name: 'sourceCompatibility', regex: /^(\s*)sourceCompatibility\s+([\w.]+)/m, replace: '$1sourceCompatibility = $2' },
    { name: 'targetCompatibility', regex: /^(\s*)targetCompatibility\s+([\w.]+)/m, replace: '$1targetCompatibility = $2' },
    { name: 'signingConfig', regex: /^(\s*)signingConfig\s+(signingConfigs\.[\w.]+)/m, replace: '$1signingConfig = $2' }
];

function walkDir(dir, callback) {
    if (!fs.existsSync(dir)) return;
    fs.readdirSync(dir).forEach(f => {
        let dirPath = path.join(dir, f);
        if (f === 'node_modules' && dir !== path.join(__dirname, '..')) return;
        if (f === '.git' || f === 'build' || f === '.cxx') return;
        let isDirectory = fs.statSync(dirPath).isDirectory();
        isDirectory ? walkDir(dirPath, callback) : callback(path.join(dir, f));
    });
}

console.log('🚀 AURA: Starting Precise Line-By-Line Gradle Repair...');

const projectRoot = path.join(__dirname, '..');
walkDir(projectRoot, (filePath) => {
    if (filePath.endsWith('build.gradle')) {
        let content = fs.readFileSync(filePath, 'utf8');
        let lines = content.split(/\r?\n/);
        let modified = false;

        let newLines = lines.map(line => {
            let newLine = line;
            patterns.forEach(p => {
                if (newLine.match(p.regex)) {
                    // Stricter check: If it has '=', skip
                    if (!newLine.includes('=')) {
                        newLine = newLine.replace(p.regex, p.replace);
                        modified = true;
                    }
                }
            });
            return newLine;
        });

        if (modified) {
            fs.writeFileSync(filePath, newLines.join('\n'), 'utf8');
            console.log(`✅ Precision Fixed: ${path.relative(projectRoot, filePath)}`);
        }
    }
});

console.log('✨ AURA: Precise Repair Complete.');
