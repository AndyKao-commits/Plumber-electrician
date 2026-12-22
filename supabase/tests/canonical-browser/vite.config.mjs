import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const root=path.dirname(fileURLToPath(import.meta.url))
if(process.env.GITHUB_ACTIONS!=='true'||!process.env.RUNNER_TEMP||!process.env.CANONICAL_BROWSER_DIST||
 process.env.VITE_CANONICAL_WORKSPACE_CI!=='true'||process.env.VITE_DEPLOYMENT_ENV!=='ci-canonical'||process.env.VITE_SUPABASE_URL!=='http://127.0.0.1:54321'||!process.env.VITE_SUPABASE_ANON_KEY||
 !path.resolve(process.env.CANONICAL_BROWSER_DIST).startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep))throw Error('CI fixture only')
export default defineConfig({root,publicDir:path.resolve(root,"../../../public"),resolve:{alias:{"@":path.resolve(root,"../../../src")}},build:{outDir:process.env.CANONICAL_BROWSER_DIST,emptyOutDir:true,rollupOptions:{input:{fixture:path.join(root,"index.html"),app:path.join(root,"app.html")}}}})
