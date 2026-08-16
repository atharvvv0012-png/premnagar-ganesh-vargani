const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { URL } = require("url");

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || "0.0.0.0";
const DATA_DIR = path.join(__dirname, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");
const PUBLIC_DIR = path.join(__dirname, "public");
const MAX_BODY = 12 * 1024 * 1024;

fs.mkdirSync(DATA_DIR, { recursive: true });

const defaultDb = {
  settings: {
    mandalName: "Premnagar Ganesh Utsav Mandal",
    language: "mr",
    qrDataUrl: "",
    adminName: process.env.ADMIN_NAME || "Mandal Admin",
    adminPinHash: sha256(process.env.ADMIN_PIN || "1234")
  },
  members: [],
  transactions: [],
  paymentRequests: [],
  notices: [],
  notes: "",
  sessions: {}
};

function sha256(v) { return crypto.createHash("sha256").update(String(v)).digest("hex"); }
function uid(prefix="id") { return prefix + "_" + crypto.randomBytes(8).toString("hex"); }
function now() { return new Date().toISOString(); }
function money(n) { return Number(n || 0); }

function loadDb() {
  if (!fs.existsSync(DB_FILE)) {
    fs.writeFileSync(DB_FILE, JSON.stringify(defaultDb, null, 2));
    return structuredClone(defaultDb);
  }
  try {
    const db = JSON.parse(fs.readFileSync(DB_FILE, "utf8"));
    db.settings ||= {};
    db.members ||= [];
    db.transactions ||= [];
    db.paymentRequests ||= [];
    db.notices ||= [];
    db.sessions ||= {};
    db.notes ||= "";
    return db;
  } catch {
    return structuredClone(defaultDb);
  }
}
let db = loadDb();
function saveDb() { fs.writeFileSync(DB_FILE, JSON.stringify(db, null, 2)); }

function json(res, code, data) {
  res.writeHead(code, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "Access-Control-Allow-Origin": "*"
  });
  res.end(JSON.stringify(data));
}
function text(res, code, body, type="text/plain; charset=utf-8") {
  res.writeHead(code, {"Content-Type": type});
  res.end(body);
}
function parseBody(req) {
  return new Promise((resolve, reject) => {
    let raw = "";
    req.on("data", c => {
      raw += c;
      if (raw.length > MAX_BODY) { reject(new Error("Body too large")); req.destroy(); }
    });
    req.on("end", () => {
      try { resolve(raw ? JSON.parse(raw) : {}); } catch { reject(new Error("Invalid JSON")); }
    });
    req.on("error", reject);
  });
}
function bearer(req) {
  const h = req.headers.authorization || "";
  return h.startsWith("Bearer ") ? h.slice(7) : "";
}
function auth(req) {
  const token = bearer(req);
  const s = db.sessions[token];
  if (!s) return null;
  if (Date.now() - s.createdAt > 7 * 24 * 3600 * 1000) { delete db.sessions[token]; saveDb(); return null; }
  const member = s.role === "member" ? db.members.find(m => m.id === s.memberId) : null;
  return { token, role: s.role, name: s.name, member };
}
function requireAuth(req, res, role) {
  const a = auth(req);
  if (!a) { json(res, 401, {error:"Unauthorized"}); return null; }
  if (role && a.role !== role) { json(res, 403, {error:"Forbidden"}); return null; }
  return a;
}
function safeMember(m) {
  return { id:m.id, name:m.name, phone:m.phone, expected:m.expected, accountId:m.accountId, createdAt:m.createdAt };
}
function memberStats(memberId) {
  const m = db.members.find(x => x.id === memberId);
  const paid = db.transactions.filter(t => t.type==="contribution" && t.memberId===memberId)
    .reduce((a,t)=>a+money(t.amount),0);
  const expected = money(m?.expected);
  return { expected, paid, remaining: Math.max(0, expected-paid), percent: expected ? Math.min(100, Math.round(paid/expected*100)) : 0 };
}
function totals() {
  const collection = db.transactions.filter(t=>t.type==="contribution").reduce((a,t)=>a+money(t.amount),0);
  const expense = db.transactions.filter(t=>t.type==="expense").reduce((a,t)=>a+money(t.amount),0);
  return { collection, expense, balance: collection-expense, members: db.members.length };
}
function addNotice(target, title, body) {
  db.notices.unshift({id:uid("notice"), target, title, body, read:false, createdAt:now()});
}

function sendFile(res, file) {
  const ext = path.extname(file).toLowerCase();
  const types = {".html":"text/html; charset=utf-8",".js":"text/javascript; charset=utf-8",".css":"text/css; charset=utf-8",".json":"application/json"};
  if (!fs.existsSync(file)) return text(res,404,"Not found");
  text(res,200,fs.readFileSync(file),types[ext] || "application/octet-stream");
}

async function route(req,res) {
  const u = new URL(req.url, `http://${req.headers.host || "localhost"}`);
  if (req.method === "OPTIONS") {
    res.writeHead(204, {"Access-Control-Allow-Origin":"*","Access-Control-Allow-Headers":"Content-Type, Authorization","Access-Control-Allow-Methods":"GET,POST,PUT,DELETE,OPTIONS"});
    return res.end();
  }
  if (u.pathname === "/" || u.pathname === "/index.html") return sendFile(res,path.join(PUBLIC_DIR,"index.html"));
  if (u.pathname.startsWith("/static/")) return sendFile(res,path.join(PUBLIC_DIR,u.pathname.slice(8)));

  try {
    if (req.method==="GET" && u.pathname==="/health") return json(res,200,{ok:true,service:"premnagar-ganesh-vargani",time:now()});

    // Public settings / QR
    if (req.method==="GET" && u.pathname==="/api/public") {
      return json(res,200,{mandalName:db.settings.mandalName, qrDataUrl:db.settings.qrDataUrl, language:db.settings.language});
    }

    // Auth
    if (req.method==="POST" && u.pathname==="/api/auth/admin") {
      const b=await parseBody(req);
      if (sha256(b.pin||"")!==db.settings.adminPinHash) return json(res,401,{error:"Invalid admin PIN"});
      const token=crypto.randomBytes(32).toString("hex");
      db.sessions[token]={role:"admin",name:db.settings.adminName,createdAt:Date.now()};
      saveDb(); return json(res,200,{token,role:"admin",name:db.settings.adminName});
    }
    if (req.method==="POST" && u.pathname==="/api/auth/member") {
      const b=await parseBody(req);
      const m=db.members.find(x=>x.accountId.toUpperCase()===String(b.accountId||"").toUpperCase() && x.pinHash===sha256(b.pin||""));
      if (!m) return json(res,401,{error:"Invalid Member ID or PIN"});
      const token=crypto.randomBytes(32).toString("hex");
      db.sessions[token]={role:"member",name:m.name,memberId:m.id,createdAt:Date.now()};
      saveDb(); return json(res,200,{token,role:"member",name:m.name,memberId:m.id});
    }
    if (req.method==="POST" && u.pathname==="/api/auth/logout") {
      const t=bearer(req); if(t) delete db.sessions[t]; saveDb(); return json(res,200,{ok:true});
    }

    const a = auth(req);

    // Dashboard
    if (req.method==="GET" && u.pathname==="/api/dashboard") {
      if(!a) return json(res,401,{error:"Unauthorized"});
      if(a.role==="admin") return json(res,200,{role:"admin",name:a.name,totals:totals(),members:db.members.map(safeMember)});
      const st=memberStats(a.member.id);
      return json(res,200,{role:"member",name:a.name,member:safeMember(a.member),stats:st,totals:totals()});
    }

    // Admin members
    if (req.method==="POST" && u.pathname==="/api/admin/members") {
      if(!requireAuth(req,res,"admin")) return;
      const b=await parseBody(req);
      if(!b.name || !b.phone || !Number.isFinite(Number(b.expected))) return json(res,400,{error:"Name, phone and expected amount are required"});
      let accountId="PMR-"+Math.floor(1000+Math.random()*9000), pin=String(Math.floor(100000+Math.random()*900000));
      while(db.members.some(m=>m.accountId===accountId)) accountId="PMR-"+Math.floor(1000+Math.random()*9000);
      const m={id:uid("member"),name:String(b.name).trim(),phone:String(b.phone).trim(),expected:Number(b.expected),accountId,pinHash:sha256(pin),createdAt:now()};
      db.members.push(m); saveDb();
      return json(res,201,{member:safeMember(m),credentials:{accountId,pin}});
    }
    if (req.method==="GET" && u.pathname==="/api/admin/members") {
      if(!requireAuth(req,res,"admin")) return;
      return json(res,200,{members:db.members.map(m=>({...safeMember(m),stats:memberStats(m.id)}))});
    }

    // QR upload / settings
    if (req.method==="POST" && u.pathname==="/api/admin/qr") {
      if(!requireAuth(req,res,"admin")) return;
      const b=await parseBody(req);
      if(!String(b.dataUrl||"").startsWith("data:image/")) return json(res,400,{error:"Send a QR image data URL"});
      if(String(b.dataUrl).length>10*1024*1024) return json(res,413,{error:"QR image too large"});
      db.settings.qrDataUrl=b.dataUrl; saveDb(); return json(res,200,{ok:true});
    }

    // Contributions / expenses
    if (req.method==="POST" && u.pathname==="/api/admin/expense") {
      if(!requireAuth(req,res,"admin")) return;
      const b=await parseBody(req);
      if(!b.title || Number(b.amount)<=0) return json(res,400,{error:"Expense title and amount required"});
      db.transactions.push({id:uid("tx"),type:"expense",title:String(b.title),amount:Number(b.amount),category:String(b.category||"Other"),date:now(),by:a.name});
      saveDb(); return json(res,201,{ok:true});
    }
    if (req.method==="GET" && u.pathname==="/api/admin/transactions") {
      if(!requireAuth(req,res,"admin")) return;
      return json(res,200,{transactions:db.transactions.slice().reverse()});
    }

    // Payment submit
    if (req.method==="POST" && u.pathname==="/api/payments") {
      if(!a || a.role!=="member") return json(res,403,{error:"Member login required"});
      const b=await parseBody(req);
      const amount=Number(b.amount), ref=String(b.reference||"").trim();
      if(!(amount>0) || ref.length<4) return json(res,400,{error:"Amount and UPI reference are required"});
      if(db.paymentRequests.some(p=>p.reference.toLowerCase()===ref.toLowerCase())) return json(res,409,{error:"Reference already submitted"});
      const p={id:uid("pay"),memberId:a.member.id,amount,reference:ref,mode:"UPI",status:"pending",createdAt:now()};
      db.paymentRequests.unshift(p);
      addNotice("admin","New Vargani payment",`${a.name} submitted ₹${amount} with UPI reference ${ref}.`);
      saveDb(); return json(res,201,{payment:p});
    }
    if (req.method==="GET" && u.pathname==="/api/payments/mine") {
      if(!requireAuth(req,res,"member")) return;
      return json(res,200,{payments:db.paymentRequests.filter(p=>p.memberId===a.member.id)});
    }
    if (req.method==="GET" && u.pathname==="/api/admin/payments") {
      if(!requireAuth(req,res,"admin")) return;
      return json(res,200,{payments:db.paymentRequests.map(p=>({...p,member:db.members.find(m=>m.id===p.memberId)?.name||"Unknown"}))});
    }
    if (req.method==="POST" && u.pathname==="/api/admin/payments/verify") {
      if(!requireAuth(req,res,"admin")) return;
      const b=await parseBody(req); const p=db.paymentRequests.find(x=>x.id===b.id);
      if(!p) return json(res,404,{error:"Payment not found"});
      if(p.status!=="pending") return json(res,409,{error:"Payment already processed"});
      p.status=b.approve?"verified":"rejected"; p.verifiedAt=now(); p.verifiedBy=a.name;
      const m=db.members.find(x=>x.id===p.memberId);
      if(b.approve) {
        db.transactions.push({id:uid("tx"),type:"contribution",memberId:p.memberId,amount:p.amount,mode:"UPI",reference:p.reference,date:now(),by:a.name});
        addNotice(p.memberId,"Vargani verified",`Your payment of ₹${p.amount} has been verified.`);
      } else addNotice(p.memberId,"Vargani payment rejected",`Payment reference ${p.reference} was rejected. Please contact the mandal.`);
      saveDb(); return json(res,200,{payment:p,member: m?safeMember(m):null});
    }

    // Generic provider webhook. Set PAYMENT_WEBHOOK_SECRET in production.
    if (req.method==="POST" && u.pathname==="/api/payments/webhook") {
      const secret=process.env.PAYMENT_WEBHOOK_SECRET||"demo-webhook-secret";
      if((req.headers["x-webhook-secret"]||"")!==secret) return json(res,401,{error:"Invalid webhook secret"});
      const b=await parseBody(req);
      const ref=String(b.reference||b.utr||b.transactionId||"").trim(), amount=Number(b.amount);
      if(!ref || !(amount>0)) return json(res,400,{error:"reference/utr and amount required"});
      let p=db.paymentRequests.find(x=>x.reference.toLowerCase()===ref.toLowerCase() && x.status==="pending");
      if(p) {
        p.status="verified"; p.verifiedAt=now(); p.verifiedBy="Payment Webhook";
        db.transactions.push({id:uid("tx"),type:"contribution",memberId:p.memberId,amount,mode:"UPI",reference:ref,date:now(),by:"Payment Webhook"});
        addNotice(p.memberId,"Vargani received",`₹${amount} received and automatically verified.`);
      } else {
        const member=db.members.find(m=>m.accountId.toUpperCase()===String(b.memberId||"").toUpperCase());
        if(!member) return json(res,404,{error:"No matching member/payment request"});
        const newP={id:uid("pay"),memberId:member.id,amount,reference:ref,mode:"UPI",status:"verified",createdAt:now(),verifiedAt:now(),verifiedBy:"Payment Webhook"};
        db.paymentRequests.unshift(newP);
        db.transactions.push({id:uid("tx"),type:"contribution",memberId:member.id,amount,mode:"UPI",reference:ref,date:now(),by:"Payment Webhook"});
        addNotice(member.id,"Vargani received",`₹${amount} received and automatically verified.`);
        p=newP;
      }
      saveDb(); return json(res,200,{ok:true,payment:p});
    }

    // Notifications
    if (req.method==="GET" && u.pathname==="/api/notices") {
      if(!a) return json(res,401,{error:"Unauthorized"});
      const target=a.role==="admin"?"admin":a.member.id;
      return json(res,200,{notices:db.notices.filter(n=>n.target===target)});
    }
    if (req.method==="POST" && u.pathname==="/api/notices/read") {
      if(!a) return json(res,401,{error:"Unauthorized"});
      const b=await parseBody(req); const target=a.role==="admin"?"admin":a.member.id;
      db.notices.forEach(n=>{if(n.target===target)n.read=true}); saveDb(); return json(res,200,{ok:true});
    }

    // Notes
    if (req.method==="GET" && u.pathname==="/api/notes") {
      if(!a) return json(res,401,{error:"Unauthorized"}); return json(res,200,{notes:db.notes});
    }
    if (req.method==="POST" && u.pathname==="/api/notes") {
      if(!a) return json(res,401,{error:"Unauthorized"});
      const b=await parseBody(req); db.notes=String(b.notes||""); saveDb(); return json(res,200,{ok:true});
    }

    return json(res,404,{error:"API route not found"});
  } catch(e) {
    console.error(e);
    return json(res,500,{error:"Server error"});
  }
}

http.createServer(route).listen(PORT,HOST,()=>console.log(`Premnagar app running on http://${HOST==="0.0.0.0"?"localhost":HOST}:${PORT}`));
