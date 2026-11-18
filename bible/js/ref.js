/* Truli Blessed Bible: reference parser (BSB). No dependencies, no network. Works in the browser (window.TBRef) and in Node
   (module.exports = factory) for tests. DATA = TB_BIBLE from books-data.js: {books:[{n,s,c:[verse counts]}], aliases:{key:index}}.
   parse("1 Cor 13:4-7") -> {ok:true, segs:[{b,c1,v1,c2,v2}], label, kind}; null when the text is not a reference;
   {ok:false, error} when it names a book but the chapter/verse is wrong.
   Optional DATA fields (used by the Spanish /es/biblia/ build; English defaults otherwise): base (URL prefix), ordinals
   ([[word, digit]]), msg (error templates), commaVerse ("Jn 3,16" accepted as 3:16), noCommaList (lists shown as "3:16; 3:18"), moved ([{b,c,v1,v2,toC,toV1,toV2}] verses that
   another Bible numbers differently, e.g. Romans 14:24-26 vs 16:25-27; a ref into one gets a helpful error + r.alt). */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory;
  else root.TBRef = factory(root.TB_BIBLE);
})(typeof self !== 'undefined' ? self : this, function (DATA) {
  'use strict';
  var B = DATA.books, A = DATA.aliases, start = [], cstart = [], total = 0;
  B.forEach(function (bk, i) {
    start[i] = total; cstart[i] = []; var t = 0;
    bk.c.forEach(function (n, j) { cstart[i][j] = t; t += n; });
    total += t;
  });
  var ROMAN = DATA.ordinals || [['iii', '3'], ['ii', '2'], ['i', '1'], ['third', '3'], ['second', '2'], ['first', '1'], ['3rd', '3'], ['2nd', '2'], ['1st', '1']];
  ROMAN = ROMAN.slice().sort(function (x, y) { return y[0].length - x[0].length; });
  var ORD = ROMAN.map(function (r) { return r[0]; }).join('|'), BASE = DATA.base || '/bible/', MOVED = DATA.moved || [];
  var MSG = { chapters: '{book} has {n} chapters.', chapter1: '{book} has 1 chapter.', verses: '{book} {c} has {n} verses.',
    backwards: 'That range runs backwards.', format: 'Check the reference format, e.g. John 3:16 or Psalm 23.', format1: 'Check the reference format, e.g. John 3:16.',
    after: 'Check the reference after "{p}".', moved: '{ref} is numbered {to} in this Bible.' };
  if (DATA.msg) Object.keys(DATA.msg).forEach(function (k) { if (DATA.msg[k]) MSG[k] = DATA.msg[k]; });
  function tpl(k, o) { return MSG[k].replace(/\{(\w+)\}/g, function (_, n) { return o[n]; }); }
  function fold(s) { return String(s).normalize('NFKD').replace(/[\u0300-\u036f]/g, ''); }
  function key(s) { return fold(s).toLowerCase().replace(/[\s.]/g, ''); }
  function findBook(raw, allowPrefix) {
    var k = key(raw); if (!k) return -1;
    if (A.hasOwnProperty(k)) return A[k];
    var m = fold(raw).toLowerCase().trim().match(new RegExp('^(' + ORD + ')\\s+(.+)$'));
    if (m) { for (var r = 0; r < ROMAN.length; r++) if (ROMAN[r][0] === m[1]) { var k2 = ROMAN[r][1] + key(m[2]); if (A.hasOwnProperty(k2)) return A[k2]; k = k2; } }
    if (!allowPrefix || k.replace(/^\d/, '').length < 2) return -1;
    var hit = -1;
    for (var i = 0; i < B.length; i++) {
      if (key(B[i].n).indexOf(k) === 0) { if (hit >= 0 && hit !== i) return -1; hit = i; }
    }
    return hit;
  }
  function err(msg) { return { ok: false, error: msg }; }
  function nVerses(b, c) { return B[b].c[c - 1]; }
  function single(b) { return B[b].c.length === 1; }
  function idOf(b, c, v) { return start[b] + cstart[b][c - 1] + (v - 1); }
  function refOf(id) {
    var lo = 0, hi = B.length - 1;
    while (lo < hi) { var mid = (lo + hi + 1) >> 1; if (start[mid] <= id) lo = mid; else hi = mid - 1; }
    var b = lo, r = id - start[b], cs = cstart[b], c = 0;
    while (c + 1 < cs.length && cs[c + 1] <= r) c++;
    return { b: b, c: c + 1, v: r - cs[c] + 1 };
  }
  function fmtSeg(s) {
    var n = B[s.b].n, one = single(s.b);
    if (s.v1 == null) return s.c1 === s.c2 ? n + (one ? '' : ' ' + s.c1) : n + ' ' + s.c1 + '\u2013' + s.c2;
    var head = one ? n + ' ' + s.v1 : n + ' ' + s.c1 + ':' + s.v1;
    if (s.c1 === s.c2 && s.v1 === s.v2) return head;
    if (s.c1 === s.c2) return head + '\u2013' + s.v2;
    return head + '\u2013' + s.c2 + ':' + s.v2;
  }
  function fmt(segs) {
    var out = [], prev = null;
    segs.forEach(function (s) {
      var t = fmtSeg(s);
      if (prev && prev.b === s.b) {
        var same = !DATA.noCommaList && s.v1 != null && prev.v1 != null && prev.c2 === s.c1 && s.c1 === s.c2;  // Spanish: "Juan 3:16; 3:18", never a comma
        t = t.slice(B[s.b].n.length + 1);
        if (same && t.indexOf(':') >= 0) t = t.slice(t.indexOf(':') + 1);
        out.push((same ? ', ' : '; ') + t);
      } else out.push((prev ? '; ' : '') + t);
      prev = s;
    });
    return out.join('');
  }
  // Parse the chapter/verse part for one book. ctx carries the "current chapter" across comma lists ("3:16,18").
  // A verse that does not exist here but that another Bible numbers this way (only when it is out of range here).
  function movedHit(b, s) {
    for (var i = 0; i < MOVED.length; i++) {
      var m = MOVED[i]; if (m.b !== b) continue;
      // m.empty: the numbers exist in this Bible but are empty placeholders (Spanish Romanos 16:25-27, shown with a note) -> still point to the moved text
      var a = s.c1 === m.c && s.v1 >= m.v1 && s.v1 <= m.v2 && (m.empty || s.v1 > nVerses(b, s.c1));
      var z = s.c2 === m.c && s.v2 >= m.v1 && s.v2 <= m.v2 && (m.empty || s.v2 > nVerses(b, s.c2));
      if (!a && !z) continue;
      var alt = { b: b, c1: m.toC, v1: m.toV1, c2: m.toC, v2: m.toV2 };
      var r = err(tpl('moved', { ref: fmtSeg({ b: b, c1: m.c, v1: m.v1, c2: m.c, v2: m.v2 }), to: fmtSeg(alt) }));
      r.alt = alt; r.altLabel = fmtSeg(alt); return r;
    }
    return null;
  }
  function parseSpec(b, spec) {
    var segs = [], cur = null, nch = B[b].c.length;
    if (DATA.commaVerse) spec = spec.replace(/^(\d+),(\d)/, '$1:$2'); // Spanish style "Jn 3,16" (no space) = 3:16
    spec = spec.replace(/(\d)\s*[.:]\s*(\d)/g, '$1:$2').replace(/(\d)[ab]\b/g, '$1').replace(/\s*-\s*/g, '-').replace(/^(\d+) (\d+)/, '$1:$2');
    var items = spec.split(/\s*,\s*/);
    for (var i = 0; i < items.length; i++) {
      var it = items[i].trim(), m; if (!it) return err(MSG.format1);
      var s;
      if ((m = it.match(/^(\d+):(\d+)-(\d+):(\d+)$/))) s = { c1: +m[1], v1: +m[2], c2: +m[3], v2: +m[4] };
      else if ((m = it.match(/^(\d+):(\d+)-(\d+)$/))) s = { c1: +m[1], v1: +m[2], c2: +m[1], v2: +m[3] };
      else if ((m = it.match(/^(\d+):(\d+)$/))) s = { c1: +m[1], v1: +m[2], c2: +m[1], v2: +m[2] };
      else if ((m = it.match(/^(\d+)-(\d+)$/))) {
        if (cur != null) s = { c1: cur, v1: +m[1], c2: cur, v2: +m[2] };
        else if (single(b)) s = { c1: 1, v1: +m[1], c2: 1, v2: +m[2] };
        else s = { c1: +m[1], v1: null, c2: +m[2], v2: null };
      } else if ((m = it.match(/^(\d+)$/))) {
        if (cur != null) s = { c1: cur, v1: +m[1], c2: cur, v2: +m[1] };
        else if (single(b) && +m[1] !== 1) s = { c1: 1, v1: +m[1], c2: 1, v2: +m[1] };
        else s = { c1: +m[1], v1: null, c2: +m[1], v2: null };
      } else return err(MSG.format);
      s.b = b;
      if (s.c1 < 1 || s.c1 > nch || s.c2 < 1 || s.c2 > nch) return err(tpl(nch === 1 ? 'chapter1' : 'chapters', { book: B[b].n, n: nch }));
      if (s.v1 != null) {
        var mv = movedHit(b, s);
        if (mv) return mv;
        if (s.v1 < 1 || s.v1 > nVerses(b, s.c1)) return err(tpl('verses', { book: B[b].n, c: s.c1, n: nVerses(b, s.c1) }));
        if (s.v2 < 1 || s.v2 > nVerses(b, s.c2)) return err(tpl('verses', { book: B[b].n, c: s.c2, n: nVerses(b, s.c2) }));
        if (idOf(b, s.c2, s.v2) < idOf(b, s.c1, s.v1)) return err(MSG.backwards);
        cur = s.c2;
      } else if (s.c2 < s.c1) return err(MSG.backwards);
      segs.push(s);
    }
    return { ok: true, segs: segs };
  }
  function parse(input) {
    var q = fold(String(input || '')).replace(/[\u2010-\u2015\u2212]/g, '-').replace(/\s+/g, ' ').trim();
    if (!q || q.length > 200 || /["\u201c\u201d]/.test(q)) return null;
    var parts = q.split(/\s*;\s*/), segs = [], lastBook = -1;
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i]; if (!p) continue;
      var m = p.match(new RegExp('^((?:[1-3]|' + ORD + ')?\\s*[a-z][a-z .]*?)\\s*(\\d[\\d\\s:.,ab-]*)?$', 'i'));
      var b = -1, spec = null;
      if (m) {
        spec = m[2] ? m[2].trim() : null;
        if (spec == null) { var fk = key(m[1]); b = DATA.full.hasOwnProperty(fk) ? DATA.full[fk] : -1; } // a bare book needs its full name
        else b = findBook(m[1], true);
      }
      if (b < 0 && lastBook >= 0 && /^\d[\d\s:.,ab-]*$/.test(p)) { b = lastBook; spec = p; }
      if (b < 0) return i === 0 ? null : err(tpl('after', { p: segs.length ? fmt(segs) : parts[i - 1] }));
      if (spec == null) {
        if (parts.length === 1) return { ok: true, kind: 'book', segs: [{ b: b, c1: 1, v1: null, c2: B[b].c.length, v2: null }], label: B[b].t || B[b].n, book: b };
        segs.push({ b: b, c1: 1, v1: null, c2: B[b].c.length, v2: null });
      } else {
        var r = parseSpec(b, spec); if (!r.ok) return r;
        segs = segs.concat(r.segs);
      }
      lastBook = b;
    }
    if (!segs.length) return null;
    var kind = segs.length === 1 && segs[0].v1 == null && segs[0].c1 === segs[0].c2 ? 'chapter' : 'passage';
    return { ok: true, kind: kind, segs: segs, label: fmt(segs) };
  }
  function chapterUrl(b, c, v) { return BASE + B[b].s + '/' + c + '/' + (v ? '#v' + v : ''); }
  return { parse: parse, format: fmt, fmtSeg: fmtSeg, base: BASE, idOf: idOf, refOf: refOf, chapterUrl: chapterUrl, books: B, total: total, findBook: findBook };
});
