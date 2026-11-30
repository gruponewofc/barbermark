import sys,base64,subprocess,os
S=sys.argv[1]; R='/home/user/barbermark/'
esb=R+'node_modules/.pnpm/esbuild@0.27.3/node_modules/esbuild/bin/esbuild'
subprocess.run([esb,'entry.tsx','--bundle','--minify','--format=iife','--jsx=automatic','--define:process.env.NODE_ENV="production"','--loader:.css=css','--alias:next/link=./link-shim.tsx','--outdir=out'],cwd=S+'/crm',check=True,env={**os.environ,'NODE_PATH':R+'node_modules'})
js=open(S+'/crm/out/entry.js').read()
css=open(R+'app/globals.css').read()+'\n'+open(S+'/crm/out/entry.css').read()
uri='data:image/png;base64,'+base64.b64encode(open(R+'public/logo-green.png','rb').read()).decode()
js=js.replace('"/logo-green.png"','"'+uri+'"')
assert '/logo-green.png' not in js
js=js.replace('</script','<\\/script')
extra=''':root{color-scheme:dark}body{background:#000}
.painel-head{top:env(safe-area-inset-top,0px)}
.painel-wrap{width:auto;max-width:1180px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
'''
html=f'''<title>Barbermark CRM</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter:wght@400;600;700;800;900&display=swap">
<style>{css}{extra}</style>
<div id="root"></div>
<script>{js}</script>
'''
open(S+'/barbermark-crm.html','w').write(html); print('ok',len(html))
