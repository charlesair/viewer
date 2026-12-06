'use strict';
(() => {
  const status = document.getElementById('status');
  const detail = document.getElementById('detail');
  const placeholder = document.querySelector('main');
  const decoder = new TextDecoder();
  const documentHost = 'https://private-document-delivery-lc.fair-coati-6374.chatgpt.site';
  let serverOffset = 0;
  let pdfConfig;
  let documentSigner;
  let pdfBody;
  let refreshPdf;
  let onResumePdf;
  const files = new Map();
  const urls = new Map();
  let pages;
  let frame;
  let pdfBar;
  let documents;
  let displayed;
  let access;
  let requestVersion = 0;

  function readRoute() {
    const parts = location.hash.slice(1).split('/');
    return { key: parts[0], page: Number(parts[1] || 0), section: parts[2] || '' };
  }
  function message(title, description) {
    status.textContent = title;
    detail.textContent = description;
    placeholder.hidden = false;
  }
  function hideDocument() {
    frame?.remove();
    removePdf();
    pdfConfig = undefined;
    documentSigner = undefined;
    frame = undefined;
    displayed = undefined;
    access = undefined;
    files.clear();
    for (const url of urls.values()) URL.revokeObjectURL(url);
    urls.clear();
    document.title = document.querySelector('meta[property="og:title"]')?.content || 'Private viewer';
  }
  async function unlock(token) {
    const raw = Uint8Array.from(atob(token.replace(/-/g,'+').replace(/_/g,'/')+'='), c => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['decrypt']);
    const prefix = new TextEncoder().encode('viewer-delivery-v1');
    const material = new Uint8Array(prefix.length + raw.length);
    material.set(prefix);
    material.set(raw, prefix.length);
    const digest = await crypto.subtle.digest('SHA-256', material);
    const ticket = Array.from(new Uint8Array(digest), n => n.toString(16).padStart(2,'0')).join('');
    const response = await fetch('https://private-document-delivery-lc.fair-coati-6374.chatgpt.site/open', {
      method:'POST', headers:{'Content-Type':'text/plain'}, body:ticket, credentials:'omit', referrerPolicy:'no-referrer', cache:'no-store'
    });
    if (!response.ok) throw new Error('Resource unavailable');
    const clock = Number(response.headers.get('X-Viewer-Time'));
    if (clock > 0) serverOffset = clock*1000-Date.now();
    const envelope = new Uint8Array(await response.arrayBuffer());
    const clear = await crypto.subtle.decrypt({name:'AES-GCM', iv:envelope.subarray(0,12)}, key, envelope.subarray(12));
    const length = new DataView(clear).getUint32(0);
    const entries = JSON.parse(decoder.decode(new Uint8Array(clear,4,length)));
    let offset = 4 + length;
    const result = new Map();
    for (const [name, type, size] of entries) {
      result.set(name, {type, bytes:new Uint8Array(clear,offset,size)});
      offset += size;
    }
    return result;
  }
  function prepare(entries) {
    for (const [name, file] of entries) {
      files.set(name, file);
      if (file.type !== 'text/html' && file.type !== 'text/css') {
        urls.set(name, URL.createObjectURL(new Blob([file.bytes], {type:file.type})));
      }
    }
    for (const [name, file] of files) {
      if (file.type !== 'text/css') continue;
      const css = decoder.decode(file.bytes).replace(/url\(([^)]+)\)/g, (all, path) => {
        const url = urls.get(path.trim().replace(/^['"]|['"]$/g, ''));
        return url ? 'url("'+url+'")' : all;
      });
      urls.set(name, URL.createObjectURL(new Blob([css], {type:'text/css'})));
    }
    const configFile=files.get('document-reader.json');
    pdfConfig = configFile ? JSON.parse(decoder.decode(configFile.bytes)) : undefined;
    if (pdfConfig) documentSigner = crypto.subtle.importKey('jwk',pdfConfig.signer,{name:'ECDSA',namedCurve:'P-256'},false,['sign']);
    documents = [...files.keys()].filter(name => files.get(name).type === 'application/pdf');
    pages = ['index.html', ...[...files.keys()].filter(name => name !== 'index.html' && files.get(name).type === 'text/html')];
  }
  function linkFor(page, section) {
    return location.pathname + location.search + '#' + access + (page || section ? '/' + page : '') + (section ? '/' + section : '');
  }
  function showSection(section) {
    const doc = frame.contentDocument;
    if (section) doc.getElementById(section)?.scrollIntoView();
    else frame.contentWindow.scrollTo(0,0);
  }
  function removePdf() {
    clearInterval(refreshPdf);
    if (onResumePdf) document.removeEventListener('visibilitychange', onResumePdf);
    onResumePdf = undefined;
    pdfBody?.remove();
    pdfBar?.remove();
    pdfBody = undefined;
    pdfBar = undefined;
  }
  function signatureText(bytes) {
    return btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=/g,'').replace(/\+/g,'-').replace(/\//g,'_');
  }
  async function assetLink(documentInfo, kind) {
    const expires = String(Math.floor((Date.now() + serverOffset)/1000) + 1800);
    const text = ['document-v1',documentInfo.id,kind,expires,documentInfo.key].join('\n');
    const signature = await crypto.subtle.sign({name:'ECDSA',hash:'SHA-256'},await documentSigner,new TextEncoder().encode(text));
    const url = new URL('/d/'+documentInfo.id+'/'+kind, documentHost);
    url.searchParams.set('e',expires);
    url.searchParams.set('k',documentInfo.key);
    url.searchParams.set('s',signatureText(signature));
    return url.href;
  }
  function showPdf(name,page) {
    removePdf();
    frame?.remove();
    frame = undefined;
    const info = pdfConfig.documents[name];
    const label = name.split('/').pop().replace(/\.pdf$/i,'').replace(/_/g,' ');
    const bar = document.createElement('nav');
    bar.className = 'pdf-bar';
    bar.setAttribute('aria-label','Document controls');
    const back = document.createElement('a');
    back.href = linkFor(0,'');
    back.textContent = 'Back to portfolio';
    const title = document.createElement('span');
    title.textContent = label;
    const actions = document.createElement('div');
    actions.className = 'pdf-actions';
    const original = document.createElement('a');
    original.textContent = 'Open original PDF';
    original.target = '_blank';
    original.rel = 'noopener noreferrer';
    const download = document.createElement('a');
    download.textContent = 'Download PDF';
    download.referrerPolicy = 'no-referrer';
    actions.append(original,download);
    bar.append(back,title,actions);
    const content = document.createElement('section');
    content.className = 'pdf-pages';
    content.setAttribute('aria-label',label);
    const alert = document.createElement('p');
    alert.className = 'pdf-alert';
    alert.hidden = true;
    content.append(alert);
    pdfBar = bar;
    pdfBody = content;
    displayed = page;
    placeholder.hidden = true;
    document.title = label;
    document.body.append(bar,content);
    async function refreshActions() {
      const [view,save] = await Promise.all([assetLink(info,'original.pdf'),assetLink(info,'download.pdf')]);
      if (!bar.isConnected) return;
      original.href = view;
      download.href = save;
    }
    function warn() {
      alert.textContent = 'This preview could not load. Choose Open original PDF or Download PDF above.';
      alert.hidden = false;
    }
    refreshActions().catch(warn);
    refreshPdf = setInterval(() => { if (!document.hidden) refreshActions().catch(warn); }, 5*60*1000);
    onResumePdf = () => { if (!document.hidden) refreshActions().catch(warn); };
    document.addEventListener('visibilitychange',onResumePdf);
    info.pages.forEach((pageInfo,index) => {
      const figure = document.createElement('figure');
      const image = document.createElement('img');
      image.width = pageInfo.w;
      image.height = pageInfo.h;
      image.referrerPolicy = 'no-referrer';
      image.alt = '';
      image.decoding = 'async';
      if (index===0) image.fetchPriority='high';
      const caption = document.createElement('figcaption');
      caption.textContent = 'Page '+(index+1)+' of '+info.pages.length;
      const text = document.createElement('p');
      text.className = 'sr-only';
      text.textContent = pageInfo.text;
      figure.append(image,caption,text);
      content.append(figure);
      const path='p'+index+'.webp';
      const load = () => assetLink(info,path).then(url => { if (image.isConnected) image.src=url; });
      let retried = false;
      image.addEventListener('error',() => {
        if (!retried) { retried=true; load().catch(warn); }
        else warn();
      });
      load().catch(warn);
    });
  }
  function showPage() {
    const route = readRoute();
    const pdf = documents[route.page - pages.length];
    if (pdf) {
      if (!pdfConfig?.documents?.[pdf]) { message('Reload this document','Refresh the page to load the latest document viewer.'); return; }
      if (displayed !== route.page) showPdf(pdf,route.page);
      return;
    }
    removePdf();
    const page = pages[route.page] ? route.page : 0;
    if (displayed === page && frame?.contentDocument?.readyState === 'complete') {
      showSection(route.section);
      return;
    }
    displayed = page;
    const name = pages[page];
    let html = decoder.decode(files.get(name).bytes);
    html = html.replace(/\b(src|href)="([^"]+)"/g, (all, attr, path) => {
      const url = urls.get(path);
      if (!url) return all;
      return attr+'="'+url+'" data-filename="'+path.split('/').pop()+'"';
    });
    const newFrame = document.createElement('iframe');
    newFrame.title = 'Shared document';
    newFrame.referrerPolicy = 'no-referrer';
    newFrame.addEventListener('load', () => {
      if (frame !== newFrame || !newFrame.contentDocument?.querySelector('h1')) return;
      const doc = newFrame.contentDocument;
      document.title = doc.title;
      newFrame.title = doc.title;
      for (const a of doc.querySelectorAll('a[href]')) {
        const href = a.getAttribute('href');
        if (a.hasAttribute('download') && a.dataset.filename) {
          const index = documents.findIndex(path => urls.get(path) === href);
          if (index >= 0) {
            const target = linkFor(pages.length + index, '');
            a.removeAttribute('download');
            a.setAttribute('href',target);
            a.target = '_top';
            if (a.textContent.startsWith('Download ')) a.textContent = a.textContent.replace('Download ', 'View ');
            a.addEventListener('click', e => {
              if (e.ctrlKey || e.metaKey || e.shiftKey) return;
              e.preventDefault();
              location.hash = target.slice(target.indexOf('#'));
            });
            continue;
          }
        }
        if (/^https?:/.test(href)) { a.rel = 'noopener noreferrer'; a.target = '_blank'; continue; }
        if (/^[a-z][a-z0-9+.-]*:/i.test(href)) continue;
        const [next, section = ''] = href.split('#');
        const nextPage = next ? pages.indexOf(next) : page;
        if (nextPage < 0) continue;
        const target = linkFor(nextPage, section);
        if (!next && a.closest('.plan-nav')) continue;
        if (next || !a.closest('.bar nav')) {
          a.setAttribute('href', target);
          a.target = '_top';
        }
        a.addEventListener('click', e => {
          if (e.defaultPrevented) return;
          e.preventDefault();
          if (e.ctrlKey || e.metaKey || e.shiftKey) { window.open(target,'_blank','noopener,noreferrer'); return; }
          const hash = target.slice(target.indexOf('#'));
          if (hash === location.hash) showSection(section);
          else location.hash = hash;
        });
      }
      placeholder.hidden = true;
      newFrame.hidden = false;
      const latest = readRoute();
      if (latest.section) showSection(latest.section);
    },{once:true});
    newFrame.hidden = true;
    newFrame.srcdoc = html;
    frame?.remove();
    frame = newFrame;
    document.body.append(newFrame);
  }
  async function openRoute() {
    const version = ++requestVersion;
    const {key} = readRoute();
    if (!/^[A-Za-z0-9_-]{43}$/.test(key)) {
      hideDocument();
      message('Private viewer','Open the full link provided by the sender to view this document.');
      return;
    }
    if (key === access && files.size) { showPage(); return; }
    hideDocument();
    message('Opening document…','');
    try {
      const entries = await unlock(key);
      if (version !== requestVersion) return;
      prepare(entries);
      access = key;
      showPage();
    } catch {
      if (version !== requestVersion) return;
      hideDocument();
      message('Unable to open document','Check that you have the complete link from the sender, then reload.');
    }
  }
  window.addEventListener('hashchange',openRoute);
  openRoute();
})();
