// 테스트 공용 도우미 (SPEC §11.1). 키와 배포 ID는 출력과 오류에 남기지 않는다.
const fs = require('fs');
const http = require('http');
const path = require('path');
const { randomUUID } = require('crypto');

const ROOT = path.join(__dirname, '..');

function link() {
  let text;
  try {
    text = fs.readFileSync(path.join(ROOT, '.practice-link'), 'utf8');
  } catch {
    console.error('저장소 루트에 .practice-link 파일이 필요합니다. 한 줄, d=<배포 ID>&k=<키>');
    process.exit(1);
  }
  const p = new URLSearchParams(text.trim());
  return { d: p.get('d'), k: p.get('k') };
}

async function api(body) {
  const { d, k } = link();
  let text;
  try {
    const res = await fetch(`https://script.google.com/macros/s/${d}/exec`, {
      method: 'POST',
      body: JSON.stringify('k' in body ? body : { k, ...body }),
      signal: AbortSignal.timeout(60000),
    });
    text = await res.text();
  } catch (e) {
    throw new Error('네트워크 오류: ' + ((e.cause && e.cause.code) || e.name));
  }
  try {
    return JSON.parse(text);
  } catch {
    // 구글 오류 페이지는 앞이 스타일뿐이라 태그를 걷어낸 글자의 앞부분을 붙인다
    const seen = text.replace(/<(style|script)[\s\S]*?<\/\1>|<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
    throw new Error('JSON이 아닌 응답: ' + seen.split(d).join('<d>').split(k).join('<k>').slice(0, 200));
  }
}

async function hook(name, tab, args) {
  for (let i = 1; ; i++) {
    const res = await api({ hook: name, t: tab, args });
    // busy는 실행되지 않은 것이라 다시 보내도 안전하다
    if (res.error !== 'busy' || i === 8) return res;
    await new Promise((r) => setTimeout(r, i * 1000));
  }
}

async function mustHook(name, tab) {
  const res = await hook(name, tab);
  if (!res.ok) throw new Error(`${name} 실패: ${res.error}`);
}

async function newTab() {
  const tab = 't-' + randomUUID().slice(0, 8);
  await mustHook('tab.new', tab);
  return tab;
}

const dropTab = (tab) => mustHook('tab.drop', tab);

const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png',
};

async function serve(port = 0) {
  const server = http.createServer((req, res) => {
    const send = (code, type, data) => { res.writeHead(code, { 'Content-Type': type }); res.end(data); };
    const notFound = () => send(404, 'text/plain', 'not found');
    let name;
    try { name = decodeURIComponent(req.url.split(/[?#]/)[0]); } catch { return notFound(); }
    if (name === '/_bare') return send(200, TYPES['.html'], '<!doctype html><meta charset="utf-8"><script src="/sync.js"></script>');
    let file;
    // 실제 이름으로 바꿔서 본다. 윈도우 짧은 이름(PRACTI~1)으로도 점 파일이 열리기 때문
    try { file = fs.realpathSync.native(path.join(ROOT, name === '/' ? 'index.html' : name)); } catch { return notFound(); }
    const rel = path.relative(fs.realpathSync.native(ROOT), file);
    // 저장소 밖(..)과 점으로 시작하는 파일(.practice-link, .git)은 내주지 않는다
    if (path.isAbsolute(rel) || rel.split(path.sep).some((s) => s.startsWith('.'))) return notFound();
    fs.readFile(file, (err, data) => (err ? notFound() : send(200, TYPES[path.extname(file)] || 'application/octet-stream', data)));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, '127.0.0.1', resolve));
  return {
    url: `http://localhost:${server.address().port}`,
    close: () => new Promise((resolve) => { server.close(resolve); server.closeAllConnections(); }),
  };
}

function appUrl(page, { role, tab, k } = {}) {
  const real = link();
  const p = new URLSearchParams({ d: real.d, k: k === undefined ? real.k : k });
  if (role) p.set('r', role);
  if (tab) p.set('t', tab);
  return `${page}#${p}`;
}

module.exports = { link, api, hook, newTab, dropTab, serve, appUrl };
