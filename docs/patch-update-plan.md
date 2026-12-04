# Rencana Patch ZIP CELMS

Status: tahap 1–6 sudah diimplementasikan dan diuji lokal. Hosting diperiksa read-only; bootstrap belum dipasang di hosting.

## Hasil yang dituju

Dev Center membuat ZIP perubahan kode. Operator mengunggahnya melalui System Update CELMS di hosting, memeriksa preview, lalu memasang. Tidak diperlukan koneksi tulis cPanel dari Dev Center.

## 1. Verifikasi updater dan patokan rilis

- Identifikasi versi/build yang benar-benar berjalan di hosting dan implementasi updaternya melalui pemeriksaan read-only atau snapshot terbaru.
- Veriksa konfigurasi public key, kemampuan upload ZIP, batas ukuran, izin tulis aplikasi, serta cache dan maintenance di hosting.
- Simpan snapshot kode hosting dan manifest SHA-256 sebagai baseline pertama. Snapshot lama tidak otomatis dianggap identik dengan hosting saat ini.
- Audit upload -> preview -> install, terutama kesesuaian disk penyimpanan paket, lock antar-request, dan verifikasi ulang paket saat install.
- Jika hosting belum memiliki updater yang kompatibel, siapkan paket bootstrap terpisah untuk pemasangan manual sekali melalui cPanel.

## 2. Kontrak paket dan versi

- Gunakan format updater yang ada: update.json di root ZIP dan file aplikasi dengan path relatif aslinya.
- Sertakan nama aplikasi SMANGUNLIB, previous_version wajib, version baru berformat x.y.z, deskripsi, kebutuhan PHP, status migrasi, peta SHA-256 file, dan signature.
- Tambahkan identitas baseline/build dan hash file sebelum perubahan untuk menolak patch pada kode hosting yang sudah berbeda, meskipun nomor versinya sama.
- Gunakan algoritme dan canonical JSON yang sama dengan verifier PHP. Implementasi saat ini memakai openssl_verify dengan SHA-256; jangan mengandalkan komentar algoritme di file.
- Tentukan penyimpanan identitas versi terpasang yang persisten dan dapat di-rollback. Riwayat update saja tidak cukup: currentVersion saat ini membaca config/env dan belum terlihat diperbarui setelah install.
- Pertahankan kompatibilitas paket lama yang valid; aturan tambahan memakai versi format yang jelas.

## 3. Pembuat patch lokal

- Bandingkan snapshot kandidat rilis dengan baseline berdasarkan hash, termasuk file baru dan perubahan yang belum tercatat Git.
- Bekukan kandidat ke staging agar perubahan saat proses build tidak mengubah isi paket.
- Ikuti allowlist dan batas ukuran updater; tolak .env, storage, vendor, public/storage, berkas rahasia, dan perubahan dependensi Composer.
- Tahap pertama mendukung tambah/ubah file. Deteksi penghapusan/rename dan hentikan build dengan penjelasan sampai operasi hapus didukung secara eksplisit.
- Jangan memasukkan tests, cache, log, database dump, atau key ke ZIP runtime.
- Simpan private key di lokasi privat di luar repository dan ZIP. Hosting hanya menerima public key melalui konfigurasi sekali.
- Hasil build: ZIP bertanda tangan, checksum ZIP, dan ringkasan perubahan di direktori rilis yang sudah digunakan Dev Center.

## 4. Integrasi Dev Center

- Tambahkan menu Patch Update: pilih baseline, versi tujuan, deskripsi, dan lihat file tambah/ubah serta operasi yang belum didukung.
- Alur: Periksa perubahan -> Validasi kandidat -> Buat ZIP -> Unduh paket.
- Tampilkan status pengujian untuk kandidat yang sama, ukuran, checksum, versi asal/tujuan, dan instruksi upload singkat.
- Sediakan perintah CLI builder yang sama agar hasil tidak bergantung pada UI.
- Pembuatan ZIP tidak mengubah baseline dan tidak menandai hosting sudah diperbarui.

## 5. Pemasangan di hosting

- Preview memverifikasi signature, checksum, baseline, versi, PHP, lokasi file, batas ekstraksi, dan kesiapan filesystem.
- Saat install, ulangi validasi sebelum menulis, ambil lock, backup file, aktifkan maintenance, pasang, bersihkan cache, dan periksa kesehatan aplikasi.
- Catat versi berhasil hanya setelah pemeriksaan selesai; uji pembacaan versi melalui request baru.
- Kegagalan patch kode memulihkan file lama dan menghapus file baru yang sudah terpasang sebagian; uji juga kegagalan rollback.
- Migrasi memerlukan backup database yang diverifikasi. Rollback file tidak boleh dilaporkan sebagai rollback database; kegagalan migrasi memerlukan jalur pemulihan khusus.

## 6. Pengujian dan simulasi

- Uji builder: tanpa perubahan, tambah/ubah, file terlarang, traversal/symlink, penghapusan, versi tidak valid, key salah, perubahan sumber saat build, dan hasil signature Node/PHP.
- Uji integrasi builder -> ZIP -> updater PHP pada salinan aplikasi dan database MySQL tes, tanpa menyentuh hosting.
- Uji file dimodifikasi setelah preview, baseline berbeda, copy parsial, cache gagal, lock paralel, versi persisten, dan rollback.
- Uji UI Dev Center dan jalankan suite PHP serta Node yang relevan. Uji akhir suite PHP penuh dengan memori 512 MB dan OpenSSL tersedia.
- Dua tes installer yang membutuhkan database terpisah tetap dilaporkan sebagai skipped jika prasyaratnya belum disediakan.

## 7. Pemakaian pertama dan baseline berikutnya

- Buat patch kode pertama tanpa migrasi untuk perubahan lokal yang sudah diverifikasi terhadap baseline hosting terbaru.
- Operator melakukan upload dan pemasangan di hosting setelah meninjau paket.
- Verifikasi versi, hash file yang dipasang, halaman utama, login, katalog, dan log error.
- Setelah pemasangan terverifikasi, simpan hasil sebagai baseline berikutnya. Jika verifikasi belum tersedia, status tetap paket dibuat/belum dikonfirmasi terpasang.

## Batas tahap pertama

- Fokus pada kode aplikasi dan aset statis public yang diizinkan updater.
- Cover unggahan berada di storage dan tidak masuk patch kode. Transfer media direncanakan terpisah, dengan deteksi konflik dan tanpa menimpa file hosting secara otomatis.
- Tidak ada penimpaan database lokal ke produksi, perubahan dependensi, atau sinkronisasi dua arah otomatis.

## Kriteria selesai

Operator dapat membuat ZIP dari Dev Center, mengunggahnya ke updater yang kompatibel, melihat preview yang akurat, memasang pada baseline yang cocok, memverifikasi versi baru, dan membuat patch berikutnya dari baseline yang telah dikonfirmasi. Pengujian kegagalan membuktikan pemulihan file, bukan hanya instalasi sukses.


## Hasil pelaksanaan 2 November 2026

- Snapshot cPanel terbaru: `hosting-20261102-verified-read`, 463 berkas diunduh tanpa menulis ke hosting. Baseline kode `hosting-20261102-code-baseline` berisi 462 berkas setelah konfigurasi PHP hosting dikecualikan.
- Hosting memakai konfigurasi versi 1.1.0, cache file, belum memiliki public key dan dukungan baseline/persistensi versi. Pemeriksaan ini bukan bukti bahwa bootstrap sudah terpasang.
- Builder RSA/SHA-256 dan CLI, API, menu Patch Update, validasi kandidat, unduh ZIP, snapshot baseline, dan pemeriksaan drift tersedia.
- Public key fallback: `storage/app/update-public.pem`; `UPDATE_PUBLIC_KEY` tetap memiliki prioritas bila terisi. Private key berada di direktori data privat Dev Center, bukan repository atau paket.
- Updater memakai file lock, backup unik beserta indeks hash, salinan paket beku, versi persisten, pemeriksaan kesehatan, dan pemulihan file/versi.
- Hasil akhir suite PHP: 285 tes, 1.261 assertions, 2 skipped (283 lolos, 0 gagal). Dua tes installer memerlukan database terpisah. Validasi memakai memori 512 MB dan MySQL tes port 13308; hash kode dan input tes diperiksa sebelum/sesudah.
- Suite Dev Center: 179 tes lolos, 0 gagal. Pengujian UI membuktikan preview, build, dan unduh ZIP simulasi; checksum unduhan diverifikasi.
- Paket simulasi ditandai `SIMULASI LOKAL — jangan dipasang di hosting`. Baseline hosting lama tetap memblokir build sampai bootstrap dan key terkonfigurasi.

## Penggunaan CLI

Jalankan dari `D:/Project/celms-dev-center`:

```powershell
# Sekali saja; tidak menimpa key yang sudah ada.
node scripts/patch.mjs keygen

# Ambil baseline kode dari hosting secara read-only setelah bootstrap terpasang.
node scripts/patch-hosting.mjs --id hosting-after-bootstrap-20261102

# Uji kandidat. Jalankan saat tidak ada proses tes lain memakai database yang sama.
node scripts/patch.mjs validate --source D:/Project/celms-prod

# Periksa perubahan, kemudian buat paket dari kandidat yang lulus validasi.
node scripts/patch.mjs inspect --source D:/Project/celms-prod --baseline hosting-after-bootstrap-20261102
node scripts/patch.mjs build --source D:/Project/celms-prod --baseline hosting-after-bootstrap-20261102 --version 1.1.1 --description "Perbaikan katalog dan landing"
```

Default data: `%LOCALAPPDATA%/CELMS-Dev-Center/data/patches`. Opsi `--data` atau `CELMS_PATCH_DATA` dapat menentukan lokasi lain. `CELMS_PATCH_PRIVATE_KEY` menentukan lokasi key bila tidak memakai default. Key default dibuat melalui `keygen`; jangan menghasilkan key baru setelah hosting dikonfigurasi tanpa memperbarui public key hosting.

Untuk snapshot rilis lokal yang sudah diekstrak:

```powershell
node scripts/patch.mjs baseline --source D:/Project/celms-releases/NAMA-RILIS/application --id baseline-rilis --version 1.1.0
```

Baseline lokal tidak diklaim sebagai observasi hosting. `--allow-untested yes` hanya untuk fixture/simulasi CLI; status paket tetap menunjukkan tes belum diverifikasi. UI mewajibkan hasil tes kandidat yang cocok sebelum build. Perubahan kode atau input tes membatalkan bukti validasi lama.

Bootstrap sekali: `D:/Project/celms-releases/updater-bootstrap/celms-updater-bootstrap.zip`. Ikuti `INSTALL.txt` di folder yang sama; ZIP ini dipasang manual melalui cPanel, bukan diunggah ke System Update. Pembuat bootstrap: `node scripts/patch-bootstrap.mjs`.

Protokol snapshot cPanel membaca byte menggunakan ISO-8859-1 → UTF-8 lalu memulihkan Latin-1, dengan `update_html_document_encoding=0`. Jangan membiarkan cPanel mengubah deklarasi encoding HTML: ukuran/hash file dapat berubah walaupun sumber hosting tidak berubah. `.env` hanya diperiksa sementara untuk metadata yang diperlukan; isinya tidak disimpan ke snapshot.

Tahap 7 belum dijalankan: tidak ada pemasangan patch atau perubahan database/konfigurasi hosting.


## Aktivasi hosting — 2 November 2026

Bootstrap dipasang oleh agen atas instruksi operator. Backup database ZIP diverifikasi checksum sebelum pemasangan, disertai salinan file asli. Runtime hosting PHP 8.5.12 berhasil memverifikasi signature dan baseline paket uji tanpa memasang paket uji. Tiga file updater dan public key terpasang; optimize:clear selesai, maintenance selesai, dan cron sementara sudah dihapus.

Backup privat hosting: `/home/sma1nguntoronadi/celms-updater-bootstrap-20261102061807/`. Bukti pemasangan, verifikasi, dan cleanup lokal: `D:/Project/celms-prod-private/bootstrap-deployment/`.

Halaman utama, login, dan OPAC mengembalikan HTTP 200 setelah pemasangan. Baseline aktif terbaru: `hosting-after-bootstrap-20261102`; public key cocok dengan signing key lokal. Paket simulasi diarsipkan dari daftar aktif. Patch kode nyata `patch-1-1-1-22d258544ca3` (19 file, versi 1.1.0 → 1.1.1) sudah dibuat dan diverifikasi terhadap snapshot hosting terbaru, tetapi belum dipasang ke hosting.


## Konfirmasi pemasangan patch 1.1.1

Operator memasang patch 1.1.1. Snapshot read-only `hosting-after-update-20261102-111` mengonfirmasi versi persisten 1.1.1 dan digest kode `b573323d724cc90e6bf0546d9e721c279cac84457dd5a986fc6182526f7fbf70`, identik dengan kandidat lokal yang lulus tes. Halaman utama, login, dan OPAC merespons HTTP 200. Dev Center menampilkan pemasangan terverifikasi berdasarkan kecocokan versi dan hash pada observasi hosting, bukan hanya pernyataan operator. Baseline baru tersedia untuk patch berikutnya.
