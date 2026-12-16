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
         'Playfair Display': ('playfair-display', (400, 500, 600, 700, 800, 900)), 'JetBrains Mono': ('jetbrains-mono', (400, 500, 600, 700, 800))}
for fam, (pkg, weights) in FONTS.items():
    for w in weights:
        f = f'{pkg}-latin-{w}-normal.woff2'
        shutil.copy(f'node_modules/@fontsource/{pkg}/files/{f}', 'app/fonts/' + f)
        ff += f"@font-face{{font-family:'{fam}';font-style:normal;font-weight:{w};font-display:swap;src:url(fonts/{f}) format('woff2')}}\n"
link = '<link rel="preconnect" href="https://fonts.googleapis.com">\n<link href="https://fonts.googleapis.com/css2?family=Figtree:wght@400;500;600;700;800;900&display=swap" rel="stylesheet">'
assert link in src
open('app/index.html', 'w', encoding='utf-8').write(src.replace(link, '<style>' + ff + '</style>').replace('/*@@TAGS@@*/', lib))
print('built app/index.html')
