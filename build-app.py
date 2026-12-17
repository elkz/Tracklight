# Builds app/index.html from src/app.html: inlines jsmediatags and bundles the Figtree font for offline use.
import shutil, os
root = os.path.dirname(os.path.abspath(__file__))
os.chdir(root)
src = open('src/app.html', encoding='utf-8').read()
lib = open('node_modules/jsmediatags/dist/jsmediatags.min.js', encoding='utf-8').read().replace('</script', '<\\/script')
os.makedirs('app/fonts', exist_ok=True)
ff = ''
FONTS = {'Figtree': ('figtree', (400, 500, 600, 700, 800, 900)), 'Barlow Condensed': ('barlow-condensed', (500, 600, 700, 800)), 'Barlow': ('barlow', (400, 500, 600, 700)),
         'Archivo': ('archivo', (400, 500, 600, 700, 800, 900)), 'Inter': ('inter', (400, 500, 600, 700, 800)), 'Space Grotesk': ('space-grotesk', (500, 600, 700)),
         'Manrope': ('manrope', (400, 500, 600, 700, 800)), 'DM Sans': ('dm-sans', (400, 500, 600, 700, 800, 900)), 'IBM Plex Sans': ('ibm-plex-sans', (400, 500, 600, 700)),
         'Playfair Display': ('playfair-display', (400, 500, 600, 700, 800, 900)), 'JetBrains Mono': ('jetbrains-mono', (400, 500, 600, 700, 800)), 'Roboto': ('roboto', (400, 500, 700, 900))}
for fam, (pkg, weights) in FONTS.items():
    for w in weights:
        f = f'{pkg}-latin-{w}-normal.woff2'
        shutil.copy(f'node_modules/@fontsource/{pkg}/files/{f}', 'app/fonts/' + f)
        ff += f"@font-face{{font-family:'{fam}';font-style:normal;font-weight:{w};font-display:swap;src:url(fonts/{f}) format('woff2')}}\n"
link = '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">'
assert link in src
out = src.replace(link, '<style>' + ff + '</style>').replace('/*@@TAGS@@*/', lib)
# Content-Security-Policy: only Tracklight's own two scripts may run (by hash); nothing injected can execute,
# and the page can't load plugins, frames or remote code.
import re, hashlib, base64
hashes = ["'sha256-" + base64.b64encode(hashlib.sha256(m.encode('utf-8')).digest()).decode() + "'" for m in re.findall(r'<script>([\s\S]*?)</script>', out)]
assert len(hashes) == 2, len(hashes)
assert not re.search(r'\son[a-z]+="', out), 'inline event handler found'
csp = ("default-src 'none'; script-src " + ' '.join(hashes) + "; style-src 'unsafe-inline' file:; img-src file: data: blob: https: http:; "
       "media-src file: blob: data:; font-src file: data:; connect-src file: data: blob:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-src 'none'; worker-src 'none'")
out = out.replace('<meta charset="utf-8">', '<meta charset="utf-8">\n<meta http-equiv="Content-Security-Policy" content="' + csp + '">', 1)
open('app/index.html', 'w', encoding='utf-8').write(out)
print('built app/index.html')
