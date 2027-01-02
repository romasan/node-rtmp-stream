// Local UI fixture only: never forwards requests or pixels to production.
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const protobuf = require('protobufjs');
const { createCanvas } = require('canvas');
const root = path.resolve(__dirname, '../dist');
const schema = protobuf.Root.fromJSON(require('../../../shared/ws-schema.json')).lookupType('rtmpstream.WsMessage');
const canvas = createCanvas(64, 64), context = canvas.getContext('2d');
context.fillStyle = '#fff'; context.fillRect(0,0,64,64);
for (let x=0; x<64; x++) for (let y=0; y<64; y++) {
    if ((x-32)**2+(y-32)**2 < 600) { context.fillStyle = `hsl(${x*5} 70% ${40+y/2}%)`; context.fillRect(x,y,1,1); }
}
const image = canvas.toBuffer('image/png');
const helper = `
let authorized = false;
let authCallback;
window.Twitch = { ext: { viewer: { opaqueId: 'Ufixture' },
 onAuthorized(callback) { authCallback=callback; callback({ token: 'fixture' }); }, onVisibilityChanged() {}, onContext() {}, onError() {},
 actions: { requestIdShare() { authorized=true; authCallback({ token: 'linked-fixture' }); } }
} };
const originalFetch = window.fetch.bind(window);
window.fetch = (url, options) => originalFetch(String(url).replace('https://api.pixelbattles.ru', location.origin), options);
window.WebSocket = class {
 readyState=1;
 constructor() { setTimeout(async () => { this.onopen?.(); const res=await originalFetch('/frame?authorized='+authorized); this.onmessage?.({data: await res.arrayBuffer()}); },20); }
 close() { this.readyState=3; this.onclose?.(); }
 send(bytes) {
  if (bytes.length === 1) { this.onmessage?.({data:new Uint8Array([7]).buffer}); return; }
  originalFetch('/place', {method:'POST', body:bytes}).then(res=>res.arrayBuffer()).then(data=>this.onmessage?.({data}));
 }
};
`;
const server = http.createServer(async (req,res) => {
    const url = new URL(req.url,'http://localhost');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob:; connect-src 'self'; font-src 'self'; object-src 'none'");
    if (url.pathname === '/helper.js') { res.setHeader('Content-Type','text/javascript'); res.end(helper); return; }
    if (url.pathname === '/twitch/session') { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({ticket:'a'.repeat(64)})); return; }
    if (url.pathname === '/frame') {
        res.end(Buffer.from(schema.encode({init:{name:'日本語😀',isAuthorized:url.searchParams.get('authorized') === 'true', canvas:{width:64,height:64,shiftX:10,shiftY:-5,colorScheme:'truecolor'},needAuthorize:true}}).finish())); return;
    }
    if (url.pathname === '/canvas.png') { res.setHeader('Content-Type','image/png'); res.end(image); return; }
    if (url.pathname === '/twitch/pix') { res.setHeader('Content-Type','application/json'); res.end(JSON.stringify({color:'#00aa00',name:'日本語😀',area:'twitch',time:1000})); return; }
    if (url.pathname === '/place') {
        const chunks=[]; for await (const chunk of req) chunks.push(chunk);
        const command=schema.decode(Buffer.concat(chunks));
        res.end(Buffer.from(schema.encode({placePixelResult:{requestId:command.placePixel.requestId,status:'ok'}}).finish())); return;
    }
    const relative = url.pathname === '/' ? 'index.html' : url.pathname.replace(/^\//,'');
    const file=path.resolve(root, relative);
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file)) {res.statusCode=404;res.end();return;}
    res.setHeader('Content-Type', ({'.html':'text/html','.js':'text/javascript','.css':'text/css','.ttf':'font/ttf','.png':'image/png'})[path.extname(file)] || 'application/octet-stream');
    let content=fs.readFileSync(file);
    if (file.endsWith('.html')) content=content.toString().replace('https://extension-files.twitch.tv/helper/v1/twitch-ext.min.js','/helper.js');
    res.end(content);
});
server.listen(1422, '127.0.0.1', () => console.log('Twitch UI fixture: http://127.0.0.1:1422 (no production traffic)'));
