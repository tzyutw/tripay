/* C4（不橫向捲動）拆成 12 份同時跑，一分多鐘：node 過夜/工具/c4_分開跑.cjs（不含後台 7 頁） */
const {spawn}=require('child_process'),H=require('../../常設檢查/lib/harness.cjs');
const L=H.SCAN.filter(s=>!s.q.startsWith('admin:')),N=4,esc=s=>s.replace(/[.*+?^${}()|[\]\\]/g,'\\$&');let left=0,rows=0,red=0;
for(const w of [375,390,430])for(let k=0;k<N;k++){left++;const g=L.filter((_,i)=>i%N===k);
let o='';const c=spawn('node',['過夜/工具/scan.cjs','^('+g.map(s=>esc(s.name)).join('|')+')$','C4'],{cwd:require('path').join(__dirname,'../..'),env:{...process.env,DIST:process.env.DIST||'dist-harness',C4_WIDTHS:String(w)}});
c.stdout.on('data',d=>o+=d);c.stderr.on('data',d=>o+=d);c.on('close',()=>{const m=o.match(/C4 (\d+) 列 紅 (\d+)/);if(m){rows+=+m[1];red+=+m[2];}else console.log('壞了',o.slice(-300));if(m&&+m[2])console.log(o.slice(0,800));if(!--left)console.log('共',L.length,'狀態×3 寬度，',rows,'列 紅',red);});}
