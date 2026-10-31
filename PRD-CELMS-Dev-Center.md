# PRD — CELMS Dev Center

**Versi dokumen:** 1.0 — baseline untuk review dan implementasi bertahap  
**Tanggal:** 27 Oktober 2026  
**Pemilik produk:** pemilik/pengembang CELMS  
**Platform utama:** web lokal pada Windows, dibuka melalui browser  
**Lokasi aplikasi saat ini:** `D:\Project\celms-dev-center`  
**Proyek utama saat ini:** `D:\Project\celms-prod`  
**Lingkungan hosting:** `https://perpus.smanegeri1nguntoronadi.sch.id/`  
**Status:** rancangan produk, bukan pernyataan bahwa seluruh fitur telah tersedia.

> PRD ini mendefinisikan target produk dan gerbang penerimaannya. Fakta implementasi, keputusan produk, asumsi, dan pertanyaan terbuka dipisahkan. “Selesai” hanya berlaku ketika acceptance criteria terkait telah diuji; dokumen yang lengkap bukan bukti fitur telah diimplementasikan.

## 1. Ringkasan eksekutif

CELMS Dev Center adalah aplikasi web lokal mandiri yang membantu pemilik CELMS memeriksa kondisi proyek, menjalankan pengembangan lokal, membandingkan lokal dengan hosting, menyiapkan paket update, dan melakukan rilis secara terpandu serta dapat diaudit.

Produk tetap dapat dibuka ketika CELMS lokal gagal boot. Dashboard bukan halaman admin CELMS, bukan pengganti cPanel, bukan terminal bebas, dan bukan alat deployment otomatis tanpa batas.

Nilai utama produk adalah menjawab lima pertanyaan:

1. Apakah lingkungan lokal siap dipakai?
2. Apa yang berbeda antara lokal dan hosting, dan seberapa kuat buktinya?
3. Apakah perubahan ini aman untuk dirilis?
4. Paket dan backup mana yang dipakai dalam rilis tersebut?
5. Jika gagal, apa yang benar-benar telah berubah dan bagaimana memulihkannya?

**Urutan nilai:** observasi tepercaya → perbandingan → preflight → paket bertanda tangan → deployment terpandu → pemulihan terverifikasi.

## 2. Masalah dan konteks

### 2.1 Masalah pengguna

- Informasi tersebar pada terminal, folder proyek, Git, log, browser, dan cPanel.
- Nomor versi yang sama belum membuktikan isi aplikasi sama.
- Menyiapkan ZIP secara manual berisiko menyertakan file sensitif atau melupakan file penting.
- Kondisi runtime lokal dan hosting dapat berbeda.
- Test, migrasi, restore, dan upgrade dependency dapat mengubah data jika dijalankan sembarangan.
- Akses hosting melalui Hermes sudah tersedia, tetapi tidak otomatis menjadi koneksi dashboard yang persisten.
- Kegagalan deployment memerlukan informasi tahapan, bukan sekadar label “gagal”.

### 2.2 Pengguna utama

**Pemilik/pengembang CELMS:** mengembangkan di Windows lokal dan mengelola satu instalasi hosting; menginginkan jalur kerja praktis, minim perintah manual, penjelasan berbahasa Indonesia, dan kontrol terhadap perubahan penting.

**Pengguna sekunder, di masa depan:** maintainer yang membantu review atau pemulihan. Multiuser dan akses jaringan tidak masuk rilis awal.

### 2.3 Jobs to be done

- Saat mulai bekerja, saya ingin melihat penghambat lokal sehingga tidak membuang waktu menjalankan aplikasi yang belum siap.
- Saat akan rilis, saya ingin tahu file dan migrasi yang berubah sehingga tidak mengandalkan ingatan.
- Saat mengirim update, saya ingin artifact yang tervalidasi dan sesuai updater CELMS.
- Saat situs bermasalah, saya ingin bukti terakhir yang jelas tanpa mengekspos data anggota.
- Saat deployment gagal, saya ingin mengetahui perubahan yang telah terjadi dan tindakan pemulihan yang masih diperlukan.

## 3. Baseline terverifikasi dan batas bukti

Baseline di bawah berasal dari pembacaan kode lokal, pengujian dashboard, dan inspeksi cPanel pada sesi 27 Oktober 2026. Kondisi ini dapat berubah dan harus dipindai ulang saat implementasi.

| Area | Temuan | Implikasi |
|---|---|---|
| Dashboard | Node.js standard library, HTML/CSS/JS tanpa dependency tambahan; loopback port 4310 | Pertahankan ringan dan mandiri; dependency baru memerlukan alasan serta persetujuan |
| Backend saat ini | Status, session token, job allowlist, versi lokal/hosting, snapshot cPanel | Bukan konektor cPanel persisten |
| Pengujian dashboard terakhir | 9 test lulus | Baseline, bukan cakupan lengkap target PRD |
| Git lokal | Branch `production`; 14 entri untracked pada saat inspeksi | Jangan menganggap ada baseline commit yang valid; jangan auto-commit atau auto-pull |
| Runtime lokal | PHP 8.3.36 dan Node.js tersedia; Composer tidak ditemukan di PATH proses dashboard | UI harus melaporkan masalah tool dan menyediakan langkah koreksi |
| Dependency | 124 paket pada composer.lock ketika dipindai | Angka berubah mengikuti lockfile, bukan konstanta produk |
| Versi kode | Default lokal dan hosting: 1.1, build 1000, tanggal 2026-09-14 | Ini default kode, bukan verifikasi konfigurasi runtime |
| Hosting | Situs merespons HTTP 200; cPanel browser login berhasil melalui vault Hermes | HTTP 200 bukan bukti database/queue sehat |
| cPanel domain | Document root mengarah ke direktori `public` aplikasi; handler yang dilaporkan `alt-php85` | Handler panel tidak membuktikan versi CLI atau kompatibilitas seluruh dependency |
| MCP WebPros | Host terdaftar, tetapi akses yang dicoba gagal resolusi hostname | Status terdaftar harus dipisahkan dari koneksi berhasil |
| Vault | Login browser melalui vault lokal berhasil | Password/token tidak boleh disalin ke dashboard; bridge harus dirancang tersendiri |
| Test CELMS | Konfigurasi PHPUnit menggunakan MySQL testing khusus | Test tetap dikunci sampai isolasi database dibuktikan |
| Updater CELMS | Memiliki preview, checksum, signature, lock, backup file, maintenance dan migrasi | Package builder wajib mengikuti kontrak aktual, bukan format baru |
| Rollback updater | Pemulihan file tersedia; kode menyatakan pemulihan database belum otomatis | Jangan menjanjikan full rollback database |

### 3.1 Sumber teknis baseline

- `D:\Project\celms-dev-center\server.mjs`: server lokal, job allowlist dan keamanan HTTP.
- `D:\Project\celms-dev-center\versions.mjs`: default kode, HTTP headers, snapshot hosting dan tingkat verifikasi.
- `D:\Project\celms-dev-center\public\app.js`: panel, polling, task dan dialog.
- `D:\Project\celms-prod\config\version.php:12–14`: default versi/build/tanggal.
- `D:\Project\celms-prod\composer.json:8–24`: constraint paket; versi terpasang harus dicek ulang.
- `D:\Project\celms-prod\phpunit.xml.dist:18–30`: konfigurasi testing.
- `D:\Project\celms-prod\app\Services\SystemUpdateService.php:76–95`: identitas paket dan pembatasan path.
- Service yang sama: `110–135` preview; `143–250` instalasi dan kegagalan; `372–474` validasi versi serta signature.
- Pengamatan hosting: sesi cPanel terautentikasi, pembacaan DomainInfo dan `config/version.php`; snapshot nonrahasia pada `hosting-observation.json`.

Nomor baris merupakan referensi inspeksi, bukan kontrak stabil. Tidak ada kredensial atau isi database yang menjadi bagian dokumen ini.

## 4. Tujuan dan indikator keberhasilan

### 4.1 Tujuan produk

- Satu tempat untuk observasi lokal dan hosting dengan provenance yang terlihat.
- Mengurangi pekerjaan berulang saat menyiapkan rilis.
- Mencegah salah target, kebocoran secret, pengujian ke database produksi, dan pemasangan paket tidak kompatibel.
- Semua tindakan penting mempunyai hasil, jejak, dan strategi pemulihan.
- Gangguan CELMS tidak menjatuhkan dashboard.

### 4.2 Target terukur — belum merupakan hasil aktual

| Indikator | Target penerimaan awal | Cara mengukur |
|---|---|---|
| Startup dashboard | UI shell dapat dibuka ≤3 detik pada perangkat pengguna setelah proses siap, di luar waktu startup OS/browser | Uji 10 kali; catat spesifikasi dan median/p95 |
| Status lokal | p95 ≤5 detik pada fixture representatif; timeout tool ditampilkan terpisah | Ukur durasi API dan tiap probe |
| Kejelasan bukti | 100% nilai remote menunjukkan sumber dan waktu pengambilan | Review payload/UI |
| Keselamatan | 0 secret pada artifact, output uji dan export dalam suite adversarial | Fixture secret, scan output dan archive |
| Preflight | 100% blocker kritis menghentikan pembuatan izin deployment | Uji fault injection |
| Paket | 100% paket release diterima preview updater target dalam lingkungan uji terisolasi | Compatibility suite aktual |
| Audit | 100% aksi write tercatat sebelum/saat eksekusi dan memiliki hasil atau status tidak diketahui | Uji crash dan rekonsiliasi |
| Waktu persiapan | Target pengurangan median ≥50% dibanding workflow manual pengguna | Ukur baseline dahulu dan bandingkan ≥5 rilis simulasi setara |
| Kegunaan | Pengguna dapat melakukan scan → review → membuat paket tanpa terminal setelah setup selesai | Skenario penerimaan pengguna |

Target performa dapat direvisi berdasarkan benchmark yang dicatat, bukan diturunkan diam-diam untuk meloloskan rilis.

## 5. Ruang lingkup dan non-goals

### 5.1 Rilis awal yang diperkeras (R1)

- Workspace tunggal yang dapat dikonfigurasi dan tervalidasi.
- Overview, status runtime, Git, versi dengan level bukti.
- Penyimpanan job dan audit lokal secara persisten.
- Diagnostik aman; kontrol server lokal yang dikelola dashboard.
- Mode offline dan snapshot hosting yang jujur.
- Pemeriksaan dependency; tidak ada auto-upgrade.

### 5.2 Release engineering (R2)

- Manifest file terpilih dan perbandingan lokal/hosting.
- Preflight yang membekukan bukti.
- Pembuat paket update kompatibel updater CELMS dan verifikasi signature.
- Riwayat artifact dan keputusan rilis.
- Konektor hosting baca-saja hanya setelah jalur autentikasinya disetujui dan diuji.

### 5.3 Operasi hosting terkendali (R3)

- Deployment terpandu, backup terverifikasi, locking dan rekonsiliasi.
- Post-deployment checks.
- Pemulihan kode dan panduan restore database yang eksplisit.
- Semua write memerlukan capability dan persetujuan terpisah.

### 5.4 Non-goals

- Mengelola email, DNS, domain, user cPanel atau seluruh fungsi hosting.
- Terminal bebas yang menerima command dari browser.
- Mengubah kredensial, menonaktifkan TLS, atau mengambil secret dari vault Hermes.
- Sinkronisasi database produksi ke lokal secara default.
- Mengunduh koleksi dokumen/unggahan pengguna untuk membandingkan kode.
- Auto-deploy berdasarkan polling, auto-pull, auto-commit, atau auto-upgrade dependency.
- Menggunakan checksum sebagai bukti bahwa aplikasi bebas bug.
- Menjanjikan rollback database untuk setiap migrasi.
- Multiuser, akses LAN/publik, multi-tenant hosting, atau aplikasi desktop native pada rilis awal.

## 6. Prinsip dan keputusan produk

1. **Read-only default:** koneksi hosting yang berhasil tidak otomatis memberi izin write.
2. **Evidence first:** default kode, nilai runtime, metadata panel, dan snapshot tidak boleh dilabeli sama.
3. **Fail closed:** bukti hilang atau kedaluwarsa memblokir operasi penting; bukan diberi tanda hijau.
4. **Tidak ada surprise:** setiap write menampilkan target, dampak, artifact dan persetujuan yang diperlukan.
5. **Independen:** dashboard tetap berfungsi ketika Laravel/vendor/database gagal.
6. **Least privilege:** allowlist operasi dan root path tetap lebih penting daripada izin akun cPanel yang luas.
7. **Data minimization:** baca hanya metadata/kode yang diperlukan; jangan membaca `.env`, private key, dump database atau cache config penuh.
8. **Kondisi nyata:** status tidak diketahui, terputus, diblokir dan data lama adalah state utama.
9. **Bahasa Indonesia:** istilah teknis boleh dipertahankan bila membantu, tetapi konsekuensi harus dijelaskan.
10. **Perubahan dependency terpisah:** tidak disamarkan sebagai paket kode biasa.

## 7. Arsitektur informasi dan UX

### 7.1 Navigasi target

1. Overview — prioritas penghambat dan tindakan berikutnya.
2. Lokal — runtime, server terkelola, test dan build yang diizinkan.
3. Lokal vs Hosting — versi, environment, file manifest dan tingkat kesetaraan.
4. Rilis — draft, preflight, paket, signature dan deployment.
5. Diagnostik — temuan, log tersaring dan riwayat error.
6. Riwayat — job, rilis, backup dan audit.
7. Pengaturan — workspace, konektor, batas resource dan preferensi.

Navigasi lama dipertahankan sampai pengganti menyediakan fungsi setara. Fitur yang belum diimplementasikan tidak diberi tombol yang seolah siap bekerja.

### 7.2 Tata informasi Overview

- Target aktif, path workspace, domain, dan mode akses selalu terlihat.
- Pisahkan “Lokal”, “Hosting”, dan “Rilis”; jangan gunakan satu indikator sehat untuk semuanya.
- Urutkan perhatian: keselamatan/data → koneksi/bukti → kegagalan operasional → saran.
- Tampilkan aksi berikutnya yang relevan, misalnya “Perbaiki PATH Composer”, bukan pesan “Ada masalah”.
- Sajikan ringkasan singkat; detail teknis dapat dibuka.

### 7.3 State data wajib

`loading`, `fresh`, `stale`, `unknown`, `unavailable`, `blocked`, `error`.

Setiap observation membawa `observedAt`, `source`, `evidenceLevel`, `expiresAt` bila relevan, `targetId`, dan ringkasan error yang aman. Waktu ditampilkan dalam WIB serta tersedia ISO untuk export.

### 7.4 Aksesibilitas dan responsivitas

- Keyboard penuh, focus ring terlihat, dialog dapat dibatalkan, fokus kembali ke pemicu.
- Status tidak hanya dibedakan warna.
- Kontras WCAG AA untuk konten dan kontrol relevan.
- Tabel perbandingan dapat digulir dalam container; tidak membuat seluruh halaman overflow.
- Desktop 1280/1440 dan ponsel 390 px diuji; kontrol berisiko tetap menampilkan target secara utuh.
- Pembaruan polling tidak menghilangkan fokus, pilihan file, filter atau output yang sedang dibaca.

## 8. Alur kerja utama

### WF-01 — Mulai mengembangkan

Buka dashboard → validasi workspace → lihat blocker → periksa tool → jalankan server yang dikelola → buka CELMS lokal → lihat output. Jika dependency belum siap, tampilkan langkah perbaikan; jangan otomatis install.

### WF-02 — Memeriksa lokal vs hosting

Pilih target → baca capability konektor → ambil observation → tampilkan waktu dan sumber → bandingkan metadata dan file yang boleh diperiksa. Jika hosting offline, tampilkan snapshot terakhir sebagai stale; perbandingan fresh tidak diklaim berhasil.

### WF-03 — Membuat paket

Buat draft rilis → pilih baseline dan target versi → scan file → review file baru/berubah → review migrasi → preflight → bekukan selection/hash → bangun ZIP → sign dengan signer terpisah → verifikasi → preview memakai updater CELMS dalam sandbox → simpan artifact immutable.

File berubah setelah preflight membatalkan hasil preflight dan signature yang terkait. Paket yang telah ditandatangani tidak diedit; buat artifact baru.

### WF-04 — Deployment terpandu

Pilih artifact immutable → verifikasi target dan versi runtime → preflight terbaru → backup file/database sesuai dampak → konfirmasi final → acquire lock → upload → validasi remote → apply melalui jalur updater yang disetujui → post-check → catat hasil → lepaskan maintenance/lock hanya jika dimiliki operasi ini.

Jika jalur remote apply belum tersedia, alur berhenti pada “Paket siap diunduh dan dipasang manual”; jangan mengklaim deployment otomatis tersedia.

### WF-05 — Gagal di tengah deployment

Catat tahap dan perubahan terakhir → jangan retry write secara buta → rekonsiliasi status target → tentukan file yang telah berubah dan migrasi yang mulai berjalan → pulihkan sesuai kebijakan → verifikasi → tandai `failed_recovered` atau `manual_recovery_required`.

### WF-06 — Memperbarui dependency

Cek outdated/audit → baca dampak dan constraint → buat rencana perubahan → persetujuan → update di workspace lokal terisolasi → test/build → review lockfile → rilis dependency melalui workflow khusus. Tidak dilakukan langsung pada hosting produksi melalui tombol “update semua”.

## 9. Kebutuhan fungsional dan acceptance criteria

Prioritas: **P0** wajib untuk fase yang menaunginya; **P1** penting setelah P0; **P2** peningkatan. P0 R3 tidak berarti wajib ada pada R1.

### FR-01 — Workspace dan konfigurasi (P0, R1)

- Simpan konfigurasi nonrahasia workspace dan target di data directory dashboard.
- Validasi composer.json dan penanda Laravel tanpa boot aplikasi.
- Resolve canonical path; cegah traversal dan root di luar workspace.
- Perubahan root target memerlukan konfirmasi dan membatalkan preflight/cache terkait.
- Jangan mengubah file CELMS hanya karena workspace ditambahkan.

**AC:** workspace valid terbaca; folder salah menampilkan alasan; symlink/junction keluar root ditolak untuk operasi file; pindah target tidak memakai hasil scan target sebelumnya.

### FR-02 — Runtime dan environment lokal (P0, R1)

- Deteksi executable, versi, extension PHP relevan dan lokasi executable yang digunakan.
- Pisahkan constraint manifest, versi lockfile, dan versi paket terpasang.
- Tool hilang menampilkan panduan; konfigurasi path executable boleh dipilih dari lokal dengan validasi, bukan diisi sebagai shell fragment.
- Tidak membaca/menampilkan konfigurasi yang mengandung secret.

**AC:** Composer hilang tidak menjatuhkan dashboard; PHP yang dipakai job sama dengan yang dipilih; output nonzero/timeout/terpotong diberi label terpisah.

### FR-03 — Git dan baseline (P0, R1)

- Branch, commit jika tersedia, working tree, untracked dan konflik.
- Entry directory agregat harus dilabeli “entri”, bukan jumlah file pasti.
- Baseline dapat berupa commit terverifikasi atau manifest rilis tersimpan.
- Repo tanpa commit tetap bisa dipindai; semua perbedaan tidak boleh dianggap delta rilis yang lengkap.
- Git tidak diwajibkan untuk paket, tetapi baseline dan pemilihan file harus eksplisit.

**AC:** repo kosong/untracked/detached/nonrepo tertangani; tidak ada commit/pull/reset otomatis; file deletion tidak otomatis diterjemahkan menjadi perintah hapus hosting.

### FR-04 — Job runner dan riwayat persisten (P0, R1)

- Browser hanya mengirim ID operasi dan parameter tervalidasi; backend memilih executable/argv.
- Job memiliki UUID, workspace, target, status, waktu mulai/akhir, exit code dan output tersaring.
- Batas output, durasi dan konkurensi per kategori.
- Cancel menghentikan process tree yang dimiliki dashboard, termasuk child pada Windows, tanpa menyasar proses lain.
- Job write memakai idempotency key dan rekonsiliasi; duplikasi request tidak menciptakan efek ganda.
- Setelah restart, job aktif menjadi `interrupted`/`unknown`, bukan dianggap sukses.

**AC:** shell injection, parameter tidak dikenal dan operasi di luar allowlist ditolak; timeout tidak meninggalkan child aktif; task lama tetap tersedia setelah restart; output sensitif tersaring sebelum disimpan.

### FR-05 — Kontrol server lokal (P1, R1)

- Start/stop/restart server CELMS melalui command preset.
- Bind loopback; port konfigurabel dan diperiksa sebelum start.
- Tampilkan PID, waktu mulai, port dan kepemilikan.
- Proses eksternal hanya dikenali sebagai port terpakai, tidak diambil alih.
- Queue worker/scheduler dinonaktifkan default sampai efek samping dan environment disetujui.

**AC:** server yang dikelola dapat dihentikan; server lain tidak dibunuh; restart dashboard tidak mengklaim proses orphan sebagai sehat tanpa rekonsiliasi; UI menunjukkan log startup gagal.

### FR-06 — Versi dan tingkat kesetaraan (P0, R1/R2)

Empat tingkat bukti yang tidak boleh disatukan:

1. **Code default:** nilai fallback pada file konfigurasi.
2. **Runtime reported:** nilai efektif yang dilaporkan aplikasi melalui endpoint/adapter terbatas.
3. **Release manifest:** identitas artifact dan daftar hash yang terikat target.
4. **File-verified:** file aktual dibanding manifest pada scope dan waktu tertentu.

- Raw version dipertahankan; normalisasi `1.1` menjadi `1.1.0` hanya untuk pembandingan yang kompatibel dengan updater.
- Build merupakan string terpisah; jangan menganggap selalu angka.
- Tanggal rilis bukan waktu deployment.
- Versi sama, build sama, file scope sama dan runtime sehat adalah klaim yang berbeda.
- Runtime endpoint, jika dipilih, hanya mengungkap metadata nonrahasia; bukan dump config.

**AC:** dua default 1.1 ditampilkan “penanda kode sama, runtime belum diverifikasi”; hash berbeda tetap ditampilkan walaupun nomor versi sama; data lama tidak menghasilkan klaim sinkron.

### FR-07 — Konektor hosting dan cPanel (P0 untuk R2 online)

- Interface capability: metadata domain, baca file terbatas, daftar/hash file, runtime metadata, backup, upload, apply dan status operasi.
- Capability dinyatakan `available`, `unavailable` atau `unverified` setelah probe nyata.
- Scope dipatok pada satu domain dan application root yang telah dikonfirmasi.
- Perubahan host tidak otomatis mewarisi credential.
- Validasi TLS wajib; tidak ada `ignore certificate errors`.
- Reconnect, revoke, kedaluwarsa dan gagal login ditangani tanpa loop login agresif.

**Pilihan integrasi:**

| Mode | Kegunaan | Batasan |
|---|---|---|
| Snapshot melalui Hermes | Inspeksi berbantuan dan menyimpan metadata nonrahasia | Bukan polling otomatis; waktu/sumber wajib |
| MCP bridge yang didukung | Backend memakai gateway dengan autentikasi dan API resmi yang tersedia | Belum terverifikasi; tidak boleh mengandalkan scraping config Hermes |
| API cPanel langsung | Monitoring dashboard mandiri dengan backend connector | Setup secret khusus, hak akses dan dukungan provider harus divalidasi |
| Browser vault | Login interaktif berbantuan Hermes | Bukan API secret storage milik dashboard; jangan membaca password/cookie sesi untuk ditanam di backend |

Keputusan jalur otomatis merupakan gate R2. Jika tidak ada jalur aman yang tersedia, produk tetap menyediakan snapshot dan export/import manifest.

**AC:** host yang hanya terdaftar tetapi gagal DNS berstatus `unreachable`, bukan connected; koneksi browser tidak membuat label “MCP online”; connector tidak membaca `.env` atau cache config; uji target salah ditolak; tidak ada secret dalam log/browser bundle.

### FR-08 — Manifest dan perbandingan file (P0, R2)

- Scan hanya scope kode yang disetujui; gunakan SHA-256 atas byte aktual.
- Setiap entry: relative path, ukuran, SHA-256, waktu scan, sumber; mtime hanya petunjuk, bukan bukti kesamaan.
- Klasifikasi: identical, local-only, hosting-only, changed, excluded, unreadable, not-scanned.
- Jika remote hashing tidak tersedia, tampilkan limitation dan biaya download; jangan mengunduh seluruh website tanpa batas.
- Exclude `.env*`, storage, vendor, .git, credential, private key, backup, log, uploads dan public/storage; pengecualian eksplisit sesuai updater juga berlaku.
- Jangan mengikuti symlink/junction; deteksi case collision Windows/Linux dan Unicode path collision.
- Hentikan atau tandai scan tidak stabil bila file berubah saat pembacaan.
- Hosting-only bukan instruksi menghapus; lihat FR-12.

**AC:** perubahan satu byte terdeteksi; perubahan hanya mtime tidak disebut changed; permission denied bukan identical; hasil tidak lengkap tidak boleh 100% synced; scan cancel/resume tidak mencampur target; summary count dihitung dari data, bukan hardcode.

### FR-09 — Preflight (P0, R2)

Hasil terdiri dari PASS, WARNING, BLOCKED, UNKNOWN, NOT_APPLICABLE. Unknown pada syarat kritis memblokir deployment. Semua check menyebut evidence dan remediation.

Check minimum:

- Target/domain/root dan konektor cocok.
- Runtime version target dan predecessor cocok.
- Local file hashes tidak berubah sejak selection dibekukan.
- PHP dan extension memenuhi kebutuhan rilis; web/CLI dibedakan.
- Kesesuaian dependency lock/installed atau mismatch dijelaskan; jangan menganggap lock menjamin kompatibilitas PHP target.
- Test wajib lulus pada database terisolasi atau rilis diblokir sesuai policy.
- Build asset yang diperlukan tersedia dan sesuai rilis.
- Diff/manifest lengkap pada scope paket.
- Path dan ukuran paket memenuhi updater.
- Key/signature tersedia dan preview updater lulus.
- Migrasi teridentifikasi, klasifikasi risiko dan backup database tervalidasi bila diperlukan.
- Backup file, ruang target dan kemampuan pemulihan memadai.
- Maintenance/lock lain tidak sedang aktif.

**AC:** report terikat targetId + artifact hash + source hashes + capability snapshot; perubahan salah satu membatalkan report. Default usia maksimal untuk izin deploy: 15 menit, disertai recheck syarat volatil tepat sebelum apply. Blocker tidak dapat diabaikan oleh tombol umum; warning dapat disetujui dengan alasan tercatat. Test yang tidak aman tetap diblokir, bukan dilewati secara diam-diam.

### FR-10 — Test dan build aman (P0, R2)

- Test hanya terbuka setelah environment testing terpisah divalidasi melalui metadata aman dan persetujuan.
- Nama database berakhiran `_test` saja tidak cukup sebagai bukti isolasi.
- Tidak boleh memakai kredensial produksi atau koneksi tak teridentifikasi.
- Test yang dapat mengirim email, webhook atau job eksternal memerlukan adapter dummy/sandbox.
- Gunakan test yang relevan dan suite yang disyaratkan policy; output menyebut command dan cakupan.
- Build hanya tersedia bila manifest/script benar-benar ada; proyek saat ini tidak boleh diasumsikan mempunyai package.json.

**AC:** konfigurasi production, database sama, atau identity ambigu menolak eksekusi; test gagal tidak bisa memperoleh PASS; timeout dan partial suite tidak disebut lulus; build tidak menginstal dependency otomatis.

### FR-11 — Pembuat paket update (P0, R2)

- Paket kompatibel kontrak aktual `SystemUpdateService`, termasuk nama internal **SMANGUNLIB**; UI boleh bernama CELMS.
- Archive mempunyai `update.json`, daftar/checksum file, metadata rilis dan signature sesuai validator aktual.
- Target versi paket harus format tiga bagian yang diterima updater dan lebih baru dari target; jangan auto-bump tanpa review.
- Walau updater saat ini mengizinkan predecessor tidak dicantumkan, produk mewajibkan predecessor eksplisit untuk rilis terpandu.
- Allowed roots saat inspeksi: app, bootstrap, config, database, public, resources, routes. Daftar forbidden aktual harus menjadi kontrak yang diuji, bukan disalin lalu dibiarkan drift.
- `.env`, storage, vendor, composer manifests, installer-protected files dan path terlarang tidak ikut paket.
- Perubahan dependency diarahkan ke workflow full release; jangan diam-diam menghapus composer.lock dari selection dan menyebut paket lengkap.
- Paket file-only tidak mengklaim mendukung deletion, rename atomik, atau perubahan dependency jika updater belum mendukung.
- Snapshot file dibekukan sebelum signing; hasil memiliki checksum archive, ukuran dan reproducibility metadata.
- Archive divalidasi terhadap traversal, absolute path, symlink, duplicate/case collision, bomb/decompression limit dan entry berlebih.
- Batas awal mengikuti konfigurasi updater target; default kode saat inspeksi: 50 MiB compressed, 200 MiB extracted, 5.000 entries. Jangan menganggap seluruh target memakai default itu.

**AC:** preview menerima artifact pada sandbox yang memakai updater target; paket tidak bertanda tangan/tampered ditolak; file berubah saat packaging membatalkan artifact; selection tidak valid dijelaskan, tidak silently dropped; download mengembalikan byte dan checksum yang sama dengan artifact tersimpan.

### FR-12 — Kontrak signature dan perubahan berisiko (P0, R2)

- Implementasi yang diperiksa menggunakan `openssl_verify` dengan `OPENSSL_ALGO_SHA256` dan canonical JSON rekursif tanpa field signature; komentar algoritma bukan sumber kontrak tunggal.
- Signer wajib kompatibel key type dan canonicalization aktual. Jangan mengasumsikan Ed25519/RSA tertentu tanpa fixture dan pengujian end-to-end.
- Public key tepercaya berasal dari konfigurasi target, bukan dari ZIP.
- Private key tidak masuk project, frontend, export, log atau artifact; signing dilakukan adapter khusus, akses OS-protected, dengan konfirmasi.
- Rotasi key dan bootstrap public key adalah perubahan hosting tersendiri yang disetujui, bukan bagian implisit paket pertama.
- File deletion, dependency update dan migrasi destruktif memerlukan prosedur khusus; bila backend belum mendukung, status BLOCKED dengan alternatif yang aman.

**AC:** Node/signer dan PHP verifier memverifikasi fixture canonical yang sama; satu field metadata berubah membatalkan signature; key salah ditolak; private key tidak pernah dibaca lewat endpoint generik atau disimpan sebagai config JSON biasa.

### FR-13 — Dependency management (P1, R2)

- Tampilkan direct/transitive/dev, constraint, lock version, installed version jika tersedia.
- Outdated/audit menunjukkan waktu, sumber dan status koneksi.
- Advisory tidak sama dengan exploit terkonfirmasi; klasifikasikan severity dari sumber.
- Upgrade hanya di lingkungan lokal terisolasi dengan review diff serta test; perubahan major selalu langkah terpisah.
- Composer/npm scripts dan plugin dapat mengeksekusi kode; kebijakan izin eksplisit diperlukan sebelum install/update.

**AC:** internet mati tidak menampilkan “tidak ada kerentanan”; exit code audit yang menandakan temuan tidak diperlakukan sebagai parser rusak; tool hilang memberi tindakan koreksi; hosting tidak menjalankan update dependency melalui preset umum.

### FR-14 — Deployment terpandu (P0, R3)

- Gunakan mekanisme updater CELMS yang telah diperiksa; cPanel adalah transport/observasi, bukan alasan menulis ulang file sembarangan.
- Jalur apply remote belum dianggap tersedia sampai endpoint/CLI, auth, timeout dan status idempotennya diuji.
- Final confirmation menyebut domain, versi asal/tujuan, checksum, file count, migrasi, backup dan risiko.
- Satu deployment aktif per target; lock dashboard tidak menggantikan lock remote.
- Queue action memakai idempotency key; setiap retry write didahului status lookup.
- Lost response setelah apply menjadi `reconciliation_required`, bukan otomatis failed atau sukses.
- Jangan menganggap request yang timeout telah menghentikan eksekusi di server.
- Post-check minimum: metadata runtime/build, route smoke yang disepakati, health check dan error baru. Smoke test tidak memakai data pribadi atau membuat transaksi produksi tanpa skenario khusus.

**AC:** double-click tidak menggandakan apply; target drift setelah confirmation memblokir; lock konflik tidak diterobos; sukses hanya setelah post-check lulus; paket uploaded tapi belum applied berstatus terpisah; mode manual tetap tersedia bila connector write tidak didukung.

### FR-15 — Backup dan pemulihan (P0, R3)

- Pisahkan backup kode terpengaruh, database dan data upload.
- Backup tercatat dengan scope, artifact hash, ukuran, waktu dan uji keterbacaan.
- “Backup ada” tidak sama dengan “restore terbukti”; tingkat validasi ditampilkan.
- Migrasi memerlukan artifact database yang sesuai target dan format yang dapat dipulihkan; uji restore dilakukan di sandbox sebelum kebijakan mengizinkan produksi.
- File rollback menyingkirkan file baru yang dipasang jika kontrak pemulihan mendukungnya; jangan hanya menyalin file lama lalu mengklaim state identik.
- Migrasi yang sudah mulai berjalan membuat risiko database eksplisit walau file berhasil dipulihkan.
- Jangan jalankan `migrate:rollback` sebagai strategi generik.
- Maintenance yang dimiliki operasi lain tidak boleh dibuka otomatis.
- Target awal pemulihan kode ≤15 menit dan database ≤60 menit adalah objective operasional provisional; benchmark restore nyata wajib sebelum SLA. RPO bergantung backup tervalidasi terakhir, bukan selalu nol.

**AC:** restore kode diuji terhadap manifest sebelum/sesudah; backup salah target ditolak; corrupt backup menolak klaim recoverable; kegagalan DB restore menghasilkan manual recovery required; bukti restore berhasil tidak hanya berdasarkan file ZIP dapat dibuka.

### FR-16 — Error center dan log (P1, R1/R2)

- Ringkasan error dengan fingerprint, jumlah pada window scan, first/last seen dan lingkungan.
- Bounded tail, filter severity dan ukuran maksimum; full log bukan default.
- Stack trace dapat memuat path, SQL dan data pribadi: sanitasi sebelum persist/display/export.
- Jangan meneruskan pesan error mentah dari API remote ke browser.
- Jumlah “sejak scan” tidak boleh dilabeli total sepanjang waktu.

**AC:** fixture berisi token, password, auth header, email dan SQL parameter sensitif disamarkan; multiline/JSON/URL encoding diuji; output render memakai textContent; sumber yang tidak tersedia diberi label tanpa menghapus error lama.

### FR-17 — Audit, export dan retensi (P0, R1/R3)

- Audit event meliputi actor lokal, operationId, target, capability, confirmation, artifact hash, tahap, hasil dan waktu.
- Tanpa secret, session cookie, vault handle sensitif atau isi DB.
- Local audit bersifat best effort dan tidak disebut tamper-proof; hash chain dapat mendeteksi sebagian modifikasi tetapi tidak melindungi dari pemilik mesin yang menguasai seluruh key/data.
- Export JSON/CSV aman; cegah formula injection pada CSV.
- Retensi default usulan: job/log 30 hari, audit/metadata rilis 180 hari; artifact/backup tidak dihapus otomatis pada rilis awal. Pembersihan memerlukan preview dan persetujuan.

**AC:** restart tidak menghilangkan riwayat; disk penuh gagal dengan jelas; cleanup tidak menghapus satu-satunya backup aktif/terikat rilis tanpa konfirmasi khusus; export tidak menyertakan secret.

### FR-18 — Pengaturan dan keselamatan operasional (P0, R1)

- Pilih executable dan port; tampilkan versi config schema.
- Lihat connection mode, permissions, last probe dan cara mencabut akses.
- Diagnostik export hanya berisi informasi nonrahasia dengan preview.
- Tidak ada tombol “reset semua” tanpa lingkup dan confirmation.
- Berhenti server tidak menghapus data; start.cmd tetap menjadi jalur startup sederhana.

**AC:** pengaturan invalid tidak menimpa konfigurasi valid terakhir; secret tidak tersimpan pada localStorage; permission diturunkan membuat operasi write tidak tersedia segera setelah probe/reconnect.

## 10. Model data konseptual

| Entitas | Field utama | Aturan |
|---|---|---|
| Workspace | id, name, canonicalRoot, executableRefs | Root tervalidasi; tidak memuat secret |
| Target | id, domain, applicationRoot, connectorId | Identity dipakai semua report/artifact operation |
| Connector | id, type, credentialRef, capabilities, lastProbe | Hanya referensi secret, bukan nilai secret |
| Observation | id, targetId, source, level, observedAt, expiresAt, result | Immutable; fresh tidak ditentukan oleh waktu UI render |
| FileManifest | id, scope, entries, excluded, incomplete, digest | Hash byte; scope dinyatakan eksplisit |
| Job | id, kind, targetId, state, timings, exitCode, outputRef | Output dibatasi dan disanitasi |
| ReleaseDraft | id, predecessor, targetVersion, selectedManifest, notes | Mutable sampai frozen |
| PreflightReport | id, artifact/source digest, targetId, checks, expiresAt | Immutable; perubahan input invalidates |
| Artifact | id, sha256, size, manifest, signerRef, validation | Immutable, dapat diunduh ulang |
| Deployment | id, idempotencyKey, artifactId, targetId, state, checkpoints | Tidak bisa sukses tanpa post-check |
| Backup | id, targetId, scope, digest, createdAt, validation, retention | Dapat dikaitkan beberapa operation |
| AuditEvent | id, operationId, actor, action, safeDetails, time | Append oriented; bukan jaminan tamper-proof |

**Penyimpanan:** metadata persisten dan artifact dipisah dari source aplikasi. Pilihan JSON append-safe vs SQLite ditentukan melalui ADR sebelum implementasi persistence. Jangan menambah dependency tanpa persetujuan. Atomic write, migration schema, pemulihan file korup, serta locking wajib pada pilihan mana pun.

## 11. Kontrak API dan batas arsitektur

### 11.1 Arsitektur logis

Browser lokal → HTTP backend loopback → orchestrator → adapter lokal / connector hosting / signer / artifact store / audit store.

Backend tidak menerima remote URL atau path arbitrary dari browser. Target harus berasal dari konfigurasi tervalidasi. Adapter cPanel hanya mengekspos operasi yang dibutuhkan produk, bukan proxy UAPI generik.

### 11.2 Endpoint saat ini

- GET `/api/session`
- GET `/api/status`
- GET `/api/jobs`
- POST `/api/jobs` dengan action allowlist dan token sesi.
- GET `/api/versions`

Endpoint tersebut adalah baseline, bukan API deployment.

### 11.3 Kelompok API target — rancangan

- Workspace/targets: list, validate, probe.
- Observations/manifests: scan, status, compare, import/export.
- Jobs: start operation, poll, cancel.
- Releases: draft, freeze, preflight, build, sign, download.
- Deployments: preview, confirm, start, reconcile, recover.
- Backups/audit: inspect, validate, export.

Semua mutasi memakai CSRF/session protection, input schema, target binding dan operation ID. Response aman: `data`, `error.code`, `error.message`, `operationId`, `observedAt`. Endpoint operasi panjang mengembalikan 202 dan ID job; bukan menahan satu HTTP request hingga deployment selesai.

API final dan versioning ditetapkan saat implementasi; daftar rancangan ini bukan janji endpoint telah ada.

## 12. State machine dan invariants

### 12.1 Job

`queued → running → succeeded | failed | cancelled | timed_out | interrupted | unknown`.

Cancel request bukan konfirmasi proses berhenti. Status cancelled hanya setelah penghentian atau checkpoint cancellation terverifikasi.

### 12.2 Release

`draft → scanning → review_required → preflight_running → blocked | ready → building → signing → validating → artifact_ready`.

Perubahan source/selection/target setelah ready mengembalikan ke review_required. Build/sign/validation gagal tidak menghasilkan artifact_ready.

### 12.3 Deployment

`planned → awaiting_confirmation → locked → backing_up → uploading → remote_validating → applying_files → migrating(optional) → clearing_cache → verifying → succeeded`.

Cabang kegagalan: `failed_no_change`, `reconciliation_required`, `recovering_files`, `failed_recovered`, `manual_recovery_required`.

Tahap tersebut adalah model produk. Jika adapter updater hanya memberi operasi monolitik, UI tidak mengarang checkpoint internal; tampilkan “apply berjalan — tahap internal belum dilaporkan” dan rekonsiliasi dari bukti yang tersedia.

### 12.4 Invariants wajib

- Tidak ada remote write tanpa target terikat, artifact hash dan persetujuan.
- Tidak ada deployment sukses dari exit code upload saja.
- Tidak ada full sync jika scope tidak lengkap.
- Tidak ada database rollback sukses berdasarkan file rollback.
- Tidak ada credential diturunkan dari sesi browser ke backend secara diam-diam.
- Tidak ada lock release/maintenance release milik operasi lain.

## 13. Security dan privacy requirements

### 13.1 Ancaman yang diperhitungkan

Website berbahaya yang menyerang localhost; DNS rebinding; CSRF; input command injection; package/path traversal; symlink escape; compromised package; secret/log leakage; salah target; double apply; stale evidence; credentials revoked; proses child orphan; konektor provider memiliki hak terlalu luas.

### 13.2 Kontrol wajib

- Bind `127.0.0.1`; Host/Origin/Fetch Metadata validation; CSP ketat, no-store, nosniff dan anti-framing.
- Session token berentropi tinggi, rotasi saat restart; konstanta waktu membandingkan byte dengan validasi panjang byte; jangan hanya membandingkan jumlah karakter.
- Backend menolak command, URL, file path dan metode cPanel arbitrary.
- SSRF defense untuk konektor: explicit HTTPS host/port allowlist, redirect tidak diikuti ke tujuan arbitrary, private/link-local/metadata address ditolak kecuali target lokal yang secara eksplisit didesain; perubahan DNS/host harus divalidasi ulang.
- Credential handling melalui OS-protected store/adapter yang didukung. Jika belum tersedia, gunakan snapshot/manual mode; jangan membuat JSON plaintext password.
- Secret dilarang masuk chat, bundle frontend, localStorage, URL query, audit, artifact dan export.
- Key signing dipisah dari akses hosting; private key tidak diletakkan di repo.
- Rate limit dan concurrency limits, request body limit, output cap, bounded file scan dan timeout.
- Data directory local-only dengan permission yang sesuai; backup diperlakukan sebagai data sensitif dan tidak disajikan melalui static file server.
- Logout/revoke dan cleanup credential sementara diverifikasi bila connector menggunakannya; jangan membuat token full-access otomatis hanya untuk monitoring.
- Pemanggilan scripts/plugin package manager memerlukan kebijakan eksplisit.

**Batas keamanan:** tidak melindungi dari malware atau administrator lokal yang sepenuhnya menguasai komputer; jangan mengklaim isolasi setara sandbox OS hanya karena server loopback.

## 14. Non-functional requirements

- Node.js runtime didukung dan diverifikasi; minimum versi formal ditetapkan setelah inventaris API. Versi yang saat ini terpasang tidak otomatis menjadi minimum produk.
- Tidak ada ketergantungan wajib pada database CELMS untuk dashboard boot.
- Internet putus tidak menghalangi pemantauan lokal.
- Default polling status lokal 30 detik; job aktif 2 detik; hosting on-demand/cache minimal 60 detik; hentikan polling agresif di tab tidak aktif.
- Scan besar memakai job, pagination/batching, bounded memory dan cancel; limit awal configurable setelah benchmark, bukan unlimited read.
- Durasi operasi dan error category diinstrumentasi lokal; tidak ada telemetry eksternal tanpa opt-in.
- Atomic persistence dan restart recovery; artifact immutable diverifikasi sebelum dipakai.
- UI error tidak memaparkan stack/secret; detail teknis tersaring tersedia untuk diagnosis.
- Dependensi baru dievaluasi lisensi, pemeliharaan, biaya dan kompatibilitas Windows.
- Source utama CELMS tidak berubah saat dashboard sekadar start/scan.

## 15. Strategi pengujian dan acceptance matrix

| Kelompok | Skenario minimum |
|---|---|
| Unit | Versi 1.1/1.1.0, build string, stale evidence, comparison incomplete, canonical JSON, checksum, exclusion, redaction |
| API security | Foreign Host/Origin, missing/invalid token, multibyte token, oversize body, schema invalid, arbitrary action/path/URL |
| Filesystem | Traversal, junction/symlink, case collision, unreadable, file berubah saat scan, disk penuh, invalid archive |
| Process | Tool tidak ada, exit nonzero, stdout/stderr besar, timeout, cancel child tree, port conflict, restart/interrupted |
| Hosting | DNS/TLS gagal, 401/403/429/5xx, session expired, revoked permission, domain root mismatch, redirect target salah |
| Package integration | ZIP valid diterima PHP updater target, metadata tamper, payload tamper, key salah, forbidden files, cap ukuran/entry |
| Database/test | Target production ditolak, identitas ambigu ditolak, sandbox test lulus, destructive migration memerlukan policy khusus |
| Deployment | Double request, upload timeout ambigu, lock conflict, source drift, crash sebelum/sesudah apply, post-check gagal |
| Restore | File lama dipulihkan, file baru dibersihkan jika didukung, backup corrupt/wrong target ditolak, DB restore rehearsal |
| UI/E2E | Semua navigasi, empty/loading/error/stale, pencarian, keyboard, confirm/cancel, state setelah reload, desktop/mobile |
| Privacy | Secret fixture tidak muncul pada UI/log/archive/export/URL; CSV formula injection |
| Persistence | Restart, data corrupt, migration schema, concurrent write, operation reconciliation |

Test mock digunakan untuk kontrak dan fault injection, bukan pengganti pengujian cPanel/updater aktual. Test yang menyentuh hosting harus memakai staging/test target atau read-only yang disetujui. Restore dan migration tidak diuji pertama kali pada produksi.

### 15.1 Definition of Done tiap fitur

- Requirement dan AC ditautkan ke test atau prosedur UAT.
- Bukti RED/GREEN untuk perilaku baru sesuai workflow proyek.
- Test relevan lulus; regresi dan keamanan sesuai dampak.
- Tidak ada perubahan dependency/hosting di luar persetujuan.
- UI diuji pada data nyata yang aman serta skenario error.
- Output dan dokumentasi menyebut keterbatasan yang tersisa.
- Jika melibatkan write remote, verify hasil lewat read-back/checksum/status target.
- Tidak mengklaim selesai hanya karena file dibuat atau tool mengembalikan accepted.

## 16. Roadmap dan gerbang rilis

### M0 — Bekukan baseline dan keputusan

Inventaris ulang executable, code updater, target domain, hosting capability, keamanan test dan key signing. Pilih desain persistence dan connector melalui ADR. Belum ada remote write.

**Exit:** fakta tervalidasi, pertanyaan blocking mempunyai owner/keputusan, baseline suite lulus.

### M1 — R1: dashboard harian yang andal

FR-01 sampai FR-06 baseline, FR-04 persistence, FR-05 server terkelola, FR-17/18, hardening dan error states. Tetap snapshot hosting jika connector belum siap.

**Exit:** restart-safe, offline-safe, proses aman, tidak ada secret leakage, UAT mulai kerja lokal lulus.

### M2 — R2a: comparison dan connector read-only

FR-07/08, evidence model, runtime metadata bila disetujui, file manifest dan drift. Tidak mengubah hosting.

**Exit:** target terikat, snapshot/fresh tidak tertukar, perbandingan lengkap dan parsial jujur, provider/API path teruji.

### M3 — R2b: preflight dan paket bertanda tangan

FR-09 sampai FR-13, artifact store dan compatibility suite terhadap updater.

**Exit:** fixture Node/signer ↔ PHP lulus; forbidden files tidak lolos; package siap manual install pada staging; test isolation terbukti.

### M4 — R3: staging deployment dan pemulihan

FR-14/15, lock, idempotency, crash recovery, backup/restore rehearsal dan post-check.

**Exit:** simulasi deployment gagal dan restore berhasil pada staging; jalur apply terautentikasi tervalidasi; approval model lulus UAT.

### M5 — Pilot produksi terbatas

Satu rilis risiko rendah, tanpa migrasi destruktif, backup telah direhearsal, operator hadir dan pemulihan tersedia.

**Exit:** verifikasi hasil produksi, audit lengkap, evaluasi waktu kerja dan perbaikan temuan sebelum otomatisasi lebih jauh.

**Estimasi kalender tidak ditetapkan pada PRD ini.** Estimasi dilakukan setelah M0, berdasarkan capability connector, kontrak updater dan kapasitas implementasi. Milestone adalah gerbang kualitas, bukan janji tanggal.

## 17. Backlog prioritas dan dependensi

| ID | Item | Fase | Dependensi | Bukti selesai |
|---|---|---|---|---|
| B01 | Reklasifikasi status evidence dan label Git entries | R1 | Baseline | Unit/UI cases |
| B02 | Persistence job/audit + recovery | R1 | ADR persistence | Restart/crash tests |
| B03 | Process runner Windows child-tree safe | R1 | B02 | Ownership/cancel E2E |
| B04 | Workspace/executable settings | R1 | B02 | Validation tests |
| B05 | Managed local server | R1 | B03/B04 | Port conflict + stop tests |
| B06 | Connector capability dan auth decision | R2a | M0 | Probe aktual read-only |
| B07 | File manifest/diff scoped | R2a | B04/B06 | Hash/exclusion/collision tests |
| B08 | Runtime release metadata contract | R2a | Persetujuan perubahan CELMS | Local/staging response tests |
| B09 | Safe test environment | R2b | Target DB sandbox | Isolation + external effects tests |
| B10 | Preflight invalidation | R2b | B07/B08/B09 | Drift/stale blocker tests |
| B11 | Updater contract fixtures + signer | R2b | Key policy dan source updater | PHP integration preview |
| B12 | Package builder/artifact store | R2b | B10/B11 | Valid ZIP + tamper cases |
| B13 | Backup verification dan restore rehearsal | R3 | Staging dan storage policy | Restore evidence |
| B14 | Remote apply adapter/idempotency | R3 | B06/B12/B13 | Staging crash/reconcile suite |
| B15 | Deployment wizard/post-check | R3 | B14 | UAT staged release |
| B16 | Diagnostics/log grouping/export | R1/R2 | Redaction/persistence | Privacy/E2E suite |
| B17 | Pilot produksi | R3 | Semua gate M4 | Operator approval + read-back |

## 18. Risiko dan mitigasi

| Risiko | Dampak | Mitigasi/gate |
|---|---|---|
| MCP registered tetapi unreachable | Monitoring gagal | Capability probe; snapshot fallback, jangan connected palsu |
| Vault dianggap API backend | Kebocoran/ketergantungan rapuh | Pisahkan browser assisted dengan connector mandiri |
| Metadata versi sama, file berbeda | Rilis salah | Evidence levels + file manifest |
| PHP panel berbeda dengan CLI | Build/migrasi gagal | Probe terpisah dan compat test |
| Source updater berubah | Paket ditolak/berbahaya | Versioned contract fixtures dan preview target |
| Default versi tidak ikut berubah sesudah apply | Identitas rilis keliru | Gate runtime metadata dan post-check; audit cara updater memperbarui versi |
| Test menyentuh produksi | Kehilangan data | Isolasi wajib; unknown blocked |
| Migrasi irreversible | Tidak bisa full rollback | Expand/contract migration, backup rehearsal, manual recovery plan |
| Timeout setelah write | Double apply | Idempotency + reconcile; no blind retry |
| Resource cPanel terbatas | Scan lambat/rate limit | Batching/cache/backoff; scope kecil |
| Secret pada log/backup | Kebocoran data | Sanitasi sebelum persist; backup tidak dipublikasikan |
| Scan Windows/Linux mismatch | Path tertimpa | Collision detection, canonical relative path |
| Token privilege terlalu luas | Dampak compromise besar | Read-only operasi, local protections; jangan mengklaim token scoped bila provider tidak mendukung |
| Disk lokal/hosting penuh | Artifact/pemulihan rusak | Pre-check kapasitas, atomic write, no partial artifact_ready |
| Tidak ada staging | Restore/deploy tidak terbukti | Blokir remote-write readiness sampai sandbox tersedia |

## 19. Keputusan terbuka dan owner

Owner berikut adalah peran usulan, bukan penugasan eksternal atau persetujuan yang sudah diberikan.

| ID | Pertanyaan/keputusan | Owner usulan | Gate |
|---|---|---|---|
| D01 | Connector otomatis: bridge MCP resmi tersedia atau API langsung? | Pemilik + implementer | Sebelum R2 online |
| D02 | Penyimpanan credential yang didukung di Windows | Implementer, disetujui pemilik | Sebelum credential persistence |
| D03 | Runtime version endpoint atau adapter terbatas, termasuk autentikasi | Pemilik + maintainer CELMS | Sebelum klaim runtime verified |
| D04 | Penetapan versi/build dan identitas CELMS vs SMANGUNLIB | Pemilik | Sebelum package builder |
| D05 | Signing key yang cocok dengan verifier, lokasi private key dan rotasi | Pemilik + implementer | Sebelum signed release |
| D06 | Staging target dan database testing benar-benar terisolasi | Pemilik | Sebelum test/deployment write |
| D07 | Jalur apply remote dan status lookup yang tersedia | Maintainer + implementer | Sebelum R3 |
| D08 | Cara updater menyimpan effective version sesudah install | Maintainer | Sebelum post-check release |
| D09 | Kapasitas, retensi backup, RPO/RTO berdasarkan restore rehearsal | Pemilik | Sebelum migrasi produksi |
| D10 | Format persistence dan recovery schema | Implementer | Sebelum R1 persistence |
| D11 | Kebijakan deployment dengan warning dan test coverage wajib | Pemilik | Sebelum preflight production |
| D12 | Dukungan remote hash/SSH serta biaya API | Provider + implementer | Sebelum scan besar |

Keputusan yang belum selesai tidak menghalangi pembuatan UI read-only, tetapi menghalangi label “siap produksi” pada operasi yang bergantung padanya.

## 20. Checklist penerimaan pemilik

### R1

- [ ] Saya bisa membuka dashboard ketika CELMS error.
- [ ] Saya melihat tool hilang dan langkah koreksinya.
- [ ] Saya bisa start/stop server lokal tanpa menyentuh proses aplikasi lain.
- [ ] Riwayat tetap ada setelah dashboard restart.
- [ ] Tidak ada password/token/data anggota yang tampil atau ter-export.

### R2

- [ ] Saya tahu data hosting fresh, stale atau snapshot.
- [ ] Saya dapat melihat file changed/local-only/hosting-only dan scope yang belum diperiksa.
- [ ] Saya memahami blocker sebelum membuat paket.
- [ ] Paket berisi file yang saya setujui dan diterima updater staging.
- [ ] Perubahan dependency dan file deletion tidak diam-diam dilewatkan.
- [ ] Signature dan artifact checksum dapat diverifikasi ulang.

### R3

- [ ] Saya melihat domain, versi, checksum, migrasi dan backup sebelum menyetujui deployment.
- [ ] Saya tidak bisa menerapkan paket ke target berbeda secara tidak sengaja.
- [ ] Koneksi putus tidak memicu deployment ganda.
- [ ] Saya dapat mengetahui tahap terakhir yang terverifikasi.
- [ ] Restore telah diuji pada staging, bukan sekadar tersedia tombolnya.
- [ ] Saya melihat perbedaan pemulihan kode dan database.
- [ ] Rilis baru hanya diberi status sukses setelah post-check.

## 21. Kebijakan perubahan PRD

Perubahan scope, connector, format paket, signing, safety gate atau strategi database harus menghasilkan revisi PRD/ADR dan memperbarui test terkait. Keputusan mengurangi gate keselamatan tidak boleh disisipkan sebagai perubahan UI kecil.

Prioritas pelaksanaan pertama: **M0 → R1 hardening → perbandingan file → preflight → paket tervalidasi**. Deployment produksi adalah hasil setelah fondasi tersebut terbukti, bukan tombol pertama yang dibangun.
