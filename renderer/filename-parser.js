// ── Filename → title parser ─────────────────────────────────────────────────
// Turns release-style video filenames into clean titles:
//   "Street.Fighter.2026.1080p.WEBRip.10Bit.DDP5.1.x265-NeoNoir.mkv" → "Street Fighter" (2026)
//   "[SubsPlease] Sousou no Frieren - 13 (1080p) [A1B2C3D4].mkv"     → "Sousou no Frieren", ep 13
//   "The.Office.US.S02E05.720p.HDTV.x264-GROUP.mkv"                   → "The Office", S2E5
//
// The title is whatever comes *before* the first release marker (year, resolution,
// source, codec, episode number…). Cutting there, instead of deleting known junk
// words, means tags and group names the lists don't know can never leak into it.
//
// Plain script in the renderer (window.FilenameParser); require()-able from Node.
(function (root) {
  'use strict';

  const VIDEO_EXT = /\.(?:mkv|mp4|m4v|avi|mov|wmv|flv|webm|mpe?g|m2ts|mts|ts|vob|ogv|ogm|3gp|divx|rmvb|iso)$/i;

  // Release tags, in any letter case.
  const TAG = new RegExp('^(?:' + [
    '\\d{3,4}[pi]', '[48]k', 'uhd', '\\d{3,4}x\\d{3,4}',                                  // resolution
    'blu-?ray', 'bd(?:rip|remux)?', 'br-?rip', 'remux', 'web-?(?:dl|rip)', 'hd-?rip',       // source
    'dvd(?:rip|scr|r|[59])?', 'hdtv(?:rip)?', '[ps]dtv', 'hd-?cam', 'cam-?rip', 'hd-?ts',
    'telesync', 'telecine', '(?:vhs|ppv|tv|sat|dvb)-?rip',
    '[xh]26[45]', 'hevc', 'avc', 'av1', 'vp9', 'xvid', 'divx', '(?:8|10|12)-?bits?', 'hi10p?', // video
    'hdr(?:10(?:\\+|plus)?)?', 'dovi', 'hlg',
    'dd(?:p|\\+)?\\d?', 'e-?ac-?3', 'ac-?3', 'aac\\d?', 'dts(?:-?(?:hd|x|ma|es))?',          // audio
    'truehd', 'atmos', 'flac', 'l?pcm', 'mp3',
    'amzn', 'dsnp', 'hmax', 'atvp', 'pcok', 'pmtp', 'crav',                                 // services
    'dual-?audio', 'multi-?subs?', '(?:hard|soft)-?subs?', 'vostfr', 'truefrench', 'subfrench',
    'repack\\d?', 'rerip', 'readnfo', 'nfofix',
  ].join('|') + ')$', 'i');

  // Release words that are also ordinary words: a marker only when written in
  // capitals ("Charlottes.Web.2006" keeps "Web", "Movie.2024.WEB.x264" drops it).
  const CAPS_TAG = new RegExp('^(?:' + [
    'WEB', 'CAM', 'TS', 'TC', 'HC', 'SCR', 'SCREENER', 'R5', 'HD', 'SD', 'FHD', 'DV', 'SDR', 'IMAX', 'OPUS',
    'NF', 'MAX', 'HULU', 'STAN', 'CR', 'iT',
    'PROPER', 'REAL', 'EXTENDED', 'UNRATED', 'UNCUT', 'REMASTERED', 'THEATRICAL', 'LIMITED',
    'INTERNAL', 'iNTERNAL', 'RETAIL', 'COMPLETE', 'DUBBED', 'SUBBED', 'MULTI', 'DUAL', 'CRITERION', 'HYBRID',
    'ENG', 'ITA', 'FRE', 'GER', 'SPA', 'HIN', 'JAP', 'KOR', 'RUS', 'ENGLISH', 'FRENCH', 'GERMAN', 'ITALIAN',
    'SPANISH', 'HINDI', 'TAMIL', 'TELUGU', 'KOREAN', 'JAPANESE', 'CHINESE', 'RUSSIAN', 'NORDIC', 'LATINO',
  ].join('|') + ')$');

  // Years later than this are title words ("Blade.Runner.2049.1080p").
  const MAX_YEAR = new Date().getFullYear() + 3;
  const YEARLIKE = /^(?:19|20)\d{2}$/;

  // Where a TV episode is named. `s`/`e` are capture-group indexes.
  const EPISODE_PATTERNS = [
    { re: /\bS(\d{1,2}) ?E(\d{1,4})(?!\d)/gi,                   s: 1, e: 2 }, // S01E05, S01 E05
    { re: /\bSeason ?(\d{1,2}) ?(?:Episode|Ep) ?(\d{1,4})\b/gi, s: 1, e: 2 }, // Season 1 Episode 5
    { re: /\b(\d{1,2})x(\d{2,3})\b/gi,                          s: 1, e: 2 }, // 1x05
    { re: /\b(?:Episode|Ep) ?(\d{1,4})\b/gi,                    e: 1 },       // Episode 5, Ep05
    { re: /\bE(\d{2,4})\b/gi,                                   e: 1 },       // E05
    { re: / [-–—~] ?(\d{1,4})(?:v\d)?(?= |$)/g,                 e: 1 },       // anime: "Title - 13", "- 013v2"
    { re: /\b(?:S|Season ?)(\d{1,2})\b/gi,                      s: 1 },       // season only: "Title S2 - 05"
  ];

  const SMALL_WORDS = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into',
    'nor', 'of', 'on', 'or', 'over', 'the', 'to', 'vs', 'via', 'with']);

  // ── Filenames ───────────────────────────────────────────────────────────────
  // → { name, year, season, episode }; season/episode/year are null when absent.
  function parseFilename(filename) {
    const base = String(filename || '').replace(/^.*[\\/]/, '').replace(VIDEO_EXT, '');
    const s = normalize(base);
    const marker = findEpisodeMarker(s);
    const region = marker.at >= 0 ? s.slice(0, marker.at) : s;
    const { title, year } = cutTitle(region, /[a-z]{2}/.test(s));
    return {
      name: tidyTitle(title) || tidyTitle(s) || base.trim(),
      year,
      season: marker.season,
      episode: marker.episode,
    };
  }

  function normalize(base) {
    return base
      .replace(/^\s*www\.[\w-]+(?:\.[\w-]+)*?\.(?:com|net|org|info|biz|co|io|me|to|tv|cc|ws|mx|in|nz|uk|ru|se|ag|cx|li|is|eu|pw|xyz|lol|top|vip|site|club|link|live|pro|world|online)(?![a-z0-9])[\s_.\-–—]*/i, '')
      .replace(/\[(\d{1,3})(?:v\d)?\]/g, ' - $1 ')                        // "[13]" → episode 13
      .replace(/[([](?:19|20)\d{2}[)\]]/g, m => ` ${m.slice(1, -1)} `)    // "(2026)" → year
      .replace(/\[[^\]]*\]|\([^)]*\)|\{[^}]*\}/g, ' ')                    // other bracketed tags
      .replace(/\b([hx])\.(26[45])\b/gi, '$1$2')                           // keep "H.264" whole
      .replace(/[._]+/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s\-–—~]+/, '')
      .trim();
  }

  // Earliest episode/season marker: where the title ends, plus the numbers.
  function findEpisodeMarker(s) {
    const hits = [];
    for (const { re, s: si, e: ei } of EPISODE_PATTERNS) {
      re.lastIndex = 0;
      for (let m; (m = re.exec(s));) {
        if (ei && !si && YEARLIKE.test(m[ei])) continue;  // "Title - 2019" is a year
        hits.push({ at: m.index, season: si ? +m[si] : null, episode: ei ? +m[ei] : null });
        break;
      }
    }
    if (!hits.length) return { at: -1, season: null, episode: null };
    hits.sort((a, b) => a.at - b.at);
    const ep = hits.find(h => h.episode !== null);
    return {
      at: hits[0].at,
      season: ep?.season ?? hits.find(h => h.season !== null)?.season ?? null,
      episode: ep ? ep.episode : null,
    };
  }

  // Title = tokens before the first release tag; if a year sits before that tag,
  // cut at the year instead ("Wonder.Woman.1984.2020.1080p" → "Wonder Woman 1984").
  // Never cuts at the first token, so "1917" or "2012" survive as titles.
  function cutTitle(region, capsOk) {
    const tokens = region.split(' ').filter(Boolean);
    let tagAt = tokens.findIndex((t, i) => i > 0 && isTag(t, capsOk));
    if (tagAt === -1) tagAt = tokens.length;
    let yearAt = -1;
    for (let i = tagAt - 1; i > 0 && yearAt === -1; i--) if (asYear(tokens[i])) yearAt = i;
    return {
      title: tokens.slice(0, yearAt === -1 ? tagAt : yearAt).join(' '),
      year: yearAt === -1 ? null : asYear(tokens[yearAt]),
    };
  }

  function isTag(token, capsOk) {
    if (/^-+\w/.test(token)) return true;              // "-GROUP" split off by a space
    const head = token.split('-')[0];                  // "x265-NeoNoir" → "x265"
    return [token, head].some(t => TAG.test(t) || (capsOk && CAPS_TAG.test(t)));
  }

  function asYear(token) {
    const head = token.split('-')[0];
    return YEARLIKE.test(head) && +head <= MAX_YEAR ? +head : null;
  }

  function tidyTitle(title) {
    let t = trimSeparators(title)
      .replace(/ (?:extended|theatrical|director'?s|ultimate|special|collector'?s|anniversary|criterion|uncut|unrated|remastered) (?:cut|edition|version)$/i, '');
    if (/[a-z]/.test(t)) t = t.replace(/ (?:US|UK|AU|NZ|CA)$/, '');   // "The.Office.US"; "This.Is.Us" keeps "Us"
    t = trimSeparators(t)
      .replace(/(?<![\w'])(?:[A-Za-z] )+[A-Za-z](?![\w'])/g, m => m.replace(/ /g, '.') + '.'); // "S W A T" → "S.W.A.T."
    return /[A-Z]/.test(t) ? t : titleCase(t);         // only all-lowercase names get re-cased
  }

  function trimSeparators(t) {
    return t.replace(/^[\s\-–—~_.,:;+|#]+/, '').replace(/[\s\-–—~_.,:;+|#([]+$/, '');
  }

  function titleCase(t) {
    const words = t.split(' ');
    return words.map((w, i) => (i > 0 && i < words.length - 1 && SMALL_WORDS.has(w))
      ? w
      : w.replace(/(^|-)(\p{L})/gu, (_, sep, c) => sep + c.toUpperCase())).join(' ');
  }

  // ── Names saved by the old cleaner ──────────────────────────────────────────
  // The previous version deleted known tags but kept the rest, saving names like
  // "Street Fighter 10Bit 1 -NeoNoir". This trims that residue. It never cuts at a
  // year and only strips stray numbers after finding junk, so typed names such as
  // "Kill Bill Vol 1" or "Wonder Woman 1984" are left alone.
  const SEQUEL_WORD = /^(?:vol|volume|part|pt|chapter|ch|episode|ep|no|book|act|phase|season)$/i;

  function cleanStoredName(name) {
    if (typeof name !== 'string') return name;
    let tokens = name.trim().split(/\s+/).filter(Boolean);
    let junk = false;
    const tagAt = tokens.findIndex((t, i) => i > 0 && isTag(t, false));
    if (tagAt > 0) { tokens = tokens.slice(0, tagAt); junk = true; }

    let popped = '';
    while (tokens.length > 1) {
      const last = tokens[tokens.length - 1];
      const prev = tokens[tokens.length - 2];
      const residue = /^-/.test(last)                               // "-GROUP" or a dangling "-"
        || (junk && /^\+\d$/.test(last))                            // "+5" from "DD+5.1"
        || (junk && /^26[45]$/.test(last))                          // "264" from "H.264"
        || (junk && /^[hx]$/i.test(last) && /^26[45]$/.test(popped))
        || (junk && /^[01]$/.test(last) && !SEQUEL_WORD.test(prev)); // "1" from "DDP5.1"
      if (!residue) break;
      junk = true;
      popped = tokens.pop();
    }
    if (!junk) return name;
    return trimSeparators(tokens.join(' ')) || name;
  }

  // ── Matching ────────────────────────────────────────────────────────────────
  // Comparison key: case, accents, punctuation and a "(2026)" suffix are ignored,
  // so "Thunderbolts*" = "Thunderbolts" and "Daredevil - Born Again" = "Daredevil Born Again".
  function normalizeTitle(title) {
    return String(title || '')
      .normalize('NFKD').replace(/[̀-ͯ]/g, '')
      .toLowerCase()
      .replace(/&/g, ' and ')
      .replace(/['’`]/g, '')
      .replace(/\(\s*(?:19|20)\d{2}\s*\)/g, ' ')
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  const api = { parseFilename, cleanStoredName, normalizeTitle };
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FilenameParser = api;
})(this);
