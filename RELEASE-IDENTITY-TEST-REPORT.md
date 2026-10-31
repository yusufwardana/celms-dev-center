# Release Identity V2 — Test Report

Tanggal: 2026-10-31 · Workspace `D:\Project\celms-dev-center` · Baseline `f8cd0bc`

## 1. Hasil suite

```
node --test *.test.mjs
tests 129 · pass 129 · fail 0
```

Rincian: 109 test V1 (Release Monitor + gate + refresh + collector + server/API/instances) tetap PASS, ditambah 20 test baru:

| Berkas | Test | Cakupan |
|---|---|---|
| `release-registry.test.mjs` | 9 | inventory, approval tanpa approver, artifact checksum mismatch, file manifest tampered, direktori tanpa manifest, pemilihan latest approved berdasarkan waktu approval, sampledMatches hanya berkas allowlist, snapshot invalid dikenali, invalidation file hilang |
| `release-identity.test.mjs` | 11 | live 5/5 tetap UNVERIFIED, live mismatch, snapshot invalid → STALE, snapshot kedaluwarsa → STALE, tanpa snapshot → UNKNOWN, latestApproved mengabaikan rilis unapproved, mismatch UNKNOWN + drift terpisah, lokal OUTDATED + update AVAILABLE, lokal UP_TO_DATE, tanpa rilis approved → UNKNOWN, vocabulary status lengkap |

## 2. Bukti runtime

- `GET /api/release-identity` → 200, registry 1 rilis (0 approved), invalidations `present`.
- Dashboard menampilkan 7 baris jawaban (versi tersedia, lokal, live, update lokal, update live, drift, mismatch) dengan status + bukti + alasan.
- Freshness dashboard: `snapshot 31/10/2026 23.24.15 · pemeriksaan terakhir 23.24.14 · koneksi OK · FRESH`.
- Screenshot: `docs/evidence/release-identity-v2.png`.
- Scheduler tetap 300000 ms; tick otomatis terbukti pada V1 (`timer` run 16:09:10Z).

## 3. Verdict per acceptance criterion

| # | Kriteria | Verdict | Bukti |
|---|---|---|---|
| 1 | `start.cmd` menjalankan Dev Center + scheduler konsisten | **PASS** | `start.cmd` menetapkan `CELMS_CPANEL_ENV_FILE`, `CELMS_RELEASES_ROOT`, `node server.mjs < NUL`, peringatan bila secret absen |
| 2 | Audit snapshot historis yang salah memakai hash lokal | **PASS** | `RELEASE-REGISTRY-AUDIT.md` §5, bukti hash lokal vs live |
| 3 | Snapshot INVALID ditandai tanpa dihapus | **PASS** | `release-snapshot-invalidations.json` (observedAt 22:15+07:00, alasan, bukti, commit `99f9b16`); berkas lama tetap di riwayat git |
| 4 | Snapshot INVALID tidak dipakai untuk perbandingan aktif | **PASS** | `identifyLiveRelease()` → STALE + `candidate: null`; test khusus |
| 5 | Interval monitoring 5 menit dipertahankan | **PASS** | `intervalMs 300000`, `nextRunAt` bergulir |
| 6 | Seluruh test V1 tetap PASS | **PASS** | 129/129 |
| 7 | Release registry dengan metadata lengkap | **PASS** | 10 field per rilis; field tak terbukti = null + alasan |
| 8 | ZIP/tag/folder/versi tertinggi tidak otomatis approved | **PASS** | Aturan approval manifest + test tanpa approver |
| 9 | Rilis tanpa bukti approval = UNVERIFIED | **PASS** | `20261020-173849` → UNVERIFIED |
| 10 | Identifikasi rilis lokal | **PASS** | v1.1 build 1000, commit `38d3520`, 2/5 berkas → UNVERIFIED + alasan |
| 11 | Identifikasi rilis live via cPanel read-only | **PASS** | snapshot fresh, 5 hash dibaca via `Fileman`, 0/5 cocok → UNVERIFIED |
| 12 | 5/5 cocok = kandidat sampled-file, bukan bukti penuh | **PASS** | `candidate.basis = 'sampled-file match'`; VERIFIED butuh bukti independen |
| 13 | Comparison engine dengan 7 status terpisah | **PASS** | `IDENTITY` vocabulary + `states` di payload |
| 14 | FILE DRIFT ≠ RELEASE MISMATCH | **PASS** | `fileDrift: DRIFT`, `mismatch: UNKNOWN`, alasan eksplisit |
| 15 | OUTDATED/UP_TO_DATE tanpa bukti tidak diklaim | **PASS** | butuh dua identitas VERIFIED + urutan versi |
| 16 | Dashboard menjawab 6 pertanyaan + bukti + alasan | **PASS** | 7 baris + `identity-detail`, screenshot |
| 17 | Test otomatis untuk seluruh area Phase 7 | **PASS** | 20 test baru, termasuk collector failure/stale & historical invalid |
| 18 | No production write / no deploy / no DB / no sync / no manifest upload | **PASS** | hanya GET UAPI; `celms-prod` tetap `38d3520` bersih |

## 4. Status identitas aktual (bukan kegagalan implementasi)

| Entitas | Status | Alasan |
|---|---|---|
| Rilis tersedia (approved) | **UNKNOWN** | tidak ada rilis yang memenuhi syarat approval |
| Produksi lokal | **UNVERIFIED** | 2/5 berkas cocok, commit build rilis tidak tercatat |
| Hosting live | **UNVERIFIED** | 3/5 berkas cocok dengan rilis `20261020-173849` (sampled-file), rilis belum approved |
| Update lokal / live | **UNKNOWN** | tidak ada rilis approved sebagai pembanding |
| Release mismatch | **UNKNOWN** | butuh dua identitas VERIFIED |

## 4b. Koreksi pasca-audit (bug collector)

Laporan sebelumnya menyebut live `0/5` dan `composer.json` 607 byte. Penyebabnya bug: cPanel `Fileman::get_file_content` mengembalikan teks biasa, tetapi collector men-decode base64 sehingga hash dihitung dari byte salah. Perbaikan:

- `decodeFileContent()`: teks dipakai apa adanya; base64 hanya di-decode bila payload bebas whitespace, panjang kelipatan 4, dan round-trip-nya identik.
- `CELMS_CPANEL_APP_ROOT` harus direktori yang memuat `composer.json` (bukan `…/public`).
- 4 test baru di `cpanel-collector.test.mjs` mengunci perilaku ini (teks, base64 teks, base64 biner, PHP dengan newline).

Hasil setelah perbaikan: live 3/5 cocok dengan rilis, 4/5 sama dengan produksi lokal; `routes/web.php` live sama dengan rilis sedangkan lokal berbeda → drift ada di salinan lokal.

## 5. Blocker yang butuh keputusan founder (tidak dikerjakan)

1. **Approval rilis**: manifest `20261020-173849` perlu `approved_by` + `approved_at` + `commit` asal build agar bisa jadi pembanding sah.
2. **Identitas live**: app root yang diperiksa berisi aplikasi berbeda dari rilis CELMS. Perlu konfirmasi apakah CELMS live berada di path lain (mis. subdomain/direktori lain) sebelum identitas live bisa dinilai.
3. **Re-hash artefak ZIP** (39 MB) saat approval, agar `artifact.status` naik dari `declared` ke `verified`.
