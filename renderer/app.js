// ── State ─────────────────────────────────────────────────────────────────
let entries          = [];
let activeTab        = 'watching';
let searchQuery      = '';
let ratingFilter     = '';
let editingId        = null;
let pendingPosterPath = null;

// ── DOM refs ──────────────────────────────────────────────────────────────
const cardList      = document.getElementById('card-list');
const emptyState    = document.getElementById('empty-state');
const searchInput   = document.getElementById('search-input');
const modalOverlay  = document.getElementById('modal-overlay');
const modalTitle    = document.getElementById('modal-title');

const fName         = document.getElementById('f-name');
const fSeason       = document.getElementById('f-season');
const fEpisode      = document.getElementById('f-episode');
const fHours        = document.getElementById('f-hours');
const fMinutes      = document.getElementById('f-minutes');
const fSeconds      = document.getElementById('f-seconds');
const fTotalEp      = document.getElementById('f-total-ep');
const fTotalHours   = document.getElementById('f-total-hours');
const fTotalMinutes = document.getElementById('f-total-minutes');
const fTotalSeconds = document.getElementById('f-total-seconds');
const fRating       = document.getElementById('f-rating');
const fDesc         = document.getElementById('f-desc');
const fReleaseDate  = document.getElementById('f-release-date');
const releaseDateField = document.getElementById('release-date-field');
const ratingDisplay = document.getElementById('rating-display');
const posterPreview = document.getElementById('poster-preview');
const btnClearPoster = document.getElementById('btn-clear-poster');
const tvFields      = document.getElementById('tv-fields');
const movieFields   = document.getElementById('movie-fields');

// ── Settings ──────────────────────────────────────────────────────────────
const DEFAULT_SETTINGS = { vlcHost: 'localhost', vlcPort: 8080, vlcPassword: '', tmdbApiKey: '' };
let settings = { ...DEFAULT_SETTINGS };

function loadSettings() {
  try {
    const saved = JSON.parse(localStorage.getItem('keeptrack-settings') || '{}');
    settings = { ...DEFAULT_SETTINGS, ...saved };
  } catch {}
}

function persistSettings() {
  localStorage.setItem('keeptrack-settings', JSON.stringify(settings));
}

document.getElementById('btn-settings').addEventListener('click', () => {
  document.getElementById('s-tmdb-key').value      = settings.tmdbApiKey;
  document.getElementById('s-vlc-host').value      = settings.vlcHost;
  document.getElementById('s-vlc-port').value      = settings.vlcPort;
  document.getElementById('s-vlc-password').value  = settings.vlcPassword;
  document.getElementById('settings-overlay').style.display = 'flex';
});

function closeSettings() {
  document.getElementById('settings-overlay').style.display = 'none';
}
const EYE_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
const EYE_OFF_ICON = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94"/><path d="M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19"/><path d="M14.12 14.12a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';
document.querySelectorAll('.secret-toggle').forEach(btn => {
  btn.innerHTML = EYE_ICON;
  btn.addEventListener('click', () => {
    const input = document.getElementById(btn.dataset.target);
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    btn.classList.toggle('revealed', show);
    btn.innerHTML = show ? EYE_OFF_ICON : EYE_ICON;
    btn.setAttribute('aria-label', (show ? 'Hide ' : 'Show ') + (btn.dataset.target === 's-vlc-password' ? 'password' : 'API key'));
  });
});
document.getElementById('settings-close').addEventListener('click', closeSettings);
document.getElementById('settings-cancel').addEventListener('click', closeSettings);
document.getElementById('settings-overlay').addEventListener('click', e => {
  if (e.target === document.getElementById('settings-overlay')) closeSettings();
});
document.getElementById('settings-save').addEventListener('click', () => {
  settings.tmdbApiKey  = document.getElementById('s-tmdb-key').value.trim();
  settings.vlcHost     = document.getElementById('s-vlc-host').value.trim() || 'localhost';
  settings.vlcPort     = parseInt(document.getElementById('s-vlc-port').value) || 8080;
  settings.vlcPassword = document.getElementById('s-vlc-password').value;
  persistSettings();
  closeSettings();
  pollVLC();
});

// ── VLC Integration ───────────────────────────────────────────────────────
const { parseFilename, normalizeTitle } = window.FilenameParser;

let vlcConnected   = false;
let vlcNowPlaying  = null;
let vlcCurrentTime = null;
let vlcLength      = null;
let lastAutoFile   = null;

// Finds the card a playing file belongs to. Titles must match exactly (ignoring
// case and punctuation), so a wishlisted "Alien" never picks up "Alien Romulus".
function findExistingEntry(parsed) {
  const key = normalizeTitle(parsed.name);
  if (!key) return null;
  const isEpisode = parsed.episode !== null;
  const keysOf = e => [e.name, e.original_name].map(normalizeTitle).filter(Boolean);
  // Several cards can share a title: prefer the right type, then one being watched.
  const rank = e => (e.type === (isEpisode ? 'show' : 'movie') ? 2 : 0) + (e.status === 'watching' ? 1 : 0);
  const best = list => list.reduce((top, e) => (!top || rank(e) > rank(top) ? e : top), null);

  const exact = entries.filter(e => keysOf(e).includes(key));
  if (exact.length || !isEpisode) return best(exact);
  // Episodes also accept a whole-word prefix either way ("Re Zero" ↔ "Re Zero kara
  // Hajimeru…"), since show cards are often saved under a shorter name than the files.
  return best(entries.filter(e => e.type === 'show' &&
    keysOf(e).some(k => key.startsWith(k + ' ') || k.startsWith(key + ' '))));
}

function replaceEntry(updated) {
  const idx = entries.findIndex(e => e.id === updated.id);
  if (idx !== -1) entries[idx] = updated;
  return updated;
}

async function handleNowPlaying(filename, vlcTime, length) {
  const parsed    = parseFilename(filename);
  const existing  = findExistingEntry(parsed);
  const isEpisode = parsed.episode !== null;

  if (existing) {
    if (existing.type === 'show' && isEpisode) {
      // Only update episode when the file changes
      if (filename === lastAutoFile) return;
      lastAutoFile = filename;
      // Files like "Title - 05" carry no season: keep the card's
      const season = parsed.season ?? existing.season;
      replaceEntry(await window.api.updateEntry({ ...existing, season, episode: parsed.episode }));
      render();
      showToast(`Updated "${existing.name}" → S${String(season).padStart(2,'0')}E${String(parsed.episode).padStart(2,'0')}`);
    } else if (existing.type === 'movie' && vlcTime != null) {
      await syncMovieProgress(existing, filename, vlcTime, length);
    }
    return;
  }

  // Only create a new card when we first see this file
  if (filename === lastAutoFile) return;
  lastAutoFile = filename;
  const entryType  = isEpisode ? 'show' : 'movie';
  const season     = parsed.season ?? 1;
  const fileLength = length > 0 ? Math.round(length) : 0;
  // A movie's total is the file's own length; TMDB's runtime only if VLC doesn't know it
  const [total, posterUrl] = await Promise.all([
    isEpisode ? 0 : (fileLength || fetchTMDBMeta(parsed.name, 'movie', season, parsed.year)),
    fetchTMDBPoster(parsed.name, entryType, parsed.year),
  ]);
  let entry = await window.api.addEntry({
    name: parsed.name, original_name: parsed.name, type: entryType,
    season, episode: parsed.episode ?? 0,
    watch_time: isEpisode ? 0 : Math.floor(vlcTime || 0),
    rating: 0, description: '', poster_path: '', status: 'watching', total, release_date: null
  });
  if (posterUrl) {
    try {
      const posterPath = await window.api.downloadPoster(posterUrl, entry.id);
      if (posterPath) entry = await window.api.updateEntry({ ...entry, poster_path: posterPath });
    } catch {}  // a missing poster shouldn't lose the card
  }
  entries.unshift(entry);
  render();
  showToast(`Added "${parsed.name}" from VLC`);
}

// ── Movie playback progress ─────────────────────────────────────────────────
// The card mirrors VLC's position and the file's length on every poll. The DB is
// written when the position has moved PERSIST_STEP seconds, when the length is new,
// and once more when playback stops, so it lags VLC by one poll at most.
const PERSIST_STEP = 30;
let playback = null;   // { id, file, savedTime }: the movie playing in VLC right now

async function syncMovieProgress(entry, filename, vlcTime, length) {
  if (playback?.id !== entry.id) {
    await flushPlayback();
    playback = { id: entry.id, file: filename, savedTime: entry.watch_time || 0 };
  }
  const time  = Math.floor(vlcTime);
  const total = length > 0 ? Math.round(length) : (entry.total || 0);
  const lengthChanged = total !== (entry.total || 0);
  entry.watch_time = time;
  entry.total = total;
  const card = cardList.querySelector(`.card[data-id="${entry.id}"]`);
  if (card) paintMovieProgress(card, entry);

  if (lengthChanged || Math.abs(time - playback.savedTime) >= PERSIST_STEP) {
    playback.savedTime = time;
    replaceEntry(await window.api.updateEntry({ ...entry }));
  }
}

async function flushPlayback() {
  if (!playback) return;
  const { id, savedTime } = playback;
  playback = null;
  const entry = entries.find(e => e.id === id);
  if (entry && entry.watch_time !== savedTime) replaceEntry(await window.api.updateEntry({ ...entry }));
}

async function pollVLC() {
  const { vlcHost, vlcPort, vlcPassword } = settings;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 2000);
    const resp = await fetch(
      `http://${vlcHost}:${vlcPort}/requests/status.json`,
      { headers: { 'Authorization': 'Basic ' + btoa(':' + vlcPassword) }, signal: controller.signal }
    );
    clearTimeout(timer);
    if (!resp.ok) throw new Error('bad status');
    const data = await resp.json();
    vlcConnected  = true;
    const filename = data.information?.category?.meta?.filename || null;
    const isActive = data.state === 'playing' || data.state === 'paused';
    vlcNowPlaying  = (isActive && filename) ? filename : null;
    vlcCurrentTime = isActive ? (data.time || 0) : null;
    vlcLength      = isActive ? (data.length || 0) : null;   // seconds; 0/-1 when unknown
  } catch {
    vlcConnected   = false;
    vlcNowPlaying  = null;
    vlcCurrentTime = null;
    vlcLength      = null;
  }
  updateVLCStatus();
  if (playback && playback.file !== vlcNowPlaying) await flushPlayback();
  if (vlcNowPlaying) handleNowPlaying(vlcNowPlaying, vlcCurrentTime, vlcLength);
}

function updateVLCStatus() {
  const badge = document.getElementById('vlc-status');
  const label = document.getElementById('vlc-label');

  if (!vlcConnected) {
    badge.style.display = 'none';
    return;
  }
  badge.style.display = 'flex';
  if (!vlcNowPlaying) {
    badge.className = 'vlc-badge';
    label.textContent = 'VLC Connected';
    badge.title = 'Connected — nothing playing';
    return;
  }
  const parsed = parseFilename(vlcNowPlaying);
  const match = findExistingEntry(parsed);
  badge.className = 'vlc-badge playing';
  label.textContent = match ? match.name : parsed.name;
  badge.title = vlcNowPlaying;
}

// ── Toast ─────────────────────────────────────────────────────────────────
function showToast(msg) {
  const toast = document.createElement('div');
  toast.className = 'toast';
  toast.textContent = msg;
  document.body.appendChild(toast);
  requestAnimationFrame(() => toast.classList.add('visible'));
  setTimeout(() => {
    toast.classList.remove('visible');
    setTimeout(() => toast.remove(), 300);
  }, 3500);
}

// ── Init ──────────────────────────────────────────────────────────────────
async function init() {
  loadSettings();
  entries = await window.api.getAll();
  render();
  pollVLC();
  setInterval(pollVLC, 5000);
  setInterval(refreshCountdowns, 60000);
}

// ── Tabs ──────────────────────────────────────────────────────────────────
document.getElementById('tabs').addEventListener('click', e => {
  const btn = e.target.closest('.tab');
  if (!btn) return;
  document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
  btn.classList.add('active');
  activeTab = btn.dataset.tab;
  render();
});

// ── Search ────────────────────────────────────────────────────────────────
searchInput.addEventListener('input', e => {
  searchQuery = e.target.value.toLowerCase();
  render();
});

document.getElementById('rating-filter').addEventListener('change', e => {
  ratingFilter = e.target.value;
  render();
});

// ── Render ────────────────────────────────────────────────────────────────
function render() {
  const filtered = entries.filter(e => {
    if (activeTab !== 'all' && e.status !== activeTab) return false;
    if (searchQuery && !e.name.toLowerCase().includes(searchQuery)) return false;
    if (ratingFilter === 'unrated' && e.rating > 0) return false;
    if (ratingFilter === 'rated' && e.rating <= 0) return false;
    if (ratingFilter !== '' && ratingFilter !== 'unrated' && ratingFilter !== 'rated') {
      const min = parseFloat(ratingFilter);
      if (e.rating < min) return false;
    }
    return true;
  });

  if (ratingFilter !== '') {
    filtered.sort((a, b) => b.rating - a.rating);
  } else {
    // Latest first: most recently watched (or added) at the top
    filtered.sort((a, b) => {
      const ka = a.last_watched || a.created_at || '';
      const kb = b.last_watched || b.created_at || '';
      return ka < kb ? 1 : ka > kb ? -1 : 0;
    });
  }

  Array.from(cardList.children).forEach(child => {
    if (!child.id) cardList.removeChild(child);
  });

  emptyState.style.display = filtered.length === 0 ? 'block' : 'none';

  const countEl = document.getElementById('entry-count-val');
  if (countEl) countEl.textContent = filtered.length;

  filtered.forEach(entry => cardList.appendChild(buildCard(entry)));
}

// ── SVG Icons ─────────────────────────────────────────────────────────────
const EDIT_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7"/><path d="M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>`;
const DEL_ICON  = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/><path d="M9 6V4h6v2"/></svg>`;
const STAR_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`;
const PLAY_ICON = `<svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" stroke="none"><polygon points="6 4 20 12 6 20 6 4"/></svg>`;

// ── Build a card ──────────────────────────────────────────────────────────
function buildCard(entry) {
  const card = document.createElement('div');
  card.className = `card ${entry.status}`;
  card.dataset.id = entry.id;

  // Poster
  const poster = document.createElement('div');
  poster.className = 'poster';
  poster.style.background = posterGradient(entry.name);

  const initialsEl = document.createElement('div');
  initialsEl.className = 'poster-initials';
  initialsEl.textContent = entry.name.split(' ').filter(Boolean).map(w => w[0].toUpperCase()).slice(0, 2).join('');
  poster.appendChild(initialsEl);

  if (entry.poster_path) {
    window.api.getPosterData(entry.poster_path).then(dataUrl => {
      if (dataUrl) {
        const img = document.createElement('img');
        img.src = dataUrl;
        poster.innerHTML = '';
        poster.appendChild(img);
      }
    });
  }

  // Card body
  const body = document.createElement('div');
  body.className = 'card-body';

  // Header
  const header = document.createElement('div');
  header.className = 'card-header';
  const titleEl = document.createElement('div');
  titleEl.className = 'card-title';
  titleEl.textContent = entry.name;
  titleEl.title = entry.name;
  const typeBadge = document.createElement('div');
  typeBadge.className = 'type-badge';
  typeBadge.textContent = entry.type === 'show' ? 'TV Show' : 'Movie';
  header.append(titleEl, typeBadge);

  // Progress
  const progress = document.createElement('div');
  progress.className = 'card-progress';

  let progressBarFill = null;

  if (entry.status === 'coming_soon') {
    const cd = document.createElement('div');
    cd.className = 'card-countdown';
    const info = formatCountdown(entry.release_date);
    if (info.ready) cd.classList.add('ready');
    const txt = document.createElement('span');
    txt.className = 'countdown-text';
    txt.textContent = info.text;
    cd.appendChild(txt);
    if (entry.release_date) {
      const dateEl = document.createElement('span');
      dateEl.className = 'countdown-date';
      dateEl.textContent = formatReleaseDate(entry.release_date);
      cd.appendChild(dateEl);
    }
    progress.appendChild(cd);
  } else if (entry.type === 'show') {
    progress.appendChild(makeProg('Season', entry.season, val => saveField(entry, 'season', val), 1));
    progress.appendChild(makeProg('Episode', entry.episode, async val => {
      await saveField(entry, 'episode', val);
      if (progressBarFill) {
        const pct = entry.total > 0 ? Math.min(100, (val / entry.total) * 100) : episodeProgress(val);
        progressBarFill.style.width = pct + '%';
      }
    }));
  } else {
    // Filled in by paintMovieProgress(), which also runs live while VLC plays
    const timeItem = document.createElement('div');
    timeItem.className = 'prog-item';
    timeItem.innerHTML = '<span class="prog-label">Watched</span>'
      + '<span class="prog-time"><span class="prog-watched"></span><span class="prog-total"></span></span>';
    progress.appendChild(timeItem);
  }

  // Progress bar (not shown for Coming Soon entries)
  let barWrap = null;
  if (entry.status !== 'coming_soon') {
    barWrap = document.createElement('div');
    barWrap.className = 'progress-bar-wrap';
    progressBarFill = document.createElement('div');
    progressBarFill.className = 'progress-bar-fill';
    if (entry.type === 'show') {
      progressBarFill.style.width = entry.total > 0
        ? Math.min(100, (entry.episode / entry.total) * 100) + '%'
        : episodeProgress(entry.episode) + '%';
    }
    barWrap.appendChild(progressBarFill);
  }

  // Footer
  const footer = document.createElement('div');
  footer.className = 'card-footer';

  const ratingEl = document.createElement('div');
  if (entry.rating) {
    ratingEl.className = 'rating';
    ratingEl.innerHTML = `${STAR_ICON} ${Number(entry.rating).toFixed(1)} / 10.0`;
  } else {
    ratingEl.className = 'rating-empty';
    ratingEl.textContent = 'No rating yet';
  }

  const lastWatchedEl = document.createElement('div');
  lastWatchedEl.className = 'last-watched';
  lastWatchedEl.textContent = entry.last_watched ? formatLastWatched(entry.last_watched) : '';

  const actions = document.createElement('div');
  actions.className = 'actions';

  if (entry.status === 'coming_soon') {
    const watchBtn = document.createElement('button');
    watchBtn.className = 'action-btn watch';
    watchBtn.title = 'Start watching';
    watchBtn.innerHTML = PLAY_ICON;
    if (formatCountdown(entry.release_date).ready) watchBtn.classList.add('ready');
    watchBtn.addEventListener('click', () => startWatching(entry));
    actions.appendChild(watchBtn);
  }

  const editBtn = document.createElement('button');
  editBtn.className = 'action-btn edit';
  editBtn.innerHTML = EDIT_ICON;
  editBtn.addEventListener('click', () => openEdit(entry));

  const delBtn = document.createElement('button');
  delBtn.className = 'action-btn del';
  delBtn.innerHTML = DEL_ICON;
  delBtn.addEventListener('click', () => deleteEntry(entry.id));

  actions.append(editBtn, delBtn);
  footer.append(ratingEl, lastWatchedEl, actions);

  if (barWrap) body.append(header, progress, barWrap, footer);
  else         body.append(header, progress, footer);
  card.append(poster, body);
  if (entry.type === 'movie') paintMovieProgress(card, entry);
  return card;
}

// "Watched 0:45:12 / 2:06:26" plus the bar, from watch_time against the file's length
function paintMovieProgress(card, entry) {
  const watched = card.querySelector('.prog-watched');
  const total   = card.querySelector('.prog-total');
  const fill    = card.querySelector('.progress-bar-fill');
  if (watched) watched.textContent = formatTime(entry.watch_time);
  if (total)   total.textContent   = entry.total > 0 ? ` / ${formatTime(entry.total)}` : '';
  if (fill) {
    fill.style.width = (entry.total > 0
      ? Math.min(100, (entry.watch_time / entry.total) * 100)
      : (entry.status === 'finished' ? 100 : 0)) + '%';
  }
}

// ── Progress counter ──────────────────────────────────────────────────────
function makeProg(label, initialVal, onChange, min = 0) {
  const item = document.createElement('div');
  item.className = 'prog-item';

  const lbl = document.createElement('span');
  lbl.className = 'prog-label';
  lbl.textContent = label;

  const controls = document.createElement('div');
  controls.className = 'prog-controls';

  const dec = document.createElement('button');
  dec.className = 'prog-btn';
  dec.textContent = '−';

  const val = document.createElement('span');
  val.className = 'prog-val';
  val.textContent = initialVal;

  const inc = document.createElement('button');
  inc.className = 'prog-btn';
  inc.textContent = '+';

  let current = initialVal;
  dec.addEventListener('click', async () => {
    if (current <= min) return;
    current--;
    val.textContent = current;
    await onChange(current);
  });
  inc.addEventListener('click', async () => {
    current++;
    val.textContent = current;
    await onChange(current);
  });

  controls.append(dec, val, inc);
  item.append(lbl, controls);
  return item;
}

async function saveField(entry, field, value) {
  const updated = { ...entry, [field]: value };
  const result  = await window.api.updateEntry(updated);
  const idx = entries.findIndex(e => e.id === entry.id);
  if (idx !== -1) entries[idx] = result;
  entry[field] = value;
  // Bumping season/episode counts as watching → re-sort so it moves to the top
  render();
}

// ── Delete ────────────────────────────────────────────────────────────────
async function deleteEntry(id) {
  if (!confirm('Delete this entry?')) return;
  await window.api.deleteEntry(id);
  entries = entries.filter(e => e.id !== id);
  render();
}

// ── Coming Soon → Watching ──────────────────────────────────────────────────
async function startWatching(entry) {
  const updated = await window.api.updateEntry({ ...entry, status: 'watching' });
  const idx = entries.findIndex(e => e.id === entry.id);
  if (idx !== -1) entries[idx] = updated;
  render();
  showToast(`Now watching "${entry.name}"`);
}

// ── Modal open/close ──────────────────────────────────────────────────────
document.getElementById('btn-add').addEventListener('click', () => openAdd());
document.getElementById('modal-close').addEventListener('click', closeModal);
document.getElementById('btn-cancel').addEventListener('click', closeModal);
modalOverlay.addEventListener('click', e => { if (e.target === modalOverlay) closeModal(); });

function openAdd() {
  editingId = null;
  pendingPosterPath = null;
  modalTitle.textContent = 'Add Entry';
  resetForm();
  modalOverlay.style.display = 'flex';
  fName.focus();
}

function openEdit(entry) {
  editingId = entry.id;
  pendingPosterPath = null;
  modalTitle.textContent = 'Edit Entry';
  resetForm();
  populateForm(entry);
  modalOverlay.style.display = 'flex';
  fName.focus();
}

function closeModal() {
  modalOverlay.style.display = 'none';
}

// ── Form helpers ──────────────────────────────────────────────────────────
function resetForm() {
  fName.value         = '';
  fSeason.value       = 1;
  fEpisode.value      = 0;
  fTotalEp.value      = 0;
  fHours.value        = 0;
  fMinutes.value      = 0;
  fSeconds.value      = 0;
  fTotalHours.value   = 0;
  fTotalMinutes.value = 0;
  fTotalSeconds.value = 0;
  fRating.value       = 0;
  ratingDisplay.textContent = '0.0';
  fDesc.value    = '';
  fReleaseDate.value = '';
  pendingPosterUrl = null;
  setPosterPreview(null);
  setType('show');
  setStatus('watching');
  const resultsEl = document.getElementById('poster-results');
  if (resultsEl) { resultsEl.style.display = 'none'; resultsEl.innerHTML = ''; }
}

function populateForm(entry) {
  fName.value   = entry.name;
  fRating.value = entry.rating || 0;
  ratingDisplay.textContent = Number(entry.rating || 0).toFixed(1);
  fDesc.value   = entry.description || '';
  fReleaseDate.value = entry.release_date || '';
  setType(entry.type);
  setStatus(entry.status);
  if (entry.type === 'show') {
    fSeason.value  = entry.season;
    fEpisode.value = entry.episode;
    fTotalEp.value = entry.total || 0;
  } else {
    const t = entry.watch_time || 0;
    fHours.value        = Math.floor(t / 3600);
    fMinutes.value      = Math.floor((t % 3600) / 60);
    fSeconds.value      = t % 60;
    const tot = entry.total || 0;
    fTotalHours.value   = Math.floor(tot / 3600);
    fTotalMinutes.value = Math.floor((tot % 3600) / 60);
    fTotalSeconds.value = tot % 60;
  }
  if (entry.poster_path) {
    window.api.getPosterData(entry.poster_path).then(dataUrl => {
      if (dataUrl) setPosterPreview(dataUrl);
    });
  }
}

function setType(type) {
  document.querySelectorAll('#seg-type .seg').forEach(b => {
    b.classList.toggle('active', b.dataset.val === type);
  });
  tvFields.style.display    = type === 'show'  ? 'flex' : 'none';
  movieFields.style.display = type === 'movie' ? 'flex' : 'none';
  document.getElementById('movie-total-fields').style.display = type === 'movie' ? 'flex' : 'none';
}

function setStatus(status) {
  document.querySelectorAll('#seg-status .seg').forEach(b => {
    b.classList.toggle('active', b.dataset.val === status);
  });
  releaseDateField.style.display = status === 'coming_soon' ? 'flex' : 'none';
}

function getPosterPreview() {
  return posterPreview.querySelector('img')?.src || null;
}

function setPosterPreview(dataUrl) {
  posterPreview.innerHTML = '';
  if (dataUrl) {
    const img = document.createElement('img');
    img.src = dataUrl;
    posterPreview.appendChild(img);
    btnClearPoster.style.display = 'block';
  } else {
    posterPreview.innerHTML = '<span>No image</span>';
    btnClearPoster.style.display = 'none';
  }
}

document.getElementById('seg-type').addEventListener('click', e => {
  const btn = e.target.closest('.seg');
  if (!btn) return;
  setType(btn.dataset.val);
});
document.getElementById('seg-status').addEventListener('click', e => {
  const btn = e.target.closest('.seg');
  if (!btn) return;
  setStatus(btn.dataset.val);
});

fRating.addEventListener('input', () => {
  ratingDisplay.textContent = Number(fRating.value).toFixed(1);
});

// ── TMDB lookups ──────────────────────────────────────────────────────────
// Poster and runtime share one search (cached per title), so both describe the
// same result. The release year, when known, picks the right film among remakes
// ("Street Fighter" 2026 vs 1994); with no hit for that year it searches without.
const tmdbSearches = new Map();

function tmdbSearch(name, type, year) {
  if (!settings.tmdbApiKey || !name) return Promise.resolve(null);
  const key = [settings.tmdbApiKey, type, name.toLowerCase(), year || ''].join('|');
  if (!tmdbSearches.has(key)) {
    tmdbSearches.set(key, runTmdbSearch(name, type, year).then(hit => {
      if (!hit) tmdbSearches.delete(key);   // only remember hits
      return hit;
    }));
  }
  return tmdbSearches.get(key);
}

async function runTmdbSearch(name, type, year) {
  const kind = type === 'show' ? 'tv' : 'movie';
  const search = async withYear => {
    const params = new URLSearchParams({ api_key: settings.tmdbApiKey, query: name });
    if (withYear) params.set(kind === 'tv' ? 'first_air_date_year' : 'year', year);
    const resp = await fetch(`https://api.themoviedb.org/3/search/${kind}?${params}`);
    return resp.ok ? ((await resp.json()).results || []) : [];
  };
  try {
    let results = year ? await search(true) : [];
    if (!results.length) results = await search(false);
    return results[0] || null;
  } catch {
    return null;
  }
}

async function fetchTMDBPoster(name, type, year) {
  const hit = await tmdbSearch(name, type, year);
  return hit?.poster_path ? `https://image.tmdb.org/t/p/w500${hit.poster_path}` : null;
}

// Season episode count for shows, runtime in seconds for movies; 0 if unknown
async function fetchTMDBMeta(name, type, season, year) {
  const hit = await tmdbSearch(name, type, year);
  if (!hit) return 0;
  try {
    const path = type === 'show' ? `tv/${hit.id}/season/${season}` : `movie/${hit.id}`;
    const resp = await fetch(`https://api.themoviedb.org/3/${path}?api_key=${encodeURIComponent(settings.tmdbApiKey)}`);
    if (!resp.ok) return 0;
    const data = await resp.json();
    return type === 'show' ? (data.episodes?.length || 0) : (data.runtime || 0) * 60;
  } catch {
    return 0;
  }
}

// ── TMDB Poster Search ────────────────────────────────────────────────────
let pendingPosterUrl = null;

document.getElementById('btn-search-poster').addEventListener('click', async () => {
  const name = fName.value.trim();
  if (!name) { fName.focus(); return; }
  if (!settings.tmdbApiKey) {
    showToast('Add your TMDB API key in Settings first');
    return;
  }
  const resultsEl = document.getElementById('poster-results');
  resultsEl.style.display = 'flex';
  resultsEl.innerHTML = '<span class="poster-search-loading">Searching…</span>';

  try {
    const resp = await fetch(
      `https://api.themoviedb.org/3/search/multi?api_key=${settings.tmdbApiKey}&query=${encodeURIComponent(name)}&page=1`
    );
    const data = await resp.json();
    const results = (data.results || []).filter(r => r.poster_path).slice(0, 10);

    if (!results.length) {
      resultsEl.innerHTML = '<span class="poster-search-loading">No results found</span>';
      return;
    }

    resultsEl.innerHTML = '';
    for (const r of results) {
      const imgUrl = `https://image.tmdb.org/t/p/w200${r.poster_path}`;
      const fullUrl = `https://image.tmdb.org/t/p/w500${r.poster_path}`;
      const title = r.title || r.name || '';

      const thumb = document.createElement('div');
      thumb.className = 'poster-thumb';
      thumb.title = title;
      thumb.innerHTML = `<img src="${imgUrl}" /><div class="poster-thumb-label">${title}</div>`;
      thumb.addEventListener('click', () => {
        pendingPosterUrl = fullUrl;
        pendingPosterPath = null;
        setPosterPreview(imgUrl);
        resultsEl.style.display = 'none';
      });
      resultsEl.appendChild(thumb);
    }
  } catch {
    resultsEl.innerHTML = '<span class="poster-search-loading">Search failed — check your API key</span>';
  }
});

document.getElementById('btn-pick-poster').addEventListener('click', async () => {
  const filePath = await window.api.openImage();
  if (!filePath) return;
  pendingPosterPath = filePath;
  const dataUrl = await window.api.getPosterData(filePath);
  if (dataUrl) setPosterPreview(dataUrl);
});

document.getElementById('btn-clear-poster').addEventListener('click', () => {
  pendingPosterPath = null;
  setPosterPreview(null);
});

// ── Save ──────────────────────────────────────────────────────────────────
document.getElementById('btn-save').addEventListener('click', saveEntry);

async function saveEntry() {
  const name = fName.value.trim();
  if (!name) { fName.focus(); return; }

  const type   = document.querySelector('#seg-type .seg.active')?.dataset.val || 'show';
  const status = document.querySelector('#seg-status .seg.active')?.dataset.val || 'watching';
  const rating = parseFloat(fRating.value) || 0;
  const desc   = fDesc.value.trim();

  const releaseDate = status === 'coming_soon' ? (fReleaseDate.value || null) : null;
  if (status === 'coming_soon' && !releaseDate) {
    showToast('Pick a release date for Coming Soon');
    fReleaseDate.focus();
    return;
  }

  let season = 1, episode = 0, watchTime = 0, formTotal = 0;
  if (type === 'show') {
    season    = parseInt(fSeason.value)   || 1;
    episode   = parseInt(fEpisode.value)  || 0;
    formTotal = parseInt(fTotalEp.value)  || 0;
  } else {
    const h = parseInt(fHours.value)   || 0;
    const m = parseInt(fMinutes.value) || 0;
    const s = parseInt(fSeconds.value) || 0;
    watchTime = h * 3600 + m * 60 + s;
    const th = parseInt(fTotalHours.value)   || 0;
    const tm = parseInt(fTotalMinutes.value) || 0;
    const ts = parseInt(fTotalSeconds.value) || 0;
    formTotal = th * 3600 + tm * 60 + ts;
  }

  if (editingId !== null) {
    const existing = entries.find(e => e.id === editingId);
    let posterPath = existing?.poster_path || '';
    if (pendingPosterUrl) {
      posterPath = await window.api.downloadPoster(pendingPosterUrl, editingId);
    } else if (pendingPosterPath) {
      posterPath = await window.api.savePoster(pendingPosterPath, editingId);
    } else if (!getPosterPreview()) {
      posterPath = '';
    }
    let total = formTotal || await fetchTMDBMeta(name, type, season);
    const updated = await window.api.updateEntry({
      id: editingId, name, original_name: existing?.original_name || name, type, season, episode,
      watch_time: watchTime, rating, description: desc, poster_path: posterPath, status, total,
      release_date: releaseDate
    });
    const idx = entries.findIndex(e => e.id === editingId);
    if (idx !== -1) entries[idx] = updated;
  } else {
    const [total, autoPoster] = await Promise.all([
      formTotal ? Promise.resolve(formTotal) : fetchTMDBMeta(name, type, season),
      (!pendingPosterUrl && !pendingPosterPath) ? fetchTMDBPoster(name, type) : Promise.resolve(null)
    ]);
    const newEntry = await window.api.addEntry({
      name, original_name: name, type, season, episode,
      watch_time: watchTime, rating, description: desc, poster_path: '', status, total,
      release_date: releaseDate
    });
    let posterPath = '';
    if (pendingPosterUrl) {
      posterPath = await window.api.downloadPoster(pendingPosterUrl, newEntry.id);
    } else if (pendingPosterPath) {
      posterPath = await window.api.savePoster(pendingPosterPath, newEntry.id);
    } else if (autoPoster) {
      posterPath = await window.api.downloadPoster(autoPoster, newEntry.id);
    }
    if (posterPath) {
      const withPoster = await window.api.updateEntry({ ...newEntry, poster_path: posterPath });
      entries.unshift(withPoster);
    } else {
      entries.unshift(newEntry);
    }
  }

  closeModal();
  render();
}

// ── Utilities ─────────────────────────────────────────────────────────────
const POSTER_GRADIENTS = [
  'linear-gradient(135deg,#1e3a5f,#2a5298)',
  'linear-gradient(135deg,#1b5e3b,#27a02c)',
  'linear-gradient(135deg,#5f1e3a,#a02752)',
  'linear-gradient(135deg,#3a1e5f,#7c5be8)',
  'linear-gradient(135deg,#5f3a1e,#a86428)',
  'linear-gradient(135deg,#1e4a5f,#1e7a9a)',
  'linear-gradient(135deg,#4a1a1e,#8b2513)',
  'linear-gradient(135deg,#1c1a10,#8b7513)',
];

function posterGradient(name) {
  let h = 0;
  for (const c of name) h = (h * 31 + c.charCodeAt(0)) & 0xffffffff;
  return POSTER_GRADIENTS[Math.abs(h) % POSTER_GRADIENTS.length];
}

function episodeProgress(ep) {
  return Math.min(100, (ep % 13) / 13 * 100);
}

function formatLastWatched(dtStr) {
  // SQLite stores as UTC without 'Z', so append it for correct parsing
  const date = new Date(dtStr.includes('T') ? dtStr : dtStr.replace(' ', 'T') + 'Z');
  if (isNaN(date)) return '';
  const now = new Date();
  const diffMs = now - date;
  const diffMin = Math.floor(diffMs / 60000);
  const diffH   = Math.floor(diffMin / 60);
  const diffD   = Math.floor(diffH / 24);
  if (diffMin < 1)  return 'Just now';
  if (diffMin < 60) return `${diffMin}m ago`;
  if (diffH   < 24) return `${diffH}h ago`;
  if (diffD   < 7)  return `${diffD}d ago`;
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: date.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
}

function formatTime(secs) {
  if (!secs) return '0:00:00';
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  return `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`;
}

// ── Coming Soon countdown ───────────────────────────────────────────────────
function formatCountdown(dateStr) {
  if (!dateStr) return { ready: false, text: 'No release date' };
  const target = new Date(dateStr + 'T00:00:00');
  const diff = target - new Date();
  if (isNaN(target) || diff <= 0) return { ready: true, text: 'Go watch now' };
  const days = Math.ceil(diff / 86400000);
  if (days <= 1)  return { ready: false, text: 'Tomorrow' };
  if (days < 30)  return { ready: false, text: `in ${days} days` };
  if (days < 365) return { ready: false, text: `in ${Math.round(days / 30.44)} months` };
  return { ready: false, text: `in ${Math.round(days / 365)} yr` };
}

function formatReleaseDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  if (isNaN(d)) return '';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

// Refresh on-screen countdowns in place (no full re-render) so cards flip to
// "Go watch now" when the release date passes while the app is open.
function refreshCountdowns() {
  document.querySelectorAll('.card.coming_soon').forEach(card => {
    const entry = entries.find(e => e.id === parseInt(card.dataset.id));
    if (!entry) return;
    const info = formatCountdown(entry.release_date);
    const txt = card.querySelector('.countdown-text');
    if (txt) txt.textContent = info.text;
    card.querySelector('.card-countdown')?.classList.toggle('ready', info.ready);
    card.querySelector('.action-btn.watch')?.classList.toggle('ready', info.ready);
  });
}

// ── Start ─────────────────────────────────────────────────────────────────
init();
