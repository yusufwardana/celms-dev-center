# RELEASE MONITOR v1 — Desain dan Status

Tanggal: 31 Oktober 2026
Status: **diimplementasikan dan terverifikasi lokal. Identitas rilis live: UNVERIFIED.**
Sifat: read-only. Tidak ada deploy, tulis berkas live, migrasi, restart, atau perubahan lisensi.

---

## 1. Tujuan

Menampilkan tujuh pertanyaan operasional tanpa mengarang jawaban:

1. Latest approved release
2. Local deployed version
3. Live deployed version
4. Update available
5. Release mismatch
6. Deployment drift
7. Last successful check
8. Connection / error status

Aturan tunggal: nilai hanya muncul dari probe bertimestamp. Tanpa bukti, jawabannya
`UNKNOWN` atau `UNVERIFIED`, bukan tebakan.

---

## 2. Sumber bukti

| Sumber | Bentuk | Batasan yang diakui |
|---|---|---|
| Manifest rilis | `D:/Project/celms-releases/<id>/release-manifest.json` | hanya `approved: true` yang dihitung sebagai rilis resmi |
| Build lokal | `D:/Project/celms-prod` — `config/version.php` (teks), git HEAD, hash berkas allowlist | default kode ≠ versi runtime |
| Live HTTP | `https://perpus.smanegeri1nguntoronadi.sch.id/` header `X-CELMS-Version`/`Build`/`Release` | HTTP 200 tanpa header = UNVERIFIED |
| cPanel (adapter) | `release-cpanel-observation.json` ditulis Hermes setelah sesi read-only | snapshot, basi > 30 menit = `blocked` |

Tidak ada pembacaan `.env`, kunci privat, token, atau data pengguna. Manifest dan
observasi divalidasi: field bernama rahasia (`password`, `token`, `api_key`,
`private_key`, `credential`, …) ditolak, termasuk pada objek bersarang.

---

## 3. Kosakata status (tetap, tidak bebas)

| Kelas | Nilai yang sah |
|---|---|
| Check | `present · missing · unknown · error` |
| Verdict | `MATCH · DRIFT · UNKNOWN · UNREACHABLE` |
| Kesegaran | `fresh · stale · unknown` |
| Identitas live | `VERIFIED · UNVERIFIED` |

Aturan: sebuah dimensi hanya `MATCH` bila **kedua** sisi punya bukti. Satu sisi kosong →
`UNKNOWN`. Hosting tak terjangkau → `UNREACHABLE`, bukan `MATCH` dari data kosong.
Timestamp di masa depan dianggap `unknown` (jam mesin bukan bukti).

---

## 4. Arsitektur integrasi

```
celms-prod (build lokal) ──┐
celms-releases (manifest) ─┼─► release-monitor.mjs ─► GET /api/release-monitor ─► panel UI
HTTP live (header) ────────┤        (fungsi murni + provider injeksi)
cPanel snapshot (Hermes) ──┘
```

Pemisahan tegas:

- **Dev Center tidak memegang token MCP.** Token OAuth WebPros tetap di Hermes.
- Hermes membaca server live (read-only), menulis snapshot metadata, Dev Center
  mengonsumsinya sebagai provider. Snapshot basi diperlakukan `blocked`.
- Tidak ada jalur di mana dashboard dapat mengubah situasi live.

### 4.1 API

`GET /api/release-monitor`
- Terbuka pada loopback dengan proteksi `Host`/`Origin` yang sudah ada.
- Cache laporan 60 detik; `getReleaseReport()` mencegah pemeriksaan beruntun.
- `GET /api/release-monitor?force=1` hanya dengan header `x-dev-token`; tanpa token → `403`.

### 4.2 Refresh berkala

Instruksi "refresh 5 menit hanya setelah akses dan batas pemanggilan terverifikasi"
**belum diaktifkan**. Alasannya faktual: pembacaan server live melalui MCP masih gagal
(lihat `WEBPROS-MCP-AUDIT.md` §3). Sampai itu diperbaiki, hanya ada pemeriksaan manual
dan cache 60 detik. Tidak ada polling yang menyamar sebagai pemantauan.

---

## 5. Berkas yang ditambahkan

| Berkas | Isi |
|---|---|
| `release-monitor.mjs` | pembacaan manifest, build lokal, header live, adapter cPanel (termasuk hash berkas), komparasi, kesegaran, cache |
| `release-monitor.test.mjs` | 24 test unit |
| `release-api.test.mjs` | 4 test endpoint (HTTP nyata, loopback, port acak) |
| `make-release-manifest.mjs` | pembuat manifest: hash artefak + berkas allowlist, versi dari teks, commit hanya bila dibuktikan |
| `release-cpanel-observation.json` | snapshot dokumen/domain/docroot dari sesi cPanel read-only |
| `WEBPROS-MCP-AUDIT.md` | audit koneksi dan kapabilitas |
| panel `Release Monitor` | nav + section di `public/index.html`, renderer di `public/app.js` |

Tidak ada perubahan pada `celms-prod`, `celms-releases/*.zip`, basis data, atau server live.

---

## 6. Manifest rilis pertama

`D:/Project/celms-releases/20261020-173849/release-manifest.json`

| Field | Nilai |
|---|---|
| `release_id` | `20261020-173849` |
| `version` / `build` | `1.1` / `1000` (default `config/version.php` di dalam artefak) |
| `commit` | `null` — artefak dibangun 20 Okt, riwayat git `celms-prod` dimulai 30 Okt |
| `approved` | `false` — menunggu keputusan founder |
| `artifact` | `celms-cpanel-install-20261020.zip`, 39.916.623 byte, `sha256 a6b3629e…196cbe8` |
| `files` | 5 berkas allowlist dengan sha256 + ukuran |
| `evidence.runtime_verified` | `false` |

Manifest hanya mencatat apa yang dapat dibuktikan. Field yang tidak terbukti dibiarkan
`null` beserta alasan di `note`, bukan diisi nilai yang tampak masuk akal.

---

## 7. Hasil nyata saat ini

Keluaran `GET /api/release-monitor` pada 31 Okt 2026 22.19 WIB:

| Panel | Nilai aktual |
|---|---|
| Latest approved release | `UNKNOWN` — manifest ada, tidak ada yang `approved: true` |
| Local deployed version | `v1.1 build 1000 · 38d3520` (tree bersih) |
| Live deployed version | `UNVERIFIED` — hosting tidak mengirim header versi |
| Update available | `UNKNOWN` — butuh baseline approved |
| Release mismatch | `DRIFT` — 1 dari 5 berkas allowlist berbeda |
| Deployment drift | `DRIFT` — `routes/web.php` live `b25a4ea1…` vs lokal `326d3d62…` |
| Last successful check | `31 Okt 2026, 22.19 · fresh` |
| Connection / error status | `OK · live HTTP 200 · cPanel present` |

Perbandingan lokal vs live (bukti hash berkas dari sesi cPanel read-only):

| Berkas | Lokal | Live | Verdict |
|---|---|---|---|
| `composer.json` | `f918b6e5…` | `f918b6e5…` | MATCH |
| `composer.lock` | `52b2d020…` | `52b2d020…` | MATCH |
| `config/version.php` | `44c067f3…` | `44c067f3…` | MATCH |
| `public/index.php` | `e620ff0f…` | `e620ff0f…` | MATCH |
| `routes/web.php` | `326d3d62…` | `b25a4ea1…` | **DRIFT** |

Karena belum ada rilis approved, monitor menjalankan satu-satunya perbandingan yang sah:
lokal vs bukti berkas live. `update available` tetap `UNKNOWN` sampai ada baseline
approved — itu keputusan approval, bukan hasil pengukuran.

## 7.1 Catatan penting tentang "Update available"

`release-mismatch` dan `deployment-drift` **bukan** proksi "update tersedia". Dua field
pertama mengukur kesamaan berkas yang bisa dibuktikan; yang ketiga butuh rilis resmi.
Mencampur keduanya akan membuat panel berbohong saat tidak ada rilis approved.

---

## 8. Blocker yang masih terbuka

1. Pemetaan host di WebPros Dashboard salah → MCP tidak dapat membaca server live.
2. Kredensial WebPros Dashboard belum tersedia (vault hanya menyimpan login cPanel).
3. Tidak ada header versi rilis di HTTP live → identitas live tetap UNVERIFIED.
4. Belum ada rilis `approved` — keputusan founder.
5. Artefak terakhir tidak punya provenance commit yang dapat dibuktikan.

## 9. Langkah yang membuka blocker

| Blocker | Tindakan minimum |
|---|---|
| 1 & 2 | Perbaiki `serverHost` di WebPros Dashboard menjadi host yang benar, atau login agar koreksi bisa dilakukan |
| 3 | Tambahkan `X-CELMS-Version`/`Build`/`Release` pada respons aplikasi (butuh deploy — di luar izin sekarang) |
| 3 alternatif | Pasang `release-manifest.json` di docroot live, lalu baca lewat `fileman-get_file_content` |
| 4 | Founder menandai satu rilis `approved` |
| 5 | Bangun rilis baru dari commit yang tercatat, lalu buat manifest dengan `--commit` |

## Auto-refresh 5 menit (v1.1)

- Scheduler `release-refresh.mjs` berjalan di server dashboard: interval 300000 ms, satu proses
  dalam satu waktu, riwayat 20 pemeriksaan terakhir, state persisten di `release-refresh-state.json`.
- Snapshot ditulis atomik (`release-cpanel-observation.json`) hanya bila pembacaan lengkap berhasil.
  Kegagalan tidak menghapus snapshot lama: koneksi jadi `failed`/`unknown`, badge `STALE` muncul.
- Waktu snapshot (`snapshotFetchedAt`) dan waktu pemeriksaan (`lastCheckAt`) ditampilkan terpisah —
  "diperiksa sekarang" tidak pernah berarti "bukti baru".
- Collector `cpanel-collector.mjs` memakai **cPanel API token read-only** (Fileman `get_file_content`
  + DomainInfo), bukan sesi browser. Timeout 8 detik, satu retry untuk 5xx, token tidak pernah masuk
  log/snapshot/payload.
- **Blocker saat ini:** `CELMS_CPANEL_TOKEN` belum tersedia. Mode otomatis melaporkan
  `not_configured` dan dashboard menampilkan "refresh live otomatis belum aktif". Snapshot manual
  terakhir tetap dipakai sebagai data historis, bukan bukti baru.
- FILE DRIFT dan RELEASE MISMATCH tetap dibedakan: tanpa manifest approved + identitas deployment
  terverifikasi, `mismatch` = UNKNOWN. `routes/web.php` hanya dibaca, tidak disinkronkan.
