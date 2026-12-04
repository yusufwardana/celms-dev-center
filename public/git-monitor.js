'use strict';
(() => {
  const byId = id => document.getElementById(id);
  let pending = false, selected = null, repository = 'celms';
  const element = (tag, text, className) => {
    const node = document.createElement(tag);
    if (text !== undefined) node.textContent = text;
    if (className) node.className = className;
    return node;
  };
  function renderFiles(target, files) {
    target.replaceChildren();
    if (!files.length) { target.append(element('p', 'Tidak ada perubahan berkas.', 'empty')); return; }
    for (const file of files) {
      const row = element('div', undefined, 'git-file');
      row.append(element('strong', file.path), element('span', file.status === '??' ? 'Baru · belum terlacak' : file.status, 'pill'));
      row.append(element('p', file.explanation));
      if (Number.isFinite(file.added)) row.append(element('small', `${file.added} baris ditambahkan · ${file.removed} baris dihapus`));
      if (file.original) row.append(element('small', `Sebelumnya: ${file.original}`));
      if (file.staged) row.append(element('small', 'Masuk staging · siap dimasukkan ke commit'));
      if (file.unstaged) row.append(element('small', 'Ada perubahan di luar staging'));
      target.append(row);
    }
  }
  async function load() {
    if (pending || byId('panel-commits').hidden || document.hidden) return;
    pending = true;
    const requestedRepository = repository, requestedCommit = selected;
    try {
      const query = new URLSearchParams({ repository: requestedRepository });
      if (requestedCommit) query.set('commit', requestedCommit);
      const response = await fetch('/api/git-monitor?' + query, { cache: 'no-store' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Status Git tidak tersedia.');
      if (repository !== requestedRepository || selected !== requestedCommit) return;
      byId('git-state').textContent = data.summary + (data.conflicts ? ` ${data.conflicts} konflik perlu diselesaikan.` : '');
      const remote = data.upstream ? `${data.upstream.ahead} commit belum dikirim · ${data.upstream.behind} commit tertinggal` : 'Upstream belum dikonfigurasi';
      byId('git-location').textContent = `${data.root} · branch ${data.branch} · ${remote} · diperiksa ${new Date(data.checkedAt).toLocaleTimeString('id-ID')}`;
      renderFiles(byId('git-changes'), data.files);
      if (document.activeElement !== byId('git-message') && byId('git-message').dataset.generated !== data.suggestedMessage) {
        byId('git-message').value = data.suggestedMessage;
        byId('git-message').dataset.generated = data.suggestedMessage;
      }
      byId('git-history').replaceChildren();
      for (const commit of data.commits) {
        const button = element('button', undefined, 'git-commit');
        button.type = 'button';
        button.setAttribute('aria-pressed', String(commit.id === selected));
        button.append(element('strong', commit.subject), element('small', `${commit.shortId} · ${new Date(commit.date).toLocaleString('id-ID')}`));
        button.addEventListener('click', () => { selected = commit.id; load(); });
        byId('git-history').append(button);
      }
      if (!data.commits.length) byId('git-history').append(element('p', 'Belum ada commit.', 'empty'));
      if (data.detail) {
        byId('git-detail').replaceChildren(element('h3', 'Isi commit ' + data.detail.id.slice(0, 7)), element('p', data.detail.stats || 'Commit tanpa perubahan berkas.'));
        const files = element('div'); renderFiles(files, data.detail.files); byId('git-detail').append(files);
      }
    } catch (error) { byId('git-state').textContent = `Pemeriksaan gagal: ${error.message}. Data yang masih terlihat adalah hasil pemeriksaan sebelumnya.`; }
    finally {
      pending = false;
      if (repository !== requestedRepository || selected !== requestedCommit) load();
    }
  }
  byId('git-refresh').addEventListener('click', load);
  byId('git-repository').addEventListener('change', () => {
    repository = byId('git-repository').value; selected = null;
    byId('git-state').textContent = 'Memuat repositori yang dipilih…';
    byId('git-history').replaceChildren(); byId('git-changes').replaceChildren();
    byId('git-detail').textContent = 'Pilih commit untuk melihat berkas yang berubah.';
    byId('git-message').dataset.generated = ''; byId('git-message').value = '';
    load();
  });
  byId('git-copy').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText(byId('git-message').value); byId('git-state').textContent = 'Pesan commit disalin.'; }
    catch { byId('git-message').focus(); byId('git-message').select(); byId('git-state').textContent = 'Gunakan Ctrl+C untuk menyalin pesan yang dipilih.'; }
  });
  new MutationObserver(load).observe(byId('panel-commits'), { attributes: true, attributeFilter: ['hidden'] });
  setInterval(load, 15000);
  document.addEventListener('visibilitychange', load);
  load();
})();
