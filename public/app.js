'use strict';
(() => {
  const $ = (selector) => document.querySelector(selector);
  const allowedActions = new Set(['diagnose', 'routes', 'schedule', 'outdated', 'audit', 'tests']);
  const panels = {
    overview: ['Kesiapan proyek', 'Periksa kondisi lingkungan sebelum mulai bekerja.'],
    versions: ['Versi Lokal & Hosting', 'Bandingkan penanda rilis CELMS tanpa mengubah kedua lingkungan.'],
    release: ['Release Monitor', 'Manifest approved, build lokal, dan penanda live. Read-only, tanpa deploy.'],
    sync: ['Sinkronisasi Production', 'Status unduhan dan salinan lokal. Read-only, tanpa kredensial.'],
    instances: ['Instances CELMS', 'Registry instalasi CELMS dengan status observasi berbasis bukti.'],
    project: ['Project & Git', 'Identitas repositori dan perubahan lokal, tanpa mengubah berkas.'],
    dependencies: ['Dependencies', 'Telusuri paket yang terdeteksi pada proyek.'],
    diagnostics: ['Diagnostics', 'Hasil pemeriksaan, ketersediaan alat, dan output tugas.'],
    history: ['Task history', 'Pantau proses lokal dan tinjau hasil pemeriksaan sebelumnya.'],
  };
  let snapshot = null;
  let jobs = [];
  let actions = [];
  let activePanel = 'overview';
  let submitting = false;
  let statusBusy = false;
  let jobsBusy = false;
  let jobTimer = null;
  let pendingAction = null;
  const list = (value) => Array.isArray(value) ? value : [];
  const text = (value, fallback = 'Belum tersedia') => value === null || value === undefined || value === '' ? fallback : String(value);
  function node(tag, content, className) {
    const element = document.createElement(tag);
    if (content !== undefined) element.textContent = text(content, '');
    if (className) element.className = className;
    return element;
  }
  function setText(selector, value) { $(selector).textContent = text(value); }
  function badge(value) {
    const raw = text(value, 'UNKNOWN');
    const tone = /^(MATCH|OK|PRESENT)$/i.test(raw) ? 'ok'
      : /^(DRIFT|ERROR|UNREACHABLE|MISMATCH)$/i.test(raw) ? 'bad'
      : /^(UNVERIFIED|STALE|WARN)$/i.test(raw) ? 'warn'
      : 'unknown';
    return node('span', raw, `badge ${tone}`);
  }
  function hashCell(value) {
    const full = text(value, 'tidak ada');
    const short = full.length > 20 ? `${full.slice(0, 12)}…${full.slice(-6)}` : full;
    const element = cell(short);
    element.className = 'hash';
    if (full !== short) element.title = full;
    return element;
  }
  function valueGroup(badgeNode, textValue) {
    const group = document.createElement('span');
    group.className = 'value-group';
    group.append(badgeNode);
    if (textValue) group.append(node('span', textValue, 'value-text'));
    return group;
  }
  function cell(...parts) {
    const element = document.createElement('td');
    parts.forEach((part) => element.append(typeof part === 'string' ? document.createTextNode(part) : part));
    return element;
  }
  function date(value) {
    const parsed = new Date(value);
    return value && !Number.isNaN(parsed.getTime()) ? parsed.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' }) : 'Waktu tidak tersedia';
  }
  function announce(message, error = false) {
    const notice = $('#notice');
    notice.textContent = message;
    notice.classList.toggle('error', error);
    notice.hidden = false;
  }
  async function request(path, options = {}) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15000);
    try {
      const response = await fetch(path, { cache: 'no-store', credentials: 'same-origin', ...options, signal: controller.signal });
      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw new Error(details.error || `HTTP ${response.status}`);
      }
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) throw new Error('Respons server tidak valid.');
      return await response.json();
    } finally { clearTimeout(timeout); }
  }
  async function authedRequest(path, body) {
    const session = await request('/api/session');
    if (!session || typeof session.token !== 'string' || !session.token) throw new Error('Invalid session');
    return request(path, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dev-Token': session.token }, body: JSON.stringify(body || {}) });
  }
  function serverPort() {
    const port = Number.parseInt($('#server-port').value, 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Port harus 1-65535.');
    return port;
  }
  async function refreshServers(manual = false) {
    try {
      const result = await request('/api/servers');
      const servers = list(result.servers);
      const active = list(result.active);
      const managed = servers.map(item => `${item.host}:${item.port} · PID ${text(item.pid, 'tidak diketahui')} · mulai ${date(item.startedAt)}`).join('; ');
      setText('#server-summary', managed ? `Terkelola: ${managed}. Queue worker/scheduler tetap nonaktif.` : `Belum ada server terkelola. Proses dashboard aktif: ${active.length}.`);
      if (result.lastTimeoutError && manual) announce(result.lastTimeoutError, true);
      return servers;
    } catch {
      setText('#server-summary', 'Status server tidak dapat dimuat. Pastikan Dev Center berjalan.');
      return [];
    }
  }
  $('#server-start').addEventListener('click', async () => {
    try { await authedRequest('/api/servers/start', { preset: 'artisan', host: '127.0.0.1', port: serverPort() }); announce('Server lokal dimulai. Periksa status server.'); }
    catch (error) { announce(error.message || 'Server gagal dimulai.', true); }
    await refreshServers(true);
  });
  $('#server-stop').addEventListener('click', async () => {
    try { await authedRequest('/api/servers/stop', { preset: 'artisan', host: '127.0.0.1', port: serverPort() }); announce('Permintaan henti dikirim. Dashboard tidak menyentuh proses asing.'); }
    catch (error) { announce(error.message || 'Server gagal dihentikan.', true); }
    await refreshServers(true);
  });
  function switchPanel(id, focus = true) {
    if (!panels[id]) return;
    activePanel = id;
    for (const key of Object.keys(panels)) $(`#panel-${key}`).hidden = key !== id;
    document.querySelectorAll('nav [data-panel]').forEach((button) => {
      if (button.dataset.panel === id) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    setText('#page-title', panels[id][0]);
    setText('#page-description', panels[id][1]);
    if (focus) $('#main').focus();
    if (id === 'versions' && !$('#version-rows').children.length) loadVersions();
    if (id === 'instances' && !$('#instance-rows').children.length) loadInstances();
    if (id === 'sync' && !$('#sync-rows').children.length) loadSync();
    if (id === 'release' && !$('#release-rows').children.length) loadRelease();
  }
  function renderChecks(target, checks, emptyMessage) {
    target.replaceChildren();
    if (!checks.length) { target.append(node('p', emptyMessage, 'empty')); return; }
    checks.forEach((check) => {
      const row = node('div', undefined, 'check-row');
      row.append(node('strong', check.name), node('span', check.ok === true ? 'Siap' : check.ok === false ? 'Perlu perhatian' : 'Belum diketahui', `pill${check.ok === true ? '' : ' warning'}`), node('p', text(check.detail, 'Detail tidak tersedia.')));
      target.append(row);
    });
  }
  function renderDependencies() {
    const query = $('#dependency-search').value.trim().toLocaleLowerCase('id');
    const all = list(snapshot?.project?.dependencies);
    const filtered = all.filter((item) => [item.name, item.version, item.scope].some((value) => text(value, '').toLocaleLowerCase('id').includes(query)));
    const body = $('#dependencies');
    body.replaceChildren();
    filtered.forEach((item) => {
      const row = node('tr');
      [item.name, item.version, item.scope].forEach((value) => row.append(node('td', text(value))));
      body.append(row);
    });
    if (!filtered.length) {
      const cell = node('td', query ? 'Tidak ada paket yang cocok. Coba kata kunci lain.' : 'Belum ada data dependensi. Perbarui data untuk memeriksa kembali.', 'empty');
      cell.colSpan = 3;
      const row = node('tr'); row.append(cell); body.append(row);
    }
    setText('#dependency-count', `${filtered.length} dari ${all.length} paket`);
  }
  function running(job) { return ['running', 'queued', 'pending'].includes(job.status); }
  function actionLabel(id) { return actions.find((action) => action.id === id)?.label || text(id, 'Tugas'); }
  function updateActionButtons() {
    document.querySelectorAll('[data-action]').forEach((button) => {
      button.disabled = button.dataset.action === 'tests' || submitting || jobs.some(running) || !actions.some((action) => action.id === button.dataset.action);
      button.title = jobs.some(running) ? 'Tunggu tugas aktif selesai.' : '';
    });
  }
  function renderActions() {
    const container = $('#actions'); container.replaceChildren();
    if (!actions.length) container.append(node('p', 'Tidak ada aksi yang tersedia dari server.', 'empty'));
    actions.forEach((action) => {
      const row = node('div', undefined, 'action-row');
      const copy = node('div');
      copy.append(node('strong', action.label), node('p', action.description));
      const button = node('button', 'Jalankan', 'text-button');
      button.type = 'button'; button.dataset.action = action.id;
      button.setAttribute('aria-label', `Jalankan ${text(action.label)}`);
      row.append(copy, button); container.append(row);
    });
    updateActionButtons();
  }
  function renderStatus() {
    const project = snapshot.project || {};
    const checks = list(project.checks);
    const runtime = list(project.runtime);
    const warnings = list(snapshot.settings?.warnings).map(detail => ({ name: 'Peringatan workspace', ok: false, detail }));
    const allChecks = [...checks, ...warnings, ...runtime];
    const attention = allChecks.filter((check) => check.ok !== true);
    const ready = allChecks.length > 0 && attention.length === 0;
    setText('#readiness-label', ready ? 'Pemeriksaan tersedia lulus' : attention.length ? `${attention.length} pemeriksaan perlu ditinjau` : 'Belum ada hasil pemeriksaan');
    setText('#readiness-title', ready ? 'Lingkungan siap untuk diperiksa lebih lanjut' : attention.length ? 'Tinjau kendala sebelum melanjutkan' : 'Kondisi proyek belum diketahui');
    setText('#readiness-detail', ready ? 'Semua pemeriksaan yang dilaporkan lulus. Jalankan diagnosis atau pengujian untuk verifikasi tambahan.' : 'Lihat diagnostics untuk detail dan alat yang belum tersedia. Status ini bukan jaminan kesiapan produksi.');
    setText('#project-name', project.name); setText('#project-branch', project.branch);
    setText('#project-workspace', snapshot.settings?.projectRoot || project.path);
    setText('#project-executables', `PHP: ${text(snapshot.settings?.php, 'tidak diketahui')} · Composer: ${text(snapshot.settings?.composer, 'tidak diketahui')}`);
    setText('#project-changes', Array.isArray(project.changes) ? `${project.changes.length} entri Git berubah` : 'Belum tersedia');
    setText('#git-name', project.name); setText('#git-path', project.path); setText('#git-branch', project.branch);
    setText('#scanned-at', project.scannedAt ? `Dipindai ${date(project.scannedAt)}` : 'Waktu pemindaian belum tersedia');
    const changes = $('#changes'); changes.replaceChildren();
    if (!list(project.changes).length) changes.append(node('li', 'Tidak ada perubahan yang dilaporkan.', 'empty'));
    else project.changes.forEach((change) => changes.append(node('li', change, 'mono')));
    renderChecks($('#checks'), checks, 'Belum ada hasil pemeriksaan proyek.');
    renderChecks($('#runtime'), runtime, 'Ketersediaan alat belum dilaporkan. Jangan menganggap alat sudah terpasang.');
    renderChecks($('#attention'), attention, allChecks.length ? 'Tidak ada kendala pada pemeriksaan yang dilaporkan.' : 'Belum ada pemeriksaan. Jalankan diagnosis jika tersedia.');
    renderDependencies(); renderActions();
  }
  function jobView(job, expanded) {
    const article = node('article', undefined, 'job');
    const header = node('div', undefined, 'job-header');
    const copy = node('div');
    const labels = { running: 'Berjalan', queued: 'Antre', pending: 'Menunggu', completed: 'Selesai', success: 'Selesai', succeeded: 'Selesai', failed: 'Gagal', error: 'Gagal', cancelled: 'Dibatalkan', interrupted: 'Terinterupsi — periksa hasil' };
    copy.append(node('strong', actionLabel(job.action)), node('p', `${date(job.startedAt)} · Exit code: ${text(job.exitCode, '—')}`));
    header.append(copy, node('span', labels[job.status] || text(job.status, 'Belum diketahui'), `pill${running(job) ? ' running' : job.exitCode !== null && job.exitCode !== undefined && job.exitCode !== 0 || ['failed', 'error'].includes(job.status) ? ' warning' : ''}`));
    const details = node('details');
    details.dataset.jobId = text(job.id, ''); details.open = expanded;
    details.append(node('summary', 'Lihat output'), node('pre', text(job.output, running(job) ? 'Menunggu output tugas…' : 'Tugas ini tidak menghasilkan output.')));
    article.append(header, details);
    if (job.persistenceWarning) article.append(node('p', job.persistenceWarning, 'notice error'));
    return article;
  }
  function renderJobs() {
    const history = $('#job-history');
    const openIds = new Set([...history.querySelectorAll('details[open]')].map((detail) => detail.dataset.jobId));
    history.replaceChildren();
    const sorted = [...jobs].sort((a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0));
    if (!sorted.length) history.append(node('p', 'Belum ada tugas. Jalankan salah satu aksi di Overview untuk melihat hasilnya di sini.', 'empty surface'));
    sorted.forEach((job) => history.append(jobView(job, openIds.has(text(job.id, '')) || running(job))));
    const latest = $('#latest-output'); latest.replaceChildren();
    if (sorted.length) latest.append(jobView(sorted[0], true));
    else latest.append(node('p', 'Belum ada output tugas.', 'empty surface'));
    updateActionButtons(); scheduleJobs();
  }
  function scheduleJobs() {
    clearTimeout(jobTimer);
    if (jobs.some(running)) jobTimer = setTimeout(loadJobs, 2000);
  }
  async function loadJobs() {
    if (jobsBusy) return;
    jobsBusy = true;
    try {
      const result = await request('/api/jobs');
      if (!Array.isArray(result)) throw new Error('Invalid jobs');
      jobs = result; renderJobs();
    } catch {
      announce('Pemantauan tugas terputus. Mencoba kembali untuk tugas aktif; gunakan Perbarui data untuk memuat ulang.', true);
      scheduleJobs();
    } finally { jobsBusy = false; }
  }
  async function loadStatus(manual = false) {
    if (statusBusy) return;
    statusBusy = true; $('#refresh').disabled = true; $('#refresh').textContent = 'Memuat…';
    try {
      const result = await request('/api/status');
      if (!result || typeof result.project !== 'object' || !result.project) throw new Error('Invalid status');
      snapshot = result;
      actions = list(result.actions).filter((action) => allowedActions.has(action.id));
      if (!jobsBusy) jobs = list(result.jobs);
      renderStatus(); renderJobs();
      announce(`Terhubung ke layanan lokal. Data diperbarui ${new Date().toLocaleTimeString('id-ID')}.`);
    } catch {
      announce(`Status tidak dapat dimuat. Pastikan layanan lokal di 127.0.0.1:4310 berjalan, lalu pilih Perbarui data.${snapshot ? ' Data terakhir tetap ditampilkan dan mungkin sudah berubah.' : ''}`, true);
      if (!snapshot) { renderDependencies(); renderActions(); renderJobs(); renderChecks($('#attention'), [], 'Status belum tersedia. Coba perbarui data.'); }
    } finally {
      statusBusy = false; $('#refresh').disabled = false; $('#refresh').textContent = 'Perbarui data';
      if (manual && jobs.some(running)) loadJobs();
    }
  }
  async function runAction(action) {
    if (submitting || jobs.some(running) || !allowedActions.has(action.id)) return;
    submitting = true; updateActionButtons();
    announce(`Menyiapkan ${text(action.label)}…`);
    let accepted = false;
    try {
      const session = await request('/api/session');
      if (!session || typeof session.token !== 'string' || !session.token) throw new Error('Invalid session');
      await request('/api/jobs', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dev-Token': session.token }, body: JSON.stringify({ action: action.id }) });
      accepted = true;
      announce(`${text(action.label)} diterima. Memuat hasil tugas…`);
      switchPanel('history'); await loadJobs();
    } catch {
      announce(accepted ? 'Tugas diterima, tetapi hasil belum dapat dimuat. Perbarui data sebelum menjalankan ulang.' : 'Permintaan tugas belum dapat dikonfirmasi. Perbarui Task history sebelum mencoba lagi agar tugas tidak terduplikasi.', true);
    } finally { submitting = false; updateActionButtons(); }
  }
  document.addEventListener('click', (event) => {
    const panelButton = event.target.closest('[data-panel]');
    if (panelButton) switchPanel(panelButton.dataset.panel);
    const actionButton = event.target.closest('[data-action]');
    if (!actionButton || actionButton.disabled) return;
    const action = actions.find((item) => item.id === actionButton.dataset.action);
    if (!action || submitting || jobs.some(running)) return;
    pendingAction = action;
    setText('#confirm-title', `Jalankan ${text(action.label)}?`);
    setText('#confirm-description', text(action.description, 'Pemeriksaan ini akan dijalankan pada proyek lokal.'));
    $('#confirm-dialog').showModal();
  });
  $('#confirm-dialog').addEventListener('close', () => {
    const action = pendingAction; pendingAction = null;
    if ($('#confirm-dialog').returnValue === 'run' && action) runAction(action);
    $('#confirm-dialog').returnValue = '';
  });
  $('.brand').addEventListener('click', (event) => { event.preventDefault(); switchPanel('overview'); });
  async function loadVersions() {
    const button = $('#refresh-versions');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Memeriksa…';
    setText('#version-comparison', 'Membaca default kode lokal dan header hosting…');
    try {
      const report = await request('/api/versions');
      const rows = $('#version-rows');
      rows.replaceChildren();
      const local = report.local;
      const hosting = report.hosting;
      const values = [
        ['Versi CELMS', local.version, hosting.version],
        ['Build', local.build, hosting.build],
        ['Tanggal rilis', local.releaseDate, hosting.releaseDate],
        ['Verifikasi runtime', local.verified ? 'Terverifikasi' : 'Belum terverifikasi', hosting.verified ? 'Dilaporkan hosting' : 'Belum tersedia'],
        ['Sumber', local.source, hosting.source],
        ['Koneksi HTTP', 'Pembacaan file kode', hosting.httpStatus ? `HTTP ${hosting.httpStatus}` : 'Tidak dapat diperiksa'],
      ];
      values.forEach(values => {
        const row = node('tr');
        values.forEach(value => row.append(node('td', text(value, 'Belum tersedia'))));
        rows.append(row);
      });
      setText('#version-comparison', report.comparison.detail);
      setText('#version-detail', `${hosting.url} · ${hosting.detail} · Diperiksa ${date(report.checkedAt)}. Cache pemeriksaan maksimal 60 detik.`);
    } catch {
      setText('#version-comparison', 'Pemeriksaan versi gagal. Pastikan Dev Center berjalan lalu pilih Periksa versi. Data lama, jika ada, belum diperbarui.');
    } finally {
      button.disabled = false;
      button.textContent = 'Periksa versi';
    }
  }
  async function loadRelease() {
    const button = $('#refresh-release');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Memeriksa…';
    setText('#release-state', 'Membaca manifest rilis, build lokal, dan header hosting…');
    try {
      const report = await request('/api/release-monitor');

      const refresh = report.refresh || {};
      const stamp = value => value ? new Date(value).toLocaleString('id-ID') : 'belum ada';
      const staleLabel = refresh.stale ? 'STALE' : (refresh.snapshotFetchedAt ? 'FRESH' : 'UNKNOWN');
      const freshness = $('#release-freshness');
      if (freshness) {
        freshness.textContent = `Snapshot live: ${stamp(refresh.snapshotFetchedAt)} · pemeriksaan terakhir: ${stamp(refresh.lastCheckAt)} · koneksi: ${String(refresh.connection || 'unknown').toUpperCase()} · ${staleLabel}${refresh.automatic === false ? ' · refresh live otomatis belum aktif (token cPanel belum tersedia)' : ''}${refresh.lastError ? ` · ${refresh.lastError}` : ''}`;
        freshness.dataset.state = refresh.stale ? 'stale' : (refresh.connection || 'unknown');
      }
      const rows = $('#release-rows');
      rows.replaceChildren();
      const approved = report.latestApproved || {};
      const local = report.local || {};
      const live = report.live || {};
      const comparison = report.comparison || {};
      const values = [
        ['Latest approved release', approved.status === 'present' ? `${approved.releaseId} · v${text(approved.version, '?')} build ${text(approved.build, '?')}` : 'UNKNOWN · tidak ada manifest approved'],
        ['Local deployed version', local.status === 'present' ? `v${text(local.version, '?')} build ${text(local.build, '?')} · ${text(local.git?.commit, 'commit tidak tersedia')}${local.git?.dirty ? ` · ${local.git.dirty} perubahan` : ''}` : 'UNKNOWN · penanda versi tidak terbaca'],
        ['Live deployed version', live.verified ? `v${text(live.version, '?')} build ${text(live.build, '?')}` : text(live.detail, 'header versi tidak tersedia'), badge(live.verified ? 'MATCH' : 'UNVERIFIED')],
        ['Update available', null, badge(comparison.updateAvailable)],
        ['Release mismatch', null, badge(comparison.mismatch)],
        ['Deployment drift', null, badge(comparison.drift)],
        ['Last successful check', `${date(report.checkedAt)} · kesegaran ${text(report.freshness, 'unknown')}`],
        ['Connection / error status', report.error ? `ERROR · ${report.error}` : `OK · live HTTP ${text(live.httpStatus, 'tidak diperiksa')} · cPanel ${text(report.cpanel?.status, 'blocked')}`],
      ];
      values.forEach(([label, value, badgeNode]) => {
        const row = node('tr');
        row.append(node('th', label), badgeNode ? cell(valueGroup(badgeNode, value)) : cell(text(value)));
        rows.append(row);
      });

      const dimensions = $('#release-dimensions');
      dimensions.replaceChildren();
      const list = Array.isArray(comparison.dimensions) ? comparison.dimensions : [];
      if (!list.length) {
        const cell = node('td', 'Tidak ada dimensi yang dapat dibandingkan tanpa manifest approved.', 'empty');
        cell.colSpan = 4;
        const row = node('tr'); row.append(cell); dimensions.append(row);
      } else {
        list.forEach(dimension => {
          const row = node('tr');
          row.append(cell(text(dimension.label)), hashCell(dimension.expected), hashCell(dimension.actual), cell(badge(dimension.verdict)));
          dimensions.append(row);
        });
      }

      setText('#release-state', text(comparison.detail, 'Status rilis tidak dapat dihitung.'));
      setText('#release-checked-at', report.cached ? `Cache · ${date(report.checkedAt)}` : `Diperiksa ${date(report.checkedAt)}`);
      const cpanel = report.cpanel || {};
      const evidence = cpanel.evidence;
      setText('#release-connection', `Konektor cPanel/MCP: ${text(cpanel.status, 'blocked')} · ${text(cpanel.detail, 'tanpa keterangan')}${evidence ? ` · docroot ${text(evidence.docroot, 'tidak dicatat')} · observasi ${text(evidence.observedAt, 'tidak ada')}` : ''}`);


      loadIdentity();      setText('#release-detail', `Rilis tersedia di disk: ${(approved.availableReleases || []).map(item => `${item.releaseId} (${item.manifest})`).join(', ') || 'tidak ada'}. Read-only: tidak ada deploy, tulis berkas live, migrasi, restart, atau perubahan sistem lisensi.`);
    } catch {
      setText('#release-state', 'Pemeriksaan rilis gagal. Pastikan Dev Center berjalan lalu pilih Periksa rilis.');
    } finally {
      button.disabled = false;
      button.textContent = 'Periksa rilis';
    }
  }
  $('#refresh-release').addEventListener('click', loadRelease);
  async function loadSync() {
    const button = $('#refresh-sync');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Memeriksa…';
    setText('#sync-state', 'Membaca observasi sinkronisasi terakhir…');
    try {
      const report = await request('/api/sync-observation');
      const rows = $('#sync-rows');
      rows.replaceChildren();
      const pairs = [
        ['Target', report.targetId],
        ['Status', report.state],
        ['Tingkat bukti', `${report.evidenceLevel} · bukan verifikasi runtime`],
        ['Sumber', report.source],
        ['Waktu observasi', date(report.observedAt)],
        ['Snapshot kode', report.codeSnapshot
          ? text(report.codeSnapshot.name) + ' · ' + (report.codeSnapshot.present
            ? 'ada di disk · ' + text(report.codeSnapshot.bytes, '?') + ' byte · diubah ' + date(report.codeSnapshot.modifiedAt)
            : text(report.codeSnapshot.download, 'tidak tersedia di disk'))
          : 'Belum ada'],
        ['Checksum snapshot', report.codeSnapshot?.sha256 ? report.codeSnapshot.sha256 : 'Belum tersedia'],
        ['Export database', report.databaseExport ? text(report.databaseExport.status, 'Belum ada') : 'Belum ada'],
        ['Salinan lokal', report.localClone ? `${text(report.localClone.workspace)} · DB ${text(report.localClone.database)} · ${text(report.localClone.note, '')}` : 'Belum ada'],
        ['Catatan', report.notes],
      ];
      pairs.forEach(([label, value]) => {
        const row = node('tr');
        row.append(node('td', label), node('td', text(value, 'Belum tersedia')));
        rows.append(row);
      });
      setText('#sync-state', `Observasi ${report.state} · ${report.ageHours} jam lalu. Dashboard tidak mengunduh atau menyentuh database production.`);
      setText('#sync-detail', `${report.source} · ${date(report.observedAt)}. Unduhan dan salinan database hanya lewat Hermes atas permintaan eksplisit.`);
    } catch {
      setText('#sync-state', 'Status sinkronisasi gagal dimuat. Pastikan Dev Center berjalan lalu pilih Periksa status.');
    } finally {
      button.disabled = false;
      button.textContent = 'Periksa status';
    }
  }
  function renderObservation(observation) {
    const target = $('#instance-detail');
    target.replaceChildren();
    if (!observation) return;
    const surface = node('div', undefined, 'surface');
    surface.append(node('h2', 'Bukti observasi'));
    const summary = node('dl', undefined, 'details');
    const add = (label, value) => { summary.append(node('dt', label), node('dd', text(value, 'Belum tersedia'))); };
    add('Waktu observasi', date(observation.observedAt));
    add('Status keseluruhan', observation.status);
    add('Aplikasi', observation.app ? `${text(observation.app.framework, 'framework tidak dikenal')} ${text(observation.app.frameworkVersion, '')}` : 'Tidak terbaca');
    add('Versi penanda', observation.app?.version ? `${observation.app.version} · build ${text(observation.app.build, '—')}` : 'Tidak tersedia');
    add('Git', observation.git?.detail);
    add('Log', observation.logs?.detail);
    add('Database', observation.database?.detail);
    surface.append(summary);

    const table = node('div', undefined, 'table-wrap');
    const inner = node('table');
    const caption = node('caption', 'Setiap pemeriksaan membawa status dan bukti.');
    const thead = node('thead');
    const headRow = node('tr');
    ['Pemeriksaan', 'Status', 'Detail'].forEach(label => headRow.append(node('th', label)));
    thead.append(headRow);
    const tbody = node('tbody');
    list(observation.checks).forEach(item => {
      const row = node('tr');
      row.append(node('td', item.label), node('td', item.status), node('td', item.detail));
      tbody.append(row);
    });
    inner.append(caption, thead, tbody);
    table.append(inner);
    surface.append(table);
    target.append(surface);
  }

  function renderInstances(payload) {
    const body = $('#instance-rows');
    body.replaceChildren();
    const items = list(payload.instances);
    const baseline = $('#drift-baseline');
    const previous = baseline.value;
    baseline.replaceChildren();
    items.filter(item => item.access_method === 'filesystem').forEach(item => {
      const option = node('option', `${text(item.instance_name)} · ${item.instance_id}`);
      option.value = item.instance_id;
      baseline.append(option);
    });
    if (previous) baseline.value = previous;
    if (!baseline.value && baseline.options.length) baseline.value = baseline.options[0].value;
    if (!items.length) {
      const cell = node('td', 'Belum ada instance terdaftar.', 'empty');
      cell.colSpan = 8;
      const row = node('tr');
      row.append(cell);
      body.append(row);
      return;
    }

    items.forEach(item => {
      const row = node('tr');
      row.append(
        node('td', `${text(item.instance_name)} · ${text(item.instance_id)}`),
        node('td', text(item.environment)),
        node('td', text(item.access_method)),
        node('td', `${text(item.observation_status)}${item.observation_freshness ? ` · ${item.observation_freshness}` : ''}`),
        node('td', text(item.connection_status)),
        node('td', text(item.application_version, 'belum terbaca')),
        node('td', item.last_observed_at ? date(item.last_observed_at) : 'belum pernah'),
      );
      const actions = node('td');
      const observe = node('button', 'Observasi', 'text-button');
      observe.type = 'button';
      observe.dataset.observeInstance = item.instance_id;
      observe.disabled = item.access_method !== 'filesystem' || !item.enabled;
      if (observe.disabled) observe.title = item.access_method !== 'filesystem' ? 'Konektor belum diimplementasikan.' : 'Instance dinonaktifkan.';
      const check = node('button', 'Cek koneksi', 'text-button');
      check.type = 'button';
      check.dataset.checkInstance = item.instance_id;
      const drift = node('button', 'Drift', 'text-button');
      drift.type = 'button';
      drift.dataset.driftInstance = item.instance_id;
      drift.disabled = item.access_method !== 'filesystem';
      if (drift.disabled) drift.title = 'Drift hanya untuk instance filesystem.';
      actions.append(observe, check, drift);
      row.append(actions);
      body.append(row);
    });
  }

  function renderDrift(report) {
    const body = $('#drift-rows');
    body.replaceChildren();
    const short = value => value ? String(value).slice(0, 12) : '—';

    list(report.dimensions).forEach(item => {
      const row = node('tr');
      row.append(node('td', item.label), node('td', text(item.baseline, '—')), node('td', text(item.target, '—')), node('td', `${item.verdict}${item.advisory ? ' · advisory' : ''}`));
      body.append(row);
    });
    list(report.files).forEach(item => {
      const row = node('tr');
      row.append(node('td', item.path), node('td', short(item.baselineSha256)), node('td', short(item.targetSha256)), node('td', item.verdict));
      body.append(row);
    });

    if (!report.dimensions.length && !report.files.length) {
      const cell = node('td', report.detail || 'Tidak ada data perbandingan.', 'empty');
      cell.colSpan = 4;
      const row = node('tr');
      row.append(cell);
      body.append(row);
    }

    setText('#drift-state', `${report.verdict} · ${report.baselineId} → ${report.targetId}. ${report.detail}`);
  }

  async function driftInstance(instanceId) {
    const baselineId = $('#drift-baseline').value;
    if (!baselineId) { announce('Pilih baseline terlebih dahulu.', true); return; }
    announce(`Membandingkan ${instanceId} terhadap ${baselineId}…`);
    try {
      const report = await authedRequest(`/api/instances/${encodeURIComponent(instanceId)}/drift`, { baseline_id: baselineId });
      renderDrift(report);
      announce(`Drift ${report.verdict}: ${instanceId} vs ${baselineId}.`);
    } catch (error) {
      announce(`Perbandingan drift gagal: ${error.message}`, true);
    }
  }

  async function loadInstances() {
    const button = $('#refresh-instances');
    if (button.disabled) return;
    button.disabled = true;
    try {
      const payload = await request('/api/instances');
      renderInstances(payload);
      const counts = payload.counts ?? {};
      setText('#instances-state', `${counts.total ?? list(payload.instances).length} instance · ${counts.ok ?? 0} ok · ${counts.attention ?? 0} perlu perhatian · ${counts.unknown ?? 0} unknown. Konektor aktif: filesystem.`);
    } catch (error) {
      setText('#instances-state', `Registry gagal dimuat: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  }

  async function observeInstance(instanceId) {
    announce(`Menjalankan observasi read-only untuk ${instanceId}…`);
    try {
      const result = await authedRequest(`/api/instances/${encodeURIComponent(instanceId)}/observe`, {});
      renderObservation(result.observation);
      announce(`Observasi ${instanceId} selesai: ${result.observation.status}.`);
      await loadInstances();
    } catch (error) {
      announce(`Observasi gagal: ${error.message}`, true);
    }
  }

  async function checkInstance(instanceId) {
    try {
      const result = await authedRequest(`/api/instances/${encodeURIComponent(instanceId)}/check`, {});
      announce(`Koneksi ${instanceId}: ${result.connection.status} · ${text(result.connection.detail, '')}`);
      await loadInstances();
    } catch (error) {
      announce(`Pemeriksaan koneksi gagal: ${error.message}`, true);
    }
  }

  async function addInstance() {
    const payload = {
      instance_id: $('#instance-id').value.trim(),
      instance_name: $('#instance-name').value.trim(),
      environment: $('#instance-environment').value,
      access_method: $('#instance-access').value,
      root_path: $('#instance-root').value.trim() || null,
      base_url: $('#instance-url').value.trim() || null,
    };
    try {
      await authedRequest('/api/instances', payload);
      announce(`Instance ${payload.instance_id} terdaftar.`);
      ['#instance-id', '#instance-name', '#instance-root', '#instance-url'].forEach(selector => { $(selector).value = ''; });
      await loadInstances();
    } catch (error) {
      announce(`Gagal mendaftarkan instance: ${error.message}`, true);
    }
  }

  document.addEventListener('click', (event) => {
    const observe = event.target.closest('[data-observe-instance]');
    if (observe) { observeInstance(observe.dataset.observeInstance); return; }
    const check = event.target.closest('[data-check-instance]');
    if (check) { checkInstance(check.dataset.checkInstance); return; }
    const drift = event.target.closest('[data-drift-instance]');
    if (drift) driftInstance(drift.dataset.driftInstance);
  });
  $('#refresh-instances').addEventListener('click', loadInstances);
  $('#instance-add').addEventListener('click', addInstance);

  async function loadAudit() {
    const button = $('#refresh-audit');
    if (button.disabled) return;
    button.disabled = true;
    try {
      const events = await request('/api/audit');
      const rows = $('#audit-rows');
      rows.replaceChildren();
      const labels = { started: 'Mulai', finished: 'Selesai', recovered_after_restart: 'Dipulihkan setelah restart' };
      events.slice(-100).reverse().forEach(event => {
        const row = node('tr');
        [date(event.at), actionLabel(event.action), labels[event.event] || event.event, event.status].forEach(value => row.append(node('td', value)));
        rows.append(row);
      });
      setText('#audit-state', events.length ? `${Math.min(events.length, 100)} aktivitas terbaru dari ${events.length} catatan. Bukan audit tahan manipulasi.` : 'Belum ada aktivitas tersimpan. Jalankan diagnosis untuk memulai.');
    } catch {
      setText('#audit-state', 'Catatan aktivitas gagal dimuat. Pilih Muat aktivitas untuk mencoba lagi.');
    } finally { button.disabled = false; }
  }
  $('#refresh-audit').addEventListener('click', loadAudit);
  $('#refresh-versions').addEventListener('click', loadVersions);
  $('#refresh-sync').addEventListener('click', loadSync);
  $('#dependency-search').addEventListener('input', renderDependencies);
  $('#refresh').addEventListener('click', () => loadStatus(true));
  switchPanel(activePanel, false);
  loadStatus(); refreshServers();
  setInterval(() => { loadStatus(); refreshServers(); }, 30000);
})();

async function loadIdentity() {
  const rows = document.getElementById('identity-rows');
  if (!rows) return;
  const fmt = (value, fallback = '—') => (value === null || value === undefined || value === '' ? fallback : String(value));
  const when = (value) => {
    if (!value) return 'belum ada';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString('id-ID');
  };
  const badge = (value) => `<span class="badge">${fmt(value, 'UNKNOWN')}</span>`;
  try {
    const session = await fetch('/api/session').then((response) => response.json());
    const loaded = await fetch('/api/release-identity', { headers: { 'X-Dev-Token': session.token } });
    if (!loaded.ok) throw new Error(`HTTP ${loaded.status}`);
    const identity = await loaded.json();
    const c = identity.comparison || {};
    const available = identity.registry?.latestApproved;
    const candidate = c.live?.candidate;
    const historical = (identity.registry?.releases || [])[0] ?? null;
    const table = [
      ['Rilis historis (kandidat)', historical ? `${historical.releaseId} · v${fmt(historical.semver)} build ${fmt(historical.build)}` : 'tidak ada', historical?.classification === 'HISTORICAL_RELEASE_CANDIDATE' ? 'DEFERRED' : fmt(historical?.classification, 'UNKNOWN'), historical?.deferral ? `${historical.deferral.decision} ${when(historical.deferral.decided_at)} · ${fmt(historical.deferral.reason)}` : 'tanpa penundaan tercatat'],
      ['Commit origin rilis', fmt(historical?.commit), historical?.commitOrigin === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED', historical?.commitOrigin === 'VERIFIED' ? 'commit tercatat dan terverifikasi' : 'commit tidak dapat dibuktikan dari riwayat repo'],
      ['Versi tersedia (approved)', available?.version ? `v${available.version} · ${available.releaseId}` : 'tidak ada rilis approved', available?.version ? 'VERIFIED' : 'UNKNOWN', available?.version ? `disetujui ${when(available.approvedAt)}` : 'tidak ada bukti approval di registry'],
      ['Terpasang di produksi lokal', c.local?.version ? `v${c.local.version} build ${fmt(c.local.build)}` : 'tidak terbaca', c.local?.identity, `commit ${fmt(c.local?.commit)} · ${fmt(c.local?.confidence)} · ${fmt(c.local?.reason)}`],
      ['Berjalan di hosting live', `snapshot ${when(c.live?.observedAt)}`, c.live?.identity, fmt(c.live?.reason, 'tanpa keterangan')],
      ['Update untuk lokal', fmt(c.updateAvailable?.local, 'UNKNOWN'), fmt(c.updateAvailable?.local, 'UNKNOWN'), 'butuh identitas lokal VERIFIED dan rilis approved'],
      ['Update untuk live', fmt(c.updateAvailable?.live, 'UNKNOWN'), fmt(c.updateAvailable?.live, 'UNKNOWN'), 'butuh identitas live VERIFIED'],
      ['File drift live', fmt(c.fileDrift, 'UNKNOWN'), fmt(c.fileDrift, 'UNKNOWN'), candidate ? `kandidat ${candidate.releaseId} · ${candidate.matched}/${candidate.compared} berkas (sampled)` : 'tidak ada kandidat'],
      ['Release mismatch', fmt(c.mismatch, 'UNKNOWN'), fmt(c.mismatch, 'UNKNOWN'), fmt(c.mismatchReason, 'butuh dua identitas VERIFIED')],
      ['Provenance artefak', fmt(identity.provenance?.verdict, 'BELUM DIAUDIT'), fmt(identity.provenance?.verdict, 'UNKNOWN'), fmt(identity.provenance?.artifact ? `ZIP ${identity.provenance.artifact.checksum} · ${identity.provenance.artifact.bytes} byte · sha ${String(identity.provenance.artifact.sha256).slice(0,12)}` : 'tanpa artefak')],
      ['Commit sumber build', (identity.provenance?.commitCandidates || []).join(', ') || 'tidak terbukti', (identity.provenance?.provenCommit ? 'VERIFIED' : 'UNVERIFIED'), fmt((identity.provenance?.reasons || []).join(' · '), 'tidak ada catatan')],
      ['Cakupan bukti', fmt(identity.provenance?.sampling?.files, '0') + ' berkas dari ' + fmt(identity.provenance?.sampling?.zipEntries, '?') + ' entri', 'SAMPLED', 'kecocokan sampel bukan bukti seluruh deployment identik'],
    ];
    rows.innerHTML = table.map(([question, answer, status, evidence]) => `<tr><td>${question}</td><td>${answer}</td><td>${badge(status)}</td><td>${evidence}</td></tr>`).join('');
    document.getElementById('identity-checked-at').textContent = `Diperiksa ${when(identity.checkedAt)}`;
    document.getElementById('identity-detail').textContent = `Registry: ${identity.registry?.counts?.total ?? 0} rilis · ${identity.registry?.counts?.approved ?? 0} approved · ${identity.registry?.counts?.unverified ?? 0} unverified · ${historical?.classification === 'HISTORICAL_RELEASE_CANDIDATE' ? 'release historis = kandidat, bukan approved' : 'tanpa kandidat historis'}. Snapshot invalid: ${identity.invalidations}. Read-only, tanpa upload manifest.`;
  } catch (error) {
    rows.innerHTML = `<tr><td colspan="4">Gagal membaca identitas rilis: ${fmt(error.message, 'kesalahan tidak diketahui')}</td></tr>`;
  }
}
