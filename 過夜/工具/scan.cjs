/* 只對名字符合的畫面跑全部畫面檢查：node scan.cjs <regex> [C1,C2..] */
const H=require('../../常設檢查/lib/harness.cjs');const re=new RegExp(process.argv[2]);const ids=(process.argv[3]||'C1,C2,C4,C5,C6,C18').split(',');
const F={C1:'C01_成員識別',C2:'C02_宣告與渲染尺寸',C4:'C04_不橫向捲動',C5:'C05_輸入框16px',C6:'C06_可點區',C18:'C18_黏住列不殘留位移'};
(async()=>{const {srv,port}=await H.serve((process.env.DIST||H.ROOT+'/dist-harness'));const b=await H.launch();const page=await b.newPage();const scan=H.SCAN.filter(s=>re.test(s.name));console.log(scan.length,'個狀態');
for(const id of ids){const m=require('../../常設檢查/'+F[id]+'.cjs');const r=await m.run({page,browser:b,base:'http://127.0.0.1:'+port,out:'/tmp',scan});const bad=r.rows.filter(x=>!x.ok&&x.where!=="全站"&&!x.where.startsWith("全站"));console.log(id,r.rows.length,'列 紅',bad.length);bad.slice(0,15).forEach(x=>console.log('  ✗',x.where,'|',x.element,'|',x.measured,'|',x.limit));}
await b.close();srv.close();})();
