
// ══════════════════════════════════════════════════════════════════════
//  PERSONNEL CERTIFICATE SYSTEM
//  - Certs stored in Firestore: personnel_certificates/{_pid}
//  - PDF in Cloudinary:         personnel_certificates/{_pid} (raw upload, URL saved in Firestore)
//  - Position → Required cert mapping:
//    Safety Officer I-IV  → COSH
//    PCO                  → PCO Accreditation
//    First Aider          → BLS Certificate
//    Project Nurse        → OHNAP
//    Project Physician    → OH Physician Certificate
//    ESH Superintendent / ESH Head → DOLE OSH Practitioner Certificate
//    Corporate positions  → Exempt (no cert required)
// ══════════════════════════════════════════════════════════════════════
(function() {


  // State
  window._pcCertData = {};
  // _pcCurrentIdx and _pcCurrentPid are managed on window by pcViewPersonnel (in main script)
  let _pcCurrentCertKey = null;
  let _pcCurrentFile = null;
  // _pcUnsub removed — no longer using onSnapshot; using direct getDocs instead

  // Convenience getters for use inside this IIFE
  function getCurIdx() { return window._pcCurrentIdx != null ? window._pcCurrentIdx : null; }
  function getCurPid() { return window._pcCurrentPid || null; }

  // ── Helpers ────────────────────────────────────────────────────────
  function _days(dateStr) {
    if (!dateStr) return null;
    const now = new Date(); now.setHours(0,0,0,0);
    const exp = new Date(dateStr); exp.setHours(0,0,0,0);
    return Math.round((exp - now) / 86400000);
  }

  function _status(dateStr) {
    if (!dateStr) return 'none';
    const d = _days(dateStr);
    if (d < 0)  return 'expired';
    if (d <= 60) return 'expiring';
    return 'valid';
  }

  function _pid(person) {
    if (person._pid) return String(person._pid);
    if (person.id)   return String(person.id);
    // Fallback to index in personnelData
    const arr = window.state && window.state.personnelData;
    if (arr) {
      const i = arr.indexOf(person);
      if (i >= 0) return String(i);
    }
    return String(getCurIdx() !== null ? getCurIdx() : 'unknown');
  }

  // ── Upload modal ───────────────────────────────────────────────────

  window.pcCloseUpload = function() {
    eshModalHide(document.getElementById('pc-upload-modal'));
    _pcCurrentFile = null;
    // Revoke preview object URL to free memory
    const iframe = document.getElementById('pc-pdf-iframe');
    if (iframe && iframe.src && iframe.src.startsWith('blob:')) {
      URL.revokeObjectURL(iframe.src);
      iframe.src = '';
    }
    document.getElementById('pc-pdf-preview-wrap').style.display = 'none';
    document.getElementById('pc-ocr-status').style.display = 'none';
    document.getElementById('pc-ocr-badge').style.display = 'none';
  };

  window.pcFileChosen = function(input) {
    const file = input.files[0];
    if (!file) return;
    const errEl = document.getElementById('pc-upload-error');
    errEl.style.display = 'none';
    if (file.type !== 'application/pdf') {
      errEl.textContent = 'PDF files only.';
      errEl.style.display = 'block';
      input.value = '';
      return;
    }
    _pcCurrentFile = file;
    document.getElementById('pc-upload-fname-text').textContent = `${file.name} (${(file.size/1024).toFixed(0)} KB)`;
    document.getElementById('pc-upload-fname').style.display = 'block';
    const drop = document.getElementById('pc-upload-drop');
    drop.style.borderColor = '#2e7d32'; drop.style.background = '#f1f8e9';

    // ── PDF Preview ──────────────────────────────────────────────────────
    const prevUrl = URL.createObjectURL(file);
    const iframe = document.getElementById('pc-pdf-iframe');
    iframe.src = prevUrl;
    document.getElementById('pc-pdf-preview-wrap').style.display = 'block';

    // ── OCR: auto-extract expiry date via Claude API ─────────────────────
    pcExtractExpiry(file);
  };

  // ── OCR function — reads PDF and extracts expiry date ──────────────────
  window.pcExtractExpiry = async function(file) {
    const statusEl = document.getElementById('pc-ocr-status');
    const badgeEl  = document.getElementById('pc-ocr-badge');
    const expiryEl = document.getElementById('pc-upload-expiry');

    // Show scanning indicator
    statusEl.style.display = 'flex';
    statusEl.style.background = '#e3f2fd';
    statusEl.style.border = '1px solid #90caf9';
    statusEl.style.color = '#1565c0';
    statusEl.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Scanning PDF for expiry date...';
    badgeEl.style.display = 'none';

    try {
      // Convert PDF to base64
      const base64 = await new Promise((res, rej) => {
        const r = new FileReader();
        r.onload = () => res(r.result.split(',')[1]);
        r.onerror = () => rej(new Error('Read failed'));
        r.readAsDataURL(file);
      });

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'claude-sonnet-4-20250514',
          max_tokens: 200,
          messages: [{
            role: 'user',
            content: [
              {
                type: 'document',
                source: { type: 'base64', media_type: 'application/pdf', data: base64 }
              },
              {
                type: 'text',
                text: `Look at this certificate/document PDF and find the expiry, expiration, or validity date.
Return ONLY a JSON object like: {"found": true, "date": "YYYY-MM-DD"} 
If no expiry date found: {"found": false}
Do not include any other text, explanation, or markdown. JSON only.`
              }
            ]
          }]
        })
      });

      const data = await response.json();
      const text = (data.content || []).map(b => b.text || '').join('').trim();
      const clean = text.replace(/```json|```/g, '').trim();
      const result = JSON.parse(clean);

      if (result.found && result.date) {
        expiryEl.value = result.date;
        statusEl.style.background = '#e8f5e9';
        statusEl.style.border = '1px solid #a5d6a7';
        statusEl.style.color = '#2e7d32';
        statusEl.innerHTML = `<i class="fas fa-check-circle"></i> Expiry date detected: <strong style="margin-left:4px;">${result.date}</strong> — please verify before saving.`;
        badgeEl.style.display = 'inline';
      } else {
        statusEl.style.background = '#fff8e1';
        statusEl.style.border = '1px solid #ffe082';
        statusEl.style.color = '#f57f17';
        statusEl.innerHTML = '<i class="fas fa-triangle-exclamation"></i> No expiry date found in PDF — please enter it manually.';
      }

    } catch(err) {
      statusEl.style.background = '#fafafa';
      statusEl.style.border = '1px solid #eee';
      statusEl.style.color = '#999';
      statusEl.innerHTML = '<i class="fas fa-circle-info"></i> OCR unavailable — please enter expiry date manually.';
    }
  };

  window.pcSaveCert = async function() {
    // RBAC guard — only admin and superintendent (own region) can save certs
    const _role = window.state && window.state.userRole;
    const _isAdmin = window.state && window.state.isAdmin;
    const _userRegion = window.state && window.state.userRegion;
    const _pRegMap = window._pRegionMap || {};
    const _p = getCurIdx() !== null ? (window.state && window.state.personnelData||[])[getCurIdx()] : null;
    const _personRegion = _p ? (_pRegMap[_p.current] || '') : '';
    const _canSave = _isAdmin || (_role === 'superintendent' && _userRegion && _personRegion === _userRegion);
    if (!_canSave) {
      const errEl = document.getElementById('pc-upload-error');
      errEl.textContent = 'Access Denied — You do not have permission to upload certificates for this personnel.';
      errEl.style.display = 'block';
      return;
    }
    const expiry = document.getElementById('pc-upload-expiry').value;
    const errEl  = document.getElementById('pc-upload-error');
    errEl.style.display = 'none';

    if (!expiry) { errEl.textContent = 'Please enter the expiry date.'; errEl.style.display = 'block'; return; }
    if (!getCurPid() || !_pcCurrentCertKey) { errEl.textContent = 'No person selected.'; errEl.style.display = 'block'; return; }

    const db = window.firebaseDb;
    if (!db) { errEl.textContent = 'Firebase not ready. Please wait.'; errEl.style.display = 'block'; return; }

    const { doc, setDoc, getDoc, updateDoc } = window.firebase;

    const saveBtn = document.getElementById('pc-upload-save-btn');
    saveBtn.disabled = true;
    saveBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Saving...';

    try {
      let pdfUrl = null, fileName = null;

      if (_pcCurrentFile) {
        document.getElementById('pc-upload-progress').style.display = 'block';
        const bar = document.getElementById('pc-upload-bar');
        bar.style.width = '25%';
        const folder = `personnel_certificates/${getCurPid()}`;
        bar.style.width = '55%';
        const { url } = await uploadPdfToCloudinary(_pcCurrentFile, folder);
        bar.style.width = '85%';
        pdfUrl = url;
        fileName = _pcCurrentFile.name;
        bar.style.width = '100%';
      }

      const docRef = doc(db, 'personnel_certificates', getCurPid());

      // ── Always fetch existing Firestore record first ───────────────────────
      // This is the source of truth — never trust local cache for PDF protection.
      const existing = await getDoc(docRef);
      const existingCert = existing.exists() ? (existing.data()[_pcCurrentCertKey] || null) : null;

      // ── PDF Protection: once a PDF exists in Firestore, it is LOCKED ───────
      // Nobody — not even admin — can overwrite an existing pdfUrl.
      // Only the expiry date can be updated on existing records.
      const entry = { expiry, updatedAt: new Date().toISOString() };
      // Old Firebase Storage links are dead (free usage expired) — allow replacing them with the Cloudinary upload
      const _oldIsFirebaseUrl = !!(existingCert && existingCert.pdfUrl && /firebasestorage\.googleapis\.com|firebasestorage\.app/i.test(existingCert.pdfUrl));
      if (existingCert && existingCert.pdfUrl && !(_oldIsFirebaseUrl && pdfUrl)) {
        // PDF already on file — preserve it unconditionally, ignore any new upload
        entry.pdfUrl    = existingCert.pdfUrl;
        entry.fileName  = existingCert.fileName;
        entry.uploadedBy = existingCert.uploadedBy || null;
        // Note: new file (_pcCurrentFile) is intentionally discarded here
      } else if (pdfUrl) {
        // No existing PDF — allow the new upload, stamp who uploaded it
        entry.pdfUrl    = pdfUrl;
        entry.fileName  = fileName;
        entry.uploadedBy = window.state?.currentUser?.email || null;
      }

      if (existing.exists()) { await updateDoc(docRef, { [_pcCurrentCertKey]: entry }); }
      else                   { await setDoc(docRef,   { [_pcCurrentCertKey]: entry }); }

      pcCloseUpload();

      // Update local cache right away and re-render the main table (no page refresh needed)
      try {
        if (!window._pcCertData) window._pcCertData = {};
        const _pidNow = getCurPid();
        window._pcCertData[_pidNow] = Object.assign({}, window._pcCertData[_pidNow] || {}, { [_pcCurrentCertKey]: entry });
        if (typeof renderPTable === 'function') renderPTable();
      } catch (e) {  }

      // ── POST-SAVE REFRESH (mirrors uploadPDF pattern) ─────────────────────
      // Force a fresh Firestore read of the entire personnel_certificates
      // collection (same as how saveToFirebase + render() refreshes project PDFs),
      // then re-render the view modal if it's still open.
      if (typeof window._pcLoadCerts === 'function') window._pcLoadCerts();
      // Also do an immediate direct getDoc for this specific person so the modal
      // updates instantly without waiting for the full getDocs to complete.
      if (window.firebaseDb && window.firebase && window.firebase.getDoc) {
        const _savePid   = getCurPid();
        const _saveIdx   = getCurIdx();
        window.firebase.getDoc(
          window.firebase.doc(window.firebaseDb, 'personnel_certificates', _savePid)
        ).then(snap => {
          if (!window._pcCertData) window._pcCertData = {};
          window._pcCertData[_savePid] = snap.exists() ? snap.data() : {};
          if (typeof renderPTable === 'function') renderPTable();
          if (_saveIdx !== null &&
              document.getElementById('pc-view-modal').classList.contains('show') &&
              window._pcCurrentIdx === _saveIdx) {
            pcViewPersonnel(_saveIdx);
          }
        }).catch(e => console.warn('post-save cert refresh failed:', e.message));
      }
      // ──────────────────────────────────────────────────────────────────────

    } catch(err) {
      console.error('pcSaveCert error:', err);
      errEl.textContent = 'Error: ' + err.message;
      errEl.style.display = 'block';
    } finally {
      saveBtn.disabled = false;
      saveBtn.innerHTML = '<i class="fas fa-save"></i> Save';
      document.getElementById('pc-upload-progress').style.display = 'none';
    }
  };

  // ── DIRECT FIRESTORE READ — same pattern as CSHP / DOLE / DOE-PERMIT ──────
  // The old onSnapshot listener approach caused certs to disappear after
  // logout/re-login because Firebase kills the listener when auth token is
  // revoked. This replacement does a one-shot getDocs (like loadAllProjectsAndFilter)
  // on demand — no persistent listener to maintain or restart.
  //
  // Called: (a) on init to warm up the cache, (b) by pcSaveCert after every save,
  //         (c) by pcViewPersonnel via its own per-person getDoc (see above).
  // ────────────────────────────────────────────────────────────────────────────

  function _loadCerts() {
    const db = window.firebaseDb;
    const { getDocs, collection } = window.firebase || {};
    if (!db || !getDocs || !collection) { setTimeout(_loadCerts, 800); return; }

    getDocs(collection(db, 'personnel_certificates'))
      .then(snap => {
        window._pcCertData = {};
        snap.forEach(d => { window._pcCertData[d.id] = d.data(); });
        // Refresh view modal if it happens to be open
        if (document.getElementById('pc-view-modal').classList.contains('show') && getCurIdx() !== null) {
          pcViewPersonnel(getCurIdx());
        }
      })
      .catch(err => console.warn('pcLoadCerts getDocs error:', err));
  }

  // Expose for login/logout hooks (same pattern as saveToFirebase exposure)
  window._pcLoadCerts = _loadCerts;

  function _waitFirebase() {
    if (window.firebaseDb && window.firebase && window.firebase.getDocs) _loadCerts();
    else setTimeout(_waitFirebase, 800);
  }
  _waitFirebase();

  // Backdrop clicks
  // pc-view-modal backdrop click disabled — use × button to close
  // pc-upload-modal backdrop click disabled — use × button to close

})();

// ── OVERALL SUMMARY SEARCH DROPDOWN ──────────────────────────────────────────

function osShowSearchDropdown(val, inputEl) {
    const dropdown = document.getElementById('os-search-dropdown');
    if (!dropdown) return;

    const query = (val || '').trim().toLowerCase();
    if (!query || !state.projects || state.projects.length === 0) {
        dropdown.style.display = 'none';
        return;
    }

    // Role-based filter: superintendents only see their own region
    const _userRegion = state.userRegion || '';
    let projects = [...state.projects];
    if (!state.isAdmin && _userRegion) {
        projects = projects.filter(p => p.region === _userRegion);
    }

    const matches = projects.filter(p =>
        (p.name || '').toLowerCase().includes(query)
    );

    if (matches.length === 0) {
        dropdown.innerHTML = '<div style="padding:10px 14px; color:#6b7280; font-size:0.78rem;">No projects found.</div>';
    } else {
        // Best matches first: starts with query, then word starts with query, then anywhere
        const _rank = p => {
            const n = (p.name || '').toLowerCase();
            if (n.startsWith(query)) return 0;
            if (n.includes(' ' + query)) return 1;
            return 2;
        };
        matches.sort((a, b) => _rank(a) - _rank(b));

        const _esc = t => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
        const items = matches.slice(0, 10).map(p => {
            const nm = p.name || '';
            const at = nm.toLowerCase().indexOf(query);
            const nameHtml = at < 0 ? _esc(nm)
                : _esc(nm.slice(0, at)) + '<b>' + _esc(nm.slice(at, at + query.length)) + '</b>' + _esc(nm.slice(at + query.length));
            const metaHtml = (p.region ? _esc(p.region) + ' \u00b7 ' : '') + statusBadge(p.status);
            return `<div class="os-sr-row" data-name="${_esc(encodeURIComponent(nm))}" onclick="osPickSearch(decodeURIComponent(this.dataset.name))">
                <div class="os-sr-name">${nameHtml}</div>
                <div class="os-sr-meta">${metaHtml}</div>
            </div>`;
        });
        dropdown.innerHTML = items.join('');
        window._osSrActive = -1;
    }

    // Position the dropdown using fixed coords from the input element
    const src = (inputEl && inputEl.closest && inputEl.closest('.esh-search')) || inputEl || document.getElementById('search-input');
    if (src) {
        const rect = src.getBoundingClientRect();
        dropdown.style.top    = (rect.bottom + 4) + 'px';
        dropdown.style.left   = rect.left + 'px';
        dropdown.style.width  = rect.width + 'px';
    }
    dropdown.style.display = 'block';
}

function osPickSearch(name) {
    osOpenModal(name);
    const dd = document.getElementById('os-search-dropdown');
    if (dd) dd.style.display = 'none';
    const inp = document.getElementById('search-input');
    if (inp) inp.value = '';
    handleSearch();
}

// Keyboard: Arrow Up/Down to move, Enter to open, Esc to close
document.addEventListener('keydown', function(e) {
    if (!e.target || e.target.id !== 'search-input') return;
    const dd = document.getElementById('os-search-dropdown');
    if (!dd || dd.style.display === 'none') return;
    const rows = dd.querySelectorAll('.os-sr-row');
    if (e.key === 'Escape') { dd.style.display = 'none'; return; }
    if (!rows.length) return;
    let i = typeof window._osSrActive === 'number' ? window._osSrActive : -1;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        i = e.key === 'ArrowDown' ? Math.min(i + 1, rows.length - 1) : Math.max(i - 1, 0);
        rows.forEach(function(r, k) { r.classList.toggle('os-active', k === i); });
        rows[i].scrollIntoView({ block: 'nearest' });
        window._osSrActive = i;
    } else if (e.key === 'Enter') {
        e.preventDefault();
        rows[i >= 0 ? i : 0].click();
    }
});

// Close dropdown on outside click
document.addEventListener('click', function(e) {
    const dropdown = document.getElementById('os-search-dropdown');
    const input    = document.getElementById('search-input');
    if (dropdown && !dropdown.contains(e.target) && (!input || !input.contains(e.target))) {
        dropdown.style.display = 'none';
    }
});

// Reposition dropdown on scroll/resize so it tracks the input
window.addEventListener('scroll', function() {
    const dropdown = document.getElementById('os-search-dropdown');
    if (!dropdown || dropdown.style.display === 'none') return;
    const input = document.getElementById('search-input');
    if (input) {
        const rect = (input.closest('.esh-search') || input).getBoundingClientRect();
        dropdown.style.top  = (rect.bottom + 4) + 'px';
        dropdown.style.left = rect.left + 'px';
        dropdown.style.width = rect.width + 'px';
    }
}, true);

// ── OVERALL SUMMARY PROJECT DETAILS MODAL ────────────────────────────────────

// Compliance-gap view: reuses the standard project modal (#os-project-modal) — same header, same tile design.
function _osRenderGapView(project, year) {
    const esc = s => String(s == null ? '' : s).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
    const b = typeof window.getComplianceBreakdown === 'function' ? window.getComplianceBreakdown(project) : null;
    const perc = typeof getPerc === 'function' ? getPerc(project, true) : null;
    if (b && !b.stopped && perc !== null && b.now !== perc) console.warn('[compliance gap] breakdown score', b.now, 'differs from getPerc', perc, project.name);
    document.getElementById('os-modal-year-label').textContent = `Compliance Gap — what is still missing (${year})`;
    document.getElementById('os-modal-personnel').style.display = 'none';
    const box = document.getElementById('os-modal-stats');

    const attr = t => String(t).replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '&#10;');
    const tile = (icon, val, label, color, tip) => `
        <div${tip ? ` title="${attr(tip)}" data-tip-nowrap` : ''} style="${tip ? 'cursor:help; ' : ''}background:#f7f9f8; border:1px solid #eceeec; border-radius:8px; padding:10px 12px; display:flex; align-items:center; gap:10px;">
            <div style="width:32px; height:32px; border-radius:8px; background:#eef1ef; display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                <i class="fas ${icon}" style="color:#4a5750; font-size:0.85rem;"></i>
            </div>
            <div>
                <div style="font-size:1rem; font-weight:800; color:${color}; line-height:1;">${val}</div>
                <div style="font-size:0.6rem; color:#888; font-weight:600; margin-top:2px;">${label}</div>
            </div>
        </div>`;
    const panel = (dot, title, inner) => `
        <div style="grid-column:1/-1; background:#f7f9f8; border:1px solid #eceeec; border-radius:8px; padding:8px 12px;">
            <div style="font-size:0.58rem; font-weight:700; color:#6b7770; text-transform:uppercase; letter-spacing:0.4px; margin-bottom:4px; display:flex; align-items:center; gap:6px;">
                <span style="width:7px; height:7px; border-radius:50%; background:${dot}; display:inline-block;"></span>${title}
            </div>${inner}
        </div>`;
    const line = (a, t) => `<div style="font-size:0.72rem; padding:2px 0; line-height:1.35;"><b style="color:#1f2d23;">${esc(a)}</b>${t ? ` <span style="color:#55635a;">— ${esc(t)}</span>` : ''}</div>`;

    if (!b || b.stopped) {
        box.innerHTML = `<div style="grid-column:1/-1; text-align:center; font-size:0.78rem; color:#55635a; padding:14px 0;">This project is on work stoppage, so it is not scored right now.</div>`;
        return;
    }
    const SEQ = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec','Q1','Q2','Q3','Q4','H1','H2'];
    const sortW = arr => arr.slice().sort((x, y) => SEQ.indexOf(x) - SEQ.indexOf(y));
    const fmt = arr => {            // Oct, Nov, Dec -> Oct–Dec (runs of 3+ months)
        const u = sortW([...new Set(arr)]); const out = []; let i = 0;
        while (i < u.length) {
            let j = i; const si = SEQ.indexOf(u[i]);
            while (j + 1 < u.length && si < 12 && SEQ.indexOf(u[j + 1]) === SEQ.indexOf(u[j]) + 1 && SEQ.indexOf(u[j + 1]) < 12) j++;
            out.push(j - i >= 2 ? u[i] + '–' + u[j] : u.slice(i, j + 1).join(', '));
            i = j + 1;
        }
        return out.join(', ');
    };
    const group = list => { const m = new Map(); list.forEach(x => { if (!m.has(x.what)) m.set(x.what, []); m.get(x.what).push(x.when); }); return [...m.entries()]; };
    const BARE = ['SMR','CMR','EMR','KPM report','DOE report'];
    const lineText = list => {
        const g = group(list);
        if (g.length === 1) return BARE.includes(g[0][0]) ? fmt(g[0][1]) : `${g[0][0]}: ${fmt(g[0][1])}`;
        if (g.length === 2) return g.map(([w, ws]) => `${w}: ${fmt(ws)}`).join(' · ');
        return `${list.length} items — ${fmt(list.map(x => x.when))}`;
    };

    const nOd = b.overdueCount, nUp = b.upcomingCount;
    let sum;
    if (nOd === 0 && nUp === 0) sum = 'All required reports are complete.';
    else if (nOd === 0) sum = `No overdue reports. The score reaches 100% once the remaining ${nUp} report${nUp === 1 ? ' is' : 's are'} submitted.`;
    else sum = `${nOd} report${nOd === 1 ? ' is' : 's are'} overdue` + (nUp ? ` and ${nUp} ${nUp === 1 ? 'is' : 'are'} not yet due.` : '.');

    let html = `<div style="grid-column:1/-1; text-align:center; font-size:0.78rem; font-weight:700; color:#1f2d23; margin-bottom:2px;">${esc(sum)}</div>`;
    html += tile('fa-circle-exclamation', nOd, 'Overdue Reports', nOd > 0 ? '#c62828' : '#2e7d32');
    html += tile('fa-hourglass-half', nUp, 'Not Yet Due', '#1f2d23');
    const _calc = b.areas.flatMap(a => a.parts
        ? [`${a.name}: average of ${a.parts.length} parts = ${a.clear}%`,
           ...a.parts.map(q => `   • ${q.name}: ${q.of ? q.got + ' of ' + q.of + ' = ' + Math.round(q.got / q.of * 100) + '%' : 'none required = 100%'}`)]
        : [`${a.name}: ${a.got} of ${a.of} = ${a.clear}%`]);
    const _tipClear = ['How this % is computed',
        'Overdue reports count as submitted.',
        'Reports not yet due count as not done.',
        'Each area = (submitted + overdue) ÷ required.',
        ..._calc,
        `Average of ${b.areas.length} area${b.areas.length === 1 ? '' : 's'} = ${b.ifCleared}%`].join('\n');
    const _tipFull = 'The score reaches 100% when every required report of the year is submitted.';
    html += tile('fa-arrow-trend-up', nOd > 0 ? b.ifCleared + '%' : '—', 'If Overdue Are Submitted', '#1b5e20', nOd > 0 ? _tipClear : '');
    html += tile('fa-flag-checkered', '100%', 'When Whole Year Is Complete', '#1b5e20', _tipFull);

    const od = b.areas.filter(a => a.od.length);
    if (od.length) html += panel('#c62828', 'Overdue — needs follow-up', od.map(a => line(a.name, lineText(a.od))).join(''));
    const up = b.areas.filter(a => a.up.length);
    if (up.length) html += panel('#f9a825', 'Not yet due — just wait',
        `<div style="display:grid; grid-template-columns:1fr 1fr; column-gap:16px;">${up.map(a => line(a.name, fmt(a.up.map(x => x.when)))).join('')}</div>`);
    if (b.notes.length) html += panel('#9e9e9e', 'Not counted', b.notes.map(n => line(n, '')).join(''));
    box.innerHTML = html;
}

function osOpenModal(projectName, view) {
    const project = (state.projects || []).find(p => p.name === projectName);
    if (!project) return;

    const year = state.selectedYear || new Date().getFullYear();
    const vals = project.vals || {};

    // Stat helper: sum months 1–12
    function sumYear(key) {
        let total = 0;
        for (let i = 1; i <= 12; i++) total += parseFloat(vals[key]?.[i]) || 0;
        return total;
    }

    // Total Man-Hours: same formula as RUNNING YTD in Total Exposures tab
    // = vals['exposures_Total Exposed Man-hour to date'][0]  (carry-over prev years)
    //   + sum of vals['exposures_Total Exposed Manhour'][1..12]  (current year months)
    const _prevBase  = parseFloat(vals['exposures_Total Exposed Man-hour to date']?.[0]) || 0;
    let manhoursAll  = _prevBase;
    for (let _i = 1; _i <= 12; _i++) {
        manhoursAll += parseFloat(vals['exposures_Total Exposed Manhour']?.[_i]) || 0;
    }
    const manhoursYTD = sumYear('exposures_Total Exposed Manhour'); // current year only (for bar chart)

    const fatality   = sumYear('medical_Fatality');
    const lta        = sumYear('medical_LTA');
    const medTreat   = sumYear('medical_Medical Treatment');
    const firstAid   = sumYear('medical_First Aid');
    const highPot    = sumYear('medical_High-Potential incident');
    const daysLost   = sumYear('medical_Days Lost/Charged');

    // Rates use cumulative manhours (same basis as DOLE reporting)
    const fr = manhoursAll > 0 ? ((lta / manhoursAll) * 1000000).toFixed(2) : '—';
    const sr = manhoursAll > 0 ? ((daysLost / manhoursAll) * 1000000).toFixed(2) : '—';

    // Project start year for label
    const startYear = project.dateStarted ? project.dateStarted.split('-')[0] : null;
    const mhLabel   = startYear && parseInt(startYear) < year
        ? `Since ${startYear}`
        : `${year} Total`;

    document.getElementById('os-modal-title').textContent = window._dispProjName(project.name);
    document.getElementById('os-modal-region').textContent = project.region || '';
    const addrDiv = document.getElementById('os-modal-address');
    const addrText = document.getElementById('os-modal-address-text');
    if (project.address) {
        addrText.textContent = project.address;
        addrDiv.style.display = '';
    } else {
        addrDiv.style.display = 'none';
    }
    document.getElementById('os-modal-status').innerHTML = statusBadge(project.status);
    // Corporate & Plant Operations: no On-Going / Compliant badges (they don't apply)
    const _isCorpModal = project.region === 'CORPORATE' || project.region === 'PLANT OPERATIONS';
    document.getElementById('os-modal-status').style.display = _isCorpModal ? 'none' : '';
    document.getElementById('os-modal-year-label').textContent = `Full Year Summary — ${year}`;

    // Compliance %
    const complianceBadge = document.getElementById('os-modal-compliance');
    const perc = typeof getPerc === 'function' ? getPerc(project, true) : null; // include finished projects' historical score, not a dash
    if (perc !== null && !_isCorpModal) {
        complianceBadge.textContent = `${perc}% compliant`;
        // Text only, no pill. Lighter colors in dark mode so the text stays readable on the dark modal.
        const _dk = document.body.classList.contains('dark-mode');
        complianceBadge.style.background = 'none';
        complianceBadge.style.color = perc >= 90 ? (_dk ? '#81c784' : '#1b5e20') : perc >= 75 ? (_dk ? '#ffb74d' : '#E56020') : (_dk ? '#ef9a9a' : '#b3261e');
        complianceBadge.style.display = '';
    } else {
        complianceBadge.style.display = 'none';
    }

    // Personnel section
    const POS_RANK = [
        'ESH Superintendent','ESH Head',
        'Safety Officer IV','Safety Officer III','Safety Officer II','Safety Officer I',
        'PCO','Project Physician','Project Nurse','First Aider','Others'
    ];
    const projectPersonnel = (state.personnelData || []).filter(p =>
        p.current && p.current.trim().toLowerCase() === project.name.trim().toLowerCase()
    );
    const personnelSection = document.getElementById('os-modal-personnel');
    const headCard = document.getElementById('os-modal-head-card');
    const headName = document.getElementById('os-modal-head-name');
    const headPos  = document.getElementById('os-modal-head-pos');
    const countCard = document.getElementById('os-modal-esh-count-card');
    const countEl  = document.getElementById('os-modal-esh-count');

    if (projectPersonnel.length > 0) {
        personnelSection.style.display = '';
        // OIC takes priority; fallback to position rank
        let topPerson = projectPersonnel.find(p => p.oic) || null;
        if (!topPerson) {
            let topRank = 9999;
            projectPersonnel.forEach(p => {
                const rank = POS_RANK.indexOf(p.pos);
                const r = rank === -1 ? 9998 : rank;
                if (r < topRank) { topRank = r; topPerson = p; }
            });
        }
        if (topPerson) {
            headCard.style.display = '';
            headPos.textContent = topPerson.oic ? `OIC — ${topPerson.pos || 'ESH Personnel'}` : (topPerson.pos || 'ESH Personnel');
            headName.textContent = topPerson.name || '—';
        } else {
            headCard.style.display = 'none';
        }
        countCard.style.display = 'flex';
        countEl.textContent = projectPersonnel.length;
    } else {
        personnelSection.style.display = 'none';
    }

    // Total Manpower from Total Exposures (same value as OSH Personnel Requirement Monitoring)
    const totalManpower = (typeof getOshManpower === 'function') ? getOshManpower(project) : 0;

    const dangOcc  = sumYear('medical_Dangerous Occurrences');
    const nearMiss = sumYear('medical_No. of Identified Near-Miss');

    // Stat cards
    const stats = [
        { label: `Total Man-Hours (${mhLabel})`, value: manhoursAll.toLocaleString(),                               icon: 'fa-clock',             color: '#1b5e20' },
        { label: 'Total Manpower',               value: totalManpower > 0 ? totalManpower.toLocaleString() : '—',   icon: 'fa-hard-hat',          color: '#5d4037' },
        { label: 'LTA Cases',                    value: lta,      icon: 'fa-person-falling',      color: lta > 0 ? '#c62828' : '#2e7d32' },
        { label: 'Medical Treatment',            value: medTreat, icon: 'fa-kit-medical',          color: medTreat > 0 ? '#e65100' : '#2e7d32' },
        { label: 'First Aid',                    value: firstAid, icon: 'fa-band-aid',             color: '#0277bd' },
        { label: 'High-Potential Inc.',          value: highPot,  icon: 'fa-triangle-exclamation', color: highPot > 0 ? '#f9a825' : '#2e7d32' },
        { label: 'Dangerous Occurrence',         value: dangOcc,  icon: 'fa-bolt',                 color: dangOcc > 0 ? '#e65100' : '#2e7d32' },
        { label: 'Near Miss',                    value: nearMiss, icon: 'fa-eye',                  color: nearMiss > 0 ? '#6a1b9a' : '#2e7d32' },
        { label: 'Fatality',                     value: fatality, icon: 'fa-skull',                color: fatality > 0 ? '#b71c1c' : '#2e7d32' },
        { label: 'Days Lost/Charged',            value: daysLost, icon: 'fa-calendar-xmark',       color: daysLost > 0 ? '#6a1b9a' : '#2e7d32' },
        { label: 'Frequency Rate',               value: fr,       icon: 'fa-chart-line',           color: '#00695c' },
        { label: 'Severity Rate',                value: sr,       icon: 'fa-gauge',                color: '#37474f' },
    ];

    const _osWarnLabels = ['LTA Cases','Medical Treatment','High-Potential Inc.','Dangerous Occurrence','Near Miss','Fatality','Days Lost/Charged'];
    const _osStatColor = (st) => (_osWarnLabels.includes(st.label) && Number(st.value) > 0) ? '#c62828' : '#1f2d23';
    document.getElementById('os-modal-stats').innerHTML = stats.map(s => `
        <div style="background:#f7f9f8; border:1px solid #eceeec; border-radius:8px;
            padding:10px 12px; display:flex; align-items:center; gap:10px;">
            <div style="width:32px; height:32px; border-radius:8px; background:#eef1ef;
                display:flex; align-items:center; justify-content:center; flex-shrink:0;">
                <i class="fas ${s.icon}" style="color:#4a5750; font-size:0.85rem;"></i>
            </div>
            <div>
                <div style="font-size:1rem; font-weight:800; color:${_osStatColor(s)}; line-height:1;">${s.value}</div>
                <div style="font-size:0.6rem; color:#888; font-weight:600; margin-top:2px;">${s.label}</div>
            </div>
        </div>
    `).join('');

    if (view === 'gap') _osRenderGapView(project, year);

    // Show modal
    const modal = document.getElementById('os-project-modal');
    eshModalShow(modal);
    setTimeout(() => modal.style.opacity = '1', 10);
    if (window.PresenceTracker) PresenceTracker.setProject(projectName, false);
}

function osCloseModal() {
    const modal = document.getElementById('os-project-modal');
    eshModalHide(modal);
    if (window.PresenceTracker) PresenceTracker.clearProject();
}

// os-project-modal backdrop click disabled — use × button to close

// ── Master Excel Export Dispatcher ────────────────────────────────────────────
// ── Shared Excel helpers (workbook factory + download) ───────────────────────
function eshNewWorkbook(creator) {
    const wb = new ExcelJS.Workbook();
    wb.creator = creator || 'ESH Monitoring System';
    wb.created = new Date();
    return wb;
}
// Company logo and visible table lines for every Excel export (used by eshDownloadXlsx)
const ESH_XLSX_LOGO = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAQkAAABaCAYAAACrBaOJAAAWfmNhQlgAABZ+anVtYgAAAB5qdW1kYzJwYQARABCAAACqADibcQNjMnBhAAAAFlhqdW1iAAAAR2p1bWRjMm1hABEAEIAAAKoAOJtxA3VybjpjMnBhOmQzOWM0NjI3LTI1MzktNGNjYi1iNDVjLTk2Y2RmOTRmYzEwZAAAAAOTanVtYgAAAClqdW1kYzJhcwARABCAAACqADibcQNjMnBhLmFzc2VydGlvbnMAAAAAuGp1bWIAAABEanVtZGNib3IAEQAQgAAAqgA4m3ETYzJwYS5pbmdyZWRpZW50LnYzAAAAABhjMnNoJK91C7SkIIVlh2KdtrSl5AAAAGxjYm9yo2lkYzpmb3JtYXRpaW1hZ2UvcG5namluc3RhbmNlSUR4LHhtcDppaWQ6YjZmNDgzNTctZmZjNy00MzNhLWE4YzgtOGFmNjRjOTk1MmVibHJlbGF0aW9uc2hpcGhwYXJlbnRPZgAAAeJqdW1iAAAAQWp1bWRjYm9yABEAEIAAAKoAOJtxE2MycGEuYWN0aW9ucy52MgAAAAAYYzJzaC9H24NV6bybFu0zAmUimc0AAAGZY2JvcqJnYWN0aW9uc4KiZmFjdGlvbmtjMnBhLm9wZW5lZGpwYXJhbWV0ZXJzoWtpbmdyZWRpZW50c4GiY3VybHgtc2VsZiNqdW1iZj1jMnBhLmFzc2VydGlvbnMvYzJwYS5pbmdyZWRpZW50LnYzZGhhc2hYIM/sbYTIiFk3U5kZ3FUs9zfT9phlw+DrcRAwEeJ/0mkSpGZhY3Rpb254HWNvbS5hbnRocm9waWMuY2xhdWRlLnByb3ZpZGVkanBhcmFtZXRlcnOheB9jb20uYW50aHJvcGljLm9yaWdpbi1jb25maWRlbmNlZ3Vua25vd25rZGVzY3JpcHRpb254ZkNsYXVkZSBwcm92aWRlZCB0aGlzIGZpbGUgYXQgdGhlIHJlcXVlc3Qgb2YgYSB1c2VyIGFuZCBtYXkgaGF2ZSBjcmVhdGVkIG9yIG1vZGlmaWVkIHRoZSBmaWxlIGNvbnRlbnRzLm1zb2Z0d2FyZUFnZW50oWRuYW1lZkNsYXVkZXJhbGxBY3Rpb25zSW5jbHVkZWT1AAAAyGp1bWIAAABAanVtZGNib3IAEQAQgAAAqgA4m3ETYzJwYS5oYXNoLmRhdGEAAAAAGGMyc2ilvD+CEOeWCHG7fSAPsbCYAAAAgGNib3KlY2FsZ2ZzaGEyNTZjcGFkTQAAAAAAAAAAAAAAAABkaGFzaFggUZ3iCuXHRFTDJuY55ESOBG4TVhkH6/XoZDIOU19VR5ZkbmFtZW5qdW1iZiBtYW5pZmVzdGpleGNsdXNpb25zgaJlc3RhcnQYIWZsZW5ndGgZFooAAAI+anVtYgAAACdqdW1kYzJjbAARABCAAACqADibcQNjMnBhLmNsYWltLnYyAAAAAg9jYm9ypWNhbGdmc2hhMjU2aXNpZ25hdHVyZXhNc2VsZiNqdW1iZj0vYzJwYS91cm46YzJwYTpkMzljNDYyNy0yNTM5LTRjY2ItYjQ1Yy05NmNkZjk0ZmMxMGQvYzJwYS5zaWduYXR1cmVqaW5zdGFuY2VJRHgseG1wOmlpZDoyODIwM2UxNC1jNmMxLTQzOGQtYTczZi1iM2QzOGYxNDMyOTZyY3JlYXRlZF9hc3NlcnRpb25zg6JjdXJseC1zZWxmI2p1bWJmPWMycGEuYXNzZXJ0aW9ucy9jMnBhLmluZ3JlZGllbnQudjNkaGFzaFggz+xthMiIWTdTmRncVSz3N9P2mGXD4OtxEDAR4n/SaRKiY3VybHgqc2VsZiNqdW1iZj1jMnBhLmFzc2VydGlvbnMvYzJwYS5hY3Rpb25zLnYyZGhhc2hYIDE5SDCjeyY2d/agoE/+8Rw37iHj3UwUEmKL5bq5bWexomN1cmx4KXNlbGYjanVtYmY9YzJwYS5hc3NlcnRpb25zL2MycGEuaGFzaC5kYXRhZGhhc2hYIFWDDwSW22gA67KH8LUjFJarKUxCJIM3mCV8MeMW/2F3dGNsYWltX2dlbmVyYXRvcl9pbmZvo2RuYW1lb0FudGhyb3BpYyBGaWxlc2d2ZXJzaW9uZTEuMC4wa3NwZWNWZXJzaW9uZTIuNC4wAAAQOGp1bWIAAAAoanVtZGMyY3MAEQAQgAAAqgA4m3EDYzJwYS5zaWduYXR1cmUAAAAQCGNib3LShFkCEqIBJhghWQIKMIICBjCCAY2gAwIBAgIUQOWgCu7COdC+uIP6BkIFPWdVEwAwCgYIKoZIzj0EAwMwSTEXMBUGA1UEChMOQW50aHJvcGljLCBQQkMxLjAsBgNVBAMTJUFudGhyb3BpYyBDb250ZW50IENyZWRlbnRpYWxzIFJvb3QgQ0EwHhcNMjYwODA3MTg0MzU2WhcNMjgwODA2MTk0MzU2WjBEMRcwFQYDVQQKEw5BbnRocm9waWMsIFBCQzEpMCcGA1UEAxMgQW50aHJvcGljIENsYXVkZSBDb250ZW50IFNpZ25pbmcwWTATBgcqhkjOPQIBBggqhkjOPQMBBwNCAASYegpry1AYBRTVNL1CpTlbROnY3dey+UrsF9C3phYrATN3ZHf93Mo8RQN0KOUuOn19P4oWNFWe5n2/She9N7eTo1gwVjAOBgNVHQ8BAf8EBAMCB4AwFQYDVR0lBA4wDAYKKwYBBAGD6F4CATAMBgNVHRMBAf8EAjAAMB8GA1UdIwQYMBaAFM5R4gSBTmRbI/jjxM+aPpzB11zCMAoGCCqGSM49BAMDA2cAMGQCMDFzHRSeAXrSy1WOzkbhPZ6Km2wGTmZ/2gK18k8BQGXyqz88Rdrz6CTX9flAnYNVxgIwcF9c3fVhqmJKpi+UhasNUMko69cyX6STPfta3Q8EjyzDjzoyrol46FP6VFHhvUcJoWNwYWRZDZ4AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAD2WEAh6QgU+VNm6T5+RXnPcHpaOi0jKqcQJj4cG3nM3Nm0R9PbdUH2Sd1OyKjys6BBN9UsxU+AmcgeIatqQVW5ng5KyXrGUQAAEABJREFUeAHsnQdgltX1/z/3eUcWIewl4EBEQXHgYiREEPdqNdZqrRv3FpSA+lpJGK7WWWddrfqjta3WWq2UkICzOHBVpQ6Wyp7Z73P/3/u8CRkkIWik6v+9nHPHueeec+6547nPyItHMiQ9kPRA0gMteCC5SbTgnGRV0gNJD0Byk0jOgqQHkh5o0QPJTaJF9yQrkx7Yth74PmpLbhLfx1FJ2pT0wPfIA8lN4ns0GElTkh74PnoguUl8H0claVPSA98jDyQ3ie/RYCRN2bYeSGprnQeSm0Tr/JTkSnrg/1sPJDeJ/2+HPtnxpAda54HkJtE6PyW5kh74/9YDyU3i/9uh37YdT2r74XoguUn8cMcuaXnSA9vEA8lNYpu4Oakk6YEfrgeSm8QPd+ySlic9sE08kNwktombt62SpLakB9rSA8lNoi29mZSV9MCP0APJTeJHOKjJLiU90JYeSG4SbenNpKykB36EHkhuEt9yUJPNkx74sXsguUn82Ec42b+kB76lB5KbxLd0YLJ50gM/dg8kN4kf+wgn+5f0wLf0wA9qk/iWfU02T3og6YFv4IFtsUkY2VWLygbQuBwQ/weR4cohXTj3qP6cf9gAxmb3ZOyQSAM78ghxtHgaEFWIxTzaEiWy1XDx4e1bzfu/YTRcvHMKl4/aLuHXQ3blikP6cHnvNJnjxl5JPcgb2IlTB2dsomyNX2FzebRROGZ4piRtvfwYWzc3CPrg9DikzUPekCzJ/Mayv4tNwnDmgEzGDdmHa4b/jAnZE8jPuVPp75U+TX72H5mY/SATc07kcE0kWS9wHahFFb9jyMsLccnog2TTY6Skz6XL2mI6bSyiq5lL1/RnmJBzFmcd2gk32LsO35Xd242FYCAJQl7vPaiceTOVs+qhK9difXptvrauflpbp3TC0F0D2VuKrjokg/Ybbyd/9+5bYt3m9W48J+2VS/7IW8jsOZu0qoRfO5fPJrWshLQdi3BzYeLgoxl7cO3ENezS+Ur6dhgiew2nDO5N5UvTqZh5U4ANfDyrxt/yoauvmjmN/BHXkdu1ndq2PQwKFXLZsD0l2M1NJa2AnO13pCp7CpWycRPW2u3S+nTlq/41jUkjbyA/+yryR5zK5WNGMm6/Hq3Q1DoWN4d3Sb+DvME7qEHr+yHmWmirTcJw/oiOjB2Rx8TsR+jR7U0i6TPxQo9rad2IsecqPRHsSCleSLW5jYVr/sayLJ/LRg/lGg10fvafyc+exGX77Caeb9QZtdsyXD40jQHLbqRd5V9k0/FgXiIeOoO4d4zsuxzLZ7J3Ot1LX6Z8xK3EzT14vpvQbAq7ec7hF4J/ifBisKeBGSbcXTJ3U/vTRbtEaT3kFNUNwphBwP5YcwpBe3tJkIYifUXfUr8N0Y05WHsSfseftIJfLNsA3KZ70eBR7NXz7/iZfwv6A/tKcyY+s8D8BmvuxFAEdk9s1lN0KX9Vm/GvmZRdgOVc9SmCC29VL2Pp4jvl8yfE3w8jHxv5qD7C2Xj2v3yx8l7mfPoQRctLXdM2xQv22RkjP2eEL9squUu/WMr7VfdgvRmy3431xZJzySbEKM+eeEabvN1O/tgHG9dFyEwB8xBp5c8RSX1Da+Eejt29D0gK3ybkDsZyNLu2P++bSvGaa9hKumG8dv5JOVPoaN6mi/m9DDoFgwbXZCkNoUi0auB3lIaG8HJoPGneh3TvcCyH6iqeXqnNxFyn+qOFMdIz3OR5jEnb76Zy24KbzOnhSfj+VRKs4602r6h3KVOLXmDq7DcoKHmGT3pcTMjkginTQF6E0eL3iVI/+FgVjTAO5haqvEGUVR3E+oyjiaw8FvhEg+/qQ8o7lJ+914mU/oR1GcdQVj2G0shgyb5HfBajf76x4m0Z8vI8jHeJmCJ4/JIzh7dT/n8LO+s02H/ZFLKynsEY+Y10GWQw/AZK9+SV0C+ZMruQwuJb5N9rWBo6WN4bgzFlWjgX4HO18p206I3o8MEHlTz8+ecUzJ1HWXiiaGskzxM6P4a0mRgw/+Djnvfy+AcLKF66CCRFURuCoWPGGSiWvhO4IKe3ZEuv4i3BAir4y6ufq8+vYUNXSoaz3WHCfkTB3skc7zSic05hXbsj8M0eYK8FtTXyn0GbB+cwqONMrj1osOit0y3GRmCo8s8RLZO4OZurD26v/FaDM36rG6mBNgfdr03KuZ5w1nty5DgwvTEmLFSHjAZcc95aX53/As8cQ2HJWJZ0XcR+7E5lvJiofQwYIv5UpWqjWMyKjSZMZ/6btRfgHKukjSBtwf6adG6RhaT3DSrT/0SsyG1gMjbQYZkxI86Nxe9SmXqoKB+JHwwpQUqj4FXfT2HxNdxU9BW3vVLGHc9XEPugKuiGXLCJ21oDPjxLVcDjeH8z82siK64Ec59kW7YcDGkfDhLvGLEa2bQP3cxw5f93EBsYJa/ng+rbFTIiXYveKK0QnkakZByF876kKPAvstf10fJwUTlTSl6mIi0b0KlDPVKmCbDEQ+tFd6ikBpxfjV2kcZJDa2htnZw6uKtE/gzrlJFGSuRslZ39SloNPrb0SyylwrpGzkOEoKgoTozqYD5MKVlOYclUqu1N4lU7wBgP6Ee8+kF+PqSz8lsPVw3eQWvzODV0sjoQWXWm8lsNrvHWNYrlhpmUcxBh7w0ZcC3GZKIIg5PlXOA2COdQH3iJ6NocwqNe4tRD0un35TVE4y+LfgDGGNw/5BZMuWjzWF9xGV9t2JWCkiN4Yv4ToulKrbgtII8QfdqdKZ3pQqd1Ne0Wa0E3I/zmF5cRXf1z1VZo8jc8SYgoq1dTHbrWZVuHziWNOGO6aq7YeCuYr2hN6NPRLUZ5zch+E8HzxgYPCFvTtq153Dyo7HKbfHmSRGvsnU3aCa0p0GnsCWLK02yw3PziRipC7ir3jjqTYJSIRKYmLo24OWTl6xqCS6xjb7t54UQ2xt4dfiKd26tvBk1T0ipP4+S+HRuzbbGcUunsjGO2yOkYLEvL7lVmHYkGBmMc7s2OGT8DDFsXDNGsk9SqBxIDau5nnE2ebrfZuuBtFXuenk5XVl+Nb5/FmP5qK83UoooOrEZRLrbmjyztfBKx+Yup/lc/+pTPwDMxcaRijNFIW3FVaaMp0bHsJB1Dc7jj9Tt56K2l4nEylLQhZB6TLn17g1Md6N+L9R160lKIvfeuNghtVibqmjVg9fgrU+a4o3AD8lYXeh39mdrMxo9bpc3DhaP6yv4TcKaDCf7BKCK9BvK/CGtDJ2gMz8MYj4RNFsN7pFTdrat8vFUm3VK0UuN/vfrlLhI0G0z9Glfw6hPaNu8eqBp7Bkb9AimzQnqx/Y7qL98gqLltZbPHdfLC/Fd+rW2hxrLB2MMYOyTcSikJtouzu0jOyfJtQgZBP/rRL3xEgqH1ceu9fcHAdvTfUVc97zqZnSYVUh7MDqUqJcAtfNfBZ4jHz+F3f1nLtXvth+8/repDMUbnLOXcPmJ19TRcyZrQUUyZ9SzuGKqqVoJpJV8dW0rcOTkrICRadyfFu5/83dxGkaAElY0iG/o9hkgD6kf+MqrDfxLd9bVB1VYXYjFdLeOP45llamuFTYGhQ9UFYFJBWtkUMkm1pxLT69hNpG2QGZvbhfSqAoLhD/Ql/Gd5iutfWR1QWhdZ4stng3mH5p7JmIRo6gdPLqtfbru8oVPVKPXL3erWKFZiNG+Nfwaxo9O/kSqJaGU7x7lcvA3ngaUbKd3SRG89ZNrDwQyg1n8udfM4xFjGNnrNT8uhdZvE0b3SyeqsDcLouG61YJxGXIcaSnddM7xD2cqzmD53A9ftsQ/xzD+AN1C7mqlhFpf9iPXe8bqtuIu7izaILprilsHwk2HduHLkGCaOPImLD09pmb1RbUWoGsM62eEqDMYYMKOxXf7JhH2PJ7ZDKiAa9YMlumSeHvq8JGKdjTMWv860WS+I1jZQOPd53ZPOb1bYpaO76UJwiupr7Xe2mBprT+KrF9xGp+ptAoau8V/oBNBX2kwCtetbu5Hq0D9lk7NN5FbC9I82YMwMjL9RLbaurRq0KeQNTSXkn6m+lQmdLQ4TfTQMZm1pTpvqa1KYjYJTSV3w9CwrJd6605lrNX5AJpizhKUkQk0/NOctB5KZekCC3Lp4y5vEWO06g/tNlN2nCWs3iCaka6KgieJXXMhtH6xm4qhexLMexpidMPrnIGDhEz1xPYo7il6TEGe8kmbBcLEeGl550KHBq9XdQm+Q4v8V6/+OdhuuJC8v1GzLxhXrn3EOe1OLDdx5BxlkjLNsICbtUSr7/o0rhx9Ws8saakNswTqmFOvhXC1hm6eG9Grdk1q3KV5UY3utEUa96EHnqOqVq6V+l2lsYEQ2/Fza3NwxgapgFM0S/MqFQXnrIsuSL+5mefm8rWv2HXDvwh6SOgzMJPVxBXXB9TNNzybOrpkfdTVtmRtLWOJ2Ejp9SmQFWjTWvE+7F8scoRVoCPc4UOOzO76dpOZrnJR67dqRak4nhhs/WhO2zNi13VFSoleGJiKBRtgUuGVnZdgTpKS/QUw5qqaAGQguDxgLmKX4oaO46eVPcUtVUbPgHoyNH3osmdnFpFT/RTacIkl9MDpyGx3/DVez24ej1L45m1RVD2YQx694SHbUv2IZyXNMqTLnIFK9p+mc/g8m7JfDVjiR7zLEcjPwdHXzeYz1GX8C84EG3jnTocyWZ6x/rk5WugLx3YflffpLST+hEdaAstZ+xayKrbnVqGmr5OHPy7lvXpVy/zsILjjhs+Xb94l6j2gJ/VN5+ViLNLBKFxQ4iHYZuwfFto8MmcNzJbYnRv9qRlaju5HK0B+I0bp7rDxt4vhjgVepTvudUr0oCPpglXeSDdYczqJD3WYk0pah5U1iQnZXOeoOiQkHZivTNEi/oYwl6+8mVhSndN99sZwiXiNUd1VvqVQ3z2Rq0QLRRFDcNBhiI3bSaeNpwpE/imVfYQrGuM4pqw5bSUfDWN3xRD3db/3iSHn9NXzzm8AgKznKSKAJZBtjwKTgmVxM6kyqRzzG+DG9+F+HT1Ydpt7uQNjcQ+cDqrTJ3QuGmmCUNWB2pn3pEaAS33FY//XO0qD37VKrTABGvjR2GfP+xws9MOYbRgM+6is/H0/Ie4BYkRZm+H5JKhdNSS2YDqTYX6hkhN8M5Cp0vSIvz609JyeB5+VuT9S7TUJTEjodo63G+LeRMatE9NbBgNR+YjwEs/5+bn6xlIroAypXaR0rceDU0YMeZSepFBSUtgjO0OYYnIBrtI5qdzZXbprX6phgmcPGtI8Chkj6FUHq1p3rsXH15n5WbZwV0JuLYrlhPW84TtvJy+rUkZryHsYYjBo4n2GrlHtXjruKSOkgoiXn0nmBo4ncCojhU15ViDV3iVtP1K0SgkgZpyWBxnj43klEdASelHuUBjSk+m0Pp+emsn37sRj+zrKNnxPTQ86N/Am3IAN/OJOcyVbD5F9JTJx8p8HQJ7OPNISFTmY8l2cAABAASURBVLESgdTjPo6y1NFE/gGBwWadLicuY1X5c7Lb8oadq1SvZ4P5YZU3Qe8Mx9d8XCXSNwDj2pj+7PzVCPJHHsyEEb8gP/s3dKp+VfJ3c7WyIy6ti/l67eVEIjcS07ylVcEQz7hAnJ8Q7vOiUsvCj16QrI9xa1AEgVEera+TuWpYV5W3CF6zHHlD+mAYizEGBDQbrGos1vyZGa+Uk7+7HrLZI2qaqKHA2kVUcWuLR8qYFkRFPB/rPwleV4wxkiuQeIuP4W1YfwbzS4cRGXM7Jr6OyuGjqRxxKxP270xrg/uQKcW7ErPuXCyfOW9Rd6pwUhJ6jTRiumHjT9H/69NUYYTbFrbz9wczBKu3MPfNq8aFDiVf4/MkxsgxODTKG1UdSMW+Q5W6vJLvCHw/dTPJTqNPGC21zep+CAT3JaLlDJn6OHe9vkopFOlEHK/4rfLOx0oCcD3tQ0f/Jyq5vJKtBqPx0/zjMfCfx5iHwVwIXjcMLmzQafY81oQO4MH57mRe7YitwnG53SXjZDzvQWLPJp5hzFhcpjeND2w2x43ZhYh3qOQaYYvQ/CbRv93ZapkudLAFQf4KStOLHCN+F/d5dToEi9w52GK9h2hX/AXNBbdBVPoxDNeJJaI0oc9qEVjjvrgr5LM1oyl8+wn6ZUapeOk0KtvLwd7fwFwMqe4ddqINrQixomoK3nlMj0hyxX2r9H2dcKL1VXbgZNWgSVXdFC7afYir2GYY06nKWk1c+w7R5W9Ir/MlxPCx5lHZ5PzCpmDUC5N20abyd5UxoXXS5KRbFyXQgEeW8s3PJ1U2Cd8HYrnV0VtvFdZGH5c5tf2yLC3/k8qLkLOVOjAYYzSfz+DqIbrlcqStRsn3rqLcDMeSOFlLKg6tZEOG1GXqrd/XWynZEPbP1jhsYK3vbtOlp0ZCWegJ5VZRR1EfpBFzJmOPTlNdi9D0oI7VGw38EwhsxrQoQR4E702WLtRVWZyh+PEYY5RzqFr7FRXxJ4lpctNEiKlb5fHLxXg5RvmgKS5Y0RZi/F/wcuhX/OHdNeRnjyIj/hzG3Iux+2NNBKfF2J+7BluNBf9dpNew4ylPO0iybpeFK6TTbRQOpT8hXXEXsjpehLOVbRS+jO8iWw4Hd4/8wcYGWjcu/QDMvxCD0IGBwHGHcOZBasd3FSzeqs+xVDRS4CZdd64avMUJ16jdtirKP82ocn/SnlFxGXh/4q5/LWzA9dj8jXjmAaxxZDcfXCq0u+OljlRm68FJ8eIbWNR9qRb1ZRi0GQT3jlZ5J8/58nquOkinyBqKo24Jxw9vpzXhTsePc0eJ5nG9Bq5sjTaKGj2uyki2+7ukzmv2c8WWsKlNwpDSxb2V6KuGRtgS6Fovxcb+nRkfVHHl3n2xOKWundUcdljEop7/bVZI9Z5H4DFe9WEIJrpr5uT+l4rwCUQOfo490kLkD7sO+LPwQLRngngNJkhhf47cowMthYsPaE/+iOubYLHc8uJ/WND9Knx/FMY8rp28UuhYZT8GY4yuHgeyenRXR/zO0W1GXeypWOk1XieuPuhUJoyqw3bbnSgbNLkUg7MxyCjKokf8DKVG+N2AjXyEoeGXpgkLulDaoxPfx5CfXdCMWYbUPkeB2RkTX0F+Iz/n5/wSKt2r80QPqQ3Gw3gX4E57taTWpsYNTQhmzPAJzf0Q35uoprXP1QxBPe2JVt/ONX1bntNqWAOGdVanIbpTWbWW/JxTG8wXVza++1hP7FZYC9atufPJ1am1ltRE6jVBs6xdsZfoqcKWIaFvNaVmdsAY73iQUnfsVKJKS5Wc/0c5pOkPQS4a0ws/6yYMWRhjgkbac7Cs0FPZU7hl1pvwfDsyNz4GIefMdogxgRjqQgrb9XU216fV1bpcaQfnkFEkvrB0lIbo/rBr2tz3+WjFORjjbrU21m0Uri9+R8JrOjZs9B2VKrUZWXMyRo9wbfWFhOITMNX5dahnN9iDZF/9E4bBaPJiT+T0/bp/R5ZB5K1Fkv1v6XZOEapkhNCLzLXbB7nvUxTbYyeZc7AwYaUymyCGIVJ9icprsEYbb1VDP8ME/OhY8FeQ6KmLjVoZtRnNug17KHV5Jd8AYvik6Arv8zRyqCRYoamRPwR2uD4oK2oRTs9NoVP4ArCriITPAL9RP1TG01sZs3qzfhh7NLnVfSXfCJsErwmqoXfGbqK7Rg6VbQaMU2kWUFz8n4Ajvdo9sHQy1U4Ai/kgXhzUNY7y8kK0q3AniF2wAa+kOR9RSaW9jMyZ84jlZlAZfRDs8WoeJthHCJhVbggLF7jJYBsSNyvpTU2XYZtR6xNmfFBJpPgJqv1xIvvSrUQqjXavkNmSfPF+azCYCvXXhKg0OXwyZ3c+KW6EjtZjkI6Xk7DIRsWB2sC8PvROO1ZFI2wItaVYzKt5Y9M8Ty1v4zQW6Kp5rbap0smJ4EVHieLySr4nUJVxnNZfw5NPrWmrDnZzYT+qqk8gGt6jSV9HPW0E5gjNg6raZjWpR1qa22Bqit8wiRWVE187Xl79r+yUEM0zgonuEbJncelB7hlfyz7drnqM7BtAZcohTfdD8yXoh/2ZUyCsD6lUmXNFsMImwS3ozSuMrX3SunldHcWqY1a3CjM5mjg/P6CbDK27j0q8MSjhzzVPi+vaJXLbrxqEZ0/D1Pyr8ZBKj3LLnCd4P89QUT1R5Z+ogYHAcUppHBzNMKR7a24FIlJzrh7WpDcW0qAc08L7bPVDJP460xIEs5LQhhVBdqujhImtapY3NFV+PV++fJqbiz9nhnzbJM6IU1ah2y+7WH2qES0fGZ0mfE7nAm2wNApucxifvT8VM3+vV3Av6vZrPO6P9hqxbaFoiYSew5q54pNvrFA5qVZ8ArGt/LPmPEJMzD6WU3Q7KAFbBqnzt8wVcLhbTKsrq2e+Csr1o5hmbrty+Zm3uemVYmJ6mN2Unx09ukjPgJiFm/EEweD6azmRsw/fLqC0OpL9jXmnz19CaXS8yBukQ4nACC3pZPjTuX5gH5Wahpi7VTDnYfgXX3R6v8V+rCh9BczraHIlUJ0QSOc5urVp9pS8+Sbh+mCtnrBu6aoZMJZTUfk8ManpnTIE0EYR9M4qH6c0NfGuVoUG4E4R0Sq3e7WvoTv3uzYL+Xf1NaIZdlpxMMbo1ZB6IcCJVUWz4MU378vmzNJhRtBl9Um4SUILYYaescCX6pls00KwzGTKf1a20KJhlZpsIiRsNzgPbSI2mTH0ieoe2dtBV5FHxCF7FTcHt76xWOP9F1X7whpeHcuM3ZuOlaNFS2hWJoD1JbsS4a8YHa0NuWAK2XmnqUBDPrYQYlpQoTU63uKemDu9Do2kDKIy/VS25FtqgntAPiDnPPl4HF17ejXUJhInvpZskB5FtBycDe0jZ2PMAKxxDyTrC4HyffcEc5hOY/ewpRD7vALD/WB9sdbKcTak0n2j5qhqVdEkOK76FdYR4vUpLm/pkP2MMg8LpcNNHk16Y8Rs+1PZuRD3i2qq3AzidiiWEfj2t7qtV9vNOOoI980rE+8DJC7gtXTpIAtv+7NrCY3TzQfGNTFGTqn1ReMmteVgE5nP5+veIC/PI2J1xTcpBMEJYQ2VZg5Nhf6rumhwfkrCtwEzLhh7HS+8sjr47Qmv+ipVZ4js6h0q2wJURNwDphYYVGWMk5OCNVMoH3EIbiLRTPjFbj00KfrLBtdmIXH/rmY4G5Od4yKNiKKZCClrN/d3fcZDBqeT5l8P9iv+s+rd+lXN5C3R6kdVV+/ZhDNXWwGhi7hgoPOfqmsgWnmc+t4t6JMxHsYYjcPZ5HVtyFfD3mIyef7HeOYU8awSqn+KJQ3MdVRkHwMYWgrn79GRrukxTdhfqb/P8/aaDZuxd67yVO/RQJQWkLWZxGLNy8/TrWzFiCPU1wlYQuqjNlPqgvuxnJBuFQzqt1+sCitsCSx+RZHM+LABk7PAchpX7Ne7Ab22sL5DGOvGopbgUqmyXprLNcBYzKe083WivY0N1pZV3mkweJxAauRkGs/XWG4q8fhlQDUp62pPCCo2C1b8z6t2kbAONA1UOJ8rc7so3Qw0AJvRNGaee1DjDGyi0pGCgfJxryLdFbffl+6B1aGqSbSxWAyv0e3FJaI1AVWjxeEma61+K6UfUJH+tOjQd+Peckw2BNYnZNJisJhVmx8pGzdJ7KDiNV3wzGOUZZ/L2CHpjdlwvynQp8ttoreTPSvx1lzI9LkfqbxlcD8CbOlOwvYafqvU9iDU200O1x+HotUDd1Ud0iEmfe55UJiOvRxvPYYms5Lz6nzVuPFSEoBogd9y6NDlRC2mWh+DcQuGxsGjopPaNCZvsWwJF7+E8X+ihfyWuG0NZknPw3rCfiPnjulPLmEQpRbHDeyhuhPp2OE59XUscD3rM2+mSKcTFWogYY+p6q6WDY/BVn2zOg1W/2MAF3RtR+4OqcEPKrv0mr4dufjQPRnw9Q0a30fUthOKQCdCEhld0EKUdzoeywlCI752UFNHs8EwJbhtfhM1quFyNgp1a56aNolYXrSGXpsYUuM7qdDoBYCagHtN7fyl6nrw67+sxazTCc3qoXmgyAaWWW00xk6ldPj+4g4E6HldmKr46WCOEE9I24Q2PLYUDGvKl4OpfwFy8hz2JRofF/iHhqFuAtXRLdXeAqSZeh5RvhaszLcqfE5FqvtoA4w5Afd026lSpZr5bEz5HTF8Ng/iMoejWFU2gS4xDwXfmt8QU433M4mJqG7L4KxxXKUZbhGrrSs0i0Z63wPfHTE/1pK5hS7ps5gwcjznDDyco/Y8hGuzL6JL5T/Ed7zwPRauPZ7J7/69WYmuIpdUzhg1jPF7H0OPbr8TqbvQdcr136GsNLuRFr+TS3OP5PxDR6g+JEzAtbuOpHPG7zD2Iul0tN50qXiUa4f+MpCbJ0sdtT6O270fF+eMoWr4eJGlTxs3gb8T+kCL006j4l/jmdS7v3igCi1M6x7iWbA+Vmjs73nmo/VB/dZGMekrmDuXVfEjlJuoMfsskAuZ6svVdCkvZlj2HPJH/FEbw1NMyP4Xkc6viecRHY9XYVYfzsc97sH97F+t7gFdMjnvkIOYuOfP8PzbsMYtYqtq1y+HYMyuxCNFdNj13wzr/Qb79HwjSL3t/0370lmy5RoxdRASBM9bGqSTBgzQBlKgjeFODG4TDhEPPcyknLGcc9ihDA028YB1U5Sb2YULx4wif/hZWHKwxtlQg8EV34D9JZVf38aFw4bqGU8nnSxGkz/4VMm4T3XOdoc1bdw42cuYOGw8Px9xGMcN6Se+WrBMfucNbOg6tRPN8WKRsUBHwt7/cfloXfGHH05l9c2qmS56VGkmfvtHyM8+mxMPPJghRERvCLkZPTjn0NF0an+OZO+rNjX24FKLCf5dQP8vp3HFjnvWb+zVL2zKl1a/I0EVwk2kmowmu01kq01Mi3qjBrSrJsQZGB1fEzWO4VPinz+XKDaKYzED/oFYJRBEWMrPBFmPAAAQAElEQVQ1cH8D5Va+1k7xUco7SNS7XPPo9K3j3S/dUdDlm+aMbnR1bxNZexSFcy5mRekYbHw0mBKMfxxdO9/Jnu3v1Y58HqDjmDmNde1yeHx+icotw/4DIvSo3o1ou+3VoyLwLld/LsOYGvQuA3MlHq+SYXekQ9lABg4MkQgG27Urnn0VzxuPcbzeFRj+STycRa/K7Rm0iTfRwsXRLj1pr8ViwutVnADeZRhTD12ZGzB2I/F+XcQDN5W8pf6dKDe/iDVvqu4mFq67NKj75pHlty8vI6V4OmujB0imThbmTm1AJVg2SGxfMEOlc0/1v1L1j+p5ywi+Cp9AwXv/1n10nPphoE5Qncr3wHbohuFJvPp9Ut6VPXM5IW+y6rXYzb1qfh/uVGu4DeNdrzaXq3yZdF4qfZdSGflYPJaq7p3xzRIM14vvcjzEZx/RhhWlW1k/cqJR8TWEEZ0yyarYHWPSMdyK013fz87vuHGzH9Ih1Iue27cjNW1XTEdtUjwAmgv1+T1XZhKEStlJJ4pBqT0bKDTIa4vdRexc6bsMjGx0aK/A4ybSK8Kkmv545r/gTcQ4eQ7N/6mv6fSL9iPaO0zj4HfpSLeNAwlXhyS3UO2d3Muotc1qvuDlQ+gL0nvqolMnwKvL1st1KXXHR/dO1S2s2grlBeCD9zTpek0Yw6NT2VlgdsEFt/EFLOrMHQsqHWkz/OiRrqLtoA4ZpcglFsNHrM34WmVD5ob9lPYVLVGvQgtga+rmUqSHSzWFJpN75qzmk5ITcD+n57TeN6+UKS+/SmHxOKKhHF4uGcDckv6khPYiWnwSherfHc+va1JWY+J0XYndb05MLrmTgpK7KJx9J5MboaPV1k0pvi/4VeiEHF09Sv4YtKtts4nXydObnpheyyZ46+KCojkUzL4j0FMovsJG+pysQJ/qpszWU+2gqWV6yUw+7nEUUW8oBXPycV8VBlXfMoppXtw1c6Vk/o0pxZcRDR+ijXggL5f0DTAaGiS9R6j+Om6c8yYP69VfUyr/PH8ZhcW3Bz509rt+NIeuvjHW562tm/bS2kDVtOKXG8qVbxyP81/B7HuY9mmCL2CuiSZ/8VlgT8GcOxqM0eQafzu/O3RyCkr+xO1zF4r/7mBsHM3V1fLWpo4eoJM5d/PndncsqKCw5EGC+aQxLnAo3qCs1Nni8oWyocDVOdS8c3Q3t15ZXFZjfV1S/MWH8v0dCZnirbWlNi2UrFqc/PKLdQ3RIq9fqs1fr6egxrgruyhu5QdL2S2tai3emfjxsaqAqtx9VNYDRhMUFVnhJ0RD9b+BF2kTGLIG7KZS3eZkJMHYT3j3effg0eoKpAeg4hDZxVtGC9j/2zKfOGbQ8KrleuQwpvvhIqpx6PIxTXhHZ6uDVYvWolgbQHPtGjA1KjTXpjG9YTP34Zjr5zfrY0NZm5cSup189xsRzqcOXdnpTeh0PJu3rKO4+rbEOsl1+puSX5+vfr4p3qZotW2aqmuOVtumcdocf2vojWXVllvT1vHU8gdp3WINijWRUbqu6reKq4Vu4frgLwM7nY9XHk/qnLVsHLajnpQ+ru2jo3hq5cTxzfXEiipEawosXVftnqhwSpSz2oR87wOKtIBzc8MYczSJqkRMs8F1xuHXVJT9XVwuryQJSQ8kPdCWHqhd3I1lWu54Rbcc9o/4vK9bg5uI29FED76OQR+UsiY3h0joBTzTHxOsZbeRWAzPsHHpXyTMCpuG6pRh4nN1rqH4jND+m5ioB2zcH+gNCaFsMaip+wOozKNXbZE1yZD0QNID38gDzW0SCWH+wosor87VvUw+aWM+5PNX+1KZPZX0+NNi2AmjfzpK6BbBrdZXWZ9yBe5+SpVNgnvNZxiGNbXVame/ZG3me8SwhDLc+3VaEax4rFp8hll5PzG9YxYhCUkPJD3Q9h7wWhQ5deFqNlau54rsUVTOvJNeG2cDV4DJwl3s3a2C1W2CMTpVrP0Ft7+0kJZCl2iOqnth9E8Z3b4oNm+x7PMv9X7W09uGI0RwYFzUAmqDsJVYc6OekC9ugS9RlUdImTqZiXJzfU/QYyRSNWwBnMyW+RK6Gotw7epozeuqlV2btqZNHU/DnNNZJ2dzuwzuFeAh3TPY3J66dtQLdTI2r6+rq2vQmNa4XMfZMOf4JvToylm9O9VUeOQSpn5wNufWfDdRn57Ib24ftXOQRHA6Ern6sfNZ/XIin7tDKk6X05mgJOKmZbi6puW4GhrZQStCfT2JfH35hoEDo4F97qMy6slvbC81ISHDFZryUysWQspaT69cfilVY4W9MSYhSMtUi3SFbkWupqrDz5g8/zOnpVmM6XkD4XGqdwtWCYEEWfBX3cJU0+tz9xBUty/U77Dja4R6hqGm4nqClIVPqdIKW4YBo3bQe/o7hW+Rn/0E/XN3Y9KIHOVLhO8wac9zJcAwZEiEiSOPFO2vVAwfzjXDTmdC9ky1m0z+iBdV9zYTcn5DfvY9wteJDeuquvOZmP22ykVKb1A6XVgknI47Oe2cc6jys8U3TzhZ8u4Q3z+4ds/ziGmi52lAq3J+Lp7XRH+bcftng3o39uh08Z4l+gwmHTiA+uHqIVlU5YwnV+2pCfnZ48T7Dybm3Cg5M5W+pfQWJo54QHJmcWVuZ+kfh7N1QvY/6T8yh0R7w7WDD8B9yzBqx2vYd8DpVOb8kYkjTyWvZnPNHzma/Gz5KkcyR/4cF1zdzjnOVy8xYYR7I+WotWjon30buW7Ma0lKd84eIP1Pku/kyK4BObuI2jy49hP3yJOsmXj9C+i+o/yR82smZN/IdjvsGzTMy4sG41eV/SxDdzuFYX2vIX/kE4zfP1E/pFe6+nK87H9H+Cru5wLycx4kP+evXDMyL+ijWzz9sw8mP3uO8DXyR9wsO58TTmfCrp0DPS66ap/B0v0Hhm3/K4bu+nMqs59m4uBLqP3vHXZUfyZk/0Ht3hbeR/6IyUqfZ2LOdLJ37upENECnd1LOJVyxX59N9Kv2lh05rzBxxBS1c+Pwtmx9UHo1ltlvcs2IndhlxE/Jz9Z8yn6dXXJO4qrB6UH7/fr1Ubv7Oa7T7Qzb9ST6LXtY7a7l1O4ZQX11zgC1+yuJOTAN9+Wpq9hl+N6iPau6E8mtN6dIhMSCT+Sbjt3tw9efXo41xUKrWwtfjF+yeN2vWJ26BwVzbmP6M+5dvcjNgmGNd7pqczX9jVIjOUpYROWaF4hhaZd6DhBFDDQb3AYhXp9i/E/HEfu8vFnW+hWT//UpxrwPdnesWUY09wPCBxerLBoD8dvfxNU52cybV61XV38Tzyu8MvcVQqYDcXMRZcF/RGPB3x2PP+ntzcV4/us8+/kGrDcTi5vs6VSX3sonPSawJu1UsO3pdXScDRl6xWU0iHZnTPh+vWJ1vvyQePvbWDP6TGbo9WZB8R9kbrnkDCSS8ntyt9uO+54tY13kRT0Tms3kV/+j+lowhNIPlP+uYsgh9T96yWRV5Cyq4tMxpEj/rpL3CMvLzpfNn3NL0Uq1mSPaHhgTYf2SlymimsvHjCGeVYSp/oBIyQ0UFt+N792N9e9k5+yJuBCdPVMXg48kc5Dov1GbfZlBXH17AcNrpBz8hmPbhFce4N5gjWW/6sM20VxmSsmHuF/Vxu5BdXgBk4vdty2uZnN0C2iofxW2wyPS/aBen55PYclNGosJYt6ess5p5GoT6v/1bfhZt2FDE/Xq9V6i7vsJfyHhlL8zcY8c5i0tY+4Xz6pNP9m6vfx5O9GNF6svVmP4OANyRhKTV6r9l4GoePpgww/gh+8S9UK8ro+Lbpi4+75EM/6BZ8pYn34tU0ruZ+n6y2RfIe023BvYMr34P3gsUTv5yb5KNCzJ3u3q86Vk97iTmORTL5SO6SF7xpGe5k7QRjWGeLiT+nIjkfC1+PYLsINEf42VpddA1ZOEbYRI2SzRugm7siY8h5vnlzJsx+0Z02s2vtmR9ZmXylcPsNFMUH9Op8+Ap4jlhuXv/2DNM1gGiX4ZlZ1PlgwomDtPY/4Kn5TMoEhzgobBa1hspvTgYj0YXKQriH8jFeEjWertzKNv38BvX1ymFlbYPMTktmtyDiK9arqYosg61HOhD+Zhps9fwtmDd8DnWJUNJBhoGKRDG4QVl9Wk/MO8k5myZGVDlq0oxWIWh+4Pfwy3qmUaIf9eztq7LzHpN1ThwoK1zzJdE7l6uWxVPzCewOP6ojhLPpzG2qVx4r4Rq9AY5mzw6f/VYSxf/LU2mCcCHaqsAfGshpjaWn+eaGHSK4cqNUIrl/xdmmeC6cWwnR7H/dJQStgnbBK2UBPy8iLiPQtMB6JlvyAW83BhTfqj/PZfS9gQsVjZgsOQF/yu6LyqG8hz9ocR2aAZQefehlMPySCt/LegiVGa9iQxLAj/WTRb8SIMk5i0z664v8gl9AHWPKT6jqRWuitUV+XFrdu+mPwZFILIkBo9X7kQUXMhMaeXRLCJRLFBpihtHiqH7KXNQQuDt3h3+V82fXR12ytlGqsb2bHDBobZg2TAaXj2ddanfRgIi+l19trQDOXb6a54MrGBGezdU31Wb6yVbZ8rf3S5Su+BCWmr2wcJCfymjMAQ2mAJrXUn4wos+2mBZeB3nKI2nbSA/0DtF6I7HLdQNpaInsf+5giNhWTjQiKNaaxXRN4XoQy83Vl5eJbytWC02E+Q6m74nM7Fh2eiAq8veZUps17UPKlW2VFMkPbSBeefax7kI385nwYfBiK9hlQgplxun5uAPiyreHSTfXcULQEzS0IOpZRTiMWM+rNBtAIgLryZK3IPVArGbzjPqAuJCVZXbj5X+NnXFM65gVtmvUBzH8I0bp1HiLIRRxKyv1dVFibRX+2sbrq8zeLIncQw9OhwluLOQpoIjlf9lCsN/2Tmmz/hi9Ivm+BrHal+j43sK612FrwIpj892t1N+YgsgpALT7333yDbVPS7VYtYQAXa9nD9MjbEyG47Yvk5vbNC3FgyW80Sttd0G5MWJnZAJiY0SnUValekNMFjvTiL1p2tjn4k2jCM9ytWLXOTWMVNYOi/ZKDaaUH4KzD8lOXFiaPq3S8s2MTVOPOPVz9nhvy3iS4nrK0wdFu7t0g9wVSxbNEipFwI86iSbD3r0aYYzzxaC9TXmMX5siym+pmaUANUfzedyyIqN4SzD9GGb5aIuFw4LPjvFZRpAM4ffgNKE4W0Y6SjnUx6d7PPxifP/YhMHbc9676YTZXPP6Xz81WbhJR/uVJt1+KbvanO7Mlidc3pDBj6ant6sYv6s59kl+LxekCuH/nRCH6K800KnnlOVR0kb6j0rKN68VKVExDTA3PLZyqkEK4+mPffT2hxsacNKDYkjS6VI4J6Y1/j5efXKJ+AM4e3w/ec7+fIjr3I3JAdVMxdulBptbAhxLQRv/6flcx4ZRWfaBOTQQmGchJz1s9R2RLp7OaBs0BFgZF9Rszh+E8C+0KihfirfHM3hkxS4w8zLre7g5ATFAAADi1JREFUqM2CZkuzdd+uYqzum/tnX0HYPCZB3TDGKBVYh8upCl/KTtmr2TBMx33OwGhCQg0PLgSMylgN6Ho8bzqRUB6vbfxatDYCzdSslCqqQudK83wJHaNtY7z0yZVu/YrSKnCm0kms50vOTmSlBASV60NUk+JyKqPakPwTKAuPZfnGP2xiMFhSw8u0oZ4s2hrZMZae7U9Svg5ikk7oaBauvQtj3MljOzpUHi+G+n5TsZUQjXQQp5sD1XxaXqV8LRiMNgp05fXinQOi4+oYXktV5cUqfyr8KVXVV4ulYV+7lx3L4hXqV+g+MBmE088ihmvNVgQPY3bASbY63oOhcYhp0VjrfK41Jp5YwJ3g8vrHcRsfJgU/lIG2O4Jg0qgITxS+hLsoWHMSkWItUmpCMEfTIXQyhA/CMxNYW3ExFbQDkyor4qx2sqkLVrUmKHYM4trI90ZRlf60jLsDvLsprb4Kt/km6g09w4exYPUzeP5jkqv55p1NTA9EE/WtjyNRo1ujDDARXPD9MpcEaBX7plKxgw4uCjBeXUXq0l/JY24O9SMSvxcfbZ5B7WaRtxnl2xEMF+S14xd7HUeXtGcxphBMe6HBBWutjFnOwnWnc9OsufB/6aSEJ6uqh7AWrDJC8UK1FqwG0TuB8OxJxIp0VFLtN4J4063eL7JML1qMFz8XvU8VXiK7B7E1QdaCWc4n7r7RvIgLeVrmRw9Jp/MqV3JYSdy6b/KdISmk+dvpVqDaVWzCXvMsoTnv4vtuIVqMzdckSyxSx7Qyt5cGdgC9Mofgm0+Vjys9nau/4S83V1UtxCB7bJTe7dOcinqoxRJo+IiYuFB4VVfkm15bwGrGglmN9a7AmO2pDbHB3ZQdTO9Og/HsF1h8lY9k4egdlLYME3P64B7iJrhcuy9A08ZYJ5Omg3zgKqzNIo+6ubzscy0Ym6qqVaypWknvxGFL4krl0wdFR/kueL57k2PZFKzLl1K+7mHd04/VPfzt3PHaOjbE3fMcIVFSFqVsYncZz2a6RPLcxhlk1W80b1/CmlcxRvPf34nQxopEpeK8PA/rn0i/rCysVwlGJwydisr77sbWhqpKS/p6N8kkQ427bKg5CStvHPrtcL3C/pdBg4Ic7k9UYgvWE/Ev1Qh9hOFIec9dbNRgc6hz7OZ1W0MxnLzHECZkX0uHr4rom/kEeMMlICSUw2Sm2yDg33ihI3l8/gucTiqVnSYDRwiN0IGP47M2rhavKX8mK1KOoXD2P4mpO7RBcNNvk5h63Q+9PE/6xkmvOKx25txNXJsywRxquK6prKm1SqNhLQv/UT3QirNz9oHsFepPWbWRTDQQEF61gY3B/foGjD+OcdnDIKghCEuHGGLq56uRP2HNVCANYyNKE5DlnwLxu4iGFhP2nxXxdbXeDS9jtPJGmABnp8NEqYlYXVz9paXda3rOYP8thgi7ZO2qNCHj5D06YNlRA7eC9ZV/FR1ZFSSKLPcEt1LjwabIZ2miOTBUdDxUtD8T9r7QKeN11f1R5e70qPyZGBKylZFsMPG6skpY/2Q69qqVpW7aZ9R2g6r24qrBXakLhuP26sDhnTIprXoO9/uTxgyi99BoDYth1079lM/SxH+BUJdlyhPotDopfLJS5wo/X2XNNTON2F5uk6tvC6RUuCZWkUOoKF2DZ58FMmnXYRfRa/mNFvlglddg1/+ZQTMS/CJgfMv6ilu14ZfgftwmmnUBMVmEQvrHowPbI94StX9HvtXtuE3HcDqxmmdMbClIlYDyDhCb504PTwUtvPheQeqimJ5BgLOvmlXVDzlSA7xh7iJWlJ8hX7hNphODlGvAkCh4ieRbx5a+WavVSWds4OFAopuobtG7H1GBa1i95jAKiv4dPJTrNVLHMHOeRi8ktDg+a5eAeQDfHMonoUO0mz/OfTV/nMO3DNaLSILB2NrJpKLdjh47h5WRo/GJljwJ5hasqaarThjUhM56yGeN7FS5utGxLCUoe7I/je3bpbGq7Cs9uNtPvriV0vQlmDTnY6cjzOq0CL+Z+S6edzWWzkS4hQtHdwpelVrbi5RujheKiqpJ8X4tnj9hjSUmafm79dSEG0zhy69yY/G73DjnHaDmqmivkAynA0JlHhiX93Tidik1wepWJiI7VTQeHfczxKimPOVs4Cts+HLJSCOmidyz8y+BdsTNadz1+krI9cB0Zo9do9SGT7o/Ittukz9lX8xw1qEdMf4wqmxRYN+0uR/gmTtluVGT0/R6rYdSQTAOYGwHYvJd3tA08vUKGLMvvarr5k7qnLfEkw/0Jtw+n/EDMpWH/L32ZPd2k9h1QJisV9xDQfHozVG691NiWmDudWDIXizb3mTBqkm4h4yDFoTUNiR5hkEdwqSE/yG7fivsQ3nmncRyQ3ST34xOChAilB4Sfx3cN68Ku/JaEdymfJ781D7Qdc2+P9XcHYRvJhI9bj4xrPIJH3nqZ+fXNuBzuXjWYRhP1Z7DcL870bv9xbyd+njgp8Ki92TX74BVSk9hxcvbK+/AYEyq2iqtP2dVNay7J3pEuRCRCmer5ZP/FGKYiR85h/zR3VRnqJx5kFJ3sS5gZZ9XZbNVu46sD7nNWHnZe/8bb+CHzxcfxGgySFmT9K0nTp3zKYUlN7OiNJeq8h3ZUPFTfPMrGXU+Zel7BHX3vLuaUwfvSNj7G/gjpUSnBR5S5y5Ufj9ddQcQHXU+U4tnMaNIVxFR2wKuPmigdETwmK50kd6P78ukESOVX077XifgPiByetyi+aT7NLnuz64YYJ4mTXn1CA2grghMxYT6c/UB2wV1E7K7Evf3w5hbCXnPYKvOoHPGJbSPHiXan8lkg2SNwPN1xTO/oUPGCK4Z0YGPlj8iW67C+DPJqjiWbunHgiml3fox1IaY+v/ZhivAvsn7A8OYLsfi8zGTcoYGLJfldpAON9A3qVxMt4wx5BImM5otuS9K/s2Y0J6aMN1xIT+7p2zVA0c7DTeZUr7ODr4LuXXmx6yN7q8r+yt0Tp9GRc4tpPpd8NYPZ1rJi2rq4b669axPl8pDcd8diIj7Y60NSyeB94I2NY8eZWMkdxleaCjOZ4fvrMXiy0/W2fe0moxkUvZ+4C+VbdNUrpSuy9g5cime2Z24/TOxen/zE1NvC+bcA+tHgq0k1O0+vcu/D5s5lKWdbuA2PcBzPNE5D1MeHgHeXlTMvIloh+lq+XdKFx7Ok+8twn30VLXbkRh7m3Q+QGU4V1fxNOYumoLvXY/nzacifhSV8hs8p/HSRSp9P64+OEv8dVD44Ze89eUR6uNTdMkooPql6ZA2XJvsCFJG3U9MDzHzs/fG+PIB04nHM6ke3p9pc+ZT5Z8u+x7Sq+bhVH55Eta8z1D/GG1OYdz/+2FNb4y9V8ruI7P8kIB+7Yj9Va7xlTaJ8cPdCQbcB28pGaMw3u8I6dSaUXGALrqZzFi+geWlx6jNr3RxuE6+kn0cSTz0E72WLwzGKz93EJaORCv33TQv1ICps57GeteTh3HFxug1JnzLstV9dhU3vfEVt7/2jBZ7TG9E7uO2F1ZJrhVCv/lfaMMYKdxFmCs8h4KS3yp9SwNfFjhbsyLgbato2qz3KSi+mckl+RSUFDJ19htMnlNEwZxrKSj+PS9+vXGTqhkzymT3U8wgHtBcOnXOSxSUXC8b85ky+x6mv7Y4qJtSslz9e4iC4glMnq264qlMEbp8gdJYUbkmybPSNSngKSx5mKlzVgffRkwuuY2CuROD9pNL/qh21zJljjbPQHIievKtpQEt+JZCPpo65wbJeTmo/HXRGuUfCWwqVL8mF/+dIqpVfg7XL9fXycUPUjjza1woLPlSOu5V3QRcX6YWv8g8XSFd3V3uT7xfvpUpJZcwpfgKCoqvZfLbn6jKjZkvm19icnGMwuL/Y97SUtET4L6hKSx+lCKdfAqKn6JWrvPZ8wsqpGuGcALOvsKSJ1X/uvpbgLPN2ThFY1Lrr2lz9LBTUzghuTa2FL79NlPnjmdKyclqf67Se3io3nc5MW0Jt86arzrHcxWFxRcFPL/+fE0gpEiLJ7Btjuu3/K0+TJ+7niLVT5ldqFtZjVvJXygskd9KVF+SLxsfZVoTJ9jnF6wT3wMUFl+sMR3H1JIrufWlt2vmLBSWvKm2if5Nmav5prcwbi7fNPfvFMy+mqnF01T/KIXF1zCl+Gli8pvz4RSNnfOH89OU4nsD+o1zXhNfQlbBnFs3/TKa+zNwNw5uzt2o+VMw5wnVrQ/66k48gZ/lg4KS8RSWXMG0ojnBBuEYCoveE20KU0ru2TQvHN3ZOGX2Y5vmfIK2KW7rTWKTYGWscHOIaVDrqLYuu9kEqVeVzG4jD7jxcLiN1LWkZrM6Z5fDzSpEcPT6KNJ3CvV1ufx3quwbCHc2OfwGTTdv8l1uEptrS1KSHkh64AfngeQm8YMbsqTBSQ9sWw8kN4lt6++ktqQHfnAeSG4SP7gh+y4MTspMeqB5DyQ3ieZ9k6xJeiDpAXkguUnICUlIeiDpgeY9kNwkmvdNsibpgaQH5IHkJiEnbFtIakt64IflgeQm8cMar6S1SQ9scw8kN4lt7vKkwqQHflgeSG4SP6zxSlqb9MA298CPfJPY5v5MKkx64EfngeQm8aMb0mSHkh5oWw8kN4m29WdSWtIDPzoPJDeJH92QJjuU9EDbeqANN4m2NSwpLemBpAe+Hx5IbhLfj3FIWpH0wPfWA8lN4ns7NEnDkh74fngguUl8P8YhaUXSA23tgTaTl9wk2syVSUFJD/w4PZDcJH6c45rsVdIDbeaB5CbRZq5MCkp64MfpgeQm8eMc12Svtq0HftTakpvEj3p4k51LeuDbe+D/AQAA//9ub2dxAAAABklEQVQDAMp7X//nF0yrAAAAAElFTkSuQmCC';

// One simple look for all exports: dark green headers, light green banners and totals, white data.
// Only the status colors (soft green, yellow, red) are kept because they carry meaning.
const ESH_XLSX_STATUS = { C8E6C9: '1B5E20', FFF9C4: '7A5C00', FFCDD2: 'B71C1C' };
const ESH_XLSX_FONT = 'Arial Narrow';

function eshUniformCell(c) {
    const f = c.fill, argb = f && f.pattern === 'solid' && f.fgColor && f.fgColor.argb;
    let fill = null, color = '212121';
    if (argb) {
        const hex = argb.slice(-6).toUpperCase();
        const rgb = [0, 2, 4].map(i => parseInt(hex.substr(i, 2), 16));
        const light = (Math.max(...rgb) + Math.min(...rgb)) / 510;
        if (ESH_XLSX_STATUS[hex]) { fill = hex; color = ESH_XLSX_STATUS[hex]; }
        else if (hex === 'B71C1C' && c.value === 'Fatality') { fill = hex; color = 'FFFFFF'; }
        else if (hex === 'FFFFFF') fill = hex;
        else if (light < 0.5) { fill = '1B5E20'; color = 'FFFFFF'; }
        else fill = light > 0.94 ? 'F7F9F7' : 'E8F5E9';
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF' + fill } };
    }
    const style = font => Object.assign({}, font, { name: ESH_XLSX_FONT, color: { argb: 'FF' + color } });
    c.font = style(c.font);
    if (c.value && c.value.richText) {
        c.value = { richText: c.value.richText.map(t => ({ text: t.text, font: style(t.font) })) };
    }
}

// Summary sheets go first; the other sheets keep their order
function eshSummaryFirst(wb) {
    const rank = ws => /^(1\. executive summary|overall summary|summary)$/i.test(ws.name) ? 0 : /summary/i.test(ws.name) ? 1 : 2;
    wb.worksheets.slice().sort((a, b) => rank(a) - rank(b)).forEach((ws, i) => { ws.orderNo = i + 1; });
    wb.views = [{ activeTab: 0 }];
}

function eshBrandWorkbook(wb) {
    const gray = { style: 'thin', color: { argb: 'FF9E9E9E' } };
    const side = b => (b && b.style && b.style !== 'thin' && b.style !== 'hair') ? { style: b.style, color: gray.color } : gray; // keep thick lines
    let logoId = null;
    eshSummaryFirst(wb);
    wb.eachSheet(ws => {
        ws.eachRow({ includeEmpty: true }, row => row.eachCell({ includeEmpty: true }, eshUniformCell));
        if (ws.properties) delete ws.properties.tabColor;
        // Lines: each row that has content or fill, from column 1 up to its last used cell
        for (let r = 1; r <= ws.rowCount; r++) {
            const row = ws.getRow(r);
            let last = 0, used = false;
            row.eachCell({ includeEmpty: true }, (c, n) => {
                const has = (c.value !== null && c.value !== undefined && c.value !== '') || !!(c.fill && c.fill.pattern === 'solid');
                if (has) used = true;
                if (has || (c.border && Object.keys(c.border).length) || c.alignment) last = n;
            });
            if (r === 1 || !used) continue;
            for (let n = 1; n <= last; n++) {
                const c = row.getCell(n), b = c.border || {};
                c.border = { top: side(b.top), left: side(b.left), bottom: side(b.bottom), right: side(b.right) };
            }
        }
        // Logo: row 1 must be a title or notes row, not a table header
        const titles = new Set();
        ws.getRow(1).eachCell(c => { if (c.value && c.master === c) titles.add(c); });
        if (titles.size > 1) return;
        const a1 = ws.getCell('A1');
        const size = (a1.font && a1.font.size) || 11;
        a1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFFFFFF' } };
        const isTitle = String(a1.value || '').length <= 90; // long text = notes row, keep its size
        a1.font = Object.assign({}, a1.font, { color: { argb: 'FF1B5E20' }, size: isTitle ? 14 : size, bold: isTitle || !!(a1.font && a1.font.bold) });
        a1.alignment = Object.assign({}, a1.alignment, { horizontal: 'left', vertical: 'middle', indent: 18 });
        ws.getRow(1).height = Math.max(ws.getRow(1).height || 0, 45);
        if (logoId === null) logoId = wb.addImage({ base64: ESH_XLSX_LOGO, extension: 'png' });
        ws.addImage(logoId, { tl: { col: 0.1, row: 0.08 }, ext: { width: 147, height: 50 } });
    });
}

async function eshDownloadXlsx(wb, filename) {
    try { eshBrandWorkbook(wb); } catch (err) { console.warn('Excel logo/lines skipped:', err); }
    const buf  = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url  = URL.createObjectURL(blob);
    const a    = document.createElement('a');
    a.href     = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function() { URL.revokeObjectURL(url); }, 1500);
}
