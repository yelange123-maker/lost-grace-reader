/* Little Fish Reader — isolated SillyTavern extension prototype.
   Only inserts launch buttons and an overlay; never changes existing message content. */
(() => {
  'use strict';
  if (window.__littleFishReaderLoaded) return;
  window.__littleFishReaderLoaded = true;
  const $ = (selector, root = document) => root.querySelector(selector);
  const state = { root: null, raw: '', pages: [], spread: 0, font: 20, timer: 0, resize: null, observer: null, softCurl: true, curvedPaper: false, curl: null, swiped: 0, tools: false, sourceMessage: null, richSource: null, richCardMap: new Map(), turning: false, flipLayer: null, flipTimer: null, streamTimer: null, streamBusy: false, streamText: '', streamFrozen: [], streamSourceText: '', streamLastCheck: 0, align: true, showPenguin: false, showPhone: false, excludedTags: ['thinking','think','visible-analysis','status_panel','status_collect','status_sex','Jiang_StatusBar','Shan_StatusBar','baisui_status','details'] };
  const cssFont = () => state.root?.style.setProperty('--lfr-font', state.font + 'px');
  // Read the *rendered* message, respecting the original page's visibility rules.
  // This is intentionally text-first: rich HTML pagination remains a later milestone.
  function sourceNode(mes) { return $('.mes_text', mes) || $('.mes-text', mes); }
  function isInvisible(el) {
    if (el.hidden || el.getAttribute('aria-hidden') === 'true' || el.hasAttribute('inert')) return true;
    const st = getComputedStyle(el);
    return st.display === 'none' || st.visibility === 'hidden' || st.visibility === 'collapse' ||
      Number(st.opacity) === 0 || st.contentVisibility === 'hidden';
  }
  const settingKey = 'littleFishReader.settings.v03';
  try {
    const saved = JSON.parse(localStorage.getItem(settingKey) || '{}');
    if (Array.isArray(saved.excludedTags)) state.excludedTags = saved.excludedTags.filter(x => typeof x === 'string' && /^[\w-]+$/.test(x)).slice(0, 80);
    if (typeof saved.curvedPaperV2 === 'boolean') state.curvedPaper = saved.curvedPaperV2;
    if (typeof saved.softCurl === 'boolean') state.softCurl = saved.softCurl;
    if (typeof saved.align === 'boolean') state.align = saved.align;
    if (typeof saved.showPenguin === 'boolean') state.showPenguin = saved.showPenguin;
    // v0.3.64: migrate old combined toggle to phone-card toggle on first load.
    if (typeof saved.showPhone === 'boolean') state.showPhone = saved.showPhone;
    else if (typeof saved.showPenguin === 'boolean') state.showPhone = saved.showPenguin;
  } catch (_) {}
  function saveSettings() {
    try { localStorage.setItem(settingKey, JSON.stringify({ softCurl: state.softCurl, curvedPaperV2: state.curvedPaper, excludedTags: state.excludedTags, align: state.align, showPenguin: state.showPenguin, showPhone: state.showPhone })); } catch (_) {}
  }
  function alignBook() {
    if (!state.root) return;
    const book = $('.lfr-book', state.root);
    book.style.removeProperty('top'); book.style.removeProperty('left');
    book.style.removeProperty('width'); book.style.removeProperty('height');
    book.classList.remove('lfr-aligned');
    if (!state.align) return;
    // Prefer the visible chat pane, not the entire window or the side toolbar.
    const chat = $('#chat');
    if (!chat) return;
    const r = chat.getBoundingClientRect();
    if (r.width < 320 || r.height < 250) return;
    const pad = 2;
    const topInset = 8; // Keep the top fade and toolbar clear of the chat viewport edge.
    book.classList.add('lfr-aligned');
    book.style.left = Math.round(r.left + pad) + 'px';
    book.style.top = Math.round(r.top + pad + topInset) + 'px';
    book.style.width = Math.round(r.width - 2 * pad) + 'px';
    book.style.height = Math.round(r.height - 2 * pad - topInset) + 'px';
  }
  // Only the known regex voice-note shape is promoted to a read-only card.
  // Other <details> (status panels, story choices, etc.) remain excluded.
  function voiceNoteParts(el) {
    if (el.tagName !== 'DETAILS') return null;
    const summary = [...el.children].find(child => child.tagName === 'SUMMARY');
    if (!summary) return null;
    const svg = summary.querySelector('svg[viewBox="0 0 24 24"]');
    const paths = svg ? [...svg.querySelectorAll('path')] : [];
    const wave = paths.length === 4 &&
      ['M6 9.5V14.5','M10 7.5V16.5','M14 9.5V14.5','M18 11V13']
        .every((d,i) => paths[i].getAttribute('d') === d);
    if (!wave) return null;
    const duration = summary.textContent.replace(/\s+/g,' ').trim();
    if (!/^\d{1,4}\s*(?:[″”]|''|"|秒|s)$/i.test(duration)) return null;
    const body = [...el.children].find(child => child !== summary && child.querySelector('p'));
    const transcript = body?.textContent?.trim();
    if (!transcript) return null;
    return {duration,transcript};
  }
  function readOnlyVoiceCard(parts) {
    const card=document.createElement('div');
    card.className='lfr-decorated lfr-voice-card';
    card.dataset.lfrDecorated='1';
    const head=document.createElement('div');head.className='lfr-voice-head';
    const glyph=document.createElement('span');glyph.className='lfr-voice-wave';
    // Built-in visual glyph: no untrusted SVG or source event handlers.
    for (const h of [9,17,9,5]) {const bar=document.createElement('i');bar.style.height=h+'px';glyph.append(bar);}
    const time=document.createElement('span');time.className='lfr-voice-time';time.textContent=parts.duration;
    head.append(glyph,time);
    const body=document.createElement('div');body.className='lfr-voice-transcript';
    body.textContent=parts.transcript;
    card.append(head,body);
    return card;
  }
  function getMessageText(mes) {
    const node = sourceNode(mes);
    if (!node) return '';
    const excluded = 'script,style,template,button,input,textarea,select,svg,canvas,.mes_buttons,.mes_button,.lfr-launch';
    const blocks = new Set(['P','DIV','BLOCKQUOTE','LI','H1','H2','H3','H4','H5','H6','PRE','SECTION','ARTICLE']);
    const chunks = [];
    function walk(n) {
      if (n.nodeType === Node.TEXT_NODE) { chunks.push(n.nodeValue || ''); return; }
      if (n.nodeType !== Node.ELEMENT_NODE) return;
      const el = n;
      const voice=voiceNoteParts(el);
      if (voice) {chunks.push('\n\n'+voice.duration+' '+voice.transcript+'\n\n');return;}
      if (el.matches(excluded) || skipReaderComponent(el) || isInvisible(el) || state.excludedTags.some(tag => el.tagName.toLowerCase() === tag.toLowerCase())) return;
      if (el.tagName === 'BR') { chunks.push('\n'); return; }
      const block = blocks.has(el.tagName);
      if (block && chunks.length) chunks.push('\n\n');
      for (const child of el.childNodes) walk(child);
      if (block) chunks.push('\n\n');
    }
    walk(node);
    return chunks.join('').replace(/\u00a0/g, ' ').replace(/\r\n?/g, '\n')
      .replace(/\n[ \t]+/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  }
  // Build a safe, styled snapshot from the rendered SillyTavern message.
  // No raw HTML injection: only allowlisted elements and text nodes are copied.
  // Reader-only filter: folded panels are UI, not novel prose.
  // Exclude the whole details subtree, including its summary.
  // Keep this separate from editable tag exclusions.
  function skipReaderComponent(el) {
    if (el.tagName === 'DETAILS') return true;
    // Omit standalone decorative ending markers, including their enclosing
    // paragraph, so they leave no empty block or pagination space.
    // Match exact visible wording only; never drop ordinary story sentences.
    if (el.tagName === 'P') {
      const text = (el.textContent || '').replace(/\s+/g, ' ').trim();
      if (/^☽\s*故事未定\s*☾$/.test(text) ||
          /^✦\s*此处(?:落笔|收笔)\s*✦$/.test(text)) return true;
    }
    return false;
  }
  // Slate markup is the only custom layout allowed into the reader.
  // Copy only known class names; never carry arbitrary source attributes/styles.
  const slateClasses = new Set([
    'elegant-slate-container', 'slate-scene-no', 'slate-title',
    'slate-meta-block', 'slate-location', 'slate-time-weather', 'slate-atmosphere'
  ]);
  // Penguin regex beautifier: rebuild only this known component from rendered
  // text, without importing arbitrary source HTML, styles, or remote markup.
  const penguinFaces = Object.freeze({
    normal:'https://i.postimg.cc/y8q5tgCv/Screenshot-2026-04-20-17-19-18-456-com-xingin-xhs.png',
    playful:'https://i.postimg.cc/Twfj8xtm/Screenshot-2026-04-20-21-30-09-202-com-xingin-xhs.png',
    serious:'https://i.postimg.cc/159d0hPN/Screenshot-2026-04-20-21-28-36-146-com-xingin-xhs.png',
    sad:'https://i.postimg.cc/gkF3PzVB/Screenshot-2026-04-21-17-54-57-203-com-discord.png',
    rebut:'https://i.postimg.cc/bJnd6nFK/Screenshot-2026-04-21-19-17-20-142-com-xingin-xhs.png',
    lewd:'https://i.postimg.cc/4yJZzhC2/Screenshot-2026-04-20-20-57-59-469-com-xingin-xhs.png'
  });
  function penguinKind(el) {
    if (el.tagName !== 'SPAN') return null;
    return Object.keys(penguinFaces).find(kind => el.classList.contains('dm-' + kind)) || null;
  }
  function penguinBubble(kind, text) {
    const box=document.createElement('span');box.className='lfr-penguin lfr-penguin-'+kind;
    const avatar=document.createElement('span');avatar.className='lfr-penguin-avatar';
    avatar.style.backgroundImage='url("'+penguinFaces[kind]+'")';
    const bubble=document.createElement('span');bubble.className='lfr-penguin-bubble';
    bubble.textContent=text;
    // Zero-width boundary markers make the entire visual component visible to
    // text-offset pagination, including its otherwise textless avatar.
    box.append(document.createTextNode('\u200B'),avatar,bubble,document.createTextNode('\u200B'));return box;
  }
  const richTags = new Set(['P','DIV','SPAN','EM','I','STRONG','B','U','S','DEL','BLOCKQUOTE','BR','H1','H2','H3','H4','H5','H6','UL','OL','LI','CODE','PRE','SMALL','SUP','SUB','MARK']);
  const richBlocks = new Set(['P','DIV','BLOCKQUOTE','H1','H2','H3','H4','H5','H6','UL','OL','LI','PRE']);
  // Reconstruct a trusted Slate component from the ORIGINAL message when
  // the rendered message has lost its structural classes. Never execute its HTML.
  function originalMessage(mes) {
    try {
      const id = Number(mes.getAttribute('mesid') ?? mes.dataset.mesid);
      const context = window.SillyTavern?.getContext?.();
      const entry = Number.isInteger(id) && id >= 0 ? context?.chat?.[id] : null;
      return typeof entry?.mes === 'string' ? entry.mes : '';
    } catch (_) { return ''; }
  }
  function parseSlate(raw) {
    const match = raw.match(/<Slate>\s*\[Scene\|([^|\]\r\n]*)\|([^\]]*)\]\s*\[Location\|([^\]]*)\]\s*\[TimeWeather\|([^|\]]*)\|([^\]]*)\](?:\s*\[Start_Atmosphere\|([\s\S]*?)\])?\s*<\/Slate>/i);
    if (!match) return null;
    return { number:match[1].trim(), title:match[2].trim(), location:match[3].trim(), time:match[4].trim(), weather:match[5].trim(), atmosphere:(match[6]||'').trim() };
  }
  function buildSlate(data) {
    const root=document.createElement('div');root.className='elegant-slate-container';
    const field=(parent,cls,value)=>{const el=document.createElement('div');el.className=cls;el.textContent=value;parent.append(el);};
    field(root,'slate-scene-no','SCENE '+data.number);
    field(root,'slate-title',data.title);
    const meta=document.createElement('div');meta.className='slate-meta-block';
    field(meta,'slate-location',data.location);
    field(meta,'slate-time-weather',data.time+' ｜ '+data.weather);
    root.append(meta);
    if(data.atmosphere)field(root,'slate-atmosphere',data.atmosphere);
    return root;
  }
  function restoreSlate(snapshot,mes) {
    const data=parseSlate(originalMessage(mes));
    if (!data) { console.info('[Little Fish Reader] Slate: original message unavailable or unmatched');return; }
    // Detect an existing Slate's rendered text before changing anything.
    // The source may be styled by a preset yet lack its wrapper/class in our snapshot.
    const positions=textPositions(snapshot),flat=positions.nodes.map(n=>n.node.nodeValue).join('');
    const scenePattern=new RegExp('SCENE\\s*'+data.number.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')+'\\b','i');
    const scene=scenePattern.exec(flat);
    const firstAtmosphere=data.atmosphere.split(/\r?\n/).map(x=>x.trim()).filter(Boolean);
    const endMarker=firstAtmosphere.length?firstAtmosphere[firstAtmosphere.length-1]:data.weather;
    // Ignore layout whitespace, but NOT punctuation. The previous normalizer
    // dropped the final '。' from the atmosphere boundary and left it behind
    // as a standalone text node after inserting the reconstructed Slate.
    const normalize=x=>x.replace(/\s+/g,'');
    if(!scene || scene.index>1500 || !endMarker) {console.info('[Little Fish Reader] Slate: rendered header not located');return;}
    // Find the last atmosphere line allowing arbitrary spaces/newlines between characters.
    const tail=flat.slice(scene.index,scene.index+6000);
    const normalizedTail=normalize(tail),normalizedEnd=normalize(endMarker);
    const normalizedStart=normalize(tail.slice(0,scene[0].length));
    const normalizedIndex=normalizedTail.indexOf(normalizedEnd,normalizedStart.length);
    if(normalizedIndex<0) {console.info('[Little Fish Reader] Slate: atmosphere boundary not found');return;}
    let seen=0,stop=0;
    for(let i=0;i<tail.length;i++) {
      if(normalize(tail[i]).length)seen+=normalize(tail[i]).length;
      if(seen>=normalizedIndex+normalizedEnd.length){stop=i+1;break;}
    }
    if(!stop)return;
    const at=(offset)=>{for(const n of positions.nodes)if(offset<n.end)return [n.node,offset-n.start];const n=positions.nodes.at(-1);return [n.node,n.node.nodeValue.length];};
    const [a,ao]=at(scene.index),[b,bo]=at(scene.index+stop);
    const range=document.createRange();range.setStart(a,ao);range.setEnd(b,bo);
    range.deleteContents();range.insertNode(buildSlate(data));
    // Remove now-empty ancestor blocks left by replacement, without touching prose.
    for(const el of [...snapshot.querySelectorAll('div,p,span')].reverse()){
      if(el!==snapshot && !el.textContent.trim() && !el.querySelector('.elegant-slate-container,br,img'))el.remove();
    }
    console.info('[Little Fish Reader] Slate: reconstructed from original message');
  }
  // The penguin switch controls the entire component, not merely its skin.
  // Reconcile rendered text against raw chat markers, just as Slate recovery
  // reconciles rendered layout with the original structured message.
  // Remove empty containers left behind when a whole penguin component is filtered.
  // Do this BEFORE pagination: hiding only the text leaves paragraph margins and
  // whitespace-only wrappers in the measured page flow.
  function prunePenguinGap(node, snapshot) {
    let current = node?.nodeType === Node.ELEMENT_NODE ? node : node?.parentElement;
    while (current && current !== snapshot) {
      const parent = current.parentElement;
      if (!parent) break;
      // Never collapse Slate or another styled component's structural wrapper.
      if (current.closest('.elegant-slate-container,.lfr-penguin')) break;
      if (current.textContent.trim() || current.querySelector('img,svg,video,canvas,.elegant-slate-container,.lfr-penguin')) break;
      // A lone <br> left in a now-empty paragraph is an artifact, not prose.
      if (current.matches('p,div,span,blockquote') &&
          !current.querySelector('hr,table,ul,ol')) {
        current.remove();
        current = parent;
      } else break;
    }
  }
  // Treat penguin-only paragraphs as compact inline inserts. The generic
  // novel paragraph rule adds 1em before adjacent blocks; a chat bubble
  // should not reserve that spacing (including when later hidden).
  function compactPenguinBlocks(snapshot) {
    for (const bubble of snapshot.querySelectorAll('.lfr-penguin')) {
      const block = bubble.closest('p,blockquote');
      if (!block || !snapshot.contains(block)) continue;
      // Only alter blocks whose visible content is this one penguin component.
      const other = block.textContent.replace(bubble.textContent, '').trim();
      if (other) continue;
      block.classList.add('lfr-penguin-block');
    }
  }
  function restorePenguins(snapshot, mes) {
    const raw = originalMessage(mes);
    const tokens = raw ? [...raw.matchAll(/\[企鹅说\|(normal|playful|serious|sad|rebut|lewd)\|([^\]]+)\]/g)] : [];
    if (!tokens.length) {
      console.info('[Little Fish Reader] Penguin: no raw markers available; rendered dm-* components handled directly');
      return;
    }
    let matched = 0;
    // Walk backwards: modifying a later token cannot invalidate earlier text.
    // Recompute text offsets after each edit because DOM ranges change.
    for (const token of tokens.reverse()) {
      const kind = token[1], spoken = token[2], marker = token[0];
      const existing = [...snapshot.querySelectorAll('.lfr-penguin')]
        .some(el => el.textContent.trim() === spoken.trim());
      if (existing && state.showPenguin) { matched++; continue; }
      const positions = textPositions(snapshot);
      const flat = positions.nodes.map(n => n.node.nodeValue).join('');
      // Some regex engines leave the original marker visible, others leave
      // only the spoken words. Prefer the complete marker when present.
      let start = flat.lastIndexOf(marker), end = start + marker.length;
      if (start < 0) {
        start = flat.lastIndexOf(spoken);
        end = start + spoken.length;
      }
      if (start < 0) {
        const compact = spoken.replace(/\s+/g, '');
        if (!compact) continue;
        const compactAt = flat.replace(/\s+/g, '').lastIndexOf(compact);
        if (compactAt < 0) continue;
        let seen = 0; start = -1; end = -1;
        for (let i = 0; i < flat.length; i++) {
          if (/\s/.test(flat[i])) continue;
          if (seen === compactAt) start = i;
          seen++;
          if (seen === compactAt + compact.length) { end = i + 1; break; }
        }
      }
      if (start < 0 || end < 0) continue;
      const locate = offset => {
        for (const n of positions.nodes) if (offset < n.end) return [n.node, offset - n.start];
        const last = positions.nodes.at(-1);
        return last ? [last.node, last.node.nodeValue.length] : null;
      };
      const first = locate(start), last = locate(end);
      if (!first || !last) continue;
      // Existing styled components are handled by richSnapshot.copy().
      if (first[0].parentElement?.closest('.lfr-penguin') || last[0].parentElement?.closest('.lfr-penguin')) continue;
      const range = document.createRange();
      range.setStart(first[0], first[1]); range.setEnd(last[0], last[1]);
      // Capture the containing element before Range.deleteContents() splits it.
      const host = first[0].parentElement;
      range.deleteContents();
      if (state.showPenguin) range.insertNode(penguinBubble(kind, spoken));
      else prunePenguinGap(host, snapshot);
      matched++;
    }
    console.info('[Little Fish Reader] Penguin:', state.showPenguin ? 'shown' : 'hidden', matched, 'of', tokens.length);
  }
  // Generic regex-HTML compatibility: sample the browser's already-computed
  // styles instead of executing <style> blocks or importing arbitrary selectors.
  // Copy only a narrow set of visual properties; never copy positioning, URLs,
  // animations, transforms, visibility, or untrusted class names.
  const decorativeProps = ['backgroundColor','borderRadius','paddingTop','paddingRight','paddingBottom','paddingLeft',
    'marginTop','marginRight','marginBottom','marginLeft','borderTopWidth','borderRightWidth','borderBottomWidth','borderLeftWidth',
    'borderTopStyle','borderRightStyle','borderBottomStyle','borderLeftStyle','borderTopColor','borderRightColor','borderBottomColor','borderLeftColor',
    'boxShadow','textAlign','lineHeight','maxWidth'];
  function safeDecorValue(prop,value) {
    if (!value || value.length > 180 || /url\s*\(|expression\s*\(|var\s*\(|[;{}]/i.test(value)) return false;
    if (prop === 'boxShadow') return value === 'none' || (/^[#\w\s.,()%+-]+$/.test(value) && value.length < 130);
    if (prop === 'maxWidth') return /^(none|\d+(?:\.\d+)?(?:px|%))$/.test(value);
    if (prop === 'lineHeight') return /^(normal|\d+(?:\.\d+)?px)$/.test(value);
    if (/^(padding|margin|border.*Width)/.test(prop)) return /^-?\d+(?:\.\d+)?px$/.test(value) && Math.abs(parseFloat(value))<=80;
    if (prop === 'textAlign') return /^(left|right|center|justify|start|end)$/.test(value);
    if (prop.endsWith('Style')) return /^(none|solid|dashed|dotted|double)$/.test(value);
    if (prop.endsWith('Color') || prop === 'backgroundColor') return /^(transparent|currentcolor|rgba?\([\d\s.,%]+\)|#[\da-f]{3,8})$/i.test(value);
    if (prop === 'borderRadius') return /^[\d.%px\s/]+$/.test(value) && value.length<90;
    return false;
  }
  function decorateFromSource(el,out) {
    if (!el.classList.length || [...el.classList].some(c=>slateClasses.has(c)) || el.closest('.lfr-penguin')) return;
    const cs=getComputedStyle(el);
    // Avoid turning ordinary SillyTavern paragraphs into decorative widgets.
    const visual = cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent' ||
      [...['Top','Right','Bottom','Left']].some(side=>parseFloat(cs['border'+side+'Width'])>0) ||
      [...['Top','Right','Bottom','Left']].some(side=>parseFloat(cs['padding'+side])>=5) ||
      cs.boxShadow !== 'none';
    const isLayout = cs.display === 'flex' || cs.display === 'inline-flex';
    if (!visual && !isLayout) return;
    out.classList.add('lfr-decorated');
    for(const prop of decorativeProps){
      const value=cs[prop];
      if(safeDecorValue(prop,value))out.style[prop]=value;
    }
    if (isLayout) {
      out.style.display=cs.display;
      if (/^(row|column|row-reverse|column-reverse)$/.test(cs.flexDirection))out.style.flexDirection=cs.flexDirection;
      if (/^(flex-start|flex-end|center|stretch|baseline)$/.test(cs.alignItems))out.style.alignItems=cs.alignItems;
      if (/^(flex-start|flex-end|center|space-between|space-around|space-evenly)$/.test(cs.justifyContent))out.style.justifyContent=cs.justifyContent;
      if (/^\d+(?:\.\d+)?px$/.test(cs.gap) && parseFloat(cs.gap)<=48)out.style.gap=cs.gap;
    } else if (cs.display === 'inline-block') out.style.display='inline-block';
    // Keep the complete component together when possible; the paginator may
    // split it as a fallback if it exceeds a full page.
    out.dataset.lfrDecorated='1';
  }
  // v0.3.46: only in-story cards. Never copy arbitrary event handlers or interactive widgets.
  function safeImageURL(value) {
    try { const url=new URL(value,location.href);return url.protocol==='https:'?url.href:null; }
    catch { return null; }
  }
  function inStoryCard(el) {
    if(el.tagName!=='DIV')return null;
    // Narrow signatures based on the actual regex replacements, not all flex layouts.
    const txt=el.textContent||'';
    const style=el.getAttribute('style')||'';
    if(el.querySelector(':scope > div[style*="text-align: center"] > span') && /max-width:\s*450px/i.test(style))return 'system';
    if(txt.includes('转账消息') && el.querySelector('svg polyline') && el.querySelector('svg line'))return 'transfer';
    if(el.querySelector('div[style*="background-image"]') && el.querySelectorAll('p').length>=2 && /width:\s*280px/i.test(el.innerHTML))return 'location';
    const avatar=el.querySelector(':scope > div > img[src]');
    if(avatar && /max-width:\s*(?:450|600)px/i.test(style)) {
      if(txt.includes('微信红包'))return 'redpacket';
      if(el.querySelectorAll('img[src]').length>=2)return 'sticker';
      if(el.querySelector('p'))return 'phone';
    }
    return null;
  }
  function readOnlyStoryCard(el,kind) {
    const root=document.createElement('div');root.className='lfr-decorated lfr-story-card lfr-story-'+kind;
    root.dataset.lfrDecorated='1';
    const allowed=new Set(['DIV','SPAN','P','IMG','SVG','PATH','POLYLINE','LINE','LABEL']);
    function append(node,parent) {
      if(node.nodeType===Node.TEXT_NODE){parent.append(document.createTextNode(node.nodeValue));return;}
      if(node.nodeType!==Node.ELEMENT_NODE || !allowed.has(node.tagName))return;
      if(node.tagName==='IMG'){
        const url=safeImageURL(node.getAttribute('src'));if(!url)return;
        const img=document.createElement('img');img.src=url;img.alt=node.alt||'';img.loading='lazy';
        img.className='lfr-story-img';
        // The text-range paginator can clone only part of a card and lose its
        // .lfr-story-card ancestor. Inline dimensions keep images bounded even
        // in that partial fragment, before the image finishes loading.
        const isAvatar = node === el.querySelector(':scope > div > img[src]') ||
          (/width:\s*30px/i.test(node.getAttribute('style')||'') && /height:\s*30px/i.test(node.getAttribute('style')||''));
        if(isAvatar){
          img.classList.add('lfr-story-avatar');
          img.style.cssText='display:block;width:30px!important;height:30px!important;min-width:30px;max-width:30px;min-height:30px;max-height:30px;object-fit:cover;flex:0 0 30px;border-radius:5px;';
        }else{
          img.style.cssText='display:block;width:auto;max-width:100px;max-height:160px;height:auto;object-fit:contain;border-radius:4px;';
        }
        parent.append(img);return;
      }
      const tag=node.tagName==='LABEL'?'div':node.tagName.toLowerCase(),out=document.createElement(tag);
      if(kind==='sticker' && node.classList.contains('my-msg-wrapper-simple'))out.classList.add('lfr-static-image-message');
      if(kind==='sticker' && node.classList.contains('text-overlay'))out.classList.add('lfr-static-image-caption');
      if(tag==='svg'){
        for(const attr of ['viewBox','width','height','fill','stroke','stroke-width','stroke-linecap','stroke-linejoin']){
          const val=node.getAttribute(attr);if(val && val.length<80)out.setAttribute(attr,val);
        }
      } else if(['path','polyline','line'].includes(tag)){
        for(const attr of ['d','points','x1','x2','y1','y2']){
          const val=node.getAttribute(attr);if(val && val.length<150)out.setAttribute(attr,val);
        }
      } else {
        const cs=getComputedStyle(node);
        for(const prop of decorativeProps){const val=cs[prop];if(safeDecorValue(prop,val))out.style[prop]=val;}
        for(const prop of ['color','fontWeight','fontFamily','fontSize','width','height','display','flexDirection','alignItems','justifyContent','flexGrow','flexShrink','gap','position','top','left','right','bottom','overflow','whiteSpace','textOverflow','boxSizing']){
          const val=cs[prop];
          if(!val || val.length>100)continue;
          if(prop==='position' && val!=='relative' && val!=='absolute')continue;
          if(['top','left','right','bottom'].includes(prop) && !/^-?\d+(?:\.\d+)?px$/.test(val))continue;
          if(['width','height'].includes(prop) && !/^\d+(?:\.\d+)?(?:px|%)$/.test(val))continue;
          if(prop==='fontSize')continue; // preserve reader-scale font; CSS supplies compact card sizing
          if(['color','fontWeight','fontFamily','display','flexDirection','alignItems','justifyContent','flexGrow','flexShrink','gap','position','top','left','right','bottom','overflow','whiteSpace','textOverflow','boxSizing','width','height'].includes(prop))out.style[prop]=val;
        }
        // Static map preview: only the provided inline data:image/svg+xml background.
        if(kind==='location' && node.style.backgroundImage.startsWith('url(') && node.style.backgroundImage.includes('data:image/svg+xml')){
          const bg=node.style.backgroundImage;
          if(bg.length<4000 && !/javascript:|<script|%3cscript/i.test(bg))out.style.backgroundImage=bg;
          out.style.backgroundSize='cover';
        }
      }
      parent.append(out);for(const child of node.childNodes)append(child,out);
    }
    append(el,root);
    // v0.3.57: system notices are text-only. Preserve the actual rendered
    // label directly rather than inheriting nested source markup/visibility.
    if(kind==='system'){
      const sourceLabel=el.querySelector(':scope > div[style*="text-align: center"] > span');
      const targetLabel=root.querySelector('span');
      if(sourceLabel && targetLabel) targetLabel.textContent=sourceLabel.textContent;
    }
    // v0.3.52: distinguish outgoing phone rows by the source's avatar
    // placement and right-aligned flex layout, not bubble color alone.
    if(['phone','sticker','redpacket'].includes(kind)) {
      const sourceRow=el.firstElementChild;
      const sourceAvatar=sourceRow?.lastElementChild;
      if(sourceAvatar?.tagName==='IMG' && sourceRow?.querySelector(':scope > div')) {
        root.classList.add('lfr-story-outgoing');
      }
    }
    // The source message's text column may have a computed width derived from
    // its original viewport. Never carry that narrow measurement into a book.
    if(['phone','sticker','redpacket'].includes(kind)) {
      const row=root.firstElementChild?.firstElementChild;
      // v0.3.55: annotate actual nested nodes instead of styling the outer wrapper.
      if(row){
        row.classList.add('lfr-chat-row');
        const avatar=[...row.children].find(child=>child.matches?.('img.lfr-story-avatar'));
        if(avatar)avatar.classList.add('lfr-chat-avatar');
      }
      const content=row?.querySelector(':scope > div');
      let body=null;
      if(content){
        content.classList.add('lfr-chat-content');
        body=[...content.children].find(child=>child.tagName==='DIV');
        if(body)body.classList.add('lfr-chat-body');
      }
      // Source bubbles may have a fixed computed height from wrapping at the
      // Tavern viewport. The reader must measure height at its own font scale.
      if(body){
        for(const child of body.children){
          if(child.tagName==='DIV' || child.tagName==='LABEL'){
            child.style.removeProperty('height');
            child.style.removeProperty('min-height');
            for(const inner of child.querySelectorAll('p,div,span')){
              inner.style.removeProperty('height');
              inner.style.removeProperty('min-height');
            }
          }
        }
      }
      if(content){content.style.removeProperty('width');content.style.removeProperty('max-width');content.style.removeProperty('overflow');}
      // v0.3.61: source computed widths are measured in the Tavern viewport.
      // A narrow measurement can force a book-page bubble into vertical text.
      // Only remove inherited *measurements* on known phone chat anatomy;
      // retain backgrounds, radii, bubble tails and the original message text.
      // Do not change images, stickers, red packets or the absolute tail marker.
      if(kind==='phone' && body){
        for(const bubble of [...body.children].filter(child=>child.tagName==='DIV' || child.tagName==='LABEL')){
          for(const item of [bubble, ...bubble.querySelectorAll('p,span')]){
            item.style.removeProperty('width');
            item.style.removeProperty('min-width');
            item.style.removeProperty('height');
            item.style.removeProperty('min-height');
            item.style.removeProperty('overflow');
            item.style.removeProperty('white-space');
            item.style.removeProperty('text-overflow');
          }
          // The source uses max-width:250px, not a fixed width. Reapply that
          // limit relative to the new book column instead of a computed width.
          bubble.style.maxWidth='min(250px, 100%)';
        }
      }
      const name=content?.querySelector(':scope > p:first-child');
      if(name){name.style.removeProperty('width');name.style.removeProperty('max-width');name.style.removeProperty('overflow');name.style.removeProperty('white-space');name.style.removeProperty('text-overflow');}
    }
    // Every card gets a terminal text anchor, including image-only cards.
    // This keeps the complete visual component reachable by text-range pagination.
    root.append(document.createTextNode('\u200b'));
    return root;
  }
  function richSnapshot(mes) {
    const source = sourceNode(mes);
    if (!source) return null;
    const wrapper = document.createElement('div');
    wrapper.className = 'lfr-rich';
    const excluded = 'script,style,template,button,input,textarea,select,svg,canvas,iframe,video,audio,.mes_buttons,.mes_button,.lfr-launch';
    function copy(node, parent) {
      if (node.nodeType === Node.TEXT_NODE) { parent.append(document.createTextNode(node.nodeValue || '')); return; }
      if (node.nodeType !== Node.ELEMENT_NODE) return;
      const el = node;
      // Treat the sender label and the recognized voice note as one atomic
      // decorated component. Do not promote unrelated <details> elements.
      if (el.tagName === 'DIV') {
        const children=[...el.children];
        const voiceEl=children.find(child=>child.tagName==='DETAILS' && voiceNoteParts(child));
        const label=children.find(child=>child!==voiceEl && child.tagName==='DIV');
        if (voiceEl && label && children.length===2) {
          const parts=voiceNoteParts(voiceEl);
          const card=readOnlyVoiceCard(parts);
          const sender=document.createElement('div');
          sender.className='lfr-voice-sender';
          sender.textContent=label.textContent.trim();
          card.prepend(sender);
          parent.append(card);
          return;
        }
      }
      const voice=voiceNoteParts(el);
      if (voice) {parent.append(readOnlyVoiceCard(voice));return;}
      if(state.showPhone){const kind=inStoryCard(el);if(kind){parent.append(readOnlyStoryCard(el,kind));return;}}
      if (el.matches(excluded) || skipReaderComponent(el) || isInvisible(el) || state.excludedTags.some(t => el.tagName.toLowerCase() === t.toLowerCase())) return;
      const penguin=penguinKind(el);
      if (penguin) {
        // An entire recognized dm-* component is omitted when disabled.
        const words=el.querySelector(':scope > span:not(.dm-avatar)');
        const spoken=(words || el).textContent || '';
        if (state.showPenguin) parent.append(penguinBubble(penguin,spoken));
        return;
      }
      const tag = richTags.has(el.tagName) ? el.tagName.toLowerCase() : 'span';
      const out = document.createElement(tag);
      for (const cls of el.classList) if (slateClasses.has(cls)) out.classList.add(cls);
      const cs = getComputedStyle(el);
      // Only typographic computed styles are copied; no positioning, backgrounds,
      // transforms, user HTML event handlers, or source CSS selectors can leak in.
      if (cs.color) out.style.color = cs.color;
      if (cs.fontStyle !== 'normal') out.style.fontStyle = cs.fontStyle;
      // Explicitly preserve normal weight on regex-styled elements too. Otherwise
      // inherited reader/theme weight can make a 400-weight bubble look bold.
      if (!el.classList.contains('slate-title') && !el.classList.contains('slate-location') &&
          (cs.fontWeight !== '400' && cs.fontWeight !== 'normal' ||
           (el.classList.length && ![...el.classList].some(c => slateClasses.has(c)))))
        out.style.fontWeight = cs.fontWeight;
      if (cs.textDecorationLine && cs.textDecorationLine !== 'none') out.style.textDecorationLine = cs.textDecorationLine;
      if (cs.textDecorationColor && cs.textDecorationColor !== 'currentcolor') out.style.textDecorationColor = cs.textDecorationColor;
      // Allowlist layout typography takes precedence over the source's computed font.
      if (cs.fontFamily && !el.classList.contains('slate-title')) out.style.fontFamily = cs.fontFamily;
      // Retain theme's explicit quote/italic/underline colors as computed by the browser.
      // The source's typography is the authority; no hard-coded theme color constants.
      decorateFromSource(el,out);
      // v0.3.42: computed px font sizes are absolute values from the tavern
      // viewport. Preserve the source's relative scale instead of copying px
      // into the reader, whose base font size is independently configurable.
      // Apply to styled regex descendants too (e.g. a bubble's inner <p>).
      // Leave Slate and penguin typography under their existing adapters.
      if (!el.closest('.elegant-slate-container,.lfr-penguin') &&
          ![...el.classList].some(c => slateClasses.has(c)) &&
          (el.classList.length || el.parentElement?.closest('[class]'))) {
        const parentSize = el.parentElement ? parseFloat(getComputedStyle(el.parentElement).fontSize) : NaN;
        const ownSize = parseFloat(cs.fontSize);
        if (Number.isFinite(parentSize) && parentSize > 0 && Number.isFinite(ownSize) && ownSize > 0) {
          const ratio = ownSize / parentSize;
          if (ratio >= 0.4 && ratio <= 2.5 && Math.abs(ratio - 1) > 0.015)
            out.style.fontSize = `${Number(ratio.toFixed(4))}em`;
        }
      }
      parent.append(out);
      for (const child of el.childNodes) copy(child,out);
    }
    // Copy the source element itself when it is an allowlisted component.
    // Previously its class was lost because only source.childNodes were copied.
    if ([...source.classList].some(c => slateClasses.has(c))) copy(source,wrapper);
    else for (const child of source.childNodes) copy(child,wrapper);
    // A visual card is one pagination token, regardless of its text/image count.
    // Expand the token into the complete card in every measured/rendered range.
    state.richCardMap=new Map();
    let cardId=0;
    for(const card of [...wrapper.querySelectorAll('.lfr-story-card')]){
      const id=String(++cardId),token=document.createElement('span');
      token.className='lfr-card-token';token.dataset.lfrCardId=id;
      token.textContent='\uFFFC';
      state.richCardMap.set(id,card);card.replaceWith(token);
    }
    // Reflow non-frozen pages when late-loading sticker/avatar images acquire dimensions.
    for(const img of [...state.richCardMap.values()].flatMap(card=>[...card.querySelectorAll('.lfr-story-img')])){
      img.addEventListener('load',()=>{if(state.richSource===wrapper)schedule();},{once:true});
      img.addEventListener('error',()=>{if(state.richSource===wrapper)schedule();},{once:true});
    }
    restoreSlate(wrapper,mes);
    restorePenguins(wrapper,mes);
    compactPenguinBlocks(wrapper);
    // Also handle a regex-rendered dm-* component that was skipped in copy().
    // It may have left an empty parent block that still carries margin/padding.
    if (!state.showPenguin) {
      for (const el of [...wrapper.querySelectorAll('p,div,span,blockquote')].reverse()) {
        if (el.closest('.elegant-slate-container,.lfr-penguin')) continue;
        if (!el.textContent.trim() && !el.querySelector('img,svg,video,canvas,hr,table,ul,ol')) el.remove();
      }
    }
    return wrapper;
  }
  function textPositions(root) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    const nodes=[];let total=0,n;
    while ((n=walker.nextNode())) {const length=n.nodeValue.length;if(length){nodes.push({node:n,start:total,end:total+length});total+=length;}}
    return {nodes,total};
  }
  function rangeSlice(source,positions,start,end) {
    const frag=document.createDocumentFragment();
    if(end<=start || !positions.nodes.length)return frag;
    const locate=(offset)=>{
      for(const item of positions.nodes)if(offset<item.end)return [item.node,offset-item.start];
      const last=positions.nodes[positions.nodes.length-1];return [last.node,last.node.nodeValue.length];
    };
    const [a,ao]=locate(start),[b,bo]=locate(end);
    const range=document.createRange();range.setStart(a,ao);range.setEnd(b,bo);
    const fragment = range.cloneContents();
    // A Range ending exactly at a card's text boundary may retain the card
    // wrapper in both adjacent fragments. Only the page that owns the token's
    // first character may render it.
    const tokenOwners = new Map();
    for (const item of positions.nodes) {
      const token = item.node.parentElement?.closest('.lfr-card-token');
      if (token && !tokenOwners.has(token.dataset.lfrCardId))
        tokenOwners.set(token.dataset.lfrCardId,item.start);
    }
    for (const token of [...fragment.querySelectorAll('.lfr-card-token')]) {
      const owner = tokenOwners.get(token.dataset.lfrCardId);
      if (owner === undefined || owner < start || owner >= end) token.remove();
    }
    // Restore whole visual cards in the cloned page fragment.
    for(const token of fragment.querySelectorAll('.lfr-card-token')){
      const card=state.richCardMap.get(token.dataset.lfrCardId);
      if(card)token.replaceWith(card.cloneNode(true));
    }
    // Range.cloneContents() omits ancestors of its starting text node.
    // If a page starts mid-Slate, restore the missing allowlisted wrapper(s)
    // so the scoped component stylesheet still applies on continuation pages.
    let ancestor = a.parentElement;
    const missing = [];
    while (ancestor && ancestor !== source) {
      if (ancestor.classList.contains('elegant-slate-container')) {
        missing.push(ancestor);
        break;
      }
      ancestor = ancestor.parentElement;
    }
    if (missing.length && !fragment.querySelector('.elegant-slate-container')) {
      const slate = document.createElement('div');
      slate.className = 'elegant-slate-container lfr-slate-continuation';
      slate.append(fragment);
      const wrapped = document.createDocumentFragment();
      wrapped.append(slate);
      return wrapped;
    }
    return fragment;
  }
  function richPaginate() {
    const left=$('[data-page="left"]',state.root),right=$('[data-page="right"]',state.root);
    left.replaceChildren();right.replaceChildren();
    const source=state.richSource,positions=textPositions(source);
    // Preserve fully completed leading pages when the source only grows.
    // Always reflow the last two pages: their margins/markup can still change.
    const prior=state.richCardMap.size ? [] : state.streamFrozen;
    const canReuse=prior.length && positions.total>=state.streamSourceText.length &&
      positions.nodes.map(n=>n.node.nodeValue).join('').startsWith(state.streamSourceText);
    state.pages=canReuse?prior.map(x=>x.slice()):[];
    const bubbles=[...source.querySelectorAll('.lfr-penguin,.lfr-decorated,.lfr-card-token')].filter(el=>
      el.classList.contains('lfr-penguin') || el.classList.contains('lfr-card-token') || !el.parentElement?.closest('.lfr-decorated')).map(el=>{
      const nodes=positions.nodes.filter(n=>el.contains(n.node));
      return nodes.length?{start:nodes[0].start,end:nodes[nodes.length-1].end}:null;
    }).filter(Boolean);
    let start=state.pages.length?state.pages[state.pages.length-1][1]:0,guard=0;
    const fitsRange=(el,end)=>{
      // A card is an atomic page item. Partial DOM ranges can discard the
      // avatar, label or image and produce empty pages despite visible content.
      const crossing=bubbles.find(b=>b.start<end && end<b.end);
      if(crossing && crossing.start>start)end=crossing.start;
      el.replaceChildren(rangeSlice(source,positions,start,end));
      // Card layouts may carry an intrinsic width from the original phone UI.
      // A width overflow is not evidence that the *vertical* page is full;
      // using scrollWidth here made every extra card fail the fit test and
      // produced one-card pages and phantom empty pages.
      const hasCard=!!el.querySelector('.lfr-story-card');
      return el.scrollHeight<=el.clientHeight+1 && (hasCard || el.scrollWidth<=el.clientWidth+1);
    };
    while(start<positions.total && guard++<10000){
      const el=state.pages.length%2?right:left;
      let lo=start+1,hi=positions.total,best=start;
      while(lo<=hi){const mid=Math.floor((lo+hi)/2);if(fitsRange(el,mid)){best=mid;lo=mid+1;}else hi=mid-1;}
      // Keep an entire bubble on one page whenever it can fit there.
      // Oversized bubbles retain normal character-level pagination as fallback.
      const crossing=bubbles.find(b=>b.start<best && best<b.end);
      if(crossing && crossing.start>start) best=crossing.start;
      // A bubble at the start of a page should remain intact if it fits.
      // Only an individually oversized bubble may fall back to text splitting.
      if(crossing && crossing.start===start) {
        const whole=crossing.end;
        if(fitsRange(el,whole)) best=Math.max(best,whole);
      }
      // If a card starts at the page boundary, try the entire card before
      // character-level fallback; never create a page of clipped fragments.
      const starting=bubbles.find(b=>b.start===start);
      if(starting && best<starting.end && fitsRange(el,starting.end))best=starting.end;
      // Never consume a card's one-character token as a phantom page.
      // If its complete rendering fits on an otherwise empty page, it must
      // be included there; otherwise the range fallback can only advance
      // one invisible token and manufacture blank pages.
      if(best===start){
        const first=bubbles.find(b=>b.start===start && source.querySelector('.lfr-card-token'));
        if(first && fitsRange(el,first.end))best=first.end;
        else best=start+1;
      }
      if(best<positions.total){
        const [a,ao]=(()=>{for(const x of positions.nodes)if(best<x.end)return [x.node,best-x.start];return [null,0];})();
        if(a && ao>0 && ao<a.nodeValue.length && /[\uDC00-\uDFFF]/.test(a.nodeValue[ao]) && /[\uD800-\uDBFF]/.test(a.nodeValue[ao-1]))best--;
      }
      best=Math.max(start+1,best);
      state.pages.push([start,best]);start=best;
      el.replaceChildren();
    }
    state.streamSourceText=positions.nodes.map(n=>n.node.nodeValue).join('');
    state.streamFrozen=state.richCardMap.size ? [] : state.pages.slice(0,Math.max(0,state.pages.length-2)).map(x=>x.slice());
    state.spread=Math.min(state.spread,Math.max(0,Math.ceil(state.pages.length/2)-1));
    render();
  }
  function inheritAppearance(mes) {
    if (!state.root) return;
    const node = sourceNode(mes);
    if (!node) return;
    // Sample a visible text-bearing descendant, avoiding hidden regex/HTML blocks.
    let sample = node;
    for (const el of node.querySelectorAll('p,span,div')) {
      if (!isInvisible(el) && (el.textContent || '').trim() &&
          !el.parentElement?.closest('[hidden],[aria-hidden="true"]')) {
        sample = el; break;
      }
    }
    const cs = getComputedStyle(sample);
    const base = getComputedStyle(node);
    const root = state.root;
    const fontFamily = cs.fontFamily || base.fontFamily;
    if (fontFamily) root.style.setProperty('--lfr-family', fontFamily);
    const ink = cs.color || base.color;
    if (ink && ink !== 'rgba(0, 0, 0, 0)') root.style.setProperty('--lfr-ink', ink);
    const size = parseFloat(cs.fontSize) || parseFloat(base.fontSize);
    if (Number.isFinite(size) && size >= 10 && size <= 48) state.font = Math.round(size);
    const spacing = cs.letterSpacing;
    root.style.setProperty('--lfr-tracking', spacing && spacing !== 'normal' ? spacing : 'normal');
    // Retain reader's own safe line-height unless source has a numeric usable value.
    const line = parseFloat(cs.lineHeight);
    if (Number.isFinite(line) && size && line / size >= 1 && line / size <= 3)
      root.style.setProperty('--lfr-leading', String(line / size));
    cssFont();
  }
  function isAI(mes) {
    if (mes.classList.contains('is_user') || mes.getAttribute('is_user') === 'true') return false;
    if (mes.classList.contains('is_system') || mes.getAttribute('is_system') === 'true') return false;
    return mes.classList.contains('is_ai') || mes.getAttribute('is_user') === 'false';
  }
  function addLaunchButtons() {
    if(state.turning)return;
    document.querySelectorAll('#chat .mes').forEach(mes => {
      if (!isAI(mes) || mes.querySelector('.lfr-launch') || !getMessageText(mes)) return;
      const anchor = $('.mes_buttons', mes) || $('.mes_text', mes) || mes;
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'lfr-launch'; btn.title = '阅读这条 AI 回复'; btn.setAttribute('aria-label', '阅读这条 AI 回复');
      btn.textContent = ''; // icon supplied by CSS; aria-label remains for accessibility
      btn.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); openReader(mes); });
      anchor.append(btn);
    });
  }
  function buildOverlay() {
    const root = document.createElement('div'); root.id = 'lfr-root';
    root.innerHTML = `<div class="lfr-backdrop"></div><section class="lfr-book" role="dialog" aria-modal="true" aria-label="小鱼阅读器"><div class="lfr-tools"><span class="lfr-title">小鱼阅读器 · v0.5.1</span><button data-action="smaller" title="缩小字号">A−</button><button data-action="larger" title="放大字号">A+</button><button data-action="close" title="退出阅读模式">退出 ✕</button><button data-action="settings" title="阅读设置">⚙</button></div><div class="lfr-settings" hidden><label><input type="checkbox" class="lfr-align-toggle" checked> 对齐酒馆聊天区域</label><label><input type="checkbox" class="lfr-curl-toggle"> 跟手卷页</label><label><input type="checkbox" class="lfr-paper-toggle"> 曲面卷页（实验）</label><label><input type="checkbox" class="lfr-penguin-toggle"> 显示弹幕</label><label><input type="checkbox" class="lfr-phone-toggle"> 显示手机聊天美化（短信、贴图、红包等）</label><details class="lfr-speed"><summary>翻页诊断</summary><div class="lfr-report"></div><button type="button" data-action="compare-motion">对比 v0.5.0</button><button type="button" data-action="motion-mode">本次改用逐帧模式</button></details><button type="button" class="lfr-debug-toggle" data-action="toggle-debug" aria-pressed="false">Debug：关闭</button><label for="lfr-tags">清洗标签（每行一个标签名，不带尖括号）</label><textarea id="lfr-tags" spellcheck="false"></textarea><div class="lfr-settings-actions"><button data-action="save-settings">保存并重新排版</button><button data-action="cancel-settings">取消</button></div></div><div class="lfr-pages"><article class="lfr-page" data-page="left"></article><article class="lfr-page" data-page="right"></article><span class="lfr-num lfr-num-left"></span><span class="lfr-num lfr-num-right"></span><div class="lfr-notice" aria-live="polite"></div></div></section>`;
    document.body.append(root);
    state.root = root;
    cssFont();
    // Diagnostic control: cycles visibility of distinct page sources.
    const debug=document.createElement('div');
    debug.className='lfr-debug-panel';
    debug.hidden=true;
    debug.innerHTML='<span class="lfr-debug-title">图层诊断 · 调试工具</span><button type="button" class="lfr-debug-cycle">模式：全部显示</button><span class="lfr-debug-note">点击切换模式，再翻页录屏</span>';
    root.append(debug);
    const modes=[['all','全部显示'],['live','隐藏原始书页'],['stationary','隐藏静止副本'],['sheet','隐藏旋转纸张'],['opaque','不透明隔离']];
    let modeIndex=0;
    debug.querySelector('.lfr-debug-cycle').addEventListener('click',e=>{
      e.stopPropagation();
      modeIndex=(modeIndex+1)%modes.length;
      root.dataset.lfrDebug=modes[modeIndex][0];
      e.currentTarget.textContent='模式：'+modes[modeIndex][1];
    });
    root.dataset.lfrDebug='all';
    root.addEventListener('click', e => {
      const action = e.target.closest('[data-action]')?.dataset.action;
      if (action === 'close') return closeReader();
      if(action==='compare-motion'||action==='motion-mode'){
        if(action==='compare-motion'){
          state.classicPath=!state.classicPath;
          state.frameOnly=false;
        }else{
          state.frameOnly=!state.frameOnly;
          state.classicPath=false;
        }
        $('.lfr-settings',root).hidden=true;
        root.classList.remove('lfr-show-tools');
        return;
      }
      if (action === 'toggle-debug') {
        const enabled = root.classList.toggle('lfr-debug-enabled');
        debug.hidden = !enabled;
        if (!enabled) {
          modeIndex = 0;
          root.dataset.lfrDebug = 'all';
          debug.querySelector('.lfr-debug-cycle').textContent = '模式：全部显示';
        }
        const toggle = $('.lfr-debug-toggle', root);
        toggle.textContent = enabled ? 'Debug：开启' : 'Debug：关闭';
        toggle.setAttribute('aria-pressed', String(enabled));
        return;
      }
      if (action === 'settings') {
        const panel = $('.lfr-settings', root);
        panel.hidden = !panel.hidden;
        if (!panel.hidden) {
          const mode=$('[data-action="motion-mode"]',panel);
          mode.hidden=state.curvedPaper||!state.softCurl||!window.KeyframeEffect;
          const compare=$('[data-action="compare-motion"]',panel);
          compare.hidden=mode.hidden;
          compare.textContent=state.classicPath?'恢复 v0.5.1':'对比 v0.5.0';
          mode.textContent=state.frameOnly?'恢复同步补间':'本次改用逐帧模式';
          $('.lfr-report',panel).textContent=state.turnReport||'请先连续拖动纸页约一秒再松手。';
          $('.lfr-curl-toggle', panel).checked = state.softCurl;
          const paper=$('.lfr-paper-toggle',panel);
          paper.checked=state.curvedPaper;
          paper.disabled=!state.softCurl;
          $('.lfr-curl-toggle',panel).onchange=e=>{paper.disabled=!e.target.checked;};
          $('.lfr-align-toggle', panel).checked = state.align;
          $('.lfr-penguin-toggle', panel).checked = state.showPenguin;
          $('.lfr-phone-toggle', panel).checked = state.showPhone;
          $('#lfr-tags', panel).value = state.excludedTags.join('\n');
          root.classList.add('lfr-show-tools');
        }
        return;
      }
      if (action === 'cancel-settings') { $('.lfr-settings', root).hidden = true; return; }
      if (action === 'save-settings') {
        const panel = $('.lfr-settings', root);
        const nextPaper=$('.lfr-paper-toggle',panel).checked;
        const paperOnly=nextPaper!==state.curvedPaper &&
          state.softCurl===$('.lfr-curl-toggle',panel).checked &&
          state.align===$('.lfr-align-toggle',panel).checked &&
          state.showPenguin===$('.lfr-penguin-toggle',panel).checked &&
          state.showPhone===$('.lfr-phone-toggle',panel).checked &&
          $('#lfr-tags',panel).value===state.excludedTags.join('\n');
        state.curvedPaper=nextPaper;
        if(paperOnly){
          saveSettings();panel.hidden=true;
          if(!state.curvedPaper)curlGPU?.clear();
          warmPaper();
          return;
        }
        state.softCurl = $('.lfr-curl-toggle', panel).checked;
        $('.lfr-pages', root).classList.toggle('lfr-drag-pages', state.softCurl);
        state.align = $('.lfr-align-toggle', panel).checked;
        state.showPenguin = $('.lfr-penguin-toggle', panel).checked;
        state.showPhone = $('.lfr-phone-toggle', panel).checked;
        state.excludedTags = [...new Set($('#lfr-tags', panel).value.split(/[\n,，]+/).map(x => x.trim().replace(/^<|>$/g, '')).filter(x => /^[\w-]+$/.test(x)))].slice(0,80);
        saveSettings(); panel.hidden = true;
        if (state.sourceMessage) { state.raw = getMessageText(state.sourceMessage); state.richSource = richSnapshot(state.sourceMessage); }
        state.streamFrozen=[];state.streamSourceText='';alignBook(); state.spread = 0; schedule(); return;
      }
      if (e.target.closest('.lfr-settings')) return;
      if (action === 'smaller' || action === 'larger') {
        state.font = Math.max(12, Math.min(34, state.font + (action === 'larger' ? 2 : -2)));
        state.streamFrozen=[];state.streamSourceText='';cssFont(); state.spread = 0; schedule(); return;
      }
      if (e.target.classList.contains('lfr-backdrop')) return closeReader();
      if (e.target.closest('.lfr-tools')) return;
      const pages = e.target.closest('.lfr-pages');
      if (!pages || Date.now() - state.swiped < 450 || window.getSelection()?.toString()) return;
      tapSpread(pages,e.clientX);
    });
    const pages = $('.lfr-pages', root);
    bindCurl(pages);
    state.resize = new ResizeObserver(schedule); state.resize.observe(pages);
    document.fonts?.ready.then(schedule);
    return root;
  }
  function fits(el, text) {
    el.textContent=text;
    return el.scrollHeight <= el.clientHeight + 1 && el.scrollWidth <= el.clientWidth + 1;
  }
  function boundary(text,n) {
    if(n>0 && n<text.length) {
      const a=text.charCodeAt(n-1),b=text.charCodeAt(n);
      if(a>=0xD800&&a<=0xDBFF&&b>=0xDC00&&b<=0xDFFF)n--;
    }
    return Math.max(1,n);
  }
  function cut(el,text) {
    let lo=1,hi=text.length,best=0;
    while(lo<=hi){const mid=(lo+hi)>>1;if(fits(el,text.slice(0,mid))){best=mid;lo=mid+1;}else hi=mid-1;}
    return best>=text.length?text.length:boundary(text,best||1);
  }
  function paginate() {
    if(!state.root || state.root.hidden) return;
    const left=$('[data-page="left"]',state.root),right=$('[data-page="right"]',state.root);
    left.classList.toggle('lfr-rich-page', !!state.richSource);
    right.classList.toggle('lfr-rich-page', !!state.richSource);
    if (state.richSource) return richPaginate();
    left.textContent='';right.textContent='';state.pages=[];
    let remaining=state.raw.replace(/\r\n?/g,'\n').trim(),guard=0;
    while(remaining && guard++<10000){
      remaining=remaining.replace(/^\n+/,'');if(!remaining)break;
      const el=state.pages.length%2?right:left;
      const n=cut(el,remaining);
      if(!n) throw new Error('当前字号无法容纳文字');
      state.pages.push(remaining.slice(0,n));remaining=remaining.slice(n);el.textContent='';
    }
    state.spread=Math.min(state.spread,Math.max(0,Math.ceil(state.pages.length/2)-1));
    render();
  }
  function fillSpread(left,right,spread) {
    if(state.richSource){
      const positions=textPositions(state.richSource);
      for(const [el,page] of [[left,state.pages[spread*2]],[right,state.pages[spread*2+1]]])
        el.replaceChildren(page?rangeSlice(state.richSource,positions,page[0],page[1]):document.createDocumentFragment());
    } else {left.textContent=state.pages[spread*2]||'';right.textContent=state.pages[spread*2+1]||'';}
  }
  function render() {
    if(!state.root)return;
    const left=$('[data-page="left"]',state.root),right=$('[data-page="right"]',state.root);
    fillSpread(left,right,state.spread);
    $('.lfr-num-left',state.root).textContent=state.pages.length?String(state.spread*2+1):'';
    $('.lfr-num-right',state.root).textContent=state.pages[state.spread*2+1]?String(state.spread*2+2):'';
    $('.lfr-notice',state.root).textContent='';
    warmPaper();
  }
  // Streaming messages are edited in-place by SillyTavern. Poll the source, not
  // the reader overlay, so reader rendering never triggers recursive updates.
  // Coalesce changes and never interrupt a page-turn transition.
  function syncStream() {
    const mes=state.sourceMessage;
    if(!mes || !state.root || state.root.hidden || !mes.isConnected || state.turning)return;
    const raw=getMessageText(mes);
    if(raw===state.streamText)return;
    const old=state.streamText;
    state.streamText=raw;
    if(!raw)return;
    // Edits/regenerations invalidate frozen boundaries.
    if(!raw.startsWith(old)) {state.streamFrozen=[];state.streamSourceText='';}
    state.raw=raw;state.richSource=richSnapshot(mes);
    schedule();
  }
  function startStream() {
    stopStream();
    state.streamTimer=setInterval(syncStream,350);
  }
  function stopStream() {
    if(state.streamTimer){clearInterval(state.streamTimer);state.streamTimer=null;}
  }
  function schedule() {
    clearTimeout(warmTimer);readySheets.clear();curlGPU?.clear();
    clearFlip();
    if(state.timer) cancelAnimationFrame(state.timer);
    state.timer=requestAnimationFrame(()=>{state.timer=0;try{paginate();}catch(err){console.error('[Little Fish Reader]',err);if(state.root)$('.lfr-notice',state.root).textContent='排版失败：'+err.message;}});
  }
  // 3D flip is a presentation-only layer: never repaginate or mutate source DOM.
  // Forward: old right page rotates right-to-left, with next left on its back.
  // Backward: old left page rotates left-to-right, with previous right on its back.
  // Curl surfaces are built once from the same snapshots as the click animation.
  // Text-only pages can be baked once, then sampled on a cylindrical bend.
  // Keep rich cards and unsupported typography on their original DOM path.
  let curlGPU, warmTimer;
  const readySheets=new Map();
  function warmPaper(){
    readySheets.clear();
    clearTimeout(warmTimer);
    if(!state.softCurl||matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    const warm=d=>{
      if(state.turning||state.timer||state.root.hidden)return;
      const pages=$('.lfr-pages',state.root);
      if(getComputedStyle($('[data-page="right"]',pages)).display==='none')return;
      const r=pages.getBoundingClientRect();
      if(!r.width||!r.height)return;
      turn(d,{d,w:r.width/2,h:r.height,preload:true});
      if(d===1)warmTimer=setTimeout(()=>warm(-1),100);
    };
    warmTimer=setTimeout(()=>warm(1),180);
  }
  function createCurlGPU(){
    const canvas=document.createElement('canvas');
    canvas.className='lfr-curved-paper';
    const gl=canvas.getContext('webgl',{alpha:true,depth:false,stencil:false,antialias:false,premultipliedAlpha:true});
    if(!gl)return null;
    canvas.addEventListener('webglcontextlost',()=>{
      curlGPU=null;
      if(state.curl?.gpu?.canvas===canvas)clearFlip();
    });
    const program=gl.createProgram();
    function attach(type,source){
      const shader=gl.createShader(type);
      gl.shaderSource(shader,source);gl.compileShader(shader);
      if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS))throw Error(gl.getShaderInfoLog(shader));
      gl.attachShader(program,shader);gl.deleteShader(shader);
    }
    attach(gl.VERTEX_SHADER,`attribute vec2 a;
      varying highp vec2 uv;
      void main(){uv=vec2(a.x*.5+.5,.5-a.y*.5);gl_Position=vec4(a,0.,1.);}`);
    attach(gl.FRAGMENT_SHADER,`precision highp float;
      varying highp vec2 uv;
      uniform sampler2D face,verso,under;
      uniform vec4 book,fold;
      bool inside(vec2 v){return min(v.x,v.y)>=0. && max(v.x,v.y)<=1.;}
      void main(){
        vec2 size=book.xy, pos=uv*size*vec2(2.,1.);
        vec2 page=pos-vec2(book.z,0.);
        vec2 n=fold.xy;
        float r=fold.w;
        // At the silhouette the paper tangent points toward the viewer.
        // Invert the projected arc to find the original printed coordinate.
        float z=dot(pos,n)-fold.z-.57079633*r;
        float u=clamp(z/r,0.,1.);
        float arc=z>=r?z+.57079633*r:mix(z+.57079633*r,r*asin(u),.24);
        float bias=.57079633*r;
        vec2 src=(page-n*(z+bias+arc))/size;
        if(z>=0. && inside(src)){
          vec4 ink=texture2D(verso,vec2(1.-src.x,src.y));
          vec3 paper=vec3(.106,.114,.13);
          vec3 color=ink.rgb+paper*(1.-ink.a);
          float gleam=exp(-18.*(u-.48)*(u-.48));
          float edge=1.-smoothstep(0.,.35,u);
          color=color*(1.-.46*edge)+vec3(.105*gleam);
          gl_FragColor=vec4(color,1.);
        }else if(z>=0.){
          vec2 f=(page+n*(arc-bias-z))/size;
          gl_FragColor=inside(f)?texture2D(face,f):vec4(0.);
        }else{
          vec2 f=page/size;
          vec4 ink=inside(f)?texture2D(under,f):vec4(0.);
          float shadow=inside(f)?.52*exp(z/(r*.85)):0.;
          gl_FragColor=ink*(1.-shadow)+vec4(0.,0.,0.,shadow);
        }
      }`);
    gl.linkProgram(program);
    if(!gl.getProgramParameter(program,gl.LINK_STATUS))throw Error(gl.getProgramInfoLog(program));
    gl.useProgram(program);
    const a=gl.getAttribLocation(program,'a');
    gl.bindBuffer(gl.ARRAY_BUFFER,gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER,new Float32Array([-1,-1,3,-1,-1,3]),gl.STATIC_DRAW);
    gl.enableVertexAttribArray(a);gl.vertexAttribPointer(a,2,gl.FLOAT,false,0,0);
    const loc=name=>gl.getUniformLocation(program,name);
    const book=loc('book'),fold=loc('fold');
    ['face','verso','under'].forEach((name,i)=>gl.uniform1i(loc(name),i));
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL,true);
    const cache=new Map();
    const clear=()=>{
      for(const t of cache.values())gl.deleteTexture(t);
      cache.clear();raster.width=1;raster.height=1;
    };
    const raster=document.createElement('canvas'),ctx=raster.getContext('2d',{willReadFrequently:true});
    function bake(el,w,h,scale){
      const bounds=el.getBoundingClientRect();
      raster.width=Math.ceil(w*scale);raster.height=Math.ceil(h*scale);
      ctx.scale(raster.width/w,raster.height/h);
      const walk=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
      const range=document.createRange();
      for(let node;node=walk.nextNode();){
        if(!node.data.trim())continue;
        const cs=getComputedStyle(node.parentElement);
        ctx.font=cs.fontStyle+' '+cs.fontWeight+' '+cs.fontSize+' '+cs.fontFamily;
        ctx.fillStyle=cs.color;ctx.textBaseline='middle';
        // Preserve browser line breaks, punctuation placement and justification.
        let i=0;
        for(const ch of node.data){
          const start=i;i+=ch.length;
          if(!ch.trim())continue;
          range.setStart(node,start);range.setEnd(node,i);
          const box=range.getBoundingClientRect();
          if(box.width>0)ctx.fillText(ch,box.left-bounds.left,box.top-bounds.top+box.height/2);
        }
      }
      const tex=gl.createTexture();
      gl.activeTexture(gl.TEXTURE0);gl.bindTexture(gl.TEXTURE_2D,tex);
      for(const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T])gl.texParameteri(gl.TEXTURE_2D,key,gl.CLAMP_TO_EDGE);
      for(const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER])gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,gl.RGBA,gl.UNSIGNED_BYTE,raster);
      if(gl.getError()!==gl.NO_ERROR){gl.deleteTexture(tex);throw Error('Page upload failed');}
      return tex;
    }
    function prepare(g,pages,indices){
      const {w,h,d}=g;
      const scale=Math.min(devicePixelRatio||1,1.6,Math.sqrt(1500000/(2*w*h)));
      const width=Math.round(2*w*scale),height=Math.round(h*scale);
      if(canvas.width!==width||canvas.height!==height){
        clear();canvas.width=width;canvas.height=height;gl.viewport(0,0,width,height);
      }
      const textures=pages.map((page,i)=>{
        const id=indices[i];
        if(!cache.has(id))cache.set(id,bake(page,w,h,scale));
        return cache.get(id);
      });
      for(const [id,t] of cache){
        if(cache.size<=6)break;
        if(!indices.includes(id)){cache.delete(id);gl.deleteTexture(t);}
      }
      textures.forEach((t,i)=>{gl.activeTexture(gl.TEXTURE0+i);gl.bindTexture(gl.TEXTURE_2D,t);});
      gl.uniform4f(book,w,h,d>0?w:0,0);
    }
    function draw(nx,ny,k,r){
      gl.uniform4f(fold,nx,ny,k,Math.max(.001,r));
      gl.drawArrays(gl.TRIANGLES,0,3);
    }
    return {canvas,prepare,draw,clear};
  }

  function preparePaper(g,layer,front,back,stationary){
    if(!state.curvedPaper||curlGPU===null)return false;
    const pages=[front,back,stationary];
    if(pages.some(el=>el.querySelector('img,svg,canvas,video,table,ul,ol,blockquote,.lfr-story-card,.elegant-slate-container,u,del,s,ruby')||
      /[\u0300-\u036f\u0590-\u0fff\u200d\ufe0f]/.test(el.textContent)))return false;
    const right=g.d>0?1:0,old=2*state.spread,next=old+2*g.d;
    try{
      if(curlGPU===undefined)curlGPU=createCurlGPU();
      if(!curlGPU)return false;
      const holder=document.createElement('div');
      holder.className='lfr-bake';
      holder.append(...pages);layer.replaceChildren(holder);
      curlGPU.prepare(g,pages,[old+right,next+1-right,next+right]);
      if(g.preload)return true;
      g.gpu=curlGPU;
      layer.replaceChildren(curlGPU.canvas);
      return true;
    }catch(err){
      console.warn('[Little Fish Reader] Using DOM curl',err);
      curlGPU?.clear();curlGPU=null;
      return false;
    }
  }
  // Each window clips one side of the crease in its own coordinates.
  // The page inside counter-rotates, so only transforms change during a drag.
  function activateCurl(g,layer,stationary,front,back){
    state.flipLayer=layer;state.turning=true;state.curl=g;
    state.root.classList.add('lfr-flipping',g.d>0?'lfr-flip-forward-active':'lfr-flip-backward-active');
    startCurl(g,layer,stationary,front,back);
  }
  // The moving wrappers live in a shadow tree. Text stays in named slots
  // so theme fonts and rich styles still apply. Updating seven transforms
  // no longer produces seven style mutations for document-wide observers.
  function mountMotion(g,layer,stationary,front,back){
    const root=layer.attachShadow({mode:'open'});
    const span=Math.ceil(Math.hypot(g.w,g.h))+2;
    layer.replaceChildren(stationary,front,back);
    const box=(parent,width,height)=>{
      const el=document.createElement('div');
      el.style.cssText='position:absolute;left:0;top:0;overflow:hidden;transform-origin:0 0;will-change:transform;pointer-events:none;width:'+width+'px;height:'+height+'px';
      parent.append(el);
      return el;
    };
    const windows=[box(root,span,2*span),box(root,span,2*span)];
    const surfaces=[stationary,front,back].map((page,i)=>{
      const el=box(windows[i?1:0],g.w,g.h);
      const slot=document.createElement('slot');
      slot.name=page.slot='page'+i;
      Object.assign(page.style,{left:'0',right:'auto',width:'100%',height:'100%',transform:'none',willChange:'auto'});
      el.append(slot);
      return el;
    });
    const shadow=box(surfaces[0],90,2*span),sheen=box(surfaces[2],68,2*span);
    shadow.style.background='linear-gradient(90deg,#000a,#0004 30%,transparent)';
    sheen.style.background='linear-gradient(90deg,#000b,#ffffff30 8%,#ffffff12 24%,#0003 58%,transparent)';
    shadow.style.zIndex=sheen.style.zIndex='3';
    Object.assign(g,{windows,span,stationary:surfaces[0],front:surfaces[1],back:surfaces[2],shadow,sheen,isolated:true});
  }

  // Compare idle and moving intervals on the same document timeline.
  // Sample once per opening, not throughout a reading session.
  function pauseSummary(pauses){
    if(pauses.length<3)return pauses.length+' 次长间隔';
    const deltas=pauses.slice(1).map((v,i)=>v[1]-pauses[i][1]).sort((a,b)=>a-b);
    return pauses.length+' 次长间隔，间距中位 '+Math.round(deltas[deltas.length>>1])+' ms';
  }
  function sampleIdle(){
    cancelAnimationFrame(state.idleFrame);
    state.idleReport='';
    let begin=0,last=0;
    const pauses=[];
    const tick=()=>{
      if(state.root.hidden||document.hidden||state.turning)return;
      const now=performance.now();
      if(!begin)begin=last=now;
      if(now-last>50)pauses.push([last,now]);
      last=now;
      const elapsed=now-begin;
      if(elapsed>=800)state.idleReport='静置 '+(elapsed/1000).toFixed(1)+' 秒 · '+pauseSummary(pauses);
      if(elapsed<2500)state.idleFrame=requestAnimationFrame(tick);
    };
    state.idleFrame=requestAnimationFrame(tick);
  }

  function recordTurn(g){
    const stats=g.stats;
    if(!stats||!stats.gaps.length)return;
    const describe=list=>{
      if(!list.length)return '采样不足';
      const sorted=list.slice().sort((a,b)=>a-b);
      return '中位 '+Math.round(sorted[sorted.length>>1])+' ms，最长 '+Math.round(sorted[sorted.length-1])+' ms';
    };
    const overlap=stats.framePauses.filter(([a,b])=>stats.touchPauses.some(([x,y])=>Math.min(b,y)-Math.max(a,x)>25)).length;
    const lines=[
      (g.gpu?'曲面':g.native?(g.classicPath?'v0.5.0 补间':'匀速补间'):g.isolated?'独立图层':'普通图层')+' · 拖动 '+Math.round(performance.now()-stats.start)+' ms',
      '触摸间隔　'+describe(stats.inputs),
      '绘制回调　'+describe(stats.gaps),
      '首帧准备　'+Math.round(stats.setup)+' ms　超过 50 ms 的回调间隔 '+stats.gaps.filter(t=>t>50).length+' 次'
    ];
    lines.push('触摸与绘制长间隔重叠 '+overlap+' 次 · 更新动画最长 '+stats.cost.toFixed(1)+' ms');
    if(state.idleReport)lines.push(state.idleReport);
    if(stats.framePauses.length>=3)lines.push('拖动 · '+pauseSummary(stats.framePauses));
    if(g.native&&stats.activeGaps)lines.push('补间时长覆盖 '+stats.bridged+' / '+stats.activeGaps+' 次移动中的长间隔（估算）');
    if(stats.gaps.length<8)lines.push('采样较少，建议连续拖动一秒。');
    else if(stats.gaps.some(t=>t>50))lines.push('绘制回调存在长间隔。');
    else if(stats.inputs.length&&stats.inputs.every(t=>t>40))lines.push('触摸更新较稀疏。');
    else lines.push('回调间隔未超过 50 ms，实际显示仍可能掉帧。');
    state.turnReport=lines.join('\n');
  }

  function startCurl(g,layer,stationary,front,back) {
    layer.classList.add('lfr-curl');
    front.classList.remove('lfr-flip-face','lfr-flip-front');
    back.classList.remove('lfr-flip-face','lfr-flip-back');
    front.classList.add('lfr-curl-front');
    back.classList.add('lfr-curl-back');
    g.layer=layer;
    if(!preparePaper(g,layer,front,back,stationary)){
      if(layer.attachShadow)mountMotion(g,layer,stationary,front,back);
      else {
        const span=Math.ceil(Math.hypot(g.w,g.h))+2;
        const windows=[stationary,front].map(page=>{
          const mask=document.createElement('div');
          mask.className='lfr-fold-window';
          mask.style.width=span+'px';
          mask.style.height=2*span+'px';
          Object.assign(page.style,{left:'0',right:'auto',width:g.w+'px',height:g.h+'px'});
          mask.append(page);
          return mask;
        });
        Object.assign(back.style,{width:g.w+'px',height:g.h+'px'});
        windows[1].append(back);
        const shade=(page,name)=>{
          const el=document.createElement('div');
          el.className=name;
          el.style.height=2*span+'px';
          page.append(el);
          return el;
        };
        const shadow=shade(stationary,'lfr-curl-shadow');
        const sheen=shade(back,'lfr-curl-sheen');
        layer.replaceChildren(...windows);
        Object.assign(g,{layer,stationary,front,back,shadow,sheen,windows,span});
      }
    }
    layer.setAttribute('aria-hidden','true');
    // One clock for the entire fold. Never restart a CSS transition on
    // individual layers: the clipping and inverse transforms must agree.
    if(!g.gpu)g.parts=[...g.windows,g.stationary,g.front,g.back,g.shadow,g.sheen];
    g.classicPath=!!state.classicPath;
    g.native=!state.frameOnly&&g.isolated&&window.KeyframeEffect&&window.Animation&&
      KeyframeEffect.prototype.setKeyframes&&document.timeline?.currentTime!=null;
    g.drawP=g.p;
    g.drawTilt=g.slant;
    drawCurl(g,g.p,g.slant);
    const clock=performance.now();
    g.stats={start:g.started,setup:clock-g.started,last:clock,input:g.started,inputs:[],gaps:[],touchPauses:[],framePauses:[],cost:0,bridged:0,activeGaps:0};
    g.motion={at:document.timeline.currentTime,p:g.p,rate:0,steady:0,until:0};
    g.paintedAt=clock;
    g.follow=()=>{
      if(state.curl!==g||g.released)return;
      const now=performance.now(),stats=g.stats;
      if(stats.gaps.length<1800)stats.gaps.push(now-stats.last);
      const stalled=now-stats.last>50;
      if(stalled)stats.framePauses.push([stats.last,now]);
      stats.last=now;
      if(g.native){
        const path=g.path,clock=document.timeline.currentTime;
        if(stalled)g.motion.until=clock+600;
        // Check the path that was already in flight before the callback
        // gap, independently of whether a new pointer event has arrived.
        if(stalled&&path&&path.moving&&g.lastTick<path.start+path.duration){
          stats.activeGaps++;
          if(clock<=path.start+path.duration)stats.bridged++;
        }
        g.lastTick=clock;
        if(!path||path.p!==g.p||path.slant!==g.slant){
          if(!path||clock-path.start>=23)planPath(g,g.p,g.slant,144);
        }
        if(g.native){
          g.frame=requestAnimationFrame(g.follow);
          return;
        }
      }
      // Integrate elapsed paint time, not the age of the newest input.
      // The latest sample often arrives immediately before this callback.
      const dt=Math.min(48,Math.max(1,now-g.paintedAt));
      g.paintedAt=now;
      const dp=g.p-g.drawP,da=g.slant-g.drawTilt;
      const error=Math.abs(dp)*g.w+Math.abs(da)*g.h;
      if(error>0){
        const tau=Math.max(10,Math.min(38,.58*(g.period||17)));
        const mix=error<.12?1:-Math.expm1(-dt/tau);
        g.drawP+=dp*mix;g.drawTilt+=da*mix;
        drawCurl(g,g.drawP,g.drawTilt);
        stats.cost=Math.max(stats.cost,performance.now()-now);
      }
      g.frame=requestAnimationFrame(g.follow);
    };
    g.frame=requestAnimationFrame(g.follow);
  }

  // The browser can advance this short, bounded path even when a script
  // misses a callback. Never project motion beyond the latest finger sample.
  function samplePath(g,now){
    const path=g.path;
    if(!path)return;
    const last=path.points.length-1;
    const u=Math.max(0,Math.min(1,(now-path.start)/path.duration))*last;
    const i=Math.min(last-1,Math.floor(u)),a=path.points[i],b=path.points[i+1];
    g.pose=a.map((x,j)=>x+(b[j]-x)*(u-i));
    g.drawP=g.pose[0];g.drawTilt=g.pose[1];
  }
  function stopPath(g){
    if(g.tracks)for(const track of g.tracks)track.cancel();
    g.tracks=null;g.path=null;
  }
  // The first 36 ms are almost linear across normal 60 Hz retargets.
  // Keep a decreasing tail for long input gaps. Never extend beyond a
  // reported touch. After a stall, distribute the jump over several frames.
  const followCurve=[0,.65,.80,.915,1];
  const resumeCurve=[0,.38,.69,.89,1];
  // A front-loaded curve slows almost to rest in every long callback gap.
  // For sustained drags with gaps, spread the same distance more uniformly.
  // Drop the extra smoothing on reversals, quick flicks and after a rest.
  const coastCurve=[0,.30,.60,.90,1];
  function coastWeight(g,start,p){
    const m=g.motion,dt=start-m.at,dp=(p-m.p)*g.w;
    m.at=start;m.p=p;
    if(dt<=0||dt>190||Math.abs(dp)<.15){
      m.steady=0;m.rate=0;return 0;
    }
    const rate=dp/dt;
    if(m.rate*rate<=0)m.steady=0;
    else m.steady=Math.min(160,m.steady+dt);
    m.rate=rate;
    if(start>m.until)return 0;
    const slow=Math.max(0,Math.min(1,(1.2-Math.abs(rate)*500/g.w)/.7));
    return slow*Math.min(1,m.steady/90);
  }
  function planPath(g,p,slant,duration,release=false){
    const start=document.timeline.currentTime;
    if(start==null)return false;
    samplePath(g,start);
    const from=g.pose,points=[from];
    const count=release?16:4;
    const coast=release||g.classicPath?0:coastWeight(g,start,p);
    const elapsed=g.path?start-g.path.start:0;
    const jump=Math.abs(p-from[0])*g.w+Math.abs(slant-from[1])*g.h*.5;
    const recovery=elapsed>55?Math.max(0,Math.min(1,(jump-12)/48)):0;
    for(let i=1;i<=count;i++){
      const t=i/count;
      let f=t*(1+t-t*t);
      if(!release){
        const base=followCurve[i]+recovery*(resumeCurve[i]-followCurve[i]);
        f=base+coast*(coastCurve[i]-base);
      }
      points.push(foldPose(g,from[0]+(p-from[0])*f,from[1]+(slant-from[1])*f));
    }
    const transforms=points.map(pt=>pageTransforms(g,pt));
    try{
      // Reuse the same seven effects. Explicit common start time, offsets
      // and inverse transforms keep stationary text fixed between keyframes.
      g.tracks??=[];
      for(let i=0;i<g.parts.length;i++){
        const frames=transforms.map(row=>({transform:row[i]}));
        let track=g.tracks[i];
        if(!track){
          track=new Animation(new KeyframeEffect(g.parts[i],frames,{duration,fill:'both'}),document.timeline);
          g.tracks.push(track);
        }else{
          track.effect.setKeyframes(frames);
          if(release)track.effect.updateTiming({duration});
        }
        track.startTime=start;
      }
      g.path={points,start,duration,p,slant,moving:jump>.25};
      if(!release)g.stats.cost=Math.max(g.stats.cost,performance.now()-g.stats.last);
      return true;
    }catch{
      stopPath(g);g.native=false;
      drawCurl(g,g.drawP,g.drawTilt);
      return false;
    }
  }

  function foldPose(g,p,slant){
    const {w,h,d}=g,tilt=slant*(1-p**6);
    const reach=Math.abs(tilt)*h/2,room=w*(1-p);
    const center=w*p-reach+room*Math.tanh(reach*(1-(1-p)**6)/Math.max(1,room));
    return [p,slant,(d>0?2*w:0)-d*center,(d>0?Math.PI:0)-d*Math.atan(tilt),.1+.9*Math.sin(Math.PI*p)];
  }

  function pageTransforms(g,pose){
    const {w,h,d,span}=g,offset=d>0?w:0,base=offset+w;
    const [,,ax,angle,scale]=pose,ay=h/2;
    const T=(x,y)=>'translate3d('+x+'px,'+y+'px,0) ';
    const R=a=>'rotate('+a+'rad) ';
    const mirror='scaleX(-1) ';
    const axis=T(ax,ay)+R(angle)+T(0,-span);
    const flat=T(0,span)+R(-angle)+T(offset-ax,-ay);
    const light=R(angle)+T(0,-span)+'scaleX('+scale+')';
    return [axis+mirror,axis,mirror+flat,flat,
      T(0,span)+mirror+R(-angle)+T(base-ax,-ay)+mirror,
      T(ax-offset,ay)+light+mirror,mirror+T(ax-base,ay)+light+mirror];
  }

  function drawCurl(g,p,slant){
    const pose=g.pose=foldPose(g,p,slant);
    if(g.gpu){
      const nx=Math.cos(pose[3]),ny=Math.sin(pose[3]);
      g.gpu.draw(nx,ny,nx*pose[2]+ny*g.h/2,Math.min(23,.052*g.w)*Math.sin(Math.PI*p));
      return;
    }
    const transforms=pageTransforms(g,pose);
    g.parts.forEach((part,i)=>{part.style.transform=transforms[i];});
  }

  function tapSpread(pages,clientX) {
    const r=pages.getBoundingClientRect(), x=(clientX-r.left)/r.width;
    if(x<.38)turn(-1);
    else if(x>.62)turn(1);
    else state.root.classList.toggle('lfr-show-tools');
  }

  function bindCurl(pages) {
    pages.classList.toggle('lfr-drag-pages',state.softCurl);
    const selected=()=>{
      const sel=window.getSelection();
      return sel && !sel.isCollapsed && pages.contains(sel.anchorNode);
    };
    let pending=null;
    const clamp=x=>Math.max(0,Math.min(1,x));
    const abort=()=>{
      pending=null;
      if(state.curl) clearFlip();
    };
    window.addEventListener('blur',abort);
    window.addEventListener('pagehide',abort);
    document.addEventListener('visibilitychange',()=>{if(document.hidden)abort();});
    pages.addEventListener('pointerdown',e=>{
      if(!e.isPrimary){abort();return;}
      if(e.button!==0||state.timer||!$('.lfr-settings',state.root).hidden||
        e.target.closest('a[href],button,input,textarea,select,video,audio')||
        e.target.isContentEditable||selected())return;
      // Settle a released gesture or tap before recording the next pointer.
      // Capture on the persistent container before render replaces the text.
      if(state.finishFlip){
        try{pages.setPointerCapture(e.pointerId);}catch{}
        state.finishFlip();
      }
      if(state.turning)return;
      const r=pages.getBoundingClientRect();
      pending={id:e.pointerId,x:e.clientX,y:e.clientY,y0:e.clientY-r.top,w:r.width/2,h:r.height,
        localX:e.clientX-r.left,time:e.timeStamp,peak:0,p:0,dy:0};
      state.swiped=0;
    });
    function move(e) {
      const g=pending;
      if(!g||g.id!==e.pointerId)return;
      const dx=e.clientX-g.x,dy=e.clientY-g.y;
      if(!g.d){
        const ax=Math.abs(dx),ay=Math.abs(dy);
        if(ay>=12 && ay>ax*1.6){
          state.swiped=Date.now();pending=null;return;
        }
        if(ax<8 || ax<ay*.68)return;
        if(selected()||state.turning||state.timer){pending=null;return;}
        g.d=dx<0?1:-1;
        state.swiped=Date.now();
        try{pages.setPointerCapture(g.id);}catch{}
        g.simple=!state.softCurl||matchMedia('(prefers-reduced-motion: reduce)').matches||
          getComputedStyle($('[data-page="right"]',pages)).display==='none';
        // At the outer edge, half a turn brings the fingertip to the spine.
        // Keep a minimum pull of half a leaf even when starting near the spine.
        g.travel=2*Math.max(g.w/2,g.d*(g.localX-g.w));
      }
      // A small change of the crease angle rotates the reflected text by
      // twice that angle. Use low gain around straight and let long arcs
      // build up rotation. Preserve the entire range on either page.
      if(g.steer===undefined){
        const bias=1-2*g.y0/g.h;
        g.steer=Math.sign(bias)*Math.min(.13*bias*bias,.35*(1-Math.abs(bias)));
      }
      g.steer=Math.max(-.85,Math.min(.85,g.steer+(dy-g.dy)/g.h));
      const amount=Math.abs(g.steer);
      const angle=g.steer*(1.05+1.72*amount*amount/(.0225+amount*amount));
      g.slant=Math.tan(1.08*Math.tanh(angle/1.08));
      g.dy=dy;
      g.distance=-dx*g.d;
      g.peak=Math.max(g.peak,g.distance);
      g.p=clamp(g.distance/g.travel);
      if(g.simple||g.blocked)return;
      if(!g.layer){
        if(state.turning||state.timer){pending=null;return;}
        g.started=performance.now();
        turn(g.d,g);
        if(!g.layer)g.blocked=true;
        return; // startCurl already drew the initial frame.
      }
      if(e.type==='pointerup')return;
      const now=performance.now(),gap=now-g.stats.input;
      if(gap>50)g.stats.touchPauses.push([g.stats.input,now]);
      g.stats.input=now;
      if(gap>0&&g.stats.inputs.length<1800)g.stats.inputs.push(gap);
      if(gap>=4&&gap<120)g.period=g.period===undefined?gap:.7*g.period+.3*gap;
      else if(gap>=120)g.period=17;
    }
    pages.addEventListener('pointermove',e=>{
      move(e);
      if(pending?.d&&pending.id===e.pointerId)e.stopPropagation();
    });
    pages.addEventListener('touchmove',e=>{
      if(pending?.d&&e.touches.length===1)e.stopPropagation();
    },{passive:true});
    pages.addEventListener('pointerup',e=>{
      const g=pending;
      if(!g||g.id!==e.pointerId)return;
      move(e);
      if(pending!==g)return;
      pending=null;
      if(!g.d){
        // Mobile browsers may suppress the first synthetic click after a swipe.
        if(e.pointerType==='touch' && e.timeStamp-g.time<400 &&
          Math.hypot(e.clientX-g.x,e.clientY-g.y)<9 && !selected()){
          state.swiped=Date.now();
          tapSpread(pages,e.clientX);
        }
        return;
      }
      state.swiped=Date.now();
      if(g.simple){if(g.distance>65)turn(g.d);return;}
      if(state.curl!==g)return;
      g.released=true;
      cancelAnimationFrame(g.frame);
      recordTurn(g);
      // Average speed includes any pause before release. A deliberate pull
      // back cancels the flick shortcut even if the initial motion was fast.
      const elapsed=Math.max(1,e.timeStamp-g.time);
      const flick=elapsed<=220 && g.distance>=24 && g.distance/elapsed>=.5 &&
        g.peak-g.distance<=8 && g.distance>Math.abs(g.dy);
      const done=g.p>.5 || flick;
      state.finishFlip=()=>{
        if(state.curl!==g)return;
        try{if(done){state.spread+=g.d;render();}}finally{clearFlip();}
      };
      if(g.native)samplePath(g,document.timeline.currentTime);
      const from=g.drawP, target=done?1:0, angle=g.drawTilt, start=performance.now();
      const duration=125+145*Math.abs(target-from)+35*Math.abs(angle);
      if(g.native&&planPath(g,target,0,duration,true)){
        const finish=state.finishFlip;
        g.tracks[0].onfinish=finish;
        state.flipTimer=setTimeout(finish,duration+90);
        return;
      }
      const settle=now=>{
        if(state.curl!==g)return;
        const t=clamp((now-start)/duration), f=t*(1+t-t*t);
        g.p=from+(target-from)*f;
        g.slant=angle*(1-f);
        if(t<1){drawCurl(g,g.p,g.slant);g.frame=requestAnimationFrame(settle);return;}
        state.finishFlip();
      };
      g.frame=requestAnimationFrame(settle);
    });
    // Children lose implicit touch capture when the spread takes over.
    for(const event of ['pointercancel','lostpointercapture']){
      pages.addEventListener(event,e=>{if(pending?.id===e.pointerId&&(event==='pointercancel'||e.target===pages))abort();});
    }
    state.releaseCurl=()=>{
      const g=state.curl;
      if(g){
        cancelAnimationFrame(g.frame);
        stopPath(g);
        state.curl=null;
        state.swiped=Date.now();
      }
      if(pending&&pages.hasPointerCapture(pending.id))pages.releasePointerCapture(pending.id);
      pending=null;
    };
  }

  function clearFlip() {
    state.finishFlip=null;
    state.releaseCurl?.();
    if (state.flipTimer) { clearTimeout(state.flipTimer); state.flipTimer = null; }
    state.flipLayer?.remove(); state.flipLayer = null;
    state.turning = false;
    state.root?.classList.remove('lfr-flipping','lfr-flip-forward-active','lfr-flip-backward-active','lfr-flip-mid');
  }
  function turn(direction,gesture=null) {
    if (state.turning || state.timer) return;
    const oldSpread=state.spread, next=oldSpread+direction;
    if(next<0||next>=Math.ceil(state.pages.length/2))return;
    const pages=$('.lfr-pages',state.root);
    const left=$('[data-page="left"]',pages),right=$('[data-page="right"]',pages);
    if(getComputedStyle(right).display==='none'||window.matchMedia('(prefers-reduced-motion: reduce)').matches){
      if(gesture?.preload)return;
      state.spread=next;render();return;
    }
    const ready=readySheets.get(direction);
    if(gesture&&!gesture.preload&&ready?.spread===oldSpread){
      readySheets.delete(direction);
      const {layer,stationary,front,back}=ready;
      pages.append(layer);
      activateCurl(gesture,layer,stationary,front,back);
      return;
    }
    // Prepare the destination offscreen without replacing the live text twice.
    const newLeft=left.cloneNode(false),newRight=right.cloneNode(false);
    fillSpread(newLeft,newRight,next);
    const layer=document.createElement('div');layer.className='lfr-flip-layer';
    const stationary=document.createElement('div');stationary.className='lfr-flip-stationary';
    const sheet=document.createElement('div');sheet.className='lfr-flip-sheet '+(direction>0?'lfr-flip-forward':'lfr-flip-backward');
    const front=document.createElement('div');front.className='lfr-flip-face lfr-flip-front';
    const back=document.createElement('div');back.className='lfr-flip-face lfr-flip-back';
    const cloneInto=(target,source)=>{
      target.classList.add('lfr-page');
      if(source.classList.contains('lfr-rich-page'))target.classList.add('lfr-rich-page');
      target.replaceChildren(...Array.from(source.childNodes).map(n=>n.cloneNode(true)));
    };
    // The opposite destination page must be visible as the turning sheet lifts.
    // The stationary old page is the actual original DOM, not a transparent clone
    // laid over prematurely rendered destination content.
    cloneInto(stationary,direction>0?newRight:newLeft);
    stationary.classList.add(direction>0?'lfr-stationary-right':'lfr-stationary-left');
    cloneInto(front,direction>0?right:left);
    cloneInto(back,direction>0?newLeft:newRight);
    const numberFor=(spread,side)=>{const index=spread*2+(side==='right'?1:0);return state.pages[index]?String(index+1):'';};
    const addNumber=(el,value)=>{if(!value)return;const num=document.createElement('div');num.className='lfr-flip-number';num.textContent=value;el.append(num);};
    addNumber(stationary,numberFor(next,direction>0?'right':'left'));
    addNumber(front,numberFor(oldSpread,direction>0?'right':'left'));
    addNumber(back,numberFor(next,direction>0?'left':'right'));
    sheet.append(front,back);layer.append(stationary,sheet);
    if(!gesture?.preload||state.curvedPaper)pages.append(layer);
    if(gesture?.preload){
      if(!state.curvedPaper||curlGPU===null){
        layer.remove();
        readySheets.set(direction,{spread:oldSpread,layer,stationary,front,back});
        return;
      }
      try{
        front.className='lfr-page'+(front.classList.contains('lfr-rich-page')?' lfr-rich-page':'');
        back.className='lfr-page'+(back.classList.contains('lfr-rich-page')?' lfr-rich-page':'');
        preparePaper(gesture,layer,front,back,stationary);
      }finally{layer.remove();}
      return;
    }
    // Temporary labels reveal which DOM surface contributes to a ghost.
    layer.setAttribute('data-debug-layer','临时图层');
    stationary.setAttribute('data-debug-layer','静止副本');
    front.setAttribute('data-debug-layer','旋转正面');
    back.setAttribute('data-debug-layer','旋转背面');
    if(gesture)return activateCurl(gesture,layer,stationary,front,back);
    state.flipLayer=layer;state.turning=true;state.root.classList.add('lfr-flipping',direction>0?'lfr-flip-forward-active':'lfr-flip-backward-active');
    void sheet.offsetWidth;
    const finish=()=>{
      if(state.flipLayer!==layer)return;
      // Atomic handoff: the temporary faces and the live spread must never
      // coexist for a fading frame (which caused ghost text and double folios).
      state.spread=next;
      render();
      clearFlip();
    };
    state.finishFlip=finish;
    sheet.addEventListener('transitionend',e=>{
      if(e.target===sheet&&e.propertyName==='transform')finish();
    });
    sheet.addEventListener('transitioncancel',finish,{once:true});
    requestAnimationFrame(()=>{
      if(state.flipLayer!==layer)return;
      sheet.classList.add('lfr-flip-go');
      // Once the turning face passes the spine, its back covers the old
      // stationary page; hide the old live text to avoid translucent ghosting.
      setTimeout(()=>{if(state.flipLayer===layer)state.root.classList.add('lfr-flip-mid');},375);
      state.flipTimer=setTimeout(finish,540);
    });
  }
  // Conceal only the source message visually. Keep its DOM and computed child
  // styles intact so streaming snapshots and rich-text parsing still work.
  function restoreSourceMessage() {
    if (state.sourceMessage) state.sourceMessage.classList.remove('lfr-source-concealed');
  }
  function openReader(mes) {
    const text=getMessageText(mes);
    if(!text)return;
    if(!state.root)buildOverlay();
    clearFlip();stopStream();restoreSourceMessage();state.streamFrozen=[];state.streamSourceText='';
    state.frameOnly=false;state.classicPath=false;state.turnReport=null;state.sourceMessage=mes;state.raw=text;state.streamText=text;state.richSource=richSnapshot(mes);state.spread=0;
    inheritAppearance(mes);
    state.root.hidden=false;state.root.classList.remove('lfr-show-tools');
    mes.classList.add('lfr-source-concealed');
    $('.lfr-settings', state.root).hidden = true;
    alignBook(); schedule();startStream();sampleIdle();
  }
  function closeReader() {cancelAnimationFrame(state.idleFrame);clearTimeout(warmTimer);readySheets.clear();curlGPU?.clear();stopStream();clearFlip();restoreSourceMessage();if(state.root){state.root.hidden=true;state.root.classList.remove('lfr-show-tools');}state.sourceMessage=null;state.richSource=null;}
  window.addEventListener('resize', () => { if (state.root && !state.root.hidden) { state.streamFrozen=[];state.streamSourceText='';alignBook(); schedule(); } });
  document.addEventListener('keydown',e=>{
    if(!state.root||state.root.hidden)return;
    if(e.key==='Escape'){e.preventDefault();closeReader();}
    else if(e.key==='ArrowLeft'){e.preventDefault();turn(-1);}
    else if(e.key==='ArrowRight'){e.preventDefault();turn(1);}
  });
  function init(){
    addLaunchButtons();
    state.observer=new MutationObserver(()=>{clearTimeout(state.scanTimer);state.scanTimer=setTimeout(addLaunchButtons,250);});
    const chat=$('#chat');if(chat)state.observer.observe(chat,{childList:true,subtree:true});
    // SillyTavern can replace #chat during navigation; rescan periodically as fallback.
    setInterval(addLaunchButtons,4000);
    console.info('[Little Fish Reader] Extension loaded');
  }
  if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',init,{once:true});else init();
})();
