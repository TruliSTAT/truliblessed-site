/* Truli Blessed Bible: keyword search over a split, hand-built index + passage lookup. No dependencies, no third-party
   requests: everything is fetched from /bible/ on this site. Core = factory(DATA, Ref, loadJSON) (also used by tests in
   Node); the page UI runs only when #bb-app exists.
   Optional DATA fields (Spanish /es/biblia/ build; English defaults otherwise): base, lang ('es' = Spanish words: accents
   folded but ñ kept distinct), tag ('(BSB)'), version, searchPath, ui (string table, see U below), x (link to the same
   passage in the other language: {base, slugs, label, diff:[{b,c,v1,v2,toC}] verses whose numbering differs -> chapter link}). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else {
    root.TBSearch = factory(root.TB_BIBLE, root.TBRef, function (p) {
      return fetch(p, { credentials: 'omit' }).then(function (r) { if (!r.ok) throw new Error(r.status); return r.json(); });
    });
  }
})(typeof self !== 'undefined' ? self : this, function (DATA, Ref, loadJSON) {
  'use strict';
  var STOP = {}; DATA.stop.forEach(function (w) { STOP[w] = 1; });
  // query aliases (Spanish house rule): «Yah», «Jehová» -> the hidden index token 'yahve', which the build adds to every verse
  // where the BLL's Yahvé/Yah is rendered «el SEÑOR» (so the search never confuses it with the ordinary «Señor», Adonai)
  var ALIAS = DATA.alias || {}, NAMETOK = 'yahve';
  var shardCache = {}, chapCache = {}, BASE = DATA.base || '/bible/', ES = DATA.lang === 'es';
  var WORD = ES ? /[a-z0-9\u00f1]+/g : /[a-z0-9]+/g, WORDQ = ES ? /[a-z0-9\u00f1]+\*?/g : /[a-z0-9]+\*?/g;
  function fold(s) {
    s = String(s).toLowerCase();
    if (ES) s = s.normalize('NFD').replace(/n\u0303/g, '\ue000');  // keep ñ distinct from n ("año" is not "ano")
    s = s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[\u2019\u2018']/g, ' ');
    return ES ? s.replace(/\ue000/g, '\u00f1') : s;
  }
  function words(s) { return fold(s).match(WORD) || []; }
  function tokenize(s) { return words(s).filter(function (w) { return w.length > 1 && !STOP[w]; }); }
  function normText(s) { return ' ' + words(s).join(' ') + ' '; }
  function shard(k) {
    if (!/^[a-z0-9\u00f1]{2}$/.test(k) || DATA.shards.indexOf(k) < 0) return Promise.resolve({});
    if (!shardCache[k]) shardCache[k] = loadJSON(BASE + 'idx/' + k.replace(/\u00f1/g, '_') + '.json');
    return shardCache[k];
  }
  function decode(s) { var out = [], v = 0; s.split(',').forEach(function (d, i) { v = i ? v + parseInt(d, 36) : parseInt(d, 36); out.push(v); }); return out; }
  function variants(t) {
    if (ES) {  // Spanish plurals: amor/amores, luz/luces, fe/fes
      var e = [t, t + 's', t + 'es'];
      if (/z$/.test(t)) e.push(t.slice(0, -1) + 'ces');
      return e;
    }
    var v = [t, t + 's', t + 'es', t + 'ed', t + 'd', t + 'ing', t + 'eth', t + 'est', t + 'th'];
    if (/e$/.test(t)) v.push(t.slice(0, -1) + 'ing');
    if (/y$/.test(t)) v.push(t.slice(0, -1) + 'ies', t.slice(0, -1) + 'ied');
    return v;
  }
  function union(lists) { var s = {}; lists.forEach(function (l) { l.forEach(function (x) { s[x] = 1; }); }); return Object.keys(s).map(Number).sort(function (a, b) { return a - b; }); }
  function intersect(a, b) { var i = 0, j = 0, o = []; while (i < a.length && j < b.length) { if (a[i] === b[j]) { o.push(a[i]); i++; j++; } else if (a[i] < b[j]) i++; else j++; } return o; }
  function parseQuery(q) {
    var phrases = [], rest = String(q).replace(/["\u201c\u201d]([^"\u201c\u201d]+)["\u201c\u201d]/g, function (_, p) { phrases.push(p); return ' ' + p + ' '; });
    var prefix = {}, terms = [];
    (fold(rest).match(WORDQ) || []).forEach(function (w) {
      var star = /\*$/.test(w); w = w.replace(/\*$/, '');
      if (ALIAS[w]) w = ALIAS[w];
      if (w.length < 2 || (STOP[w] && !star)) return;
      if (terms.indexOf(w) < 0) terms.push(w); if (star) prefix[w] = 1;
    });
    return { terms: terms, prefix: prefix, phrases: phrases.filter(function (p) { return words(p).length > 1; }) };
  }
  // -> Promise<{terms:[{q, matched:[]}], ids:[candidate verse ids, Bible order], phrases, empty}>
  function search(q) {
    var pq = parseQuery(q);
    if (!pq.terms.length) return Promise.resolve({ terms: [], ids: [], phrases: pq.phrases, empty: true });
    return Promise.all(pq.terms.map(function (t) {
      return shard(t.slice(0, 2)).then(function (sh) {
        var hit = pq.prefix[t] ? Object.keys(sh).filter(function (w) { return w.indexOf(t) === 0; }) : variants(t).filter(function (w) { return sh.hasOwnProperty(w); });
        return { q: t, matched: hit, ids: union(hit.map(function (w) { return decode(sh[w]); })) };
      });
    })).then(function (rs) {
      var ids = rs[0].ids; for (var i = 1; i < rs.length; i++) ids = intersect(ids, rs[i].ids);
      return { terms: rs.map(function (r) { return { q: r.q, matched: r.matched }; }), ids: ids, phrases: pq.phrases, empty: false };
    });
  }
  function chapter(b, c) {
    var k = b + ':' + c;
    if (!chapCache[k]) chapCache[k] = loadJSON(BASE + 'data/' + Ref.books[b].s + '/' + c + '.json');
    return chapCache[k];
  }
  // -> Promise<[{id, b, c, v, text}]> in the order given
  function texts(ids) {
    var refs = ids.map(Ref.refOf), need = {};
    refs.forEach(function (r) { need[r.b + ':' + r.c] = r; });
    return Promise.all(Object.keys(need).map(function (k) { return chapter(need[k].b, need[k].c); })).then(function () {
      return Promise.all(refs.map(function (r, i) {
        return chapter(r.b, r.c).then(function (arr) { var x = arr[r.v - 1], a = typeof x === 'string'; return { id: ids[i], b: r.b, c: r.c, v: r.v, text: a ? x : x[0], sc: a ? null : x[1] }; });
      }));
    });
  }
  function phraseOk(text, phrases) { var t = normText(text); return phrases.every(function (p) { return t.indexOf(normText(p)) >= 0; }); }
  function passageIds(seg) {
    var bk = Ref.books[seg.b], v1 = seg.v1 == null ? 1 : seg.v1, v2 = seg.v2 == null ? bk.c[seg.c2 - 1] : seg.v2;
    var a = Ref.idOf(seg.b, seg.c1, v1), z = Ref.idOf(seg.b, seg.c2, v2), out = [];
    for (var i = a; i <= z; i++) out.push(i);
    return out;
  }
  // Link to the same place in the other-language Bible; where the numbering differs, link to the chapter only.
  function xUrl(b, c, v) {
    var X = DATA.x; if (!X) return null;
    var d = (X.diff || []).filter(function (m) { return m.b === b && m.c === c && v != null && v >= m.v1 && v <= m.v2; })[0];
    if (d) return X.base + X.slugs[b] + '/' + d.toC + '/';
    return X.base + X.slugs[b] + '/' + c + '/' + (v ? '#v' + v : '');
  }
  var core = { fold: fold, words: words, xUrl: xUrl, tokenize: tokenize, normText: normText, parseQuery: parseQuery, search: search, texts: texts, phraseOk: phraseOk, passageIds: passageIds, chapter: chapter };
  if (typeof document !== 'undefined') document.addEventListener('DOMContentLoaded', function () { ui(core); });
  return core;

  // ---------------------------------------------------------------- page UI (search page only)
  function ui(C) {
    var app = document.getElementById('bb-app'); if (!app) return;
    var out = document.getElementById('bb-out'), status = document.getElementById('bb-status'), input = document.getElementById('bb-q');
    var P = new URLSearchParams(location.search), q = (P.get('q') || '').trim(), bookSlug = P.get('book') || '';
    var PAGE = 30, MAX_PASSAGE = 400, TAG = DATA.tag || '(BSB)', SEARCH = BASE + (DATA.searchPath || 'search/');
    // Interface strings. English defaults; the Spanish build passes DATA.ui (placeholders until Malaga translates them).
    var U = { title: '{q} | Search the Bible (BSB) | Truli Blessed', refHelp: ' Try a reference like John 3:16, Psalm 23 or 1 Cor 13:4–7, or search for a word.',
      lookingBook: 'Looking for the book? ', openBook: 'Open {book}', loading: 'Loading {label}…', verse: 'Verse ', readCtx: 'Read {book} {c} in context',
      first: 'Showing the first {n} verses. Open the chapters to keep reading.', passageSay: '{label}, {n} {verses}, Berean Standard Bible.',
      oneVerse: 'verse', manyVerses: 'verses', passageFail: 'Sorry, that passage could not load. Please try again.', searching: 'Searching…',
      noWords: 'Try a more specific word, like "shepherd" or "forgive". Very common words (the, and, of…) are skipped.', noWordsSay: 'No search words.',
      more: 'Show more results', including: ' (including {forms})', inBook: ' in {book}', count: '{n} {verses}{where} match “{q}”{forms}. Berean Standard Bible (BSB).',
      none: 'No verses{where} match “{q}”. Check the spelling, try another word, or type a reference like John 3:16.', searchFail: 'Sorry, search could not load. Please try again.',
      byBook: 'Results by book', allBooks: 'All books', goAlt: 'Go to {label}', other: '' };
    if (DATA.ui) Object.keys(DATA.ui).forEach(function (k) { if (DATA.ui[k] != null && DATA.ui[k] !== '') U[k] = DATA.ui[k]; });
    function T(k, o) { return U[k].replace(/\{(\w+)\}/g, function (_, n) { return o && o[n] != null ? o[n] : ''; }); }
    input.value = q;
    function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
    function say(msg) { status.textContent = msg; }
    function link(href, text, cls) { var a = el('a', cls, text); a.href = href; return a; }
    function refText(b, c, v) { var bk = Ref.books[b]; return bk.n + ' ' + (bk.c.length === 1 ? v : c + ':' + v); }
    function nv(n) { return n === 1 ? U.oneVerse : U.manyVerses; }
    // sc = [[start, length]] divine-name spans (Spanish house rule). Reader text: <span class="yhwh">Señor</span> in small caps
    // (read aloud as «Señor»). caps = plain-text snippet style: «SEÑOR» in capitals. nameHit marks them for Yahvé/Yah/Jehová.
    function highlight(node, text, re, sc, caps, nameHit) {
      var segs = [], at = 0;
      (sc || []).forEach(function (r) { if (r[0] > at) segs.push([text.slice(at, r[0]), false]); segs.push([text.slice(r[0], r[0] + r[1]), true]); at = r[0] + r[1]; });
      if (at < text.length || !segs.length) segs.push([text.slice(at), false]);
      segs.forEach(function (sg) {
        if (sg[1]) {
          var sp = caps ? document.createTextNode(sg[0]) : el('span', 'yhwh', sg[0].charAt(0) + sg[0].slice(1).toLowerCase());
          var hit = nameHit; if (!hit && re) { re.lastIndex = 0; hit = !!re.exec(' ' + C.fold(sg[0]) + ' '); }
          if (hit) { var mk = el('mark'); mk.appendChild(sp); node.appendChild(mk); return; }
          node.appendChild(sp); return;
        }
        plain(node, sg[0], re);
      });
    }
    function plain(node, text, re) {
      if (!re) { node.appendChild(document.createTextNode(text)); return; }
      // match on the folded text (same length per character for the scripts used here) so "corazon" marks "corazón"
      var ft = Array.prototype.map.call(text, function (ch) { var f = C.fold(ch); return f.length === 1 ? f : ch; }).join('');
      var last = 0, m; re.lastIndex = 0;
      while ((m = re.exec(ft))) {
        var at = m.index + m[1].length, end = at + m[2].length;
        node.appendChild(document.createTextNode(text.slice(last, at))); node.appendChild(el('mark', null, text.slice(at, end))); last = end;
        if (!m[0].length) re.lastIndex++;
      }
      node.appendChild(document.createTextNode(text.slice(last)));
    }
    if (!q) { say(''); return; }
    var ref = Ref.parse(q);
    // Spanish house rule: a query word that is the divine name (or an alias of it) is shown back as «SEÑOR» in the tab title and the
    // result count; only the query box keeps what the reader typed. No-op when there are no aliases (English).
    function shownQ(s) {
      if (!Object.keys(ALIAS).length) return s;
      return s.replace(/[^\s"'«»“”‘’.,;:!?¿¡()\[\]]+/g, function (w) {
        var f = C.fold(w).replace(/[^a-z0-9\u00f1]/g, '');
        return (f === NAMETOK || ALIAS[f] === NAMETOK) ? 'SEÑOR' : w;
      });
    }
    document.title = T('title', { q: ref && ref.ok ? ref.label : shownQ(q) });  // references always shown as "Juan 3:16"
    if (ref && !ref.ok) {
      var em = el('p', 'bb-msg', ref.error + U.refHelp); out.appendChild(em);
      if (ref.alt) { var ap = el('p', 'bb-msg'); ap.appendChild(link(SEARCH + '?q=' + encodeURIComponent(ref.altLabel), T('goAlt', { label: ref.altLabel }))); out.appendChild(ap); }
      say(ref.error); return;
    }
    if (ref && ref.kind === 'chapter') { var s0 = ref.segs[0]; location.replace(Ref.chapterUrl(s0.b, s0.c1)); return; }
    if (ref && ref.kind === 'passage') return showPassage(ref);
    if (ref && ref.kind === 'book') {
      var card = el('p', 'bb-msg bb-bookhit'); card.appendChild(document.createTextNode(U.lookingBook)); card.appendChild(link(BASE + Ref.books[ref.book].s + '/', T('openBook', { book: Ref.books[ref.book].n }))); out.appendChild(card);
    }
    return showWords();

    function showPassage(r) {
      var segs = r.segs, ids = [];
      segs.forEach(function (s) { ids = ids.concat(C.passageIds(s)); });
      var cut = ids.length > MAX_PASSAGE; if (cut) ids = ids.slice(0, MAX_PASSAGE);
      say(T('loading', { label: r.label }));
      C.texts(ids).then(function (vs) {
        var sec = el('section', 'bb-passage'); sec.setAttribute('aria-labelledby', 'bb-ph');
        var h = el('h2', null, r.label + ' '); h.id = 'bb-ph'; h.appendChild(el('span', 'bb-tag', TAG)); sec.appendChild(h);
        var bq = el('blockquote', 'bb-text bb-quote'), p = null, lastC = null, lastB = null;
        vs.forEach(function (x) {
          if (x.b !== lastB || x.c !== lastC) {
            if (lastC !== null) bq.appendChild(el('h3', 'bb-ch', Ref.books[x.b].n + ' ' + x.c));
            p = el('p'); bq.appendChild(p); lastB = x.b; lastC = x.c;
          }
          var span = el('span', 'v'); var sup = el('sup', 'vn'); sup.appendChild(el('span', 'sr', U.verse)); sup.appendChild(document.createTextNode(String(x.v)));
          span.appendChild(sup); highlight(span, x.text, null, x.sc, false, false); span.appendChild(document.createTextNode(' ')); p.appendChild(span);
        });
        sec.appendChild(bq);
        var f = vs[0]; var more = el('p', 'bb-ctx'); more.appendChild(link(Ref.chapterUrl(f.b, f.c, f.v), T('readCtx', { book: Ref.books[f.b].n, c: f.c })));
        var xu = C.xUrl(f.b, f.c, f.v);
        if (xu && DATA.x.label) { more.appendChild(document.createTextNode(' · ')); var xa = link(xu, DATA.x.label); xa.hreflang = DATA.x.lang; xa.lang = DATA.x.lang; more.appendChild(xa); }
        sec.appendChild(more);
        if (cut) sec.appendChild(el('p', 'bb-msg', T('first', { n: MAX_PASSAGE })));
        out.appendChild(sec); say(T('passageSay', { label: r.label, n: vs.length, verses: nv(vs.length) }));
      }).catch(function () { say(U.passageFail); });
    }

    function showWords() {
      say(U.searching);
      C.search(q).then(function (res) {
        if (res.empty) { out.appendChild(el('p', 'bb-msg', U.noWords)); say(U.noWordsSay); return; }
        var allIds = res.ids, bookIdx = -1;
        if (bookSlug) Ref.books.forEach(function (b, i) { if (b.s === bookSlug) bookIdx = i; });
        var matchedWords = []; res.terms.forEach(function (t) { matchedWords = matchedWords.concat(t.matched); });
        var nameHit = matchedWords.indexOf(NAMETOK) >= 0 && !!DATA.alias && Object.keys(DATA.alias).length > 0;
        var esc = matchedWords.map(function (w) { return w.replace(/[^a-z0-9\u00f1]/g, ''); }).filter(Boolean).sort(function (a, b) { return b.length - a.length; });
        var re = esc.length ? new RegExp('(^|[^a-z0-9\u00f1])(' + esc.join('|') + ')(?![a-z0-9\u00f1])', 'g') : null;
        var pos = 0, shown = 0, list = el('ol', 'bb-results'), btn = el('button', 'bb-more', U.more), head = el('p', 'bb-count');
        var ids = bookIdx >= 0 ? allIds.filter(function (id) { return Ref.refOf(id).b === bookIdx; }) : allIds;
        out.appendChild(head);
        if (!res.phrases.length && allIds.length) out.appendChild(byBook(allIds, bookIdx));
        out.appendChild(list); btn.type = 'button'; btn.hidden = true; out.appendChild(btn);
        var shownForms = matchedWords.filter(function (w) { return !(Object.keys(ALIAS).length && w === NAMETOK); });   // the hidden name token is never listed
        var forms = shownForms.length > res.terms.length ? T('including', { forms: shownForms.join(', ') }) : '';
        function more() {
          btn.disabled = true;
          var found = [];
          (function step() {
            if (found.length >= PAGE || pos >= ids.length) return done();
            var chunk = ids.slice(pos, pos + 60); pos += chunk.length;
            C.texts(chunk).then(function (vs) {
              vs.forEach(function (x) { if (!res.phrases.length || C.phraseOk(x.text, res.phrases)) found.push(x); });
              step();
            });
          })();
          function done() {
            var keep = found; // phrase mode can overshoot one page slightly; show everything found
            keep.forEach(function (x) {
              var li = el('li'), a = link(Ref.chapterUrl(x.b, x.c, x.v), refText(x.b, x.c, x.v)), t = el('p', 'bb-snip');
              li.appendChild(a); li.appendChild(el('span', 'bb-tag', ' ' + TAG)); highlight(t, x.text, re, x.sc, true, nameHit); li.appendChild(t); list.appendChild(li);
            });
            shown += keep.length;
            btn.hidden = pos >= ids.length; btn.disabled = false;
            var where = bookIdx >= 0 ? T('inBook', { book: Ref.books[bookIdx].n }) : '';
            var n = res.phrases.length ? (pos >= ids.length ? shown : shown + '+') : ids.length;
            head.textContent = n ? T('count', { n: n, verses: nv(n), where: where, q: shownQ(q), forms: forms }) : T('none', { where: where, q: shownQ(q) });
            say(head.textContent);
          }
        }
        btn.addEventListener('click', more);
        more();
      }).catch(function () { say(U.searchFail); });
    }
    function byBook(ids, active) {
      var counts = {}; ids.forEach(function (id) { var b = Ref.refOf(id).b; counts[b] = (counts[b] || 0) + 1; });
      var d = el('details', 'bb-bybook'); d.appendChild(el('summary', null, U.byBook));
      var ul = el('ul');
      if (active >= 0) { var li0 = el('li'); li0.appendChild(link(SEARCH + '?q=' + encodeURIComponent(q), U.allBooks)); ul.appendChild(li0); }
      Object.keys(counts).map(Number).sort(function (a, b) { return a - b; }).forEach(function (b) {
        var li = el('li'), a = link(SEARCH + '?q=' + encodeURIComponent(q) + '&book=' + Ref.books[b].s, Ref.books[b].n + ' (' + counts[b] + ')');
        if (b === active) a.setAttribute('aria-current', 'true');
        li.appendChild(a); ul.appendChild(li);
      });
      d.appendChild(ul); if (active >= 0) d.open = true; return d;
    }
  }
});
