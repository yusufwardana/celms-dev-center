'use strict';
(() => {
  const $ = id => document.getElementById(id);
  let timer = null, pending = false;
  const node = (tag, text) => { const element = document.createElement(tag); element.textContent = text; return element; };
  async function load() {
    if (pending || $('panel-patch').hidden || document.hidden) return;
    pending = true;
    try {
      const response = await fetch('/api/landing-package', { cache: 'no-store' });
      const state = await response.json();
      if (!response.ok) throw new Error(state.error);
      $('landing-build').disabled = state.job.running || !state.keyConfigured;
      $('landing-job').textContent = state.job.running ? 'Membuat dan menandatangani paket konten…' : state.job.error ? 'Gagal membuat paket: ' + state.job.error : state.job.result ? 'Paket konten siap diunduh. Unggah melalui Pembaruan konten beranda di CELMS.' : state.keyConfigured ? 'Penandatangan tersedia. Paket hanya berisi konten beranda.' : 'Private key penandatangan belum dikonfigurasi.';
      $('landing-packages').replaceChildren();
      for (const item of state.packages) {
        const row = node('li', '');
        row.append(node('strong', new Date(item.createdAt).toLocaleString('id-ID')), node('p', `${item.contents} konten · ${item.menus} menu · ${item.settings} informasi publik · ${item.media} media`));
        if (item.description) row.append(node('p', item.description));
        const link = node('a', 'Unduh ZIP konten'); link.href = '/api/landing-package/download/' + encodeURIComponent(item.id); link.className = 'button secondary';
        row.append(link, node('p', 'Status: dibuat di lokal; pemasangan di hosting belum diperiksa.'));
        $('landing-packages').append(row);
      }
      if (!state.packages.length) $('landing-packages').append(node('li', 'Belum ada paket konten beranda.'));
      clearTimeout(timer); timer = setTimeout(load, state.job.running ? 2000 : 30000);
    } catch (error) { $('landing-job').textContent = 'Tidak dapat membaca status: ' + error.message; }
    finally { pending = false; }
  }
  $('landing-build').addEventListener('click', async () => {
    $('landing-build').disabled = true;
    try {
      const session = await (await fetch('/api/session')).json();
      const response = await fetch('/api/landing-package/build', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Dev-Token': session.token }, body: JSON.stringify({ description: $('landing-description').value }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      await load();
    } catch (error) { $('landing-job').textContent = 'Gagal: ' + error.message; $('landing-build').disabled = false; }
  });
  $('landing-refresh').addEventListener('click', load);
  $('landing-jump').addEventListener('click', () => { $('landing-package-card').scrollIntoView({ block: 'start' }); $('landing-description').focus({ preventScroll: true }); });
  new MutationObserver(load).observe($('panel-patch'), { attributes: true, attributeFilter: ['hidden'] });
  document.addEventListener('visibilitychange', load); load();
})();
