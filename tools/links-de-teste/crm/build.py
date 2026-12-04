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
.tk{position:fixed;right:16px;bottom:16px;z-index:80;display:grid;justify-items:end;gap:10px;max-width:calc(100vw - 32px)}
.tk-fab{display:flex;align-items:center;gap:8px;min-height:40px;padding:0 16px;border-radius:99px;border:1px solid #3f7a17;background:#14210bf2;color:#b6ff3b;font:inherit;font-weight:800;font-size:13px;cursor:pointer;box-shadow:0 8px 30px #0009}
.tk-panel{width:340px;max-width:100%;max-height:calc(100vh - 90px);overflow:auto;padding:16px;border-radius:18px;border:1px solid #2b3823;background:#0b0e0af7;color:#eef3ea;display:grid;gap:12px;box-shadow:0 20px 60px #000c;font-size:13.5px}
.tk-head{display:flex;justify-content:space-between;align-items:center}
.tk-who{display:flex;gap:8px;align-items:center;margin:0;padding:8px 10px;border-radius:10px;background:#14210b;color:#b6ff3b;font-weight:700}
.tk-steps{margin:0;padding-left:18px;display:grid;gap:4px;color:#a9b8a0;line-height:1.45}
.tk-steps b{color:#eef3ea}
.tk-group{display:grid;gap:6px}
.tk-group small{color:#a9b8a0;font-weight:700;font-size:11.5px;text-transform:uppercase;letter-spacing:.04em}
.tk-group button{display:flex;justify-content:space-between;gap:8px;align-items:center;text-align:left;padding:9px 12px;border-radius:10px;border:1px solid #2b3823;background:#0f140d;color:#eef3ea;font:inherit;font-weight:650;cursor:pointer}
.tk-group button:hover{border-color:#b6ff3b}
.tk-group em{font-style:normal;color:#a9b8a0;font-size:12px;font-weight:600}
.tk-code{margin:0;color:#a9b8a0}.tk-code b{color:#b6ff3b;letter-spacing:.15em}
.tk-foot{display:flex;gap:8px;justify-content:space-between}
.tk-btn{min-height:34px;padding:0 12px;border-radius:10px;border:1px solid #2b3823;background:transparent;color:#eef3ea;font:inherit;font-weight:700;font-size:12.5px;cursor:pointer}
.tk-btn.danger{color:#ffb4a8;border-color:#5a2a24}
@media (max-width:860px){.tk{bottom:16px;right:12px}body:has(.pn-side) .tk,body:has(.cl-app) .tk{bottom:84px}.tk-fab{min-height:36px;padding:0 12px}}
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
