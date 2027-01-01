const rules=[["PR-006",/^\s*(?:(?:[\w.]+\s*=\s*|return\s+))?(?:eval|exec)\s*\(/],["PR-007",/^\s*(?:[\w.]+\s*=\s*)?pickle\.loads?\s*\(/],["PR-008",/^\s*[\w$.]+\.innerHTML\s*=/]];
const hunk=/^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/;
export function reviewDiff(rows){
  let eligible=0,reviewed=0,skipped=0;const findings=[];
  for(const row of rows){
    const path=row.filename,patch=row.patch,py=path.toLowerCase().endsWith(".py");
    if(row.status==="removed"||! /\.(py|js|mjs|ts|jsx|tsx)$/i.test(path))continue;
    eligible++;if(eligible>20||typeof patch!=="string"||patch.length>32768||!hunk.test(patch)){skipped++;continue;}
    let line=null,remain=0,valid=true;const hits=[];
    for(const raw of patch.split("\n")){
      const h=hunk.exec(raw);
      if(h){if(remain){valid=false;break;}line=Number(h[1]);remain=h[2]===undefined?1:Number(h[2]);continue;}
      if(line===null){valid=false;break;}
      if(raw.startsWith("+")||raw.startsWith(" ")){
        if(--remain<0){valid=false;break;}
        if(raw.startsWith("+"))for(const [code,pattern] of rules){if((code==="PR-007"&&!py)||(code==="PR-008"&&py))continue;if(pattern.test(raw.slice(1))&&hits.length<20)hits.push({code,path,line,priority:"high"});}
        line++;
      }else if(!raw.startsWith("-")&&raw!=="\\ No newline at end of file"&&raw!==""){valid=false;break;}
    }
    if(!valid||remain){skipped++;continue;}reviewed++;findings.push(...hits);
  }
  return {eligible,reviewed,skipped,findings:findings.slice(0,30),omitted:Math.max(0,findings.length-30)};
}
