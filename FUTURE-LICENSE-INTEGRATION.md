# CELMS Annual License Management — Future Work

Status: **belum diimplementasikan**. Dokumen ini mencatat keputusan founder dan titik integrasi
ke CELMS Dev Center supaya tidak dikerjakan setengah jalan.

## Keputusan kebijakan

- Lisensi tahunan, 12 bulan per sekolah.
- Satu instance produksi untuk satu lisensi.
- Aktivasi online dan aktivasi offline manual.
- Renewal dilakukan manual oleh administrator.
- Grace period 30 hari setelah masa berlaku berakhir.
- Setelah expired: baca, ekspor, backup, dan administrasi kritis tetap berfungsi.
- Sertifikat lisensi memakai Ed25519.
- Monitoring lisensi dan instance health adalah dua hal terpisah.

## Titik integrasi di Dev Center (belum dibuat)

| Area | Kebutuhan |
|---|---|
| `instance-registry.mjs` | Tautan opsional `license_id` per instance; satu instance produksi hanya boleh punya satu lisensi aktif |
| `instance-connector.mjs` | Baca metadata lisensi dari instance (status, `expires_at`, fingerprint) tanpa membaca private key |
| `drift.mjs` | Dimensi baru `license` dengan verdict MATCH/DRIFT/UNKNOWN, bukan bagian verdict keseluruhan sampai aturan jelas |
| Dashboard | Panel lisensi terpisah dari panel health; jangan campur indikator sehat instance dengan status lisensi |
| Audit | Setiap aktivasi, renewal, dan perubahan status lisensi masuk `audit_logs` |

## Batasan yang harus dipegang saat implementasi

- Private key penandatangan tidak boleh berada di dashboard maupun database instance.
- Sertifikat Ed25519 diverifikasi dengan public key yang dipin, bukan diambil dari payload.
- Jangan menonaktifkan fitur baca/ekspor/backup saat expired; hanya blokir operasi yang butuh lisensi.
- Jangan menyatakan instance "sehat" hanya karena lisensinya aktif.
- Aktivasi offline harus menghasilkan artefak yang bisa diverifikasi ulang tanpa jaringan.

## Urutan kerja yang disarankan

1. Kontrak data lisensi dan format sertifikat.
2. Endpoint verifikasi read-only di aplikasi CELMS.
3. Panel lisensi di Dev Center, terpisah dari health.
4. Uji aktivasi, renewal, grace period, dan expired untuk tiap jalur.
