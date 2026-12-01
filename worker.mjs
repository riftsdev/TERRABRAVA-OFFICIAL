import home from './index.html';

const releases = 'https://github.com/riftsdev/TERRABRAVA-V1/releases/download/';
const web = 'https://riftsdev.github.io/TERRABRAVA-V1/';
const privateHeaders = {'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer'};
const metricSQL = 'INSERT INTO counts(kind,version,file,n) VALUES(?,?,?,1) ON CONFLICT(kind,version,file) DO UPDATE SET n=n+1';
function cookieId(request) {
  return /(?:^|;\s*)__Host-tbvisit=([a-f0-9-]{36})(?:;|$)/.exec(request.headers.get('cookie') || '')?.[1];
}
function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
}
async function authorized(request,env) {
  if (!env.ADMIN_KEY || !env.ADMIN_KEY.length) return false;
  const creds = request.headers.get('authorization') || '';
  const expected = 'Basic ' + btoa('dono:'+env.ADMIN_KEY);
  const bytes = new TextEncoder();
  const [a,b] = await Promise.all([creds,expected].map(v=>crypto.subtle.digest('SHA-256',bytes.encode(v))));
  return crypto.subtle.timingSafeEqual(a,b);
}
async function dashboard(env) {
  const [visits,totals,files] = await env.DB.batch([
    env.DB.prepare('SELECT COUNT(*) AS n FROM visitors'),
    env.DB.prepare('SELECT kind,SUM(n) AS n FROM counts GROUP BY kind'),
    env.DB.prepare("SELECT version,file,n FROM counts WHERE kind='download' ORDER BY n DESC,version,file")
  ]);
  const t = Object.fromEntries(totals.results.map(r=>[r.kind,r.n]));
  const metrics = [['Visitantes únicos estimados',visits.results[0].n],['Visitas à página',t.view||0],['Downloads solicitados',t.download||0],['Aberturas do jogo web',t.web||0]];
  const rows = files.results.map(r=>'<tr><td>'+escapeHtml(r.file)+'</td><td>'+escapeHtml(r.version)+'</td><td>'+r.n+'</td></tr>').join('');
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Estatísticas · Terra Brava</title><style>*{box-sizing:border-box}body{margin:0;background:#141811;color:#f3f3df;font:16px/1.5 system-ui}main{max-width:900px;margin:auto;padding:30px 5vw}a{color:#ffbf73}h1{font-size:clamp(30px,6vw,52px);margin:.5em 0}section{display:grid;grid-template-columns:repeat(auto-fit,minmax(145px,1fr));gap:12px}article{background:#232a20;border-top:2px solid #cd9151;padding:14px;border-radius:8px}strong{display:block;font-size:32px}p,small{color:#bec7b6}table{width:100%;border-collapse:collapse}td,th{padding:9px 4px;text-align:left;border-bottom:1px solid #414638;overflow-wrap:anywhere}td:last-child,th:last-child{text-align:right}</style><main><a href="/">← Terra Brava</a><h1>Estatísticas</h1><section>${metrics.map(([s,n])=>'<article><strong>'+n+'</strong>'+s+'</article>').join('')}</section><h2>Downloads por arquivo</h2>${rows?'<table><thead><tr><th>Arquivo</th><th>Versão</th><th>Pedidos</th></tr></thead><tbody>'+rows+'</tbody></table>':'<p>Ainda não houve pedidos de download pelo site.</p>'}<p>O contador identifica navegadores por cookie. Recarregar conta outra visita. Um pedido registra o encaminhamento ao GitHub. A conclusão da transferência ocorre fora deste site.</p></main></html>`,{headers:{...privateHeaders,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"}});
}
async function resolveAsset(tag,name) {
  const api='https://api.github.com/repos/riftsdev/TERRABRAVA-V1/releases/tags/'+encodeURIComponent(tag);
  const r=await fetch(api,{headers:{'User-Agent':'TerraBrava-Downloads','Accept':'application/vnd.github+json'},cf:{cacheTtl:120,cacheEverything:true}});
  if (!r.ok) return r.status===404 ? false : null;
  const release=await r.json();
  return !release.draft && release.assets?.some(a=>a.name===name);
}
export default {
  async fetch(request,env,ctx) {
    const url=new URL(request.url);
    if (request.method!=='GET' && request.method!=='HEAD') return new Response(null,{status:405,headers:{Allow:'GET, HEAD'}});
    if (url.pathname==='/admin' || url.pathname==='/admin/') {
      if (!await authorized(request,env)) return new Response('Entre com a conta do proprietário.',{status:401,headers:{...privateHeaders,'WWW-Authenticate':'Basic realm="Terra Brava", charset="UTF-8"'}});
      return dashboard(env);
    }
    const count=request.method==='GET' && !/prefetch|prerender/i.test([request.headers.get('purpose'),request.headers.get('sec-purpose')].join(' '));
    const increment=(kind,version='',file='')=>env.DB.prepare(metricSQL).bind(kind,version,file);
    const save=op=>ctx.waitUntil(op.catch(()=>console.error('Falha ao registrar estatística')));
    if (url.pathname==='/' || url.pathname==='/index.html') {
      const headers={...privateHeaders,'Content-Type':'text/html; charset=utf-8'};
      if (count) {
        const existing=cookieId(request), id=existing||crypto.randomUUID();
        if(!existing) headers['Set-Cookie']='__Host-tbvisit='+id+'; Path=/; Max-Age=31536000; HttpOnly; Secure; SameSite=Lax';
        save(env.DB.batch([env.DB.prepare('INSERT OR IGNORE INTO visitors(id) VALUES(?)').bind(id),increment('view')]));
      }
      return new Response(request.method==='HEAD'?null:home,{headers});
    }
    let destination;
    if(url.pathname==='/jogar'){
      destination=web;
      if(count) save(increment('web').run());
    } else {
      const m=/^\/baixar\/([^/]+)\/([^/]+)$/.exec(url.pathname);
      if(!m) return new Response('Página não encontrada.',{status:404});
      let tag,name;
      try { [tag,name]=m.slice(1).map(decodeURIComponent); } catch {return new Response(null,{status:400});}
      if(!tag || !name || tag.length>200 || name.length>255 || [tag,name].some(v=>v==='.'||v==='..'||/[\\\x00-\x1f]/.test(v)) || name.includes('/')) return new Response(null,{status:400});
      const valid=await resolveAsset(tag,name).catch(()=>null);
      if(valid===false) return new Response('Arquivo indisponível.',{status:404});
      destination=releases+encodeURIComponent(tag)+'/'+encodeURIComponent(name);
      if(count && valid===true) save(increment('download',tag,name).run());
    }
    return new Response(null,{status:302,headers:{Location:destination,'Cache-Control':'no-store'}});
  }
};
