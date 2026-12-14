import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
const req=createRequire(import.meta.url);
const {build}=await import(pathToFileURL(createRequire(req.resolve('vitest')).resolve('vite')));
const outDir=resolve(process.argv[2],'site');
await build({configFile:false,publicDir:false,resolve:{alias:{'@':resolve('src')}},
 define:{'process.env.NEXT_PUBLIC_API_URL':JSON.stringify('http://127.0.0.1:28181'),'process.env':'{}'},
 worker:{format:'es'},build:{outDir,emptyOutDir:false,minify:false,rollupOptions:{input:resolve('scripts/btc-qual-browser.js'),output:{entryFileNames:'app.js'}}}});
writeFileSync(resolve(outDir,'index.html'),'<script type=module src=/app.js></script>');
