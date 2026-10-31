# Release Identity V2

Baseline `f8cd0bc`. Workspace `D:\Project\celms-dev-center`. Read-only terhadap `celms-prod` dan hosting live.

## 1. Masalah yang diselesaikan

V1 hanya membandingkan *hash lokal vs hash live* dan menyebut hasilnya "mismatch". Itu mencampur dua hal berbeda: perbedaan berkas dan perbedaan rilis. V2 menjawab tiga pertanyaan terpisah:

1. rilis apa yang **tersedia** (registry di disk),
2. rilis apa yang **terpasang** di produksi lokal (`D:\Project\celms-prod`),
3. rilis apa yang **berjalan** di hosting live (snapshot cPanel).

## 2. Modul

| Modul | Tanggung jawab |
|---|---|
| `release-registry.mjs` | Inventaris rilis: manifest, approval, checksum artefak, verifikasi hash berkas, channel, compatibility, alasan UNVERIFIED. |
| `release-identity.mjs` | Identifikasi lokal & live, mesin perbandingan, vocabulary status, orkestrasi `buildReleaseIdentity()`. |
| `release-snapshot-invalidations.json` | Daftar snapshot yang ditandai INVALID beserta bukti; berkas snapshot lama tetap ada untuk audit. |
| `GET /api/release-identity` | Endpoint read-only untuk dashboard. |
| Panel **Release Identity V2** (`public/index.html`, `public/app.js`) | Menjawab 6 pertanyaan founder dengan status + bukti + alasan. |

## 3. Aturan bukti (tidak bisa ditawar)

- ZIP, tag Git, nama folder, atau versi tertinggi **bukan** bukti rilis approved.
- `APPROVED` hanya bila manifest menyatakan `approved: true` **dan** ada `approved_by` + `approved_at`.
- Checksum artefak `verified` hanya bila sha256 dihitung ulang dari disk dan sama dengan manifest.
- Hash berkas rilis `verified` hanya bila setiap berkas di `application/` cocok dengan manifest-nya.
- Identitas lokal `VERIFIED` hanya bila: seluruh berkas allowlist cocok **dan** rilis approved **dan** commit build terbukti sama dengan HEAD repo.
- Identitas live `VERIFIED` hanya bila ada bukti independen (header bertanda tangan / manifest deployment). Kecocokan 5/5 berkas hanya menghasilkan **kandidat sampled-file match**, bukan VERIFIED.
- Snapshot yang ditandai INVALID atau lebih tua dari ambang 15 menit → `STALE`, tidak dipakai untuk perbandingan.

## 4. Vocabulary status

`VERIFIED`, `UNVERIFIED`, `DRIFT`, `OUTDATED`, `UP_TO_DATE`, `UNKNOWN`, `STALE`.

Aturan turunan:

| Status | Syarat |
|---|---|
| `VERIFIED` | semua bukti di atas terpenuhi |
| `UNVERIFIED` | bukti ada sebagian (mis. 2/5 berkas, atau rilis tanpa approval) |
| `DRIFT` | hash berkas live tidak cocok dengan fingerprint rilis kandidat |
| `OUTDATED` | identitas VERIFIED dan versi < rilis approved terbaru |
| `UP_TO_DATE` | identitas VERIFIED dan versi == rilis approved terbaru |
| `UNKNOWN` | tidak ada dasar pembanding (mis. tidak ada rilis approved) |
| `STALE` | snapshot invalid atau kedaluwarsa |

`mismatch` **selalu** `UNKNOWN` kecuali dua identitas VERIFIED; `fileDrift` dilaporkan terpisah.

## 5. Pemetaan pertanyaan dashboard

| Pertanyaan | Sumber bukti |
|---|---|
| Versi tersedia? | registry `latestApproved` (null → UNKNOWN) |
| Versi lokal? | `config/version.php` + git HEAD + fingerprint 5 berkas |
| Versi live? | snapshot cPanel 5 berkas + fingerprint rilis |
| Update tersedia? | perbandingan versi hanya jika sisi itu VERIFIED |
| Drift live? | jumlah berkas live yang cocok vs fingerprint kandidat |
| Bukti & keyakinan? | `confidence` per sisi + `reason` + `observedAt`/`checkedAt` |

## 6. Batasan yang tetap berlaku

NO-WRITE ke produksi/hosting live, no deploy, no upload manifest, no sinkronisasi berkas, no perubahan DB, no kredensial cPanel baru. Collector tetap hanya `DomainInfo::list_domains` + `Fileman::get_file_content`.
