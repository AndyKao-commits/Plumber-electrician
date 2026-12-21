import {defineConfig} from 'vite'
import {fileURLToPath} from 'node:url'
import path from 'node:path'
const root=path.dirname(fileURLToPath(import.meta.url))
if(process.env.GITHUB_ACTIONS!=='true'||!process.env.RUNNER_TEMP||!process.env.CANONICAL_BROWSER_DIST||
 !path.resolve(process.env.CANONICAL_BROWSER_DIST).startsWith(path.resolve(process.env.RUNNER_TEMP)+path.sep))throw Error('CI fixture only')
export default defineConfig({root,publicDir:false,resolve:{alias:{"@":path.resolve(root,"../../../src")}},build:{outDir:process.env.CANONICAL_BROWSER_DIST,emptyOutDir:true}})
