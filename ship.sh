set -e
cd "$(dirname "$0")"
VER=$(node -p "require('./package.json').version")
python3 build-app.py
rm -rf dist
npx electron-builder --win dir --x64 > /tmp/eb.log 2>&1
printf 'owner: elkz\nrepo: Tracklight\nprovider: github\nupdaterCacheDirName: tracklight-updater\n' > dist/win-unpacked/resources/app-update.yml
node seticon.js
if command -v makensis >/dev/null; then makensis -V2 -DVER=$VER installer.nsi
else N=~/.cache/electron-builder/nsis/nsis-3.0.4.1; NSISDIR=$N $N/linux/makensis -V2 -DVER=$VER installer.nsi; fi
EXE=dist/Tracklight-Setup-$VER.exe
node -e "require('app-builder-lib/out/targets/blockmap/blockmap').buildBlockMap(process.argv[1],'gzip',process.argv[1]+'.blockmap').then(()=>console.log('blockmap ok'))" $EXE
node -e "
const fs=require('fs'),c=require('crypto');const f='$EXE',n=f.split('/').pop();const b=fs.readFileSync(f);
const sha=c.createHash('sha512').update(b).digest('base64');
fs.writeFileSync('dist/latest.yml',\`version: $VER\nfiles:\n  - url: \${n}\n    sha512: \${sha}\n    size: \${b.length}\npath: \${n}\nsha512: \${sha}\nreleaseDate: '\${new Date().toISOString()}'\n\`)"
cat dist/latest.yml
ls -la dist
