// Explicit opt-in, browser-local counters; no network, IDs, URLs or timestamps.
const KEY="repo-assistant-usage-v1";
const NAMES=["pageLoads","auditsReturned","workflowsReturned","reportDownloads"];
const empty=()=>Object.fromEntries(NAMES.map(k=>[k,0]));
export function usage(storage){
  function read(){
    try{
      const raw=JSON.parse(storage.getItem(KEY)||"null");
      if(!raw||raw.enabled!==true)return null;
      return Object.fromEntries(NAMES.map(k=>[k,Number.isSafeInteger(raw.counts?.[k])&&raw.counts[k]>=0?raw.counts[k]:0]));
    }catch{return null;}
  }
  function write(counts){try{storage.setItem(KEY,JSON.stringify({enabled:true,counts}));return true;}catch{return false;}}
  return {
    read,
    enable:()=>read()!==null||write(empty()),
    reset:()=>{try{storage.removeItem(KEY);return true;}catch{return false;}},
    count:(name)=>{if(!NAMES.includes(name))return false;const counts=read();if(!counts)return false;counts[name]=Math.min(Number.MAX_SAFE_INTEGER,counts[name]+1);return write(counts);}
  };
}
