'use strict';
(() => {
  const banner = document.createElement('div');
  banner.className = 'notice'; banner.setAttribute('role', 'status'); banner.hidden = true;
  document.getElementById('main').prepend(banner);
  let pending = false, dismissed = null;
  async function check() {
    if (pending || document.hidden) return;
    pending = true;
    try {
      const response = await fetch('/api/patch', { cache: 'no-store' });
      if (!response.ok) throw new Error('Status paket tidak tersedia');
      const { updates } = await response.json();
      const key = updates?.packages?.map(p => p.id).join(',');
      banner.replaceChildren(); banner.hidden = updates?.state !== 'available' || key === dismissed;
      if (banner.hidden) return;
      const text = document.createElement('p');
      text.textContent = `Update tersedia: ${updates.packages.map(p => p.version).join(', ')}. Paket siap dipasang berdasarkan snapshot hosting versi ${updates.hostingVersion} (${new Date(updates.snapshotAt).toLocaleString('id-ID')}).`;
      const link = document.createElement('button'); link.type = 'button'; link.textContent = 'Buka Patch Update'; link.className = 'button secondary';
      link.addEventListener('click', () => document.querySelector('nav [data-panel="patch"]').click());
      const close = document.createElement('button'); close.type = 'button'; close.className = 'button secondary'; close.textContent = 'Tutup';
      close.addEventListener('click', () => { dismissed = key; banner.hidden = true; });
      banner.append(text, link, close);
    } catch { banner.hidden = true; }
    finally { pending = false; }
  }
  setInterval(check, 60000); document.addEventListener('visibilitychange', check); check();
})();
