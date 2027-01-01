import {readManifest} from "./intelligence.mjs";
const pathPattern=/^(?:node_modules\/(?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+\/)*node_modules\/((?:@[A-Za-z0-9_.-]+\/)?[A-Za-z0-9_.-]+)$/,versionPattern=/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;
export function parseLock(text){
  const data=JSON.parse(text);
  if(!data||![2,3].includes(data.lockfileVersion)||!data.packages||typeof data.packages!=="object"||Array.isArray(data.packages))throw Error("Unsupported npm lockfile.");
  const entries=[];let unsupported=0;
  for(const [path,e] of Object.entries(data.packages)){
    if(!path)continue;
    const m=path.length<=1024?pathPattern.exec(path):null;
    if(!m||!e||typeof e!=="object"||Array.isArray(e)||e.link||e.inBundle||(Object.hasOwn(e,"name")&&e.name!==m[1])||typeof e.version!=="string"||e.version.length>120||!versionPattern.test(e.version)||typeof e.resolved!=="string"||!e.resolved.startsWith("https://registry.npmjs.org/")||entries.length>=3000){unsupported++;continue;}
    entries.push({name:m[1],version:e.version,kind:"exact",ecosystem:"npm",scope:"lockfile"});
  }
  return {entries,unsupported};
}
export async function attachLock(deps,result,fetcher=fetch){
  const paths=new Set(result.manifestPaths||[]),path=["npm-shrinkwrap.json","package-lock.json"].find(p=>paths.has(p));
  if(!path){
    if(["pnpm-lock.yaml","yarn.lock","bun.lock","bun.lockb"].some(p=>paths.has(p))){deps.lockfile={path:null,status:"unsupported",entries:[],unsupported:null};deps.complete=false;}
    return deps;
  }
  try{deps.lockfile={path,status:"reviewed",...parseLock(await readManifest(result,path,fetcher))};if(deps.lockfile.unsupported)deps.complete=false;}
  catch{deps.lockfile={path,status:"unavailable",entries:[],unsupported:null};deps.complete=false;}
  return deps;
}
