import sys,base64,subprocess,os
S=sys.argv[1]; R='/home/user/barbermark/'
esb=R+'node_modules/.pnpm/esbuild@0.27.3/node_modules/esbuild/bin/esbuild'
subprocess.run([esb,'entry.tsx','--bundle','--minify','--format=iife','--jsx=automatic','--define:process.env.NODE_ENV="production"','--loader:.css=css','--outdir=out'],cwd=S+'/preview',check=True,env={**os.environ,'NODE_PATH':R+'node_modules'})
js=open(S+'/preview/out/entry.js').read()
css=open(R+'app/globals.css').read()+'\n'+open(S+'/preview/out/entry.css').read()
for name in ['logo-green.png','symbol-green.png']:
    uri='data:image/png;base64,'+base64.b64encode(open(R+'public/'+name,'rb').read()).decode()
    js=js.replace('"/'+name+'"','"'+uri+'"'); css=css.replace('/'+name,uri)
assert '/logo-green.png' not in js
js=js.replace('</script','<\\/script')
extra=open(S+'/preview/extra.css').read()
html=f'''<title>Barbermark</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap">
<style>{css}{extra}</style>
<div id="root"></div>
<div class="preview-pill" role="note"><i></i>Versão de teste: as respostas ficam salvas aqui. O aviso por e-mail funciona no site oficial.</div>
<script>{js}</script>
'''
open(S+'/barbermark-site.html','w').write(html); print('ok', len(html))
