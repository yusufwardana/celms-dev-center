'use strict';
(() => {
  const $ = (selector) => document.querySelector(selector);
  const allowedActions = new Set(['diagnose', 'routes', 'schedule', 'outdated', 'audit', 'tests']);
  const panels = {
    commits: ['Monitor commit', 'Pantau perubahan kode dan pahami isi commit sebelum menyiapkan rilis.'],
    overview: [
      'Ringkasan workspace',
      'Satu tempat untuk memeriksa kode, hosting, dan pembaruan CELMS.',
    ],
    versions: [
      'Lokal & hosting',
      'Bandingkan penanda rilis CELMS tanpa mengubah kedua lingkungan.',
    ],
    release: [
      'Monitor rilis',
      'Manifest approved, build lokal, dan penanda live. Read-only, tanpa deploy.',
    ],
    patch: ['Patch Update', 'Buat ZIP perubahan kode untuk diunggah melalui System Update CELMS.'],
    sync: ['Sinkronisasi kode', 'Status unduhan dan salinan lokal. Read-only, tanpa kredensial.'],
    instances: [
      'Instalasi CELMS',
      'Registry instalasi CELMS dengan status observasi berbasis bukti.',
    ],
    project: ['Project & Git', 'Identitas repositori dan perubahan lokal, tanpa mengubah berkas.'],
    dependencies: ['Dependensi', 'Telusuri paket yang terdeteksi pada proyek.'],
    diagnostics: ['Diagnostik', 'Hasil pemeriksaan, ketersediaan alat, dan output tugas.'],
    history: ['Riwayat tugas', 'Pantau proses lokal dan tinjau hasil pemeriksaan sebelumnya.'],
    help: [
      'Bantuan',
      'Panduan awam: arti tiap menu, arti istilah, arti warna badge, dan langkah saat ada yang merah.',
    ],
  };
  const TOOLTIPS = {
    '[data-panel="overview"]':
      'Overview — ringkasan kesiapan proyek, aksi cepat yang diizinkan server, dan hal yang perlu ditinjau.',
    '[data-panel="versions"]':
      'Versi Lokal & Hosting — bandingkan penanda rilis lokal dengan hosting lewat header HTTP. Read-only, tanpa login.',
    '[data-panel="release"]':
      'Release Monitor — manifest approved, build lokal, identitas live, dan tiap dimensi perbandingan. Read-only, tanpa deploy.',
    '[data-panel="patch"]':
      'Patch Update — bandingkan baseline, validasi kandidat, lalu buat ZIP untuk diunggah manual ke hosting.',
    '[data-panel="sync"]':
      'Sinkronisasi — status snapshot production, salinan lokal, dan provenance observasi. Tidak menyimpan kredensial.',
    '[data-panel="instances"]':
      'Instances — registry instalasi CELMS dengan status observasi berbasis bukti nyata, plus perbandingan drift.',
    '[data-panel="project"]':
      'Project & Git — identitas repositori, branch aktif, dan daftar perubahan working tree.',
    '[data-panel="dependencies"]':
      'Dependencies — daftar paket yang terdeteksi di proyek, bisa dicari per nama, versi, atau scope.',
    '[data-panel="diagnostics"]':
      'Diagnostics — hasil pemeriksaan proyek, ketersediaan runtime dan alat, serta output tugas terbaru.',
    '[data-panel="history"]':
      'Task history — riwayat tugas tersimpan dan catatan aktivitas mulai/selesai/pemulihan.',
    '[data-panel="help"]':
      'Bantuan — panduan bahasa awam: cara pakai, arti tiap menu, kamus istilah, arti warna badge, dan langkah saat ada status merah.',
    '#refresh':
      'Perbarui data — baca ulang kondisi proyek dari disk. Tidak mengubah berkas apa pun.',
    '#refresh-versions':
      'Periksa versi — baca penanda versi lokal dan header rilis hosting. Read-only.',
    '#refresh-release':
      'Periksa rilis — muat manifest approved dan bandingkan dengan build lokal serta penanda live.',
    '#refresh-sync':
      'Periksa status — muat observasi sinkronisasi terakhir. Tidak mengunduh dan tidak menyentuh database production.',
    '#refresh-instances':
      'Muat instances — baca ulang registry instance lokal beserta status observasinya.',
    '#refresh-audit':
      'Muat aktivitas — baca catatan mulai, selesai, dan pemulihan tugas. Bukan audit tahan manipulasi.',
    '#server-port':
      'Port server lokal yang dipakai preset artisan serve. Rentang 1–65535. Port yang sudah dipakai tidak diambil alih.',
    '#server-start':
      'Mulai server — jalankan artisan serve loopback pada port yang diisi. Hanya untuk penggunaan lokal.',
    '#server-stop':
      'Hentikan server — hentikan proses server lokal yang dikelola dashboard ini saja.',
    '#dependency-search':
      'Cari dependensi — saring tabel berdasarkan nama paket, versi, atau scope secara langsung.',
    '#instance-id':
      'Instance ID — pengenal unik, huruf kecil dan tanda hubung, dipakai di URL API.',
    '#instance-name': 'Nama instance — label tampilan bebas untuk membedakan tiap instalasi CELMS.',
    '#instance-environment':
      'Environment — tandai apakah instance ini local, staging, atau production.',
    '#instance-access':
      'Metode akses — filesystem membaca berkas lokal; https-health hanya cek kesehatan HTTP; ssh-readonly dan agent belum diimplementasikan.',
    '#instance-root':
      'Root path — folder proyek CELMS di disk lokal, wajib untuk metode filesystem.',
    '#instance-url':
      'Base URL — alamat HTTPS instance untuk pemeriksaan kesehatan, tanpa kredensial.',
    '#instance-add':
      'Daftarkan instance — simpan entri registry. Tidak menyimpan kredensial dan tidak menyentuh instance tujuan.',
    '#instance-environment':
      'Environment — tandai apakah instance ini local, staging, atau production. Menentukan cara perlakuan saat membandingkan.',
    '#drift-baseline': 'Baseline — instance pembanding acuan saat menekan Drift pada baris lain.',
  };
  const BADGE_HINTS = {
    MATCH: 'Dua sisi punya bukti dan nilainya sama.',
    OK: 'Pemeriksaan lulus pada bukti yang tersedia.',
    PRESENT: 'Nilai ditemukan pada sumber yang diperiksa.',
    DRIFT: 'Dua sisi berbeda, atau salah satu sisi berubah sejak observasi terakhir.',
    ERROR: 'Pemeriksaan gagal dijalankan. Status ini bukan hasil penilaian.',
    UNREACHABLE: 'Target tidak dapat dihubungi saat pemeriksaan.',
    MISMATCH: 'Nilai tidak cocok antara dua sisi.',
    UNVERIFIED: 'Belum ada bukti yang cukup untuk menyatakan cocok atau tidak.',
    STALE: 'Observasi ada tetapi sudah lewat masa berlakunya.',
    WARN: 'Perlu ditinjau, bukan kegagalan.',
    UNKNOWN: 'Belum ada observasi. Jangan dibaca sebagai sehat.',
    VERIFIED: 'Didukung bukti independen yang mencukupi.',
    SAMPLED: 'Kecocokan berasal dari sampel berkas, bukan seluruh deployment.',
    DEFERRED: 'Sengaja ditunda; bukan penolakan.',
  };
  function applyTooltips(root = document) {
    Object.entries(TOOLTIPS).forEach(([selector, hint]) => {
      root.querySelectorAll(selector).forEach((element) => {
        if (!element.title) element.title = hint;
      });
    });
  }
  const HELP_MENUS = [
    [
      'Patch Update',
      'Ambil snapshot hosting, periksa perubahan kode, validasi kandidat, lalu unduh ZIP untuk dipasang lewat System Update.',
    ],
    [
      'Overview',
      'Halaman pertama. Menampilkan ringkasan kondisi proyek dan daftar hal yang perlu ditinjau. Mulai dari sini setiap kali membuka dashboard.',
    ],
    [
      'Versi Lokal &amp; Hosting',
      'Membandingkan nomor versi CELMS di komputer Anda dengan nomor versi yang dilaporkan website hosting. Berguna untuk tahu apakah keduanya sejalan.',
    ],
    [
      'Monitor rilis',
      'Menampilkan rilis mana yang sudah disetujui, versi apa yang terpasang di lokal, dan versi apa yang berjalan di hosting.',
    ],
    [
      'Sinkronisasi',
      'Menampilkan catatan terakhir soal salinan kode dari production ke komputer lokal: kapan diambil, ukurannya, dan apakah salinannya ada.',
    ],
    [
      'Instances',
      'Daftar instalasi CELMS yang terdaftar (misalnya lokal dan staging). Anda bisa memeriksa kondisi tiap instalasi tanpa mengubahnya.',
    ],
    [
      'Project &amp; Git',
      'Menampilkan lokasi folder proyek, nama branch aktif, dan daftar berkas yang berubah di komputer Anda.',
    ],
    [
      'Dependensi',
      'Daftar paket pihak ketiga yang dipakai proyek beserta versinya. Ada kotak pencarian untuk menyaring.',
    ],
    [
      'Diagnostik',
      'Tempat melihat hasil pemeriksaan menyeluruh: apa yang lulus, apa yang perlu perhatian, dan alat apa yang belum terpasang.',
    ],
    [
      'Riwayat tugas',
      'Riwayat pemeriksaan yang pernah dijalankan, lengkap dengan keluaran teksnya dan catatan aktivitas.',
    ],
    [
      'Bantuan',
      'Halaman yang sedang Anda baca. Berisi penjelasan bahasa sehari-hari untuk semua istilah di dashboard ini.',
    ],
  ];
  const HELP_TERMS = [
    [
      'snapshot',
      'Rekaman kondisi pada satu waktu tertentu. Seperti foto: isinya tidak berubah walau keadaan aslinya sudah berubah.',
    ],
    [
      'provenance',
      'Asal-usul sebuah berkas atau data: dari mana datangnya, kapan dibuat, dan siapa yang membuat.',
    ],
    [
      'drift',
      'Selisih antara dua kondisi yang seharusnya sama. Misalnya kode di lokal sudah berubah, sedangkan di hosting belum.',
    ],
    [
      'baseline',
      'Acuan pembanding. Saat membandingkan dua instalasi, baseline adalah yang dianggap "seharusnya begini".',
    ],
    [
      'manifest approved',
      'Daftar resmi isi sebuah rilis yang sudah disetujui. Kalau tidak ada di daftar ini, rilis dianggap belum disetujui.',
    ],
    [
      'evidence level',
      'Tingkat kekuatan bukti di balik sebuah status. "snapshot" berarti buktinya hanya rekaman, bukan pemeriksaan langsung.',
    ],
    [
      'VERIFIED',
      'Sudah diperiksa dan didukung bukti yang cukup. Baru boleh dianggap benar setelah status ini muncul.',
    ],
    [
      'UNVERIFIED',
      'Ada datanya, tetapi belum ada bukti yang cukup untuk menyebutnya benar. Jangan dianggap salah, juga jangan dianggap benar.',
    ],
    ['UNKNOWN', 'Belum ada data sama sekali. Ini bukan berarti aman, hanya belum diketahui.'],
    [
      'STALE',
      'Datanya ada, tetapi sudah terlalu lama sehingga mungkin tidak lagi menggambarkan keadaan sekarang.',
    ],
    [
      'instance',
      'Satu pemasangan (instalasi) aplikasi CELMS di satu lokasi. Bisa di komputer Anda, bisa di server.',
    ],
    [
      'registry',
      'Daftar catatan resmi. Di dashboard ini, registry berarti daftar instalasi CELMS yang sudah didaftarkan.',
    ],
    [
      'read-only',
      'Hanya membaca informasi pada target. Aksi lain di dashboard dapat menjalankan proses dan menyimpan data di komputer lokal.',
    ],
    [
      'hostname / loopback 127.0.0.1',
      'Alamat "komputer ini sendiri". 127.0.0.1 dan localhost menunjuk ke komputer yang sedang Anda pakai, bukan ke internet.',
    ],
    [
      'artisan serve',
      'Perintah bawaan Laravel untuk menyalakan website versi pengembangan di komputer sendiri, agar bisa dibuka lewat browser.',
    ],
    [
      'migration',
      'Berkas yang mengubah struktur database (menambah tabel atau kolom). Dashboard ini tidak pernah menjalankannya.',
    ],
  ];
  const HELP_BADGES = [
    [
      'ok',
      'Hijau',
      'Semua cocok atau lulus. Muncul saat status MATCH, OK, atau PRESENT — dua sisi punya bukti dan nilainya sama.',
    ],
    [
      'warn',
      'Kuning',
      'Perlu ditinjau, bukan kegagalan. Muncul saat status UNVERIFIED, STALE, WARN, atau SAMPLED — datanya ada tetapi buktinya belum cukup atau sudah lama.',
    ],
    [
      'bad',
      'Merah',
      'Ada masalah nyata. Muncul saat status DRIFT, MISMATCH, ERROR, atau UNREACHABLE — dua sisi berbeda, pemeriksaan gagal, atau target tidak bisa dihubungi.',
    ],
    [
      'unknown',
      'Abu-abu',
      'Belum ada informasi. Muncul saat status UNKNOWN atau belum pernah diperiksa sama sekali.',
    ],
  ];
  function helpSection(title, lead) {
    const section = node('section', undefined, 'help-section');
    section.append(node('h2', title));
    if (lead) section.append(node('p', lead, 'help-lead'));
    return section;
  }
  function renderHelp() {
    const root = $('#help-content');
    if (!root || root.dataset.rendered === '1') return;

    const intro = helpSection('Apa itu dashboard ini');
    intro.append(
      node(
        'p',
        'Dashboard ini adalah alat pantau untuk proyek CELMS. Ia mengumpulkan informasi dari folder proyek di komputer Anda dan dari website hosting, lalu menampilkannya di satu tempat agar mudah dibaca.',
      ),
    );
    intro.append(
      node(
        'p',
        'Panel observasi membaca informasi. Tombol lain dapat menjalankan pemeriksaan atau server lokal dan menyimpan riwayat serta daftar instance di komputer ini. Pemeriksaan hosting dapat terhubung ke server. Baca penjelasan setiap tombol sebelum menjalankannya.',
      ),
    );
    intro.append(
      node(
        'p',
        'Kalau ada tulisan "belum tersedia" atau status abu-abu, artinya data itu memang belum diperiksa, bukan tanda ada kerusakan.',
      ),
    );

    const steps = helpSection(
      'Cara pakai dalam 4 langkah',
      'Urutan ini cukup untuk pemakaian sehari-hari.',
    );
    const ol = node('ol', undefined, 'help-steps');
    [
      'Buka menu Overview. Ini halaman ringkasan yang muncul pertama kali.',
      'Tekan tombol Perbarui data di kanan atas. Dashboard akan membaca ulang kondisi proyek dari komputer Anda; prosesnya beberapa detik.',
      'Baca hasilnya. Lihat kotak besar di atas: hijau berarti siap, kuning berarti perlu ditinjau, merah berarti ada yang harus dibereskan.',
      'Buka panel yang perlu saja. Untuk detail pemeriksaan pilih Diagnostics; untuk riwayat pilihan sebelumnya pilih Task history.',
    ].forEach((line) => ol.append(node('li', line)));
    steps.append(ol);

    const menus = helpSection(
      'Arti setiap menu',
      'Menu di sidebar kiri, satu kalimat awam untuk masing-masing.',
    );
    const menuList = node('dl', undefined, 'help-list');
    HELP_MENUS.forEach(([label, meaning]) => {
      const dt = node('dt', undefined, 'help-term');
      dt.innerHTML = label;
      menuList.append(dt, node('dd', meaning, 'help-meaning'));
    });
    menus.append(menuList);

    const terms = helpSection(
      'Kamus istilah',
      'Istilah teknis yang muncul di dashboard, diterjemahkan ke bahasa sehari-hari.',
    );
    const table = node('div', undefined, 'table-wrap help-table');
    const inner = node('table');
    const cap = node('caption', 'Satu baris per istilah. Tidak ada jargon berlapis.');
    const thead = node('thead');
    const headRow = node('tr');
    ['Istilah', 'Arti sederhana'].forEach((label) => headRow.append(node('th', label)));
    thead.append(headRow);
    const tbody = node('tbody');
    HELP_TERMS.forEach(([term, meaning]) => {
      const row = node('tr');
      row.append(node('td', term, 'mono'), node('td', meaning));
      tbody.append(row);
    });
    inner.append(cap, thead, tbody);
    table.append(inner);
    terms.append(table);

    const badges = helpSection(
      'Arti warna badge',
      'Badge adalah label kecil berwarna di dalam tabel.',
    );
    const badgeList = node('dl', undefined, 'help-list');
    HELP_BADGES.forEach(([tone, color, meaning]) => {
      const dt = node('dt', undefined, 'help-term');
      const chip = node('span', color, `badge ${tone}`);
      dt.append(chip);
      badgeList.append(dt, node('dd', meaning, 'help-meaning'));
    });
    badges.append(badgeList);

    const limits = helpSection(
      'Yang TIDAK dilakukan dashboard ini',
      'Batas ini disengaja, supaya aman dipakai kapan saja.',
    );
    const ul = node('ul', undefined, 'help-limits');
    [
      'Tidak melakukan deploy atau menaikkan kode ke server.',
      'Panel observasi tidak ditujukan untuk mengubah kode proyek atau database production.',
      'Aksi lokal dapat menjalankan proses serta menyimpan riwayat dan registry instance pada komputer ini.',
      'Konektor hosting dapat memakai kredensial yang disimpan di luar dashboard; jangan memasukkan kredensial ke formulir instance.',
      'Pemeriksaan versi dapat menghubungi hosting. Status yang belum terverifikasi bukan bukti bahwa hosting identik dengan lokal.',
      'Tombol server lokal dapat memulai atau menghentikan proses yang dikelola dashboard.',
      'Tidak ada fitur deploy atau unggah berkas yang tersedia di panel ini.',
    ].forEach((line) => ul.append(node('li', line)));
    limits.append(ul);

    const red = helpSection(
      'Kalau ada yang merah',
      'Ikuti berurutan; biasanya selesai di langkah dua atau tiga.',
    );
    const redOl = node('ol', undefined, 'help-steps');
    [
      'Baca pesan di kotak notifikasi di atas halaman. Pesannya menyebut apa yang gagal, misalnya "status tidak dapat dimuat" atau nama pemeriksaan tertentu.',
      'Buka menu Diagnostics. Semua pemeriksaan dikumpulkan di sana: yang lulus dan yang tidak, beserta penjelasannya.',
      'Jalankan diagnosis. Tekan tombol Jalankan diagnosis, lalu konfirmasi. Tunggu sampai hasilnya muncul di Task history.',
      'Cek server lokal di sidebar kiri. Kalau panel Diagnostics melaporkan alat atau runtime tidak tersedia, pastikan Dev Center masih berjalan di 127.0.0.1:4310 dan tekan Perbarui data sekali lagi.',
      'Kalau tetap merah, salin pesannya dan minta bantuan — jangan mengubah kode proyek untuk "mencoba-coba", karena dashboard ini tidak pernah memperbaiki apa pun secara otomatis.',
    ].forEach((line) => redOl.append(node('li', line)));
    red.append(redOl);

    root.replaceChildren(intro, steps, menus, terms, badges, limits, red);
    root.dataset.rendered = '1';
    applyTooltips(root);
  }
  let snapshot = null;
  let jobs = [];
  let actions = [];
  let activePanel = Object.hasOwn(panels, location.hash.slice(1))
    ? location.hash.slice(1)
    : 'overview';
  let submitting = false;
  let statusBusy = false;
  let jobsBusy = false;
  let jobTimer = null;
  let pendingAction = null;
  const list = (value) => (Array.isArray(value) ? value : []);
  const text = (value, fallback = 'Belum tersedia') =>
    value === null || value === undefined || value === '' ? fallback : String(value);
  function node(tag, content, className) {
    const element = document.createElement(tag);
    if (content !== undefined) element.textContent = text(content, '');
    if (className) element.className = className;
    return element;
  }
  function setText(selector, value) {
    const element = $(selector);
    element.textContent = text(value);
    if (selector === '#patch-result') element.hidden = !value;
  }
  function badge(value) {
    const raw = text(value, 'UNKNOWN');
    const tone = /^(MATCH|OK|PRESENT)$/i.test(raw)
      ? 'ok'
      : /^(DRIFT|ERROR|UNREACHABLE|MISMATCH)$/i.test(raw)
        ? 'bad'
        : /^(UNVERIFIED|STALE|WARN)$/i.test(raw)
          ? 'warn'
          : 'unknown';
    const element = node('span', raw, `badge ${tone}`);
    const hint = BADGE_HINTS[raw.toUpperCase()];
    if (hint) element.title = `${raw} — ${hint}`;
    return element;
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
    parts.forEach((part) =>
      element.append(typeof part === 'string' ? document.createTextNode(part) : part),
    );
    return element;
  }
  function date(value) {
    const parsed = new Date(value);
    return value && !Number.isNaN(parsed.getTime())
      ? parsed.toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
      : 'Waktu tidak tersedia';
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
      const response = await fetch(path, {
        cache: 'no-store',
        credentials: 'same-origin',
        ...options,
        signal: controller.signal,
      });
      if (!response.ok) {
        const details = await response.json().catch(() => ({}));
        throw new Error(details.error || `HTTP ${response.status}`);
      }
      const contentType = response.headers.get('content-type') || '';
      if (!contentType.includes('application/json')) throw new Error('Respons server tidak valid.');
      return await response.json();
    } finally {
      clearTimeout(timeout);
    }
  }
  async function authedRequest(path, body) {
    const session = await request('/api/session');
    if (!session || typeof session.token !== 'string' || !session.token)
      throw new Error('Invalid session');
    return request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Dev-Token': session.token },
      body: JSON.stringify(body || {}),
    });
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
      const managed = servers
        .map(
          (item) =>
            `${item.host}:${item.port} · PID ${text(item.pid, 'tidak diketahui')} · mulai ${date(item.startedAt)}`,
        )
        .join('; ');
      setText(
        '#server-summary',
        managed
          ? `Terkelola: ${managed}. Queue worker/scheduler tetap nonaktif.`
          : `Belum ada server terkelola. Proses dashboard aktif: ${active.length}.`,
      );
      if (result.lastTimeoutError && manual) announce(result.lastTimeoutError, true);
      return servers;
    } catch {
      setText('#server-summary', 'Status server tidak dapat dimuat. Pastikan Dev Center berjalan.');
      return [];
    }
  }
  $('#server-start').addEventListener('click', async () => {
    try {
      await authedRequest('/api/servers/start', {
        preset: 'artisan',
        host: '127.0.0.1',
        port: serverPort(),
      });
      announce('Server lokal dimulai. Periksa status server.');
    } catch (error) {
      announce(error.message || 'Server gagal dimulai.', true);
    }
    await refreshServers(true);
  });
  $('#server-stop').addEventListener('click', async () => {
    try {
      await authedRequest('/api/servers/stop', {
        preset: 'artisan',
        host: '127.0.0.1',
        port: serverPort(),
      });
      announce('Permintaan henti dikirim. Dashboard tidak menyentuh proses asing.');
    } catch (error) {
      announce(error.message || 'Server gagal dihentikan.', true);
    }
    await refreshServers(true);
  });
  function switchPanel(id, focus = true) {
    if (!panels[id]) return;
    activePanel = id;
    if (location.hash !== '#' + id) history.replaceState(null, '', '#' + id);
    for (const key of Object.keys(panels)) $(`#panel-${key}`).hidden = key !== id;
    document.querySelectorAll('nav [data-panel]').forEach((button) => {
      if (button.dataset.panel === id) button.setAttribute('aria-current', 'page');
      else button.removeAttribute('aria-current');
    });
    setText('#page-title', panels[id][0]);
    setText('#page-description', panels[id][1]);
    if (focus) { $('#main').focus({ preventScroll: true }); window.scrollTo({ top: 0, left: 0, behavior: 'auto' }); }
    if (id === 'versions' && !$('#version-rows').children.length) loadVersions();
    if (id === 'instances' && !$('#instance-rows').children.length) loadInstances();
    if (id === 'sync' && !$('#sync-rows').children.length) loadSync();
    if (id === 'release' && !$('#release-rows').children.length) loadRelease();
    if (id === 'patch') loadPatches();
    if (id === 'history') loadAudit();
    if (id === 'help') renderHelp();
    applyTooltips();
  }
  function renderChecks(target, checks, emptyMessage) {
    target.replaceChildren();
    if (!checks.length) {
      target.append(node('p', emptyMessage, 'empty'));
      return;
    }
    checks.forEach((check) => {
      const row = node('div', undefined, 'check-row');
      row.append(
        node('strong', check.name),
        node(
          'span',
          check.ok === true ? 'Siap' : check.ok === false ? 'Perlu perhatian' : 'Belum diketahui',
          check.ok === true ? 'pill ok' : check.ok === false ? 'pill warning' : 'pill',
        ),
        node('p', text(check.detail, 'Detail tidak tersedia.')),
      );
      target.append(row);
    });
  }
  function renderDependencies() {
    const query = $('#dependency-search').value.trim().toLocaleLowerCase('id');
    const all = list(snapshot?.project?.dependencies);
    const filtered = all.filter((item) =>
      [item.name, item.version, item.scope].some((value) =>
        text(value, '').toLocaleLowerCase('id').includes(query),
      ),
    );
    const body = $('#dependencies');
    body.replaceChildren();
    filtered.forEach((item) => {
      const row = node('tr');
      [item.name, item.version, item.scope].forEach((value) => row.append(node('td', text(value))));
      body.append(row);
    });
    if (!filtered.length) {
      const cell = node(
        'td',
        query
          ? 'Tidak ada paket yang cocok. Coba kata kunci lain.'
          : 'Belum ada data dependensi. Perbarui data untuk memeriksa kembali.',
        'empty',
      );
      cell.colSpan = 3;
      const row = node('tr');
      row.append(cell);
      body.append(row);
    }
    setText('#dependency-count', `${filtered.length} dari ${all.length} paket`);
  }
  function running(job) {
    return ['running', 'queued', 'pending'].includes(job.status);
  }
  function actionLabel(id) {
    return actions.find((action) => action.id === id)?.label || text(id, 'Tugas');
  }
  function updateActionButtons() {
    const busy = jobs.some(running);
    document.querySelectorAll('[data-action]').forEach((button) => {
      button.disabled =
        button.dataset.action === 'tests' ||
        submitting ||
        busy ||
        !actions.some((action) => action.id === button.dataset.action);
      if (!button.dataset.baseTitle && button.title) button.dataset.baseTitle = button.title;
      const base =
        button.dataset.baseTitle ||
        'Jalankan pemeriksaan proyek yang diizinkan server. Hasilnya muncul di Task history.';
      button.dataset.baseTitle = base;
      button.title = busy ? `${base} Tunggu tugas aktif selesai dulu.` : base;
    });
  }
  function renderActions() {
    const container = $('#actions');
    container.replaceChildren();
    if (!actions.length)
      container.append(node('p', 'Tidak ada aksi yang tersedia dari server.', 'empty'));
    actions.forEach((action) => {
      const row = node('div', undefined, 'action-row');
      const copy = node('div');
      copy.append(node('strong', action.label), node('p', action.description));
      const button = node('button', 'Jalankan', 'text-button');
      button.type = 'button';
      button.dataset.action = action.id;
      button.setAttribute('aria-label', `Jalankan ${text(action.label)}`);
      button.title = `Jalankan ${text(action.label)} — ${text(action.description, 'perintah yang diizinkan server')}. Hasil muncul di Task history.`;
      button.dataset.baseTitle = button.title;
      row.append(copy, button);
      container.append(row);
    });
    updateActionButtons();
  }
  function renderStatus() {
    const project = snapshot.project || {};
    const checks = list(project.checks);
    const runtime = list(project.runtime);
    const warnings = list(snapshot.settings?.warnings).map((detail) => ({
      name: 'Peringatan workspace',
      ok: false,
      detail,
    }));
    const allChecks = [...checks, ...warnings, ...runtime];
    const attention = allChecks.filter((check) => check.ok === false);
    const ready = allChecks.length > 0 && attention.length === 0;
    setText(
      '#readiness-label',
      ready
        ? 'Pemeriksaan tersedia lulus'
        : attention.length
          ? `${attention.length} pemeriksaan perlu ditinjau`
          : 'Belum ada hasil pemeriksaan',
    );
    setText(
      '#readiness-title',
      ready
        ? 'Workspace siap digunakan'
        : attention.length
          ? 'Tinjau kendala sebelum melanjutkan'
          : 'Kondisi proyek belum diketahui',
    );
    setText(
      '#readiness-detail',
      ready
        ? 'Alat pengembangan tersedia. Validasi kandidat sebelum menyiapkan pembaruan.'
        : 'Lihat diagnostics untuk detail dan alat yang belum tersedia. Status ini bukan jaminan kesiapan produksi.',
    );
    setText('#project-name', project.name);
    setText('#project-branch', project.branch);
    setText('#project-workspace', snapshot.settings?.projectRoot || project.path);
    setText(
      '#project-executables',
      `PHP: ${text(snapshot.settings?.php, 'tidak diketahui')} · Composer: ${text(snapshot.settings?.composer, 'tidak diketahui')}`,
    );
    setText(
      '#project-changes',
      Array.isArray(project.changes)
        ? `${project.changes.length} entri Git berubah`
        : 'Belum tersedia',
    );
    setText('#git-name', project.name);
    setText('#git-path', project.path);
    setText('#git-branch', project.branch);
    setText(
      '#scanned-at',
      project.scannedAt ? `Dipindai ${date(project.scannedAt)}` : 'Waktu pemindaian belum tersedia',
    );
    const changes = $('#changes');
    changes.replaceChildren();
    if (!list(project.changes).length)
      changes.append(node('li', 'Tidak ada perubahan yang dilaporkan.', 'empty'));
    else project.changes.forEach((change) => changes.append(node('li', change, 'mono')));
    renderChecks($('#checks'), checks, 'Belum ada hasil pemeriksaan proyek.');
    renderChecks(
      $('#runtime'),
      runtime,
      'Ketersediaan alat belum dilaporkan. Jangan menganggap alat sudah terpasang.',
    );
    renderChecks(
      $('#attention'),
      attention,
      allChecks.length
        ? 'Tidak ada kendala pada pemeriksaan yang dilaporkan.'
        : 'Belum ada pemeriksaan. Jalankan diagnosis jika tersedia.',
    );
    renderDependencies();
    renderActions();
  }
  function jobView(job, expanded) {
    const article = node('article', undefined, 'job');
    const header = node('div', undefined, 'job-header');
    const copy = node('div');
    const labels = {
      running: 'Berjalan',
      queued: 'Antre',
      pending: 'Menunggu',
      completed: 'Selesai',
      success: 'Selesai',
      attention: 'Ada temuan',
      succeeded: 'Selesai',
      failed: 'Gagal',
      error: 'Gagal',
      cancelled: 'Dibatalkan',
      interrupted: 'Terinterupsi — periksa hasil',
    };
    copy.append(
      node('strong', actionLabel(job.action)),
      node('p', `${date(job.startedAt)} · Exit code: ${text(job.exitCode, '—')}`),
    );
    header.append(
      copy,
      node(
        'span',
        labels[job.status] || text(job.status, 'Belum diketahui'),
        `pill${running(job) ? ' running' : (job.exitCode !== null && job.exitCode !== undefined && job.exitCode !== 0) || ['failed', 'error'].includes(job.status) ? ' warning' : ''}`,
      ),
    );
    if (job.summary) copy.append(node('p', job.summary));
    const details = node('details');
    details.dataset.jobId = text(job.id, '');
    details.open = expanded;
    details.append(
      node('summary', 'Lihat output'),
      node(
        'pre',
        text(
          job.output,
          running(job) ? 'Menunggu output tugas…' : 'Tugas ini tidak menghasilkan output.',
        ),
      ),
    );
    article.append(header, details);
    if (job.persistenceWarning) article.append(node('p', job.persistenceWarning, 'notice error'));
    return article;
  }
  function renderJobs() {
    const history = $('#job-history');
    const openIds = new Set(
      [...history.querySelectorAll('details[open]')].map((detail) => detail.dataset.jobId),
    );
    history.replaceChildren();
    const sorted = [...jobs].sort(
      (a, b) => (Date.parse(b.startedAt) || 0) - (Date.parse(a.startedAt) || 0),
    );
    if (!sorted.length)
      history.append(
        node(
          'p',
          'Belum ada tugas. Jalankan salah satu aksi di Overview untuk melihat hasilnya di sini.',
          'empty surface',
        ),
      );
    sorted.forEach((job) =>
      history.append(jobView(job, openIds.has(text(job.id, '')) || running(job))),
    );
    const latest = $('#latest-output');
    latest.replaceChildren();
    if (sorted.length) latest.append(jobView(sorted[0], true));
    else latest.append(node('p', 'Belum ada output tugas.', 'empty surface'));
    updateActionButtons();
    scheduleJobs();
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
      jobs = result;
      renderJobs();
    } catch {
      announce(
        'Pemantauan tugas terputus. Mencoba kembali untuk tugas aktif; gunakan Perbarui data untuk memuat ulang.',
        true,
      );
      scheduleJobs();
    } finally {
      jobsBusy = false;
    }
  }
  async function loadStatus(manual = false) {
    if (statusBusy) return;
    statusBusy = true;
    $('#refresh').disabled = true;
    $('#refresh').textContent = 'Memuat…';
    try {
      const result = await request('/api/status');
      if (!result || typeof result.project !== 'object' || !result.project)
        throw new Error('Invalid status');
      snapshot = result;
      actions = list(result.actions).filter(
        (action) => allowedActions.has(action.id) && action.id !== 'tests',
      );
      if (!jobsBusy) jobs = list(result.jobs);
      renderStatus();
      renderJobs();
      loadWorkspace();
      announce(
        `Terhubung ke layanan lokal. Data diperbarui ${new Date().toLocaleTimeString('id-ID')}.`,
      );
    } catch {
      announce(
        `Status tidak dapat dimuat. Pastikan layanan lokal di 127.0.0.1:4310 berjalan, lalu pilih Perbarui data.${snapshot ? ' Data terakhir tetap ditampilkan dan mungkin sudah berubah.' : ''}`,
        true,
      );
      if (!snapshot) {
        renderDependencies();
        renderActions();
        renderJobs();
        renderChecks($('#attention'), [], 'Status belum tersedia. Coba perbarui data.');
      }
    } finally {
      statusBusy = false;
      $('#refresh').disabled = false;
      $('#refresh').textContent = 'Perbarui data';
      if (manual && jobs.some(running)) loadJobs();
    }
  }
  async function runAction(action) {
    if (submitting || jobs.some(running) || !allowedActions.has(action.id)) return;
    submitting = true;
    updateActionButtons();
    announce(`Menyiapkan ${text(action.label)}…`);
    let accepted = false;
    try {
      const session = await request('/api/session');
      if (!session || typeof session.token !== 'string' || !session.token)
        throw new Error('Invalid session');
      await request('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Dev-Token': session.token },
        body: JSON.stringify({ action: action.id }),
      });
      accepted = true;
      announce(`${text(action.label)} diterima. Memuat hasil tugas…`);
      switchPanel('history');
      await loadJobs();
    } catch {
      announce(
        accepted
          ? 'Tugas diterima, tetapi hasil belum dapat dimuat. Perbarui data sebelum menjalankan ulang.'
          : 'Permintaan tugas belum dapat dikonfirmasi. Perbarui Task history sebelum mencoba lagi agar tugas tidak terduplikasi.',
        true,
      );
    } finally {
      submitting = false;
      updateActionButtons();
    }
  }
  document.addEventListener('click', (event) => {
    const panelButton = event.target.closest('[data-panel]');
    if (panelButton) {
      switchPanel(panelButton.dataset.panel);
      closeNavigation();
    }
    const actionButton = event.target.closest('[data-action]');
    if (!actionButton || actionButton.disabled) return;
    const action = actions.find((item) => item.id === actionButton.dataset.action);
    if (!action || submitting || jobs.some(running)) return;
    pendingAction = action;
    setText('#confirm-title', `Jalankan ${text(action.label)}?`);
    setText(
      '#confirm-description',
      text(action.description, 'Pemeriksaan ini akan dijalankan pada proyek lokal.'),
    );
    $('#confirm-dialog').showModal();
  });
  $('#confirm-dialog').addEventListener('close', () => {
    const action = pendingAction;
    pendingAction = null;
    if ($('#confirm-dialog').returnValue === 'run' && action) runAction(action);
    $('#confirm-dialog').returnValue = '';
  });
  $('.brand').addEventListener('click', (event) => {
    event.preventDefault();
    switchPanel('overview');
  });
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
        [
          'Verifikasi runtime',
          local.verified ? 'Terverifikasi' : 'Belum terverifikasi',
          hosting.verified ? 'Dilaporkan hosting' : 'Belum tersedia',
        ],
        ['Sumber', local.source, hosting.source],
        [
          'Koneksi HTTP',
          'Pembacaan file kode',
          hosting.httpStatus ? `HTTP ${hosting.httpStatus}` : 'Tidak dapat diperiksa',
        ],
      ];
      values.forEach((values) => {
        const row = node('tr');
        values.forEach((value) => row.append(node('td', text(value, 'Belum tersedia'))));
        rows.append(row);
      });
      setText('#version-comparison', report.comparison.detail);
      if (report.workspace?.hosting)
        setText(
          '#version-comparison',
          `${report.workspace.comparison.detail} Snapshot v${report.workspace.hosting.version} · ${date(report.workspace.hosting.observedAt)}. Versi runtime lokal ditampilkan terpisah di tabel.`,
        );
      setText(
        '#version-detail',
        `${hosting.url} · ${hosting.detail} · Diperiksa ${date(report.checkedAt)}. Cache pemeriksaan maksimal 60 detik.`,
      );
    } catch {
      setText(
        '#version-comparison',
        'Pemeriksaan versi gagal. Pastikan Dev Center berjalan lalu pilih Periksa versi. Data lama, jika ada, belum diperbarui.',
      );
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
      const stamp = (value) => (value ? new Date(value).toLocaleString('id-ID') : 'belum ada');
      const staleLabel = refresh.stale ? 'STALE' : refresh.snapshotFetchedAt ? 'FRESH' : 'UNKNOWN';
      const freshness = $('#release-freshness');
      if (freshness) {
        freshness.textContent = `Snapshot live: ${stamp(refresh.snapshotFetchedAt)} · pemeriksaan terakhir: ${stamp(refresh.lastCheckAt)} · koneksi: ${String(refresh.connection || 'unknown').toUpperCase()} · ${staleLabel}${refresh.automatic === false ? ' · refresh live otomatis belum aktif (token cPanel belum tersedia)' : ''}${refresh.lastError ? ` · ${refresh.lastError}` : ''}`;
        freshness.dataset.state = refresh.stale ? 'stale' : refresh.connection || 'unknown';
      }
      const rows = $('#release-rows');
      rows.replaceChildren();
      const approved = report.latestApproved || {};
      const local = report.local || {};
      const live = report.live || {};
      const comparison = report.comparison || {};
      const values = [
        [
          'Latest approved release',
          approved.status === 'present'
            ? `${approved.releaseId} · v${text(approved.version, '?')} build ${text(approved.build, '?')}`
            : 'UNKNOWN · tidak ada manifest approved',
        ],
        [
          'Local deployed version',
          local.status === 'present'
            ? `v${text(local.version, '?')} build ${text(local.build, '?')} · ${text(local.git?.commit, 'commit tidak tersedia')}${local.git?.dirty ? ` · ${local.git.dirty} perubahan` : ''}`
            : 'UNKNOWN · penanda versi tidak terbaca',
        ],
        [
          'Live deployed version',
          live.verified
            ? `v${text(live.version, '?')} build ${text(live.build, '?')}`
            : text(live.detail, 'header versi tidak tersedia'),
          badge(live.verified ? 'MATCH' : 'UNVERIFIED'),
        ],
        ['Update available', null, badge(comparison.updateAvailable)],
        ['Release mismatch', null, badge(comparison.mismatch)],
        ['Deployment drift', null, badge(comparison.drift)],
        [
          'Last successful check',
          `${date(report.checkedAt)} · kesegaran ${text(report.freshness, 'unknown')}`,
        ],
        [
          'Connection / error status',
          report.error
            ? `ERROR · ${report.error}`
            : `OK · live HTTP ${text(live.httpStatus, 'tidak diperiksa')} · cPanel ${text(report.cpanel?.status, 'blocked')}`,
        ],
      ];
      values.forEach(([label, value, badgeNode]) => {
        const row = node('tr');
        row.append(
          node('th', label),
          badgeNode ? cell(valueGroup(badgeNode, value)) : cell(text(value)),
        );
        rows.append(row);
      });

      const dimensions = $('#release-dimensions');
      dimensions.replaceChildren();
      const list = Array.isArray(comparison.dimensions) ? comparison.dimensions : [];
      if (!list.length) {
        const cell = node(
          'td',
          'Tidak ada dimensi yang dapat dibandingkan tanpa manifest approved.',
          'empty',
        );
        cell.colSpan = 4;
        const row = node('tr');
        row.append(cell);
        dimensions.append(row);
      } else {
        list.forEach((dimension) => {
          const row = node('tr');
          row.append(
            cell(text(dimension.label)),
            hashCell(dimension.expected),
            hashCell(dimension.actual),
            cell(badge(dimension.verdict)),
          );
          dimensions.append(row);
        });
      }

      setText('#release-state', text(comparison.detail, 'Status rilis tidak dapat dihitung.'));
      setText(
        '#release-checked-at',
        report.cached ? `Cache · ${date(report.checkedAt)}` : `Diperiksa ${date(report.checkedAt)}`,
      );
      const cpanel = report.cpanel || {};
      const evidence = cpanel.evidence;
      setText(
        '#release-connection',
        `Konektor cPanel/MCP: ${text(cpanel.status, 'blocked')} · ${text(cpanel.detail, 'tanpa keterangan')}${evidence ? ` · docroot ${text(evidence.docroot, 'tidak dicatat')} · observasi ${text(evidence.observedAt, 'tidak ada')}` : ''}`,
      );

      loadIdentity();
      setText(
        '#release-detail',
        `Rilis tersedia di disk: ${(approved.availableReleases || []).map((item) => `${item.releaseId} (${item.manifest})`).join(', ') || 'tidak ada'}. Read-only: tidak ada deploy, tulis berkas live, migrasi, restart, atau perubahan sistem lisensi.`,
      );
    } catch {
      setText(
        '#release-state',
        'Pemeriksaan rilis gagal. Pastikan Dev Center berjalan lalu pilih Periksa rilis.',
      );
    } finally {
      button.disabled = false;
      button.textContent = 'Periksa rilis';
    }
  }
  $('#refresh-release').addEventListener('click', loadRelease);
  const mobileNavigation = matchMedia('(max-width: 900px)');
  function updateNavigationAccess() {
    $('#sidebar').inert = mobileNavigation.matches && !document.body.classList.contains('nav-open');
  }
  function closeNavigation() {
    document.body.classList.remove('nav-open');
    $('#nav-toggle').setAttribute('aria-expanded', 'false');
    $('#nav-backdrop').hidden = true;
    updateNavigationAccess();
  }
  $('#nav-toggle').addEventListener('click', () => {
    const opening = !document.body.classList.contains('nav-open');
    document.body.classList.toggle('nav-open', opening);
    $('#nav-toggle').setAttribute('aria-expanded', String(opening));
    $('#nav-backdrop').hidden = !opening;
    updateNavigationAccess();
    if (opening) $('#main-navigation button[aria-current=page]').focus();
  });
  mobileNavigation.addEventListener('change', closeNavigation);
  updateNavigationAccess();
  $('#nav-backdrop').addEventListener('click', closeNavigation);
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Tab' && document.body.classList.contains('nav-open')) {
      const targets = [...$('#sidebar').querySelectorAll('a, button, input, select')].filter(
        (item) => !item.disabled,
      );
      const first = targets[0],
        last = targets[targets.length - 1];
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
    if (event.key === 'Escape' && document.body.classList.contains('nav-open')) {
      closeNavigation();
      $('#nav-toggle').focus();
    }
  });
  function applyTheme(theme) {
    document.documentElement.dataset.theme = theme;
    $('#theme-toggle').setAttribute(
      'aria-label',
      theme === 'dark' ? 'Aktifkan tema terang' : 'Aktifkan tema gelap',
    );
    $('#theme-toggle').setAttribute('aria-pressed', String(theme === 'dark'));
  }
  let savedTheme = 'light';
  try {
    savedTheme = localStorage.getItem('celms-theme') || 'light';
  } catch {}
  applyTheme(savedTheme === 'dark' ? 'dark' : 'light');
  $('#theme-toggle').addEventListener('click', () => {
    const theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
    applyTheme(theme);
    try {
      localStorage.setItem('celms-theme', theme);
    } catch {}
  });
  let workspaceBusy = false;
  async function loadWorkspace() {
    if (workspaceBusy) return;
    workspaceBusy = true;
    try {
      const report = await request('/api/workspace');
      setText('#overview-local', `${report.local.fileCount} file aplikasi`);
      setText('#overview-local-detail', `Fingerprint ${report.local.digest.slice(0, 12)}`);
      setText(
        '#overview-hosting',
        report.hosting ? `v${report.hosting.version}` : 'Belum ada snapshot',
      );
      setText(
        '#overview-hosting-detail',
        report.hosting
          ? `${report.hosting.stale ? 'Snapshot perlu diperbarui' : 'Snapshot'} · ${date(report.hosting.observedAt)}`
          : 'Ambil snapshot lewat Patch Update.',
      );
      setText(
        '#overview-tests',
        report.tests?.status === 'passed'
          ? 'Validasi lulus'
          : report.tests?.status === 'failed'
            ? 'Perlu diperiksa'
            : 'Belum divalidasi',
      );
      setText(
        '#overview-tests-detail',
        report.tests ? date(report.tests.finishedAt) : 'Jalankan validasi sebelum membuat ZIP.',
      );
      setText('#overview-sync', report.comparison.detail);
      setText(
        '#overview-sync-detail',
        report.hosting
          ? `Dibandingkan dengan snapshot ${date(report.hosting.observedAt)}. Database tidak dibandingkan.`
          : 'Bukti perbandingan belum tersedia.',
      );
      $('.sync-strip').classList.toggle('different', report.comparison.state === 'different');
    } catch {
      setText('#overview-sync', 'Perbandingan belum dapat dimuat.');
    } finally {
      workspaceBusy = false;
    }
  }
  let patchReport = null;
  let patchPoll = null;
  let lastCapturedBaseline = null;
  let patchBaselines = [];
  function suggestVersion() {
    const baseline = patchBaselines.find((item) => item.id === $('#patch-baseline').value);
    if (!baseline) return;
    const parts = baseline.version.split('.').map(Number);
    parts[2] += 1;
    $('#patch-version').value = parts.join('.');
  }
  async function loadPatches() {
    try {
      const state = await request('/api/patch');
      const selection = $('#patch-baseline').value;
      patchBaselines = state.baselines;
      $('#patch-baseline').replaceChildren();
      for (const baseline of state.baselines) {
        const option = node('option', `v${baseline.version} · ${date(baseline.createdAt)} · ${baseline.source === 'hosting' ? 'Hosting' : 'Lokal'}`);
        option.value = baseline.id;
        $('#patch-baseline').append(option);
      }
      if (selection && state.baselines.some((item) => item.id === selection))
        $('#patch-baseline').value = selection;
      const capturedId = state.hostingCapture?.result?.id;
      if (
        capturedId &&
        capturedId !== lastCapturedBaseline &&
        state.baselines.some((item) => item.id === capturedId)
      ) {
        lastCapturedBaseline = capturedId;
        $('#patch-baseline').value = capturedId;
        suggestVersion();
        patchReport = null;
        $('#patch-build').disabled = true;
        setText(
          '#patch-result',
          'Snapshot hosting berhasil diperbarui. Periksa perubahan untuk melanjutkan.',
        );
        loadWorkspace();
      }
      if (!$('#patch-version').value) suggestVersion();
      $('#patch-capture').disabled = !state.hostingConfigured || state.hostingCapture?.running;
      $('#patch-validate').disabled = Boolean(state.validation?.running);
      $('#patch-capture').textContent = state.hostingCapture?.running
        ? 'Mengambil snapshot…'
        : 'Ambil snapshot hosting';
      clearTimeout(patchPoll);
      if (state.hostingCapture?.running) {
        const progress = state.hostingCapture.progress;
        setText(
          '#patch-status',
          progress
            ? `Mengambil ${progress.done}/${progress.total} file hosting…`
            : 'Menghubungi hosting…',
        );
        patchPoll = setTimeout(loadPatches, 3000);
      } else if (state.hostingCapture?.error) {
        setText('#patch-result', state.hostingCapture.error);
      }
      if (!state.hostingCapture?.running)
        setText(
          '#patch-status',
          `${state.baselines.length} acuan tersedia · penandatangan ${state.keyConfigured ? 'tersedia' : 'belum tersedia (jalankan CLI keygen)'}.`,
        );
      if (state.validation?.running) {
        setText('#patch-result', state.validation.phase || 'Tes kandidat berjalan (dapat memerlukan beberapa menit)…');
        clearTimeout(patchPoll);
        patchPoll = setTimeout(loadPatches, 3000);
      } else if (state.validation?.result) {
        setText(
          '#patch-result',
          `Validasi ${state.validation.result.status}: ${state.validation.result.summary}. Periksa perubahan lagi sebelum build.`,
        );
      } else if (state.validation?.error) {
        setText('#patch-result', state.validation.error);
      }
      setText(
        '#patch-import-help',
        `Folder snapshot harus berada di ${state.baselineImportRoot}. Gunakan snapshot kode rilis yang telah diperiksa.`,
      );
      $('#patch-packages').replaceChildren();
      if (!state.packages.length)
        $('#patch-packages').append(
          node(
            'li',
            'Belum ada paket. Periksa perubahan untuk menyiapkan pembaruan pertama.',
            'empty',
          ),
        );
      for (const item of state.packages.slice().reverse()) {
        const li = node('li', undefined, 'package-card');
        const heading = node('div', undefined, 'package-heading');
        const installed = item.status === 'installed_verified';
        heading.append(
          node('strong', `Update ${item.previousVersion} → ${item.version}`),
          node(
            'span',
            installed ? 'Terpasang · terverifikasi' : 'Siap diunduh',
            installed ? 'badge ok' : 'badge warn',
          ),
        );
        const meta = node(
          'p',
          `${item.fileCount} file${item.migrations ? ` · ${item.migrationFiles?.length || 0} migrasi DB` : ''} · ${(item.bytes / 1024).toFixed(1)} KB · ${installed ? 'Diverifikasi ' + date(item.installation.verifiedAt) : 'Dibuat ' + date(item.createdAt)}`,
          'package-meta',
        );
        const a = node('a', 'Unduh ZIP', 'button secondary');
        a.href = `/api/patch/download/${encodeURIComponent(item.id)}`;
        const details = node('details');
        details.append(node('summary', 'Checksum SHA-256'), node('p', item.sha256, 'package-hash'));
        li.append(heading, meta, a, details);
        $('#patch-packages').append(li);
      }
    } catch (error) {
      setText('#patch-status', error.message);
    }
  }
  $('#patch-refresh').addEventListener('click', loadPatches);
  $('#patch-capture').addEventListener('click', async () => {
    $('#patch-capture').disabled = true;
    try {
      await authedRequest('/api/patch/capture-hosting', {});
      patchReport = null;
      $('#patch-build').disabled = true;
      $('#patch-baseline').value = '';
      $('#patch-version').value = '';
      await loadPatches();
    } catch (error) {
      setText('#patch-result', error.message);
      $('#patch-capture').disabled = false;
    }
  });
  $('#patch-baseline').addEventListener('change', () => {
    patchReport = null;
    $('#patch-build').disabled = true;
    suggestVersion();
  });
  $('#patch-inspect').addEventListener('click', async () => {
    $('#patch-build').disabled = true;
    patchReport = null;
    $('#patch-db-warning').hidden = true;
    try {
      patchReport = await authedRequest('/api/patch/inspect', {
        baselineId: $('#patch-baseline').value,
      });
      $('#patch-files').replaceChildren();
      for (const file of patchReport.changed)
        $('#patch-files').append(node('li', `${file.action}: ${file.path}`));
      for (const file of patchReport.deleted)
        $('#patch-files').append(node('li', `hapus (belum didukung): ${file}`));
      setText(
        '#patch-result',
        patchReport.ready
          ? `${patchReport.changed.length} file berubah${patchReport.migrations ? ` · ${patchReport.migrationFiles.length} migrasi database baru` : ''}. Tes kandidat: ${patchReport.tests.summary || patchReport.tests.detail}`
          : patchReport.errors.join(' '),
      );
      const databaseWarning = $('#patch-db-warning');
      databaseWarning.hidden = !patchReport.migrations;
      if (patchReport.migrations) {
        databaseWarning.textContent = `Paket ini menjalankan ${patchReport.migrationFiles.length} migrasi baru setelah file dipasang. Sebelum upload, pastikan backup database hosting terbaru tersedia dan UPDATE_DATABASE_BACKUP_PATH menunjuk ke ZIP backup CELMS yang valid. Jika migrasi gagal, file aplikasi dipulihkan otomatis, tetapi perubahan database harus dipulihkan dari backup secara manual.`;
      }
      $('#patch-build').disabled = !patchReport.ready || patchReport.tests.status !== 'passed';
    } catch (error) {
      $('#patch-db-warning').hidden = true;
      setText('#patch-result', error.message);
    }
  });
  $('#patch-validate').addEventListener('click', async () => {
    $('#patch-build').disabled = true;
    try {
      await authedRequest('/api/patch/validate', {});
      await loadPatches();
    } catch (error) {
      setText('#patch-result', error.message);
    }
  });
  $('#patch-build').addEventListener('click', async () => {
    if (!patchReport) return;
    $('#patch-build').disabled = true;
    try {
      const result = await authedRequest('/api/patch/build', {
        baselineId: patchReport.baselineId,
        version: $('#patch-version').value.trim(),
        description: $('#patch-description').value,
        expectedDigest: patchReport.candidateDigest,
      });
      setText(
        '#patch-result',
        `ZIP ${result.id} berhasil dibuat. Upload setelah kompatibilitas hosting diverifikasi.`,
      );
      await loadPatches();
    } catch (error) {
      setText('#patch-result', error.message);
    }
  });
  $('#patch-base-import').addEventListener('click', async () => {
    try {
      await authedRequest('/api/patch/baseline', {
        id: $('#patch-base-id').value.trim(),
        source: $('#patch-base-source').value.trim(),
        version: $('#patch-base-version').value.trim(),
      });
      await loadPatches();
    } catch (error) {
      setText('#patch-result', error.message);
    }
  });
  async function loadSync() {
    const button = $('#refresh-sync');
    if (button.disabled) return;
    button.disabled = true;
    button.textContent = 'Memeriksa…';
    setText('#sync-state', 'Membaca observasi sinkronisasi terakhir…');
    try {
      const [report, workspace] = await Promise.all([
        request('/api/sync-observation'),
        request('/api/workspace'),
      ]);
      const rows = $('#sync-rows');
      rows.replaceChildren();
      const pairs = [
        [
          'Snapshot kode terbaru',
          workspace.hosting
            ? `${workspace.hosting.id} · v${workspace.hosting.version}`
            : 'Belum tersedia',
        ],
        ['Perbandingan kode', workspace.comparison.detail],
        [
          'Waktu snapshot terbaru',
          workspace.hosting ? date(workspace.hosting.observedAt) : 'Belum tersedia',
        ],
        ['Target', report.targetId],
        ['Status', report.state],
        ['Tingkat bukti', `${report.evidenceLevel} · bukan verifikasi runtime`],
        ['Sumber', report.source],
        ['Waktu observasi', date(report.observedAt)],
        [
          'Arsip unduhan sebelumnya',
          report.codeSnapshot
            ? text(report.codeSnapshot.name) +
              ' · ' +
              (report.codeSnapshot.present
                ? 'ada di disk · ' +
                  text(report.codeSnapshot.bytes, '?') +
                  ' byte · diubah ' +
                  date(report.codeSnapshot.modifiedAt)
                : text(report.codeSnapshot.download, 'tidak tersedia di disk'))
            : 'Belum ada',
        ],
        [
          'Checksum snapshot',
          report.codeSnapshot?.sha256 ? report.codeSnapshot.sha256 : 'Belum tersedia',
        ],
        [
          'Export database',
          report.databaseExport ? text(report.databaseExport.status, 'Belum ada') : 'Belum ada',
        ],
        [
          'Salinan lokal',
          report.localClone
            ? `${text(report.localClone.workspace)} · DB ${text(report.localClone.database)} · ${text(report.localClone.note, '')}`
            : 'Belum ada',
        ],
        ['Catatan', report.notes],
      ];
      pairs.forEach(([label, value]) => {
        const row = node('tr');
        row.append(node('td', label), node('td', text(value, 'Belum tersedia')));
        rows.append(row);
      });
      setText(
        '#sync-state',
        workspace.hosting
          ? `${workspace.comparison.detail} Snapshot ${date(workspace.hosting.observedAt)}. Database tidak dibandingkan.`
          : `Observasi ${report.state} · ${report.ageHours} jam lalu.`,
      );
      setText(
        '#sync-detail',
        `Arsip historis: ${report.source} · ${date(report.observedAt)}. Snapshot kode terbaru dapat diambil dari Patch Update. Pengambilan snapshot tidak menyalin database.`,
      );
    } catch {
      setText(
        '#sync-state',
        'Status sinkronisasi gagal dimuat. Pastikan Dev Center berjalan lalu pilih Periksa status.',
      );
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
    const add = (label, value) => {
      summary.append(node('dt', label), node('dd', text(value, 'Belum tersedia')));
    };
    add('Waktu observasi', date(observation.observedAt));
    add('Status keseluruhan', observation.status);
    add(
      'Aplikasi',
      observation.app
        ? `${text(observation.app.framework, 'framework tidak dikenal')} ${text(observation.app.frameworkVersion, '')}`
        : 'Tidak terbaca',
    );
    add(
      'Versi penanda',
      observation.app?.version
        ? `${observation.app.version} · build ${text(observation.app.build, '—')}`
        : 'Tidak tersedia',
    );
    add('Git', observation.git?.detail);
    add('Log', observation.logs?.detail);
    add('Database', observation.database?.detail);
    surface.append(summary);

    const table = node('div', undefined, 'table-wrap');
    const inner = node('table');
    const caption = node('caption', 'Setiap pemeriksaan membawa status dan bukti.');
    const thead = node('thead');
    const headRow = node('tr');
    ['Pemeriksaan', 'Status', 'Detail'].forEach((label) => headRow.append(node('th', label)));
    thead.append(headRow);
    const tbody = node('tbody');
    list(observation.checks).forEach((item) => {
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
    items
      .filter((item) => item.access_method === 'filesystem')
      .forEach((item) => {
        const option = node('option', `${text(item.instance_name)} · ${item.instance_id}`);
        option.value = item.instance_id;
        option.title = `Baseline ${text(item.instance_name)} — instalasi acuan saat tombol Drift ditekan pada instance lain.`;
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

    items.forEach((item) => {
      const row = node('tr');
      row.append(
        node('td', `${text(item.instance_name)} · ${text(item.instance_id)}`),
        node('td', text(item.environment)),
        node('td', text(item.access_method)),
        node(
          'td',
          `${text(item.observation_status)}${item.observation_freshness ? ` · ${item.observation_freshness}` : ''}`,
        ),
        node('td', text(item.connection_status)),
        node('td', text(item.application_version, 'belum terbaca')),
        node('td', item.last_observed_at ? date(item.last_observed_at) : 'belum pernah'),
      );
      const actions = node('td');
      const observe = node('button', 'Observasi', 'text-button');
      observe.type = 'button';
      observe.dataset.observeInstance = item.instance_id;
      observe.disabled = item.access_method !== 'filesystem' || !item.enabled;
      const observeBase = `Observasi ${text(item.instance_name)} — periksa kondisi instance ini secara read-only: framework, versi, git, log, dan database. Tidak ada perubahan pada instance.`;
      if (observe.disabled)
        observe.title =
          item.access_method !== 'filesystem'
            ? 'Konektor untuk metode akses ini belum diimplementasikan.'
            : 'Instance dinonaktifkan.';
      else observe.title = observeBase;
      const check = node('button', 'Cek koneksi', 'text-button');
      check.type = 'button';
      check.dataset.checkInstance = item.instance_id;
      check.title = `Cek koneksi ${text(item.instance_name)} — uji apakah instance ini dapat dihubungi sekarang, tanpa kredensial dan tanpa mengubah apa pun.`;
      const drift = node('button', 'Drift', 'text-button');
      drift.type = 'button';
      drift.dataset.driftInstance = item.instance_id;
      drift.disabled = item.access_method !== 'filesystem';
      drift.title = drift.disabled
        ? 'Drift hanya tersedia untuk instance dengan metode akses filesystem.'
        : `Drift ${text(item.instance_name)} — bandingkan instance ini dengan baseline yang dipilih di daftar Baseline. Hasilnya muncul di tabel perbandingan drift.`;
      actions.append(observe, check, drift);
      row.append(actions);
      body.append(row);
    });
  }

  function renderDrift(report) {
    const body = $('#drift-rows');
    body.replaceChildren();
    const short = (value) => (value ? String(value).slice(0, 12) : '—');

    list(report.dimensions).forEach((item) => {
      const row = node('tr');
      row.append(
        node('td', item.label),
        node('td', text(item.baseline, '—')),
        node('td', text(item.target, '—')),
        node('td', `${item.verdict}${item.advisory ? ' · advisory' : ''}`),
      );
      body.append(row);
    });
    list(report.files).forEach((item) => {
      const row = node('tr');
      row.append(
        node('td', item.path),
        node('td', short(item.baselineSha256)),
        node('td', short(item.targetSha256)),
        node('td', item.verdict),
      );
      body.append(row);
    });

    if (!report.dimensions.length && !report.files.length) {
      const cell = node('td', report.detail || 'Tidak ada data perbandingan.', 'empty');
      cell.colSpan = 4;
      const row = node('tr');
      row.append(cell);
      body.append(row);
    }

    setText(
      '#drift-state',
      `${report.verdict} · ${report.baselineId} → ${report.targetId}. ${report.detail}`,
    );
  }

  async function driftInstance(instanceId) {
    const baselineId = $('#drift-baseline').value;
    if (!baselineId) {
      announce('Pilih baseline terlebih dahulu.', true);
      return;
    }
    announce(`Membandingkan ${instanceId} terhadap ${baselineId}…`);
    try {
      const report = await authedRequest(`/api/instances/${encodeURIComponent(instanceId)}/drift`, {
        baseline_id: baselineId,
      });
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
      setText(
        '#instances-state',
        `${counts.total ?? list(payload.instances).length} instance · ${counts.ok ?? 0} ok · ${counts.attention ?? 0} perlu perhatian · ${counts.unknown ?? 0} unknown. Konektor aktif: filesystem.`,
      );
    } catch (error) {
      setText('#instances-state', `Registry gagal dimuat: ${error.message}`);
    } finally {
      button.disabled = false;
    }
  }

  async function observeInstance(instanceId) {
    announce(`Menjalankan observasi read-only untuk ${instanceId}…`);
    try {
      const result = await authedRequest(
        `/api/instances/${encodeURIComponent(instanceId)}/observe`,
        {},
      );
      renderObservation(result.observation);
      announce(`Observasi ${instanceId} selesai: ${result.observation.status}.`);
      await loadInstances();
    } catch (error) {
      announce(`Observasi gagal: ${error.message}`, true);
    }
  }

  async function checkInstance(instanceId) {
    try {
      const result = await authedRequest(
        `/api/instances/${encodeURIComponent(instanceId)}/check`,
        {},
      );
      announce(
        `Koneksi ${instanceId}: ${result.connection.status} · ${text(result.connection.detail, '')}`,
      );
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
      ['#instance-id', '#instance-name', '#instance-root', '#instance-url'].forEach((selector) => {
        $(selector).value = '';
      });
      await loadInstances();
    } catch (error) {
      announce(`Gagal mendaftarkan instance: ${error.message}`, true);
    }
  }

  document.addEventListener('click', (event) => {
    const observe = event.target.closest('[data-observe-instance]');
    if (observe) {
      observeInstance(observe.dataset.observeInstance);
      return;
    }
    const check = event.target.closest('[data-check-instance]');
    if (check) {
      checkInstance(check.dataset.checkInstance);
      return;
    }
    const drift = event.target.closest('[data-drift-instance]');
    if (drift) driftInstance(drift.dataset.driftInstance);
  });
  $('#refresh-instances').addEventListener('click', loadInstances);
  $('#instance-add').addEventListener('click', addInstance);

  function registerInstanceWebMcpTools() {
    const context = document.modelContext;
    if (typeof context?.registerTool !== 'function') return;

    const lifecycle = new AbortController();
    window.addEventListener('pagehide', () => lifecycle.abort(), { once: true });
    const tools = [
      {
        name: 'list_celms_instances',
        title: 'Daftar instance CELMS',
        description: 'Baca instance CELMS lokal dan hosting beserta status koneksi dan observasinya.',
        inputSchema: { type: 'object', properties: {}, additionalProperties: false },
        annotations: { readOnlyHint: true, untrustedContentHint: true },
        async execute() {
          const result = await request('/api/instances');
          await loadInstances();
          return {
            total: result.instances.length,
            instances: result.instances.map((instance) => ({
              id: instance.instance_id,
              name: instance.instance_name,
              environment: instance.environment,
              accessMethod: instance.access_method,
              connection: instance.connection_status,
              observation: instance.observation_status,
            })),
            connectors: result.connectors,
          };
        },
      },
      {
        name: 'create_celms_instance',
        title: 'Daftarkan instance CELMS',
        description: 'Daftarkan satu instance ke registry lokal Dev Center dan perbarui tabel Instances.',
        inputSchema: {
          type: 'object',
          properties: {
            instance_id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,40}$' },
            instance_name: { type: 'string', minLength: 1, maxLength: 80 },
            environment: { type: 'string', enum: ['local', 'staging', 'production'] },
            access_method: { type: 'string', enum: ['filesystem', 'https-health', 'ssh-readonly', 'agent'] },
            root_path: { type: 'string', description: 'Path absolut untuk instance filesystem.' },
            base_url: { type: 'string', description: 'URL HTTPS untuk instance hosting.' },
          },
          required: ['instance_id', 'instance_name', 'environment', 'access_method'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        async execute(input) {
          if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error('Data instance tidak valid.');
          const instance = await authedRequest('/api/instances', input);
          await loadInstances();
          return { id: instance.instance_id, name: instance.instance_name, status: 'registered' };
        },
      },
      {
        name: 'check_celms_instance_connection',
        title: 'Periksa koneksi instance',
        description: 'Jalankan pemeriksaan koneksi satu instance dan perbarui status di Dev Center.',
        inputSchema: {
          type: 'object',
          properties: { instance_id: { type: 'string', pattern: '^[a-z0-9][a-z0-9-]{1,40}$' } },
          required: ['instance_id'],
          additionalProperties: false,
        },
        annotations: { readOnlyHint: false, untrustedContentHint: true },
        async execute(input) {
          if (!input || typeof input.instance_id !== 'string' || !/^[a-z0-9][a-z0-9-]{1,40}$/.test(input.instance_id)) {
            throw new Error('ID instance tidak valid.');
          }
          const result = await authedRequest(`/api/instances/${encodeURIComponent(input.instance_id)}/check`, {});
          await loadInstances();
          return { id: input.instance_id, status: result.connection.status, detail: result.connection.detail };
        },
      },
    ];

    for (const tool of tools) {
      try {
        Promise.resolve(context.registerTool(tool, { signal: lifecycle.signal })).catch((error) => {
          console.warn(`WebMCP ${tool.name} tidak tersedia:`, error);
        });
      } catch (error) {
        console.warn(`WebMCP ${tool.name} tidak tersedia:`, error);
      }
    }
  }

  registerInstanceWebMcpTools();

  async function loadAudit() {
    const button = $('#refresh-audit');
    if (button.disabled) return;
    button.disabled = true;
    try {
      const events = await request('/api/audit');
      const rows = $('#audit-rows');
      rows.replaceChildren();
      const labels = {
        started: 'Mulai',
        finished: 'Selesai',
        recovered_after_restart: 'Dipulihkan setelah restart',
      };
      events
        .slice(-100)
        .reverse()
        .forEach((event) => {
          const row = node('tr');
          [
            date(event.at),
            actionLabel(event.action),
            labels[event.event] || event.event,
            event.status,
          ].forEach((value) => row.append(node('td', value)));
          rows.append(row);
        });
      setText(
        '#audit-state',
        events.length
          ? `${Math.min(events.length, 100)} aktivitas terbaru dari ${events.length} catatan. Bukan audit tahan manipulasi.`
          : 'Belum ada aktivitas tersimpan. Jalankan diagnosis untuk memulai.',
      );
    } catch {
      setText(
        '#audit-state',
        'Catatan aktivitas gagal dimuat. Pilih Muat aktivitas untuk mencoba lagi.',
      );
    } finally {
      button.disabled = false;
    }
  }
  $('#refresh-audit').addEventListener('click', loadAudit);
  $('#refresh-versions').addEventListener('click', loadVersions);
  $('#refresh-sync').addEventListener('click', loadSync);
  $('#dependency-search').addEventListener('input', renderDependencies);
  $('#refresh').addEventListener('click', () => {
    loadStatus(true);
    if (activePanel === 'patch') loadPatches();
    if (activePanel === 'versions') loadVersions();
    if (activePanel === 'sync') loadSync();
    if (activePanel === 'release') loadRelease();
    if (activePanel === 'instances') loadInstances();
  });
  switchPanel(activePanel, false);
  loadStatus();
  refreshServers();
  setInterval(() => {
    loadStatus();
    refreshServers();
  }, 30000);
})();

async function loadIdentity() {
  const rows = document.getElementById('identity-rows');
  if (!rows) return;
  const fmt = (value, fallback = '—') =>
    value === null || value === undefined || value === '' ? fallback : String(value);
  const when = (value) => {
    if (!value) return 'belum ada';
    const parsed = new Date(value);
    return Number.isNaN(parsed.getTime()) ? String(value) : parsed.toLocaleString('id-ID');
  };

  try {
    const session = await fetch('/api/session').then((response) => response.json());
    const loaded = await fetch('/api/release-identity', {
      headers: { 'X-Dev-Token': session.token },
    });
    if (!loaded.ok) throw new Error(`HTTP ${loaded.status}`);
    const identity = await loaded.json();
    const c = identity.comparison || {};
    const available = identity.registry?.latestApproved;
    const candidate = c.live?.candidate;
    const historical = (identity.registry?.releases || [])[0] ?? null;
    const table = [
      [
        'Rilis historis (kandidat)',
        historical
          ? `${historical.releaseId} · v${fmt(historical.semver)} build ${fmt(historical.build)}`
          : 'tidak ada',
        historical?.classification === 'HISTORICAL_RELEASE_CANDIDATE'
          ? 'DEFERRED'
          : fmt(historical?.classification, 'UNKNOWN'),
        historical?.deferral
          ? `${historical.deferral.decision} ${when(historical.deferral.decided_at)} · ${fmt(historical.deferral.reason)}`
          : 'tanpa penundaan tercatat',
      ],
      [
        'Commit origin rilis',
        fmt(historical?.commit),
        historical?.commitOrigin === 'VERIFIED' ? 'VERIFIED' : 'UNVERIFIED',
        historical?.commitOrigin === 'VERIFIED'
          ? 'commit tercatat dan terverifikasi'
          : 'commit tidak dapat dibuktikan dari riwayat repo',
      ],
      [
        'Versi tersedia (approved)',
        available?.version
          ? `v${available.version} · ${available.releaseId}`
          : 'tidak ada rilis approved',
        available?.version ? 'VERIFIED' : 'UNKNOWN',
        available?.version
          ? `disetujui ${when(available.approvedAt)}`
          : 'tidak ada bukti approval di registry',
      ],
      [
        'Terpasang di produksi lokal',
        c.local?.version ? `v${c.local.version} build ${fmt(c.local.build)}` : 'tidak terbaca',
        c.local?.identity,
        `commit ${fmt(c.local?.commit)} · ${fmt(c.local?.confidence)} · ${fmt(c.local?.reason)}`,
      ],
      [
        'Berjalan di hosting live',
        `snapshot ${when(c.live?.observedAt)}`,
        c.live?.identity,
        fmt(c.live?.reason, 'tanpa keterangan'),
      ],
      [
        'Update untuk lokal',
        fmt(c.updateAvailable?.local, 'UNKNOWN'),
        fmt(c.updateAvailable?.local, 'UNKNOWN'),
        'butuh identitas lokal VERIFIED dan rilis approved',
      ],
      [
        'Update untuk live',
        fmt(c.updateAvailable?.live, 'UNKNOWN'),
        fmt(c.updateAvailable?.live, 'UNKNOWN'),
        'butuh identitas live VERIFIED',
      ],
      [
        'File drift live',
        fmt(c.fileDrift, 'UNKNOWN'),
        fmt(c.fileDrift, 'UNKNOWN'),
        candidate
          ? `kandidat ${candidate.releaseId} · ${candidate.matched}/${candidate.compared} berkas (sampled)`
          : 'tidak ada kandidat',
      ],
      [
        'Release mismatch',
        fmt(c.mismatch, 'UNKNOWN'),
        fmt(c.mismatch, 'UNKNOWN'),
        fmt(c.mismatchReason, 'butuh dua identitas VERIFIED'),
      ],
      [
        'Provenance artefak',
        fmt(identity.provenance?.verdict, 'BELUM DIAUDIT'),
        fmt(identity.provenance?.verdict, 'UNKNOWN'),
        fmt(
          identity.provenance?.artifact
            ? `ZIP ${identity.provenance.artifact.checksum} · ${identity.provenance.artifact.bytes} byte · sha ${String(identity.provenance.artifact.sha256).slice(0, 12)}`
            : 'tanpa artefak',
        ),
      ],
      [
        'Commit sumber build',
        (identity.provenance?.commitCandidates || []).join(', ') || 'tidak terbukti',
        identity.provenance?.provenCommit ? 'VERIFIED' : 'UNVERIFIED',
        fmt((identity.provenance?.reasons || []).join(' · '), 'tidak ada catatan'),
      ],
      [
        'Cakupan bukti',
        fmt(identity.provenance?.sampling?.files, '0') +
          ' berkas dari ' +
          fmt(identity.provenance?.sampling?.zipEntries, '?') +
          ' entri',
        'SAMPLED',
        'kecocokan sampel bukan bukti seluruh deployment identik',
      ],
    ];
    rows.replaceChildren();
    for (const values of table) {
      const row = document.createElement('tr');
      values.forEach((value, index) => {
        const cell = document.createElement('td');
        if (index === 2) {
          const badge = document.createElement('span');
          badge.className = 'badge';
          badge.textContent = fmt(value, 'UNKNOWN');
          cell.append(badge);
        } else cell.textContent = fmt(value);
        row.append(cell);
      });
      rows.append(row);
    }
    document.getElementById('identity-checked-at').textContent =
      `Diperiksa ${when(identity.checkedAt)}`;
    document.getElementById('identity-detail').textContent =
      `Registry: ${identity.registry?.counts?.total ?? 0} rilis · ${identity.registry?.counts?.approved ?? 0} approved · ${identity.registry?.counts?.unverified ?? 0} unverified · ${historical?.classification === 'HISTORICAL_RELEASE_CANDIDATE' ? 'release historis = kandidat, bukan approved' : 'tanpa kandidat historis'}. Snapshot invalid: ${identity.invalidations}. Read-only, tanpa upload manifest.`;
  } catch (error) {
    const row = document.createElement('tr');
    const cell = document.createElement('td');
    cell.colSpan = 4;
    cell.textContent = `Gagal membaca identitas rilis: ${fmt(error.message, 'kesalahan tidak diketahui')}`;
    row.append(cell);
    rows.replaceChildren(row);
  }
}
