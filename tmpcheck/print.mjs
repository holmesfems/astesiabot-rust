// 画像を縮めずログに出す（成果物の置き場に届かない環境から見るため）。
import fs from "node:fs"; const pick=new RegExp(process.argv[3] ?? "\\.jpe?g$");
for (const f of fs.readdirSync(process.argv[2])) if (pick.test(f)) { const d=fs.readFileSync(process.argv[2]+"/"+f).toString("base64"); for (let i=0;i<d.length;i+=6000) console.log("IMG|"+f+"|"+d.slice(i,i+6000)+"|"); }
