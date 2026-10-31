# Release Registry Audit

Tanggal audit: 2026-10-31. Read-only. Sumber: `D:\Project\celms-releases`, `D:\Project\celms-prod`, snapshot cPanel live.

## 1. Sumber yang diaudit

| Sumber | Isi | Status bukti |
|---|---|---|
| `celms-releases/20261020-173849/` | `application/` (Laravel lengkap), `celms-cpanel-install-20261020.zip` (39 916 623 byte), dump DB historis, `release-manifest.json` | manifest ada, schema 1 |
| `D:\Project\celms-prod` | repo git, HEAD `38d3520`, 3 commit | commit terbaca, tidak ada tag rilis |
| Hosting live | `admin.websitesekolah1.my.id:2083`, app root `/home/sma1nguntoronadi/public_html/perpus.smanegeri1nguntoronadi.sch.id` | snapshot cPanel 5 berkas, fresh |
| Git tag | tidak ada tag rilis di `celms-prod` | — |

## 2. Inventaris registry

| Field | Nilai | Verdict |
|---|---|---|
| Release ID | `20261020-173849` | ada |
| Semantic version | `1.1` | dari manifest |
| Build | `1000` | dari manifest |
| Commit SHA | `null` | **tidak terbukti** (artefak dibangun sebelum riwayat git repo) |
| Build timestamp | `2026-09-14` (`release_date` manifest) | ada, bukan waktu build artefak |
| Artifact checksum | `celms-cpanel-install-20261020.zip` · sha256 `a6b3629e…cbe8` | `declared` (hash 39 MB tidak dihitung ulang pada audit ini) |
| File hash manifest | 5/5 berkas `application/` cocok dengan manifest | `verified` |
| Approval status | `approved: false`, `approved_by: null`, `approved_at: null` | **UNVERIFIED** |
| Release channel | tidak dicatat manifest | `unverified` |
| Deployment compatibility | tidak dicatat manifest | `null` |

Kesimpulan registry: **1 rilis, 0 approved, 1 unverified**. `latestApproved = null` → versi tersedia = UNKNOWN.

## 3. Identitas produksi lokal

| Bukti | Nilai |
|---|---|
| Commit HEAD | `38d3520` (`fix(public): selaraskan tanggal berita dan versi aset PWA`) |
| Versi config | `1.1` (default `APP_VERSION`) |
| Build | `1000` |
| Fingerprint vs rilis `20261020-173849` | **2/5 cocok** (`config/version.php`, `public/index.php`) |
| Berkas berbeda | `composer.json`, `composer.lock`, `routes/web.php` |
| Verdict | **UNVERIFIED** — commit build rilis tidak tercatat, dan 3/5 berkas berbeda |

Catatan: commit workspace (`38d3520`) bukan identitas rilis. Repo lokal punya riwayat sendiri setelah artefak dibangun, sehingga kecocokan versi `1.1` tidak membuktikan build yang sama.

## 4. Identitas hosting live

| Bukti | Nilai |
|---|---|
| Snapshot | `2026-10-31T16:36:12Z`, koneksi OK, FRESH |
| Metode | UAPI read-only `DomainInfo::list_domains` + `Fileman::get_file_content` ×5 |
| App root | `/home/sma1nguntoronadi/public_html/perpus.smanegeri1nguntoronadi.sch.id` (level `composer.json`) |
| Fingerprint vs rilis `20261020-173849` | **3/5 cocok** (`config/version.php`, `public/index.php`, `routes/web.php`) |
| Berkas berbeda | `composer.json`, `composer.lock` |
| Verdict | **UNVERIFIED** — 3/5 sampled, rilis juga belum approved |

Perbandingan live vs produksi lokal: **4/5 sama**. Satu-satunya perbedaan adalah `routes/web.php`:
live `b25a4ea1…` (sama dengan rilis) sedangkan lokal `326d3d62…` (berbeda dari rilis maupun live).
Jadi drift `routes/web.php` ada di **salinan lokal**, bukan di hosting live.

### Koreksi pasca-audit (WAJIB dibaca)

Audit sebelumnya melaporkan live "0/5 cocok, composer.json 607 byte, aplikasi berbeda". Itu **salah** dan berasal dari bug collector: `Fileman::get_file_content` mengembalikan **teks biasa**, tetapi collector men-decode base64 → hash dihitung dari byte sampah (607 = hasil decode 3055 karakter). Setelah decoder diperbaiki (teks apa adanya; base64 hanya bila payload benar-benar round-trip), ukuran berkas live sama dengan aslinya (`composer.json` 3055 B, `config/version.php` 1671 B) dan hasilnya 3/5 cocok dengan rilis.

Kesalahan kedua: `CELMS_CPANEL_APP_ROOT` sempat menunjuk `…/public` (tidak ada `composer.json` di sana). Root yang benar adalah direktori induk yang memuat `artisan` + `composer.json`.

## 5. Snapshot historis INVALID

| Snapshot | Alasan | Tindakan |
|---|---|---|
| `2026-10-31T22:15:00+07:00` | kelima hash identik dengan `D:\Project\celms-prod`, bukan pembacaan live; setelah collector aktif, live menghasilkan hash berbeda (`composer.json` 607 vs 3055 byte) | ditandai INVALID di `release-snapshot-invalidations.json`, tidak dihapus, tidak dipakai untuk perbandingan aktif |

Bukti pendukung: snapshot itu masuk lewat commit `99f9b16` sebelum collector cPanel aktif; verifikasi independen dilakukan dengan fetch ulang `composer.json` via UAPI (hash `696502672dcf…` = hash di snapshot pasca-aktivasi, bukan hash lokal `f918b6e5…`).

## 6. Kebutuhan untuk menaikkan status (bukan dikerjakan)

1. Manifest rilis harus mencatat `commit` asal build.
2. Rilis harus diberi `approved: true` + `approved_by` + `approved_at` oleh founder.
3. Aplikasi live harus dapat menunjukkan identitas deployment (header rilis bertanda tangan atau manifest deployment di dalam app), agar live bisa VERIFIED tanpa menebak dari 5 berkas.
4. Artefak ZIP perlu di-hash ulang saat approval (39 MB, sekali jalan).
