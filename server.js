const http=require('http'),fs=require('fs'),crypto=require('crypto');
const E=process.env,PORT=3000,MCP='https://api.canva.com/connect/v1/mcp';
const BASE=E.CODESPACE_NAME?`https://${E.CODESPACE_NAME}-${PORT}.${E.GITHUB_CODESPACES_PORT_FORWARDING_DOMAIN}`:`http://127.0.0.1:${PORT}`;
const REDIRECT=BASE+'/callback';
if(!E.ADMIN_PASSWORD){console.error('Set the ADMIN_PASSWORD secret first.');process.exit(1)}
let token,meta,pending,session,rpcId=0;
const b64=b=>b.toString('base64url');
async function getJSON(u,o){const r=await fetch(u,o),t=await r.text();if(!r.ok)throw Error(`${r.status} ${t.slice(0,300)}`);return JSON.parse(t)}
async function discover(){
  const res=await getJSON('https://api.canva.com/.well-known/oauth-protected-resource/connect/v1/mcp');
  meta=await getJSON(res.authorization_servers[0].replace(/\/$/,'')+'/.well-known/oauth-authorization-server');
  meta.scopes=(res.scopes_supported||[]).join(' ');
}
async function rpc(method,params,notify){
  const h={'Content-Type':'application/json',Accept:'application/json, text/event-stream',Authorization:'Bearer '+token};
  if(session)h['Mcp-Session-Id']=session;
  const id=notify?undefined:++rpcId;
  const r=await fetch(MCP,{method:'POST',headers:h,body:JSON.stringify({jsonrpc:'2.0',id,method,params})});
  if(r.status===401){token=null;throw Error('Sign in to Canva again.')}
  session=r.headers.get('mcp-session-id')||session;
  const t=await r.text();
  if(!r.ok)throw Error(`Canva ${r.status}: ${t.slice(0,300)}`);
  if(notify)return;
  const msgs=(r.headers.get('content-type')||'').includes('event-stream')?t.split('\n').filter(l=>l.startsWith('data:')).map(l=>JSON.parse(l.slice(5))):[JSON.parse(t)];
  const m=msgs.find(x=>x.id===id);
  if(!m||m.error)throw Error(m?m.error.message:'No reply from Canva');
  return m.result;
}
async function gemini(body){
  const model=E.GEMINI_MODEL||'gemini-flash-latest';
  const d=await getJSON(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,{method:'POST',headers:{'Content-Type':'application/json','x-goog-api-key':E.GEMINI_API_KEY},body:JSON.stringify(body)});
  return d.candidates[0].content;
}
async function outline({material,count}){
  const c=await gemini({contents:[{role:'user',parts:[{text:`Make a ${Number(count)||8}-slide presentation using only the material below. Reply as JSON: [{"title":"","points":["",""]}]. Keep points short.\n\n${material}`}]}],generationConfig:{responseMimeType:'application/json'}});
  return JSON.parse(c.parts.map(p=>p.text||'').join(''));
}
async function canvaAgent({slides,style}){
  if(!token)throw Error('Connect Canva first.');
  session=null;
  await rpc('initialize',{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name:'slide-studio',version:'1.0'}});
  await rpc('notifications/initialized',{},true);
  const allowed=['generate-design','create-design-from-candidate','get-design'];
  const tools=(await rpc('tools/list',{})).tools.filter(t=>allowed.includes(t.name));
  const contents=[{role:'user',parts:[{text:`Using the Canva tools, create one editable presentation. Style: ${style}. Use this outline exactly. Pick the best candidate yourself, save it as a design, then reply with its edit link.\n${JSON.stringify(slides)}`}]}];
  const log=[];
  for(let i=0;i<8;i++){
    const content=await gemini({contents,tools:[{functionDeclarations:tools.map(t=>({name:t.name,description:t.description,parametersJsonSchema:t.inputSchema}))}]});
    contents.push(content);
    const calls=(content.parts||[]).filter(p=>p.functionCall);
    if(!calls.length)return{log,answer:content.parts.map(p=>p.text||'').join('')};
    const parts=[];
    for(const {functionCall:f} of calls){
      if(!allowed.includes(f.name))throw Error('Blocked tool: '+f.name);
      log.push(f.name);
      const result=await rpc('tools/call',{name:f.name,arguments:f.args||{}});
      parts.push({functionResponse:{id:f.id,name:f.name,response:{result}}});
    }
    contents.push({role:'user',parts});
  }
  throw Error('The agent did not finish. Try again.');
}
const same=(a,b)=>crypto.timingSafeEqual(crypto.createHash('sha256').update(a).digest(),crypto.createHash('sha256').update(b).digest());
http.createServer(async(req,res)=>{
  const send=(code,body,type='application/json',h={})=>{res.writeHead(code,{'Content-Type':type,...h});res.end(type==='application/json'?JSON.stringify(body):body)};
  try{
    const pass=Buffer.from((req.headers.authorization||'').slice(6),'base64').toString().split(':').slice(1).join(':');
    if(!same(pass,E.ADMIN_PASSWORD))return send(401,'Admin only','text/plain',{'WWW-Authenticate':'Basic realm="Slide Studio"'});
    const url=new URL(req.url,BASE);
    if(url.pathname==='/')return send(200,fs.readFileSync(__dirname+'/index.html'),'text/html; charset=utf-8');
    if(url.pathname==='/connect'){
      await discover();
      pending={state:b64(crypto.randomBytes(16)),verifier:b64(crypto.randomBytes(48))};
      const u=new URL(meta.authorization_endpoint);
      u.search=new URLSearchParams({response_type:'code',client_id:E.CANVA_CLIENT_ID,redirect_uri:REDIRECT,state:pending.state,scope:meta.scopes,resource:MCP,code_challenge_method:'S256',code_challenge:b64(crypto.createHash('sha256').update(pending.verifier).digest())});
      return send(302,'','text/plain',{Location:u.href});
    }
    if(url.pathname==='/callback'){
      if(!pending||url.searchParams.get('state')!==pending.state||!url.searchParams.get('code'))throw Error('Canva sign-in failed. Try Connect again.');
      const t=await getJSON(meta.token_endpoint,{method:'POST',headers:{Authorization:'Basic '+Buffer.from(`${E.CANVA_CLIENT_ID}:${E.CANVA_CLIENT_SECRET}`).toString('base64'),'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'authorization_code',code:url.searchParams.get('code'),code_verifier:pending.verifier,redirect_uri:REDIRECT,resource:MCP})});
      token=t.access_token;pending=null;
      return send(302,'','text/plain',{Location:BASE+'/'});
    }
    if(req.method==='POST'&&req.headers['content-type']==='application/json'){
      let raw='';for await(const c of req){raw+=c;if(raw.length>2e6)throw Error('Material is too long.')}
      const body=JSON.parse(raw);
      if(url.pathname==='/api/outline')return send(200,await outline(body));
      if(url.pathname==='/api/canva')return send(200,await canvaAgent(body));
    }
    send(404,{error:'Not found'});
  }catch(e){send(500,{error:e.message})}
}).listen(PORT,()=>console.log(`Open ${BASE}\nCanva redirect URL: ${REDIRECT}`));
