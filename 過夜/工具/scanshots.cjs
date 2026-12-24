/* 把掃描清單裡名字符合的狀態拍成一張長圖：node scanshots.cjs out.png <regex>（W=寬度 H=高度） */
const H = require('../../常設檢查/lib/harness.cjs'), { execFileSync } = require('child_process');
(async () => {
  const [out, re] = process.argv.slice(2), W = +process.env.W || 390;
  const { srv, port } = await H.serve(H.ROOT + '/dist-harness'), b = await H.launch(), p = await b.newPage(), fs = [];
  for (const e of H.SCAN.filter(s => new RegExp(re).test(s.name))) {
    const r = await H.prepare(p, `http://127.0.0.1:${port}`, e, { width: W });
    const f = `/tmp/ss${fs.length}.png`; await p.screenshot({ path: f }); fs.push(f); console.log(fs.length, e.name, JSON.stringify(r ?? '').slice(0, 160));
  }
  await b.close(); srv.close();
  execFileSync('python3', ['-c', `import sys
from PIL import Image
a=[Image.open(f).convert('RGB') for f in sys.argv[2:]]
o=Image.new('RGB',(sum(i.width+12 for i in a),max(i.height for i in a)),'#888');x=0
for i in a: o.paste(i,(x,0));x+=i.width+12
o.save(sys.argv[1])`, out, ...fs]);
})();
