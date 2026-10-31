# CELMS Annual License v1.0 — Design & Data Contract

Status: **desain, belum diimplementasikan.**
Ruang lingkup: skema data, state machine, protokol aktivasi, signing, enforcement, API, keamanan, rencana file, dan test.

---

## 0. Temuan audit (baseline sebelum desain)

### 0.1 Kondisi lisensi di CELMS saat ini

| Bukti | Isi | Konsekuensi |
|---|---|---|
| `app/Services/LicenseService.php:14-18` | Validasi hanya regex `CELMS-XXXX-XXXX-XXXX-XXXX` | Kunci apa pun yang berformat lolos |
| `LicenseService.php:36-47` | `activate()` membuat record dengan `expired_date = now()->addYear()`, komentar menyebut "Simulasi" | Tidak ada server, tanda tangan, atau pengikatan instance |
| `LicenseService.php:69-71` | Status hanya berubah `active → expired` berdasarkan tanggal lokal | Jam sistem dapat dimundurkan |
| `app/Models/License.php`, migration `2026_07_08_000028` | Tabel `licenses` tanpa `instance_id`, `signature`, `jti`, `key_id` | Tidak dapat menyimpan sertifikat bertanda tangan |
| Grep `checkCurrentLicense` | Hanya dipakai `LicenseController::index()` | Tidak ada middleware atau policy yang menegakkan entitlement |

**Kesimpulan:** lisensi saat ini bersifat kosmetik. Tidak ada fitur yang benar-benar dibatasi, dan tidak ada bukti kepemilikan. Desain v1.0 mengganti mekanisme ini, bukan menambah lapisan di atasnya.

### 0.2 Audit `FUTURE-LICENSE-INTEGRATION.md` (Dev Center)

| Klaim di dokumen | Kondisi kode | Status |
|---|---|---|
| Registry punya `license_id` | Tidak ada field tersebut di `normalizeInstance()` | Perlu ditambah |
| Connector membaca metadata lisensi | `ALLOWED_FILES` hanya 5 berkas, tanpa berkas lisensi | Perlu ditambah berkas aman |
| Drift punya dimensi `license` | `drift.mjs` hanya 6 dimensi | Perlu ditambah |
| Panel lisensi terpisah dari health | Belum ada panel | Perlu dibuat |
| Audit aktivasi/renewal | `ActivityLogger` ada, tetapi audit lisensi harus di License API | Perlu dipisah |

### 0.3 Batasan yang dipegang

- Multi-Instance Observation yang lulus **tidak diubah**.
- 57 test Dev Center **bukan** bukti PHPUnit CELMS lulus.
- Tidak ada perubahan pada `D:\Project\celms-prod`, tidak ada aktivasi, tidak ada migration produksi.

---

## 1. Arsitektur

Tiga bidang terpisah, tanpa jalur istimewa di antara ketiganya.

```
┌───────────────────────────┐        HTTPS keluar        ┌────────────────────────────┐
│ Instalasi sekolah (CELMS) │ ─────────────────────────► │ CELMS License API (pusat)  │
│ - license client          │ ◄───────────────────────── │ - issuer sertifikat        │
│ - verifier Ed25519        │   sertifikat + server_time │ - signing key (KMS/HSM)    │
│ - entitlement gate        │                            │ - registry lisensi         │
└───────────┬───────────────┘                            └────────────┬───────────────┘
            │ metadata read-only                                      │ admin console
            │ (tidak ada inbound port)                                │ MFA
┌───────────▼───────────────┐        admin action        ┌────────────────────────────┐
│ CELMS Dev Center          │ ─────────────────────────► │ License API                │
│ - observasi instance      │   RBAC + MFA + audit       │ - issuer (private key KMS) │
│ - UI penerbitan/aktivasi  │ ◄───────────────────────── │ - registry lisensi         │
│ - TIDAK punya private key │   hasil + bukti            │ - audit rantai hash        │
└───────────┬───────────────┘                            └────────────┬───────────────┘
            │ metadata read-only                                      │
┌───────────▼───────────────┐                            ┌────────────▼───────────────┐
│ Instalasi sekolah (CELMS) │                            │ License Administrator      │
│ - verifier + entitlement  │                            │ (manusia, MFA, bukan mesin)│
└───────────────────────────┘                            └────────────────────────────┘
```

### 1.1 Aturan batas keamanan

1. **Dev Center adalah control surface, bukan signer.** Ia menyediakan UI untuk penerbitan, aktivasi manual, renewal, suspend, dan revoke, lalu **meneruskan** setiap aksi istimewa ke License API.
2. **Dev Center tidak pernah memegang private signing key** maupun salinan kunci privat instance. Ia hanya memegang token admin berumur pendek.
3. **Otorisasi sebenarnya ada di License API.** Dev Center tidak boleh menulis status lisensi langsung ke database apa pun; API yang memutuskan dan mencatat.
4. **Arah koneksi selalu keluar** dari sekolah ke License API. Tidak ada endpoint masuk ke instalasi sekolah.
5. **License API tidak dapat mengubah data perpustakaan.** Ia hanya menerbitkan sertifikat dan mencatat event.
6. **Status lisensi dan status kesehatan instance independen.** Instance sehat dengan lisensi expired tetap dilaporkan `healthy, license_expired`.
7. **Kegagalan Dev Center tidak mengubah status lisensi.** Jika Dev Center mati, lisensi tetap berjalan sesuai sertifikat terakhir.

### 1.2 Alur aksi istimewa melalui Dev Center

```
Admin (MFA) ──► Dev Center UI ──► token admin (≤15 menit, scope sempit)
                                      │
                                      ▼
                        License API: verifikasi token, RBAC,
                        idempotency key, tulis lic_events
                                      │
                                      ▼
                        Hasil + request_id dikembalikan Dev Center
```

- Dev Center **wajib** meneruskan `Idempotency-Key` unik per aksi agar klik ganda tidak menciptakan renewal atau revoke ganda.
- Dev Center menampilkan `request_id` dari API pada setiap hasil, agar audit dapat ditelusuri.
- Dev Center tidak menyimpan keputusan; yang tersimpan hanyalah hasil yang dikembalikan API.
- Bila API tidak terjangkau, Dev Center menampilkan kegagalan eksplisit — **tidak** mengantre lalu mengklaim sukses.

---

## 2. Skema database (License API)

Semua ID berupa UUIDv7. Waktu disimpan UTC. Nama tabel berprefiks `lic_`.

```sql
lic_schools (
  id uuid pk, name varchar(255), npsn varchar(20) null unique,
  contact_email varchar(255), timezone varchar(64) default 'Asia/Jakarta',
  created_at timestamptz, updated_at timestamptz
)

lic_licenses (
  id uuid pk,
  school_id uuid fk -> lic_schools,
  license_key_hash char(64) unique,      -- sha256(key); kunci mentah tidak disimpan
  key_prefix varchar(12),                -- untuk bantuan dukungan, bukan rahasia
  plan varchar(20) default 'annual',
  period_months smallint default 12,
  starts_at timestamptz, expires_at timestamptz,
  grace_days smallint default 30,
  max_production_instances smallint default 1,
  status varchar(16),                    -- issued|active|grace|expired|suspended|revoked
  status_changed_at timestamptz,
  notes text null,
  created_at timestamptz, updated_at timestamptz
)

lic_instances (
  id uuid pk,
  license_id uuid fk,
  instance_id varchar(41),               -- slug, selaras registry Dev Center
  instance_name varchar(80),
  instance_type varchar(12),             -- production|development
  public_key_ed25519 text,               -- base64, kunci publik instance
  fingerprint_hash char(64),             -- sha256 dari data publik, bukan APP_KEY
  first_seen_at timestamptz, last_seen_at timestamptz,
  last_seen_ip inet null,
  status varchar(12) default 'active',   -- active|revoked
  revoked_at timestamptz null, revoked_reason varchar(200) null,
  unique (license_id, instance_id)
)
-- aturan: maksimum satu baris instance_type='production' aktif per license_id

lic_certificates (
  id uuid pk,
  license_id uuid fk, instance_id uuid fk -> lic_instances,
  jti uuid unique,
  key_id varchar(32),                    -- kid penandatangan
  issued_at timestamptz, not_before timestamptz, expires_at timestamptz,
  payload jsonb,                          -- entitlement + identitas, kanonik
  signature text,                         -- base64 Ed25519
  revoked boolean default false,
  check (expires_at <= issued_at + interval '7 days')
)

lic_activation_requests (
  id uuid pk, license_id uuid fk,
  instance_id varchar(41), nonce uuid unique,
  channel varchar(8),                    -- online|offline
  request_payload jsonb, response_cert_jti uuid null,
  requested_at timestamptz, expires_at timestamptz,  -- 72 jam
  approved_at timestamptz null, approved_by uuid null
)

lic_signing_keys (
  key_id varchar(32) pk, public_key text, private_key_ref varchar(255),
  status varchar(12),                    -- active|rotating|retired|compromised
  not_before timestamptz, not_after timestamptz,
  created_at timestamptz, retired_at timestamptz null
)

lic_events (
  id uuid pk, license_id uuid null, instance_id uuid null,
  actor_type varchar(12),                -- system|admin|instance
  actor_id varchar(64), action varchar(48),
  payload_safe jsonb, ip inet null, request_id uuid,
  prev_hash char(64), hash char(64),     -- rantai hash append-only
  created_at timestamptz
)

lic_renewals (
  id uuid pk, license_id uuid fk,
  period_start timestamptz, period_end timestamptz,
  months smallint default 12, invoice_ref varchar(64) null,
  actor_id uuid, created_at timestamptz
)

lic_legacy_map (
  id uuid pk,
  legacy_license_id bigint,             -- id baris di tabel licenses sekolah/lama
  legacy_key_hash char(64),             -- sha256 kunci lama; kunci mentah tidak disimpan
  license_id uuid fk -> lic_licenses,
  class char(1),                        -- A|B|C|D|E
  actor_id uuid, mapped_at timestamptz,
  notes text null
)

lic_admin_sessions (
  id uuid pk, actor_id uuid, role varchar(24),
  mfa_method varchar(16), mfa_at timestamptz,
  issued_at timestamptz, expires_at timestamptz,  -- ≤15 menit
  revoked_at timestamptz null
)
```

### 2.1 Perubahan sisi sekolah (aditif, belum dijalankan)

`licenses` lokal tetap ada sebagai cache, ditambah kolom:
`instance_id`, `instance_type`, `public_key_ed25519`, `certificate_jti`, `certificate_payload`, `certificate_signature`, `key_id`, `cert_not_before`, `cert_expires_at`, `license_state`, `grace_until`, `last_refresh_at`, `last_refresh_status`, `clock_skew_seconds`.

Tidak ada `dropColumn`, tidak ada perubahan enum yang merusak data lama.

---

## 3. State machine

### 3.1 Empat sumbu status (jangan digabung)

| Sumbu | Nilai | Otoritas |
|---|---|---|
| **Administrative** | `issued`, `active`, `suspended`, `revoked` | License API (aktor manusia) |
| **Temporal** | `current`, `grace`, `license_expired` | License API, dihitung dari `expires_at` + `grace_days = 30` |
| **Certificate** | `valid`, `expiring`, `cert_expired`, `invalid_signature`, `verification_overdue`, `none` | Instalasi sekolah, diturunkan dari sertifikat + jam verifikasi |
| **Connectivity** | `online`, `offline`, `blocked` | Instalasi sekolah, berdasarkan hasil refresh terakhir |

Status gabungan untuk tampilan **bukan** status tunggal yang disimpan. Contoh sah:
`administrative=active, temporal=grace, certificate=cert_expired, connectivity=offline`.

### 3.2 State machine administratif + temporal

```
issued ──aktivasi──► active ──expires_at lewat──► grace (30 hari) ──► expired
                        ▲                              │
                        └────────── renewal ───────────┘

active / grace / issued ──suspend──► suspended ──reinstate──► active
semua ──revoke──► revoked (terminal)
```

- **Grace = 30 hari penuh**, bukan 30 jam. Selama grace, seluruh entitlement penuh tetap aktif.
- `expired` tidak kembali `active` tanpa renewal yang mencatat periode baru.
- `revoked` terminal; pemulihan hanya dengan lisensi baru.
- Setiap transisi menulis `lic_events` + `status_changed_at`.

### 3.3 Siklus sertifikat (sisi sekolah)

```
none ──aktivasi/refresh──► valid ──(sisa ≤24 jam)──► expiring
                              │                          │
                              └────── refresh ───────────┘
valid/expiring ──(now > exp)──► cert_expired
cert_expired ──refresh sukses──► valid
cert_expired ──(>30 hari, masih offline)──► verification_overdue (mode recovery berakhir)
tanda tangan salah / kid dicabut / jti dicabut / jam mundur ──► invalid_signature
```

**Aturan tegas:**
- Sertifikat berlaku **maksimal 7 hari**. Setelah `now > exp`, sertifikat **tidak boleh dianggap sah** dengan alasan apa pun.
- `cert_expired` **bukan** perpanjangan validitas. Ia adalah **mode recovery**: maksimal 30 hari sejak `exp`, dengan akses baca, ekspor, backup, dan administrasi kritis tetap terbuka; penulisan baru berhenti.
- Validitas tanda tangan **tidak pernah** diperpanjang dengan memundurkan jam lokal. Jika `now < last_verified_server_time - 300 detik`, sertifikat langsung `invalid` dan event `clock_rollback_detected` dicatat.
- `server_time` dari setiap respons API disimpan sebagai batas bawah waktu yang boleh dipercaya.

### 3.3.1 Empat kegagalan yang tidak boleh disamakan

| Kondisi | Definisi operasional | Batas | Efek izin |
|---|---|---|---|
| `invalid_signature` | Tanda tangan tidak cocok, `kid` tidak tepercaya/dicabut, `jti` dicabut, `alg` salah, payload diubah | Segera, tanpa toleransi | Tulis berhenti; baca/ekspor/backup/admin kritis **tetap** |
| `cert_expired` | `now > exp` sertifikat, tetapi `now ≤ exp + 30 hari` | `[exp, exp + 30d]` | Tulis berhenti; baca/ekspor/backup/admin kritis tetap |
| `license_expired` | Temporal sumbu: `now > expires_at + grace_days` | Setelah grace 30 hari | Tulis berhenti; baca/ekspor/backup/admin kritis tetap |
| `verification_overdue` | Tidak ada verifikasi sah dalam `RECOVERY_MAX` (30 hari) **atau** jam mundur terdeteksi **atau** high-water mark mundur karena restore backup | `floor_age > 30d` | Tulis berhenti; baca/ekspor/backup/admin kritis tetap |

**Batas toleransi offline (eksplisit):**

```
recovery_start = exp_sertifikat
recovery_end   = exp_sertifikat + 30 hari   (RECOVERY_MAX)
overdue bila   : now > recovery_end
                 atau now < verification_floor - 300s        (jam mundur)
                 atau verification_counter < counter_tersimpan (restore backup)
```

**Tahan rollback jam dan restore backup.** Instalasi menyimpan tiga nilai yang tidak dapat dimundurkan tanpa jejak:

| Nilai | Sumber | Fungsi |
|---|---|---|
| `verification_floor` | `max(server_time)` dari semua respons sah | Batas bawah jam yang boleh dipercaya |
| `verification_counter` | Naik monoton setiap verifikasi sah | Restore backup membuat counter mundur → `verification_overdue` |
| `last_verified_at` | Waktu lokal saat verifikasi sah | Dipakai hanya untuk tampilan, bukan otoritas |

Ketiga nilai disimpan di samping database aplikasi (bukan di dalam dump yang di-restore), sehingga restore backup tidak mengembalikan status "baru saja terverifikasi". Bila salah satu tidak konsisten → `verification_overdue`, dan instalasi wajib verifikasi online sebelum menulis lagi.

**Akses data tidak pernah dicabut.** Pada keempat kondisi di atas, pengguna **terotorisasi** tetap dapat login, membaca, mengekspor, membackup, dan melakukan administrasi kritis. Yang berhenti hanya penulisan baru.

### 3.3.2 Batas `verification_floor` / `verification_counter`

Mekanisme floor dan counter **bukan** anti-rollback absolut. Batasnya harus dinyatakan, bukan diasumsikan:

| Serangan | Terdeteksi? | Alasan |
|---|---|---|
| Jam lokal dimundurkan | Ya | `now < floor - 300s` |
| Restore database aplikasi saja | Ya | counter/floor di anchor eksternal lebih tinggi |
| Restore snapshot **seluruh mesin**, termasuk anchor | **Tidak** | Semua bukti ikut mundur; tidak ada pembanding lokal yang tersisa |
| Snapshot mesin dipulihkan lalu jam disetel ke masa depan | Tidak langsung | Hanya terlihat sebagai "sudah lama tidak verifikasi" |
| Salinan disk dipasang di mesin kedua | Tidak | Perlu deteksi sisi server (instance ganda) |

Mitigasi yang benar-benar bekerja terhadap snapshot penuh berada **di server**, bukan di klien:

1. `last_seen_at` per instance di License API; dua instance aktif dengan fingerprint sama = anomali.
2. Sertifikat tetap ≤7 hari, sehingga instalasi yang dipulihkan harus menghubungi server dalam jendela itu.
3. Server menolak `server_time` yang lebih tua dari floor yang pernah ia terbitkan untuk instance tersebut (floor sisi server, bukan sisi klien).
4. Event `verification_floor_jump` dicatat saat counter klien melompat mundur, agar operator melihatnya.

Kesimpulan yang harus tertulis di dokumentasi operator: **snapshot rollback pada tingkat mesin tidak dapat dideteksi secara lokal.** Yang dapat dilakukan adalah membatasi jendela penyalahgunaan (≤7 hari) dan mendeteksinya di sisi server. Klaim sebaliknya adalah klaim keamanan palsu.

### 3.4 Matriks entitlement

Kolom mengikuti **sumbu**, bukan satu label gabungan.

| Kemampuan | active/current | grace (30 hari) | license_expired | cert_expired (recovery ≤30 hari) | suspended | revoked |
|---|---|---|---|---|---|---|
| Login, profil | ya | ya | ya | ya | ya | ya |
| Baca katalog/OPAC | ya | ya | ya | ya | ya | ya |
| Ekspor (Excel/PDF) | ya | ya | ya | ya | ya | ya |
| Backup & restore | ya | ya | ya | ya | ya | ya |
| Administrasi kritis (user, role, setting aman) | ya | ya | ya | ya | ya | ya |
| Sirkulasi baru (pinjam/kembali) | ya | ya | **tidak** | **tidak** | **tidak** | **tidak** |
| Tambah/ubah katalog & anggota | ya | ya | **tidak** | **tidak** | **tidak** | **tidak** |
| Laporan lanjutan, GLS baru | ya | ya | **tidak** | **tidak** | **tidak** | **tidak** |

Kolom `invalid_signature` dan `verification_overdue` memakai efek izin yang **sama** dengan `cert_expired`: baca/ekspor/backup/admin kritis tetap, tulis berhenti. Ketiganya berbeda sebab, bukan berbeda hak.

Prinsip: data sekolah tidak pernah disandera. Yang berhenti adalah penulisan baru. `cert_expired` tidak pernah menaikkan izin; ia hanya memperpanjang jendela akses baca saat refresh gagal.

### 3.4.1 Kegagalan verifikasi tidak boleh menutup akses data

Aturan ini berlaku untuk **semua** kegagalan — tanda tangan salah, sertifikat kedaluwarsa, lisensi kedaluwarsa, verifikasi tertunda, API mati, penyimpanan rusak:

| Rute | Kelas | Perilaku saat verifikasi gagal |
|---|---|---|
| Login, logout, profil, ganti password | `always` | tetap jalan |
| OPAC, katalog (baca), detail, riwayat baca | `always` | tetap jalan |
| Ekspor Excel/PDF, cetak laporan | `always` | tetap jalan |
| Backup, restore, unduh arsip | `always` | tetap jalan |
| Manajemen user/role, pengaturan aman, audit log | `always` | tetap jalan |
| Sirkulasi baru, katalog baru, anggota baru | `write` | berhenti |
| Laporan lanjutan, modul baru | `write` | berhenti |

Konsekuensi implementasi: middleware lisensi **wajib** memakai allowlist rute `always` yang dievaluasi sebelum pemeriksaan status. Default untuk rute yang tidak terdaftar adalah `write` (deny), bukan `always`.

Kegagalan yang tidak boleh terjadi: error 500 pada halaman baca karena License API tidak terjangkau, atau admin terkunci dari halaman backup ketika sertifikat rusak. Keduanya adalah bug, bukan perilaku keamanan.

---

## 4. Protokol aktivasi online (proof-of-possession)

Prinsip: **license key bukan bearer credential.** Kunci adalah salah satu faktor; faktor lain adalah bukti kepemilikan kunci privat instance, diikat ke challenge sekali pakai.

1. Instalasi membuat pasangan kunci Ed25519 saat pertama kali (file 0600, di luar direktori publik).
2. `GET /v1/challenges` → `{challenge, expires_at}` (sekali pakai, berlaku 120 detik, terikat IP/instance hint).
3. Admin memasukkan license key di halaman lisensi. Kunci **tidak dikirim mentah** dan **tidak disimpan** dalam bentuk terbaca.
4. Klien menyusun payload kanonik:
   ```json
   {
     "challenge": "<nonce>",
     "license_lookup": "sha256(normalized_key)",
     "key_proof": "sha256(challenge || normalized_key)",
     "instance": {"id": "...", "type": "production", "name": "...", "public_key": "...", "fingerprint_hash": "...", "app_version": "1.1"}
   }
   ```
5. Klien menandatangani payload dengan kunci privat instance.
6. `POST /v1/activations` dengan header `CELMS-Instance: kid=<instance_kid>, nonce=<nonce>, ts=<ts>, sig=<base64>`.
7. License API, dalam satu transaksi:
   - verifikasi challenge belum dipakai dan belum kedaluwarsa;
   - verifikasi tanda tangan instance atas payload kanonik;
   - cari lisensi lewat `license_lookup` (indeks, **bukan** kredensial) lalu bandingkan `key_proof` dengan constant-time compare;
   - periksa status administratif, `expires_at`, kuota instance produksi (maksimum 1), dan status instance;
   - kunci baris lisensi (`FOR UPDATE`) agar aktivasi bersamaan tidak menciptakan dua instance;
   - catat `lic_activation_requests` dan `lic_events`;
   - terbitkan sertifikat.
8. Respons: `{certificate, key_id, server_time, license:{status, expires_at, grace_days}}`.
9. Klien memverifikasi tanda tangan sertifikat dengan public key yang dipin, memeriksa `nbf/exp/jti`, menyimpan `server_time` sebagai batas bawah jam, lalu menandai state `active`.

**Aturan tambahan:**
- Challenge sekali pakai; dipakai ulang → `nonce_reused` (401) + event `activation_replay`.
- `key_proof` dihitung dari challenge, sehingga tidak dapat dipakai ulang walau bocor dari log.
- Percobaan gagal dibatasi: 5 per lisensi per jam, 20 per IP per jam → `rate_limited`.
- Respons sukses tidak pernah memuat kunci mentah, hash internal, atau data sekolah lain.

### 4.1 Bagaimana server memverifikasi tanpa menyimpan plaintext

Tiga nilai berbeda, jangan dicampur:

| Nilai | Rumus | Siapa yang menghitung | Disimpan? |
|---|---|---|---|
| `license_lookup` | `SHA-256(normalize(key))` | klien **dan** server | ya, sebagai indeks |
| `license_verifier` | `HMAC-SHA256(server_pepper, normalize(key))` | server saja | ya, di samping indeks |
| `key_proof` | `SHA-256(challenge + ":" + normalize(key))` | klien | tidak |

- `license_lookup` adalah **indeks**, bukan kredensial. Aman dikirim dari request offline karena kunci punya ≥160 bit entropi sehingga digest tidak dapat dibalik atau ditebak.
- `license_verifier` memakai pepper dari secrets manager. Tanpa pepper, dump database tidak dapat dipakai untuk mengonfirmasi tebakan kunci.
- `key_proof` sengaja **tidak** memakai secret server, sehingga klien bisa menghitungnya. Konsekuensinya: proof hanya dapat diverifikasi oleh pihak yang juga menerima kunci mentah — yaitu server saat bootstrap online, atau administrator yang mengetik ulang kunci. **Proof tidak dapat diverifikasi dari request offline**, karena itu aktivasi offline memakai persetujuan manual, bukan proof.
- Perbandingan memakai `timingSafeEqual` setelah panjang disamakan; tidak ada short-circuit.
- Respons untuk kunci tidak dikenal dan kunci salah **identik** (404 `unknown_license`), waktu respons diberi lantai ±250 ms agar tidak menjadi oracle.

**Bootstrap online (diizinkan eksplisit):** aktivasi online **boleh** mengirim kunci acak berentropi tinggi (≥160 bit) melalui HTTPS, karena tidak ada cara lain bagi server untuk mengenali lisensi yang belum terikat. Syaratnya:

1. Kanal TLS 1.2+ dengan verifikasi sertifikat server.
2. Kunci mentah **tidak ditulis** ke log, trace, error, atau audit; hanya `key_prefix` (8 karakter) yang boleh tampil.
3. Kunci dihapus dari memori setelah derivasi (buffer di-*zero*, tidak disimpan di objek request).
4. Bootstrap **tidak cukup sendiri**: payload wajib ditandatangani kunci privat instance (proof-of-possession), dan challenge harus segar.
5. Setelah aktivasi pertama, refresh **tidak lagi** mengirim kunci mentah — hanya tanda tangan instance atas payload.

**Offline:** request file memuat `license_lookup` (tanpa kunci mentah, tanpa `key_proof`) + tanda tangan instance. License Administrator memverifikasi hak lisensi **secara manual** — mencocokkan `license_lookup`, `key_prefix`, nama sekolah, dan kontak — lalu menyetujui dengan step-up MFA. Persetujuan tercatat dengan aktor, `request_id`, dan alasan.

**Test wajib untuk dua jalur ini:** replay challenge, replay `key_proof` lama, pencurian request offline (file dipakai instance lain), request dipakai dua kali, tanda tangan instance dipalsukan, dan kunci mentah bocor ke log.

### 4.2 Verifikasi kunci adalah wewenang server, bukan klien

Aktivasi online memakai kunci mentah **hanya saat bootstrap**, lewat TLS, dan server memverifikasinya sendiri:

1. Server menghitung `license_lookup = SHA-256(normalized)` lalu mencari baris lisensi.
2. Server menghitung `license_verifier = HMAC(pepper, normalized)` dan membandingkannya dengan nilai tersimpan memakai `timingSafeEqual`.
3. Proof-of-possession instance diverifikasi **terpisah**, dari tanda tangan Ed25519 instance atas payload kanonik yang memuat `challenge`, `nonce`, `license_lookup`, dan fingerprint instance.

Konsekuensi yang harus dipegang:

- `key_proof` yang dihitung klien **tidak pernah** menjadi bukti. Nilai itu hanya berarti bagi pihak yang juga memegang kunci mentah (server saat bootstrap, atau administrator yang mengetik ulang kunci). Server menolak kiriman yang hanya berisi `key_proof` tanpa `license_key`.
- Kegagalan kunci dan kegagalan proof-of-possession mengembalikan **envelope yang identik** (401 `activation_failed`), agar tidak menjadi oracle enumerasi.
- PoP tetap independen: kunci benar + tanda tangan salah = gagal; tanda tangan benar + kunci salah = gagal; keduanya diuji sebagai regression test (SF-01).

Kegagalan yang harus dibedakan: kunci tidak dikenal (404), kunci kedaluwarsa (409), kuota instance penuh (409 + detail), tanda tangan salah (401), challenge kedaluwarsa (410), rate limit (429 + `Retry-After`).

---

## 5. Protokol aktivasi offline manual

1. Instans sekolah membuat **request file** `celms-activation-request.json`:
   ```json
   {
     "schema": "celms.activation.request/1",
     "schema_version": 1,
     "request_id": "req_<32 hex>",
     "nonce": "<32..128 base64url>",
     "created_at": 1800000000,
     "expires_at": 1800259200,
     "instance": {"id": "...", "domain": "...", "environment": "production", "public_key": "PEM", "pubkey_sha256": "..."},
     "license": {"lookup": "sha256(normalized_key)", "key_prefix": "CELMS5B8"},
     "school_claim": {"school_id": "..."},
     "signature": "<Ed25519 oleh kunci privat instance>"
   }
   ```
   Kunci lisensi **tidak ditulis** ke file. Tidak ada `key_proof`: proof hanya dapat diverifikasi pihak yang memegang kunci. Pengikatan lisensi dilakukan lewat `license_lookup` + persetujuan administrator.
2. File dikirim ke License Administrator lewat kanal di luar aplikasi (email/WhatsApp/USB).
3. Administrator mengunggah file lewat `POST /admin/offline/requests` (sesi + CSRF + RBAC `offline.request.accept`). Server memverifikasi ukuran (≤12 KiB), kedalaman, duplikat kunci JSON, skema, masa berlaku ≤72 jam, tipe kunci Ed25519, fingerprint, dan tanda tangan instance. Sekolah **diambil dari baris lisensi**, bukan dari `school_claim`.
4. Approval: `POST /admin/offline/requests/:id/approve`, wajib `license_admin`/`super_admin`, step-up ≤5 menit, object-level scope, dan audit. Server memeriksa ulang status lisensi, kuota instance produksi, dan masa berlaku request di dalam satu transaksi, lalu menerbitkan **response file** `celms-activation-response.json`:
   ```json
   {
     "schema": "celms.activation.response/1",
     "request_id": "...", "nonce": "...", "issued_at": 1800000000,
     "binding": {"instance_id": "...", "pubkey_sha256": "...", "domain": "...", "environment": "production"},
     "license": {"id": "...", "status": "active", "expires_at": 1802592000, "grace_days": 30},
     "policy": {"version": "2026-10-1", "entitlements": ["..."]},
     "certificate": "<header.payload.signature>",
     "key_id": "lk-test-2026-01",
     "signature": "<Ed25519 atas envelope>"
   }
   ```
   Dua tanda tangan: envelope (mengikat `request_id`, `nonce`, binding, policy, sertifikat) dan sertifikat (mengikat lisensi, instance, domain, environment, entitlement, TTL ≤7 hari).
5. Admin mengimpor response file. Aplikasi memverifikasi **tanpa jaringan** dengan public key ter-pin: envelope → binding (`request_id`, `nonce`, instance, fingerprint, domain, environment) → sertifikat → kesamaan entitlement. Impor bersifat atomik: baris aktivasi, log impor, dan floor verifikasi commit bersama.
6. `request_id` dan `nonce` menjadi single-use; response kedaluwarsa bersama sertifikat (≤7 hari). Approval kedua mengembalikan file yang sama (`replay: true`), tidak menerbitkan sertifikat baru.

**Verifikasi administrator wajib** karena kanal offline tidak dapat membuktikan identitas pemohon secara kriptografis. Administrator mencocokkan `license_lookup` + nama sekolah + kontak sebelum menyetujui. Setiap persetujuan tercatat di `audit_events` dengan aktor, `request_id`, `jti`, dan `kid`.

**Status offline dan recovery:**

| Kondisi | Sumbu sertifikat | Tulis | Baca/ekspor/backup/administrasi kritis |
|---|---|---|---|
| `now ≤ exp` | `valid` | ya | ya |
| `exp < now ≤ exp+30 hari` | `cert_expired` | tidak | ya |
| `now > exp+30 hari` | `verification_overdue` | tidak | ya |
| jam mundur > 5 menit dari floor | `verification_overdue` | tidak | ya |
| tanda tangan invalid / kid tak dikenal | `invalid_signature` | tidak | ya |

Yang tidak boleh ada di file: kunci privat, password, token API, data siswa, atau kunci lisensi mentah.

---

## 6. Ed25519, sertifikat, dan rotasi kunci

**Format sertifikat** (JWS compact-like, klaim minimum):

```json
{
  "v": 1,
  "jti": "uuid",
  "kid": "lk-2026-01",
  "iss": "celms-license",
  "sub": "license:<license_id>",
  "instance": {"id": "celms-local", "type": "production", "pubkey_sha256": "..."},
  "license": {"status": "active", "expires_at": "...", "grace_days": 30},
  "entitlements": ["core.read", "core.export", "circulation.write", "..."],
  "iat": 0, "nbf": 0, "exp": 0,
  "server_time": "ISO-8601"
}
```

- Kanonikalisasi: JSON dengan kunci terurut, UTF-8, tanpa float, tanpa spasi.
- Tanda tangan atas `base64url(header) + "." + base64url(payload)`.
- Masa berlaku sertifikat **≤ 7 hari**, refresh online setiap **24 jam** (jitter ±10%).
- Toleransi offline: **30 hari** dalam mode recovery setelah `exp`, dengan hak baca/ekspor/backup saja. Lewat dari itu → `invalid`.

**Rotasi kunci:**
- `kid` baru diterbitkan minimal **90 hari** sebelum kunci lama berhenti.
- Aplikasi menerima beberapa kunci publik yang dipin; memilih kunci dengan `not_before` terbaru yang masih berlaku.
- Daftar kunci dicabut dikirim bersama respons dan dapat diambil di `GET /v1/keys` (bertanda tangan).
### 6.1 Kustodi kunci

| Lingkungan | Penyimpanan | Aturan |
|---|---|---|
| Production | KMS/HSM (AWS KMS, GCP KMS, atau HSM fisik) — **prioritas** | Kunci privat tidak pernah keluar dari perangkat kripto; API memanggil operasi `sign` |
| Staging | KMS dev atau file terenkripsi dengan passphrase terpisah | Kunci berbeda, tidak boleh dipercaya oleh aplikasi production |
| Development | **Test signing key** terpisah, public key hanya dipin di build `local`/`testing` | Tidak pernah dipin di build production; dilarang menandatangani sertifikat nyata |
| Cadangan | Escrow terenkripsi di lokasi berbeda, akses dua orang | Diuji restore minimal 2× setahun |

Aturan tambahan:
- Build production **menolak** `kid` yang hanya terdaftar sebagai test key.
- File kunci privat (jika terpaksa dipakai di staging) wajib mode 0600, di luar webroot, dan tidak pernah masuk repo atau log.
- Rotasi dan pencabutan memerlukan dua penanggung jawab (`key_custodian` + `license_admin`).

### 6.2 Rotasi, pencabutan, dan pemulihan kompromi

| Skenario | Tindakan | Dampak ke sekolah |
|---|---|---|
| Rotasi normal | Terbitkan `kid` baru; kunci lama `rotating` ≥90 hari; publikasikan lewat `/v1/keys` | Nol; refresh berikutnya memakai `kid` baru |
| Kunci lama pensiun | Status `retired`; sertifikat lama tetap sah sampai `exp` | Nol bila refresh berjalan ≤7 hari |
| Kunci dicurigai bocor | Status `compromised`; hentikan penerbitan dengan kunci itu; cabut `jti` yang belum `exp` bila perlu | Refresh paksa; sertifikat lama berhenti lebih awal |
| Kunci hilang tanpa bocor | Restore dari escrow; verifikasi `kid` dan public key cocok | Nol |
| Public key aplikasi kedaluwarsa | Rilis aplikasi dengan public key baru sebelum kunci lama pensiun | Diwajibkan update sebelum tanggal pensiun |

**Public-key trust:** aplikasi memuat daftar public key yang dipin saat rilis. `/v1/keys` hanya dipakai untuk kunci baru di dalam daftar yang sudah tepercaya atau untuk mendeteksi pencabutan; daftar itu sendiri bertanda tangan dan tidak boleh memperkenalkan `kid` asing tanpa pembaruan aplikasi.

**Pemulihan kompromi:** bila kunci penandatangan terbukti bocor, terbitkan kunci baru, cabut kunci lama, dan kirim `jti` pencabutan ke seluruh instance melalui respons refresh. Instance yang tidak dapat refresh dalam 30 hari masuk mode recovery (baca/ekspor/backup) sampai operator memasang sertifikat baru.

---

## 7. Alur renewal manual

1. Pengingat otomatis pada H-60, H-30, H-7 (email ke `contact_email`, tercatat di `lic_events`).
2. License Administrator memverifikasi pembayaran/administrasi di luar sistem.
3. `POST /v1/licenses/{id}/renewals` dengan `months=12`, `invoice_ref`; `period_start = max(now, expires_at)`, `period_end = start + 12 bulan`.
4. Status kembali `active`, `expires_at` diperbarui, event tercatat.
5. Sertifikat baru diterbitkan pada refresh berikutnya; tidak perlu aktivasi ulang.
6. Tidak ada auto-charge, tidak ada renewal mandiri oleh sekolah.

---

## 8. Kontrak API (v1)

Semua endpoint JSON, TLS 1.2+, `Idempotency-Key` wajib untuk operasi tulis.

| Method | Path | Aktor | Fungsi |
|---|---|---|---|
| GET | `/v1/challenges` | instance | Challenge sekali pakai untuk aktivasi/refresh |
| POST | `/v1/activations` | instance (signed + PoP) | Aktivasi online, terbitkan sertifikat |
| POST | `/v1/certificates/refresh` | instance (signed) | Perpanjang sertifikat ≤7 hari |
| GET | `/v1/licenses/{id}` | admin (via Dev Center) | Status dan riwayat lisensi |
| POST | `/v1/licenses` | license_admin | Terbitkan lisensi baru untuk sekolah |
| POST | `/v1/licenses/{id}/renewals` | license_admin | Renewal 12 bulan |
| POST | `/v1/licenses/{id}/suspend` | license_admin | Suspend sementara |
| POST | `/v1/instances/{id}/revoke` | license_admin | Cabut instance |
| POST | `/v1/offline/requests` | license_admin | Verifikasi request file offline |
| POST | `/v1/offline/requests/{id}/approve` | license_admin + MFA | Terbitkan response file |
| GET | `/v1/keys` | publik | Kunci publik aktif + daftar dicabut (bertanda tangan) |
| GET | `/v1/health` | publik | Status layanan, tanpa data lisensi |

**Envelope error:**

```json
{"error": {"code": "license_expired", "message": "...", "request_id": "uuid", "retry_after": null}}
```

Kode stabil: `invalid_signature`, `unknown_license`, `license_expired`, `license_suspended`, `license_revoked`, `instance_quota_exceeded`, `instance_revoked`, `nonce_reused`, `request_expired`, `rate_limited`, `internal_error`.

**Autentikasi instance:** header `CELMS-Instance` berisi `kid`, `nonce`, `ts`, `sig`; tanda tangan atas method + path + sha256(body) + nonce + ts. `ts` di luar ±300 detik ditolak.

**Autentikasi admin:** sesi web dengan MFA (TOTP/WebAuthn) + step-up untuk operasi sensitif, atau API token ber-scope (`license:read`, `license:write`, `key:rotate`) dengan masa berlaku ≤90 hari. Rincian sesi ada di §9.1.

---

## 9. RBAC dan audit

| Peran | Boleh |
|---|---|
| `license_admin` | Terbitkan, renewal, suspend, revoke instance |
| `license_support` | Baca status, kirim ulang email, **tidak** mengubah |
| `auditor` | Baca semua + ekspor audit, tidak mengubah |
| `key_custodian` | Rotasi kunci; wajib dua orang untuk aktivasi kunci baru |

### 9.1 Sesi administrator dan step-up

Masa sesi mengikuti risiko, bukan satu angka untuk semua.

| Jenis | Masa berlaku | Idle | MFA | Step-up |
|---|---|---|---|---|
| Sesi interaktif admin | absolut **8 jam** | **30 menit** | wajib saat login | wajib untuk aksi di bawah |
| Token API otomatis | **≤90 hari** | — | saat penerbitan | tidak dapat menggantikan step-up |
| Sesi dukungan (read-only) | 4 jam | 15 menit | wajib | tidak berlaku |

**Aksi yang wajib step-up (MFA ulang ≤5 menit):**

- Menerbitkan lisensi baru.
- Renewal 12 bulan.
- Revoke instance atau suspend lisensi.
- Menyetujui request aktivasi offline.
- Rotasi atau pencabutan kunci penandatangan.

**Aturan keras:**

- Token API ≤90 hari hanya untuk otomasi baca/terjadwal; **tidak** boleh melakukan empat aksi terakhir di daftar step-up. Aksi itu hanya lewat sesi interaktif.
- Token disimpan dalam bentuk hash (`sha256`), ditampilkan sekali saat penerbitan, dapat dicabut seketika.
- Sesi terikat ke perangkat (cookie `__Host-`, `SameSite=Strict`, `HttpOnly`, `Secure`) + daftar sesi aktif yang dapat dilihat pemilik.
- Login gagal 5× → kunci 15 menit per akun dan per IP; tidak membocorkan apakah akun ada.
- Setiap aksi menulis `lic_events` dengan `actor_id`, `request_id`, `mfa_at`, IP, dan payload tersaring.

Audit:
- `lic_events` append-only, rantai hash (`prev_hash`, `hash`) untuk bukti integritas.
- Setiap aksi menyimpan `request_id`, aktor, IP, dan payload tersaring (tanpa kunci mentah, tanpa data siswa).
- Retensi ≥ 7 tahun; ekspor immutable tersedia untuk auditor.

### 9.2 Audit: batas yang harus dinyatakan

Rantai hash + trigger append-only mendeteksi perubahan biasa, tetapi **tidak** mendeteksi aktor
dengan hak penuh atas database: ia dapat menghapus trigger, menulis ulang baris, dan menghitung
ulang seluruh rantai. Klaim "audit tidak dapat diubah" tanpa kualifikasi adalah klaim palsu.

Yang benar-benar menutup celah itu: `head_hash` dikirim berkala ke sink append-only eksternal
(atau notaris waktu), plus checkpoint harian di luar database. Belum diimplementasikan (SF-20).

### 9.3 Status implementasi Phase 2C

| Kontrol | Nilai terealisasi |
|---|---|
| Sesi interaktif admin | absolut 8 jam, idle 30 menit |
| Step-up | 5 menit, wajib untuk 6 aksi sensitif |
| Token API panjang | **tidak ada** di layanan ini; tidak ada jalur bypass MFA |
| MFA | TOTP RFC 6238 (±1 step), replay ditolak via `totp_last_step` |
| Password | scrypt N=16384, salt 16 byte, `timingSafeEqual` |
| RBAC | 4 peran, deny-by-default, `school_admin` terikat `school_id` |
| Audit | rantai hash + trigger append-only + redaksi payload + `request_id` |
| Entitlement | hanya `policyEntitlements(license)`; field klien dibuang sebelum hashing |

Bukti: `test/phase2c-*.test.mjs` (45 test) di repo `celms-license`.

---

## 10. Model ancaman dan mitigasi

| ID | Ancaman | Dampak | Mitigasi |
|---|---|---|---|
| T1 | Keygen manual | Lisensi gratis | Kunci acak 160-bit, hanya hash disimpan, aktivasi wajib server |
| T2 | Kloning instalasi | Dua sekolah satu lisensi | Ikatan public key + fingerprint, kuota 1 instance produksi, deteksi `last_seen` ganda, sertifikat 7 hari |
| T3 | Jam dimundurkan | Lisensi kedaluwarsa tampak aktif | `server_time` bertanda tangan, catat `clock_skew`, tolak bila waktu mundur > 5 menit |
| T4 | Replay response offline | Sertifikat dipakai ulang | Nonce single-use, request 72 jam, `jti` unik, pencabutan jti |
| T5 | Kunci penandatangan bocor | Semua lisensi bisa dipalsukan | KMS, rotasi 90 hari, daftar kid dicabut, TTL sertifikat pendek |
| T6 | MITM | Sertifikat palsu | TLS + verifikasi tanda tangan independen dari transport |
| T7 | Dev Center dipakai menyerang | Aktivasi ilegal | Tidak ada private key; tidak ada endpoint mutasi lisensi; read-only |
| T8 | Eskalasi di aplikasi sekolah | Status lisensi diubah admin sekolah | Status diturunkan dari sertifikat bertanda tangan, bukan kolom editable |
| T9 | License API mati | Sekolah berhenti | Toleransi offline 30 hari, refresh berjitter, retry idempoten |
| T10 | Kunci lisensi bocor | Penyalahgunaan | Kunci saja tidak cukup; aktivasi butuh persetujuan + revoke cepat |
| T11 | Backup/restore membawa status aktif | Memperpanjang lisensi dengan restore | Sertifikat bertanggal; verifikasi ulang setelah restore |
| T12 | Kunci lisensi dipakai sebagai bearer | Siapa pun yang melihat kunci bisa aktivasi | `key_proof` terikat challenge + tanda tangan instance; kunci mentah tidak pernah dikirim |
| T13 | Aktivasi bersamaan | Dua instance produksi pada satu lisensi | `SELECT ... FOR UPDATE` pada baris lisensi + unique index |
| T14 | Test key dipin di build production | Sertifikat palsu diterima | Build production menolak `kid` test; daftar `kid` di-hardcode per environment |
| T15 | Token admin Dev Center dicuri | Renewal/revoke tidak sah | Token ≤15 menit + MFA + scope sempit + audit `request_id` |
| T16 | Kunci lisensi bocor ke log/dukungan | Penyalahgunaan | Hanya `sha256` dan `key_prefix` yang disimpan/ditampilkan |

---

## 11. Rencana file (belum dikerjakan)

### 11.1 Layanan baru `celms-license` (repo terpisah)

| File | Isi |
|---|---|
| `src/http/routes.ts` | Definisi endpoint v1 |
| `src/http/activation.ts` | Handler aktivasi online |
| `src/http/refresh.ts` | Handler refresh sertifikat |
| `src/http/offline.ts` | Unggah request, hasilkan response |
| `src/http/admin.ts` | Renewal, suspend, revoke |
| `src/domain/license-state.ts` | State machine + transisi legal |
| `src/domain/entitlements.ts` | Matriks entitlement per status |
| `src/domain/certificate.ts` | Payload kanonik, terbitkan, verifikasi |
| `src/crypto/keys.ts` | KMS adapter, rotasi, daftar dicabut |
| `src/crypto/canonical.ts` | Serialisasi kanonik JSON |
| `src/store/*.ts` | Repository tabel `lic_*` |
| `src/audit/chain.ts` | Rantai hash event |
| `migrations/*.sql` | Skema bagian 2 |

### 11.2 Sisi sekolah (`D:\Project\celms-prod`) — belum disentuh

| File | Perubahan |
|---|---|
| `app/Services/License/LicenseClient.php` (baru) | HTTP klien, tanda tangan request, retry |
| `app/Services/License/CertificateVerifier.php` (baru) | Verifikasi Ed25519 + kid + jti |
| `app/Services/License/LicenseState.php` (baru) | Turunkan state dari sertifikat |
| `app/Http/Middleware/EnforceLicense.php` (baru) | Gate terpusat berbasis entitlement |
| `app/Policies/*` | Tambah cek entitlement pada operasi tulis |
| `config/license.php` (baru) | Public keys dipin, endpoint, interval refresh |
| `database/migrations/*_add_certificate_columns_to_licenses.php` | Kolom aditif bagian 2.1 |
| `app/Services/LicenseService.php` | **Hapus** jalur aktivasi simulasi |
| `app/Console/Commands/LicenseRefresh.php` (baru) | Refresh terjadwal + jitter |
| `resources/views/system/license/index.blade.php` | Tampilkan status sertifikat, bukan form kunci bebas |

### 11.3 Dev Center (read-only)

| File | Perubahan |
|---|---|
| `instance-registry.mjs` | Field opsional `license_id`; tolak >1 instance produksi per lisensi |
| `instance-connector.mjs` | Baca metadata lisensi dari berkas aman (tanpa private key) |
| `drift.mjs` | Dimensi `license` (advisory), tidak memengaruhi verdict |
| `license-proxy.mjs` (baru) | Teruskan aksi admin ke License API + `Idempotency-Key`, tanpa menyimpan keputusan |
| `admin-auth.mjs` (baru) | Sesi admin, MFA hook, RBAC map, batas 15 menit |
| `public/*` | Panel lisensi terpisah dari health: aksi terbitkan/aktivasi/renewal/suspend/revoke |

---

## 12. Matriks test

| Level | Kasus |
|---|---|
| Unit | Serialisasi kanonik stabil; verifikasi tanda tangan sah/salah; state machine menolak transisi ilegal; matriks entitlement per sumbu; `key_proof` berubah bila challenge berubah |
| Integrasi | Aktivasi sukses; kunci tidak dikenal; kuota instance produksi penuh; refresh memperbarui `exp`; challenge kedaluwarsa |
| Replay | Challenge dipakai dua kali; `key_proof` lama diputar ulang; response offline diputar ulang; `Idempotency-Key` sama untuk dua renewal |
| Clone | Salin DB + sertifikat ke host kedua; aktivasi instance kedua pada lisensi produksi; `last_seen` ganda dari dua IP |
| Forged signature | Sertifikat ditandatangani test key di build production; payload diubah setelah ditandatangani; `kid` asing |
| Offline expiry | Request >72 jam; response >7 hari; impor setelah `exp`; impor tanpa request lokal yang cocok |
| Clock rollback | Jam dimundurkan < 5 menit; > 5 menit; `server_time` lebih baru dari jam lokal; restore backup dengan `last_verified` lama |
| Concurrent | Dua aktivasi paralel untuk lisensi sama; dua refresh paralel; renewal ganda dengan idempotency berbeda |
| Authorization | Renewal tanpa peran; suspend oleh `license_support`; revoke tanpa MFA; akses lintas sekolah |
| Legacy migration | Kunci format lama ditolak sistem baru; record lama terinventarisasi; pelanggan sah mendapat lisensi baru; rollback mengembalikan jalur lama |
| Enforcement | expired memblokir tulis, membuka baca/ekspor/backup; `cert_expired` recovery; suspended; revoked |
| E2E | Install → aktivasi → refresh harian → grace 30 hari → expired → renewal → aktif kembali |

---

## 13. Blocker

1. **MySQL lokal 13308 mati** — PHPUnit CELMS tidak dapat dijalankan; inventarisasi record lisensi lama **belum dapat dijalankan** (query sudah disiapkan, hasil UNKNOWN).
2. **Kustodi kunci belum ditetapkan** — perlu keputusan KMS/HSM mana dan siapa dua pemegang akses.
3. **Host dan TLS License API belum ada** — domain, sertifikat, dan lingkungan staging.
4. **Jalur aktivasi palsu masih aktif** — wajib dimatikan sebelum rilis, tetapi **tidak sekarang** (lihat §15).
5. **Dev Center belum punya autentikasi admin** — perlu MFA + RBAC sebelum boleh menjadi control surface.
6. **Data sekolah (NPSN/kontak) belum tersedia** — registry sekolah belum ada.
7. **Public key production belum ada** — belum ada `kid` nyata untuk dipin di build.

---

## 14. Rekomendasi

**GO** untuk membangun di lingkungan terpisah (repo `celms-license`, staging), dengan urutan:
1. Kontrak data + sertifikat + verifier + test signing key.
2. License API: challenge, aktivasi online, refresh, audit rantai hash.
3. Jalur offline manual dengan persetujuan administrator.
4. Integrasi sekolah di staging dengan feature flag `license.driver`, termasuk middleware enforcement.
5. Dev Center sebagai control surface: UI + proxy aksi, RBAC, MFA, tanpa private key.
6. Dry-run migrasi legacy di salinan database.

**NO-GO** untuk produksi sebelum lima prasyarat: kustodi kunci, host TLS, autentikasi admin Dev Center, dry-run migrasi legacy yang lulus, dan database test yang hidup.

---

## 15. Migrasi lisensi legacy

### 15.1 Kondisi awal

Jalur lama tetap **aktif** dan tidak dimatikan sekarang. Kunci format `CELMS-XXXX-XXXX-XXXX-XXXX` masih diterima kode saat ini; itu fakta yang harus dikelola, bukan diabaikan.

### 15.2 Inventarisasi (belum dijalankan — MySQL mati)

Query read-only yang disiapkan:

```sql
SELECT COUNT(*) AS total,
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS aktif,
       SUM(CASE WHEN expired_date < NOW() THEN 1 ELSE 0 END) AS lewat_tanggal,
       MIN(created_at) AS tertua, MAX(created_at) AS terbaru
FROM licenses;

SELECT license_key, status, activated_at, expired_date, created_at
FROM licenses ORDER BY created_at;
```

Klasifikasi setiap record:

| Kelas | Kriteria | Tindakan |
|---|---|---|
| A — sah, terverifikasi | Ada bukti pembelian/kontrak + instalasi dikenal | Terbitkan lisensi v1.0, masa berlaku dihormati |
| B — sah, bukti kurang | Instalasi aktif, tidak ada bukti administrasi | Verifikasi manual oleh License Administrator |
| C — uji internal | Domain/instalasi dev, milik tim | Diterbitkan lisensi developer, bukan produksi |
| D — tidak dikenal | Tidak ada pemilik, kunci acak, duplikat | Tidak dimigrasikan; ditolak sistem baru |
| E — kedaluwarsa lama | `expired_date` lewat jauh | Arsipkan; tidak dimigrasikan otomatis |

### 15.3 Mekanisme transisi

1. **Dual-path, bukan big bang.** Konfigurasi `license.driver = legacy | v1`. Default tetap `legacy` sampai instance dimigrasikan satu per satu.
2. **Kunci baru diterbitkan**, bukan kunci lama diadopsi. Kunci lama tidak pernah menjadi kunci v1.0 karena formatnya dapat ditebak dan tidak pernah terikat instance.
3. **Pemetaan disimpan** di `lic_legacy_map` (license_lama_id, license_key_lama_hash, license_id_baru, kelas, aktor, waktu) agar jejak audit tidak hilang.
4. **Instalasi menerima kunci baru** lewat aktivasi biasa (online/offline) saat jendela migrasi dibuka; tidak ada penulisan otomatis ke database sekolah.
5. **Setelah instance memakai `driver=v1`**, jalur legacy untuk instance itu dinonaktifkan, tetapi baris `licenses` lama **tidak dihapus**.

### 15.4 Penolakan kunci palsu

- Validasi v1.0 hanya menerima sertifikat bertanda tangan dengan `kid` yang dipin; kunci teks biasa selalu ditolak, termasuk yang berformat benar.
- Endpoint aktivasi v1.0 tidak pernah menerima `license_key` mentah tanpa `key_proof` + tanda tangan instance.
- Kunci legacy yang dicoba pada sistem v1.0 dicatat sebagai `legacy_key_rejected` (bukan error senyap), agar tim dukungan dapat menghubungi pemiliknya.

### 15.5 Rollback

| Skenario | Tindakan | Waktu |
|---|---|---|
| Migrasi satu instance gagal | Set `license.driver=legacy` pada instance itu; `licenses` lama masih utuh | < 5 menit |
| Masalah sistemik pada API | Hentikan cutover; instance yang belum dimigrasi tidak tersentuh | segera |
| Data lisensi baru rusak | Restore tabel `lic_*` dari backup harian; jalur legacy tetap jalan | ≤ 1 jam |
| Kunci signing bermasalah | Aktifkan kunci sebelumnya (`rotating`), terbitkan ulang sertifikat | ≤ 1 jam |

Syarat rollback aman: migration v1.0 **aditif** (tidak ada drop/rename), `licenses` lama tidak diubah strukturnya, dan setiap instance menyimpan sertifikat di samping record lama.

### 15.6 Penanganan pelanggan

1. Surat/pemberitahuan 30 hari sebelum jendela migrasi untuk setiap sekolah kelas A/B.
2. Bantuan aktivasi satu-satu (online atau offline) untuk sekolah dengan jaringan terbatas.
3. Selama transisi, tidak ada fitur yang dimatikan pada instalasi yang masih `legacy` dan masih dalam masa berlaku sah.
4. Sekolah yang tidak merespons tetap berjalan di jalur legacy; tidak ada pemutusan mendadak tanpa kontak.

### 15.7 Rollback operasional ≠ rollback autentikasi

Dua hal ini sering digabung dan menghasilkan celah: "kembalikan ke versi lama" lalu tanpa sadar menghidupkan lagi jalur aktivasi simulasi.

| Jenis rollback | Yang dikembalikan | Yang **tidak** boleh terjadi |
|---|---|---|
| **Operasional** | Versi aplikasi, konfigurasi, `license.driver`, data | Jalur penerbitan lisensi simulasi hidup kembali |
| **Autentikasi** | Kepercayaan pada `kid` lama (`rotating` → `active`) | Kunci `compromised` diaktifkan lagi |
| **Data** | Restore `lic_*` dari backup | Restore yang menghapus jejak audit |

**Aturan:** me-rollback aplikasi ke build sebelumnya **tidak** boleh membuat `LicenseService::activate()` (jalur regex) dapat menerima kunci lagi. Build yang di-rollback tetap menjalankan verifikasi sertifikat untuk instance yang sudah `driver=v1`; hanya instance yang belum dimigrasi yang memakai jalur lama.

**Data rescue tanpa menerima kunci palsu.** Bila instalasi tidak dapat memverifikasi apa pun (API mati, sertifikat rusak, `kid` dicabut), akses penyelamatan tetap tersedia tanpa membuka autentikasi lisensi:

| Mode | Syarat | Boleh | Tidak boleh |
|---|---|---|---|
| `data_rescue` | Superadmin lokal + alasan tertulis + tercatat | Login, baca, ekspor, backup, administrasi kritis | Menulis data baru, menerbitkan sertifikat, mengaktifkan lisensi |
| `break_glass` | Dua admin lokal menyetujui dalam 24 jam | Hal yang sama + restore | Menerima kunci teks apa pun |

- `data_rescue` **bukan** aktivasi. Ia tidak mengubah sumbu administrative dan tidak menghasilkan sertifikat.
- Tidak ada endpoint yang menerima `license_key` berbentuk teks pada mode ini.
- Setiap pemakaian menghasilkan `lic_events` bertipe `data_rescue_started` / `data_rescue_ended` dan tampil di dashboard sebagai anomali sampai ditutup.
- Batas waktu: 72 jam, diperpanjang manual dengan persetujuan kedua.

---

## 16. Ringkasan perubahan dari revisi founder

| # | Keputusan | Perubahan dokumen |
|---|---|---|
| 1 | Dev Center sebagai antarmuka aksi | §1.1–1.2: control surface + proxy, tanpa private key |
| 2 | KMS/HSM prioritas, test key terpisah | §6.1–6.2: tabel kustodi, rotasi, kompromi, trust |
| 3 | Sertifikat 7 hari tidak diperpanjang; recovery 30 hari | §3.3: `cert_expired` eksplisit, larangan manipulasi jam |
| 4 | Kunci bukan bearer credential | §4–5: challenge + `key_proof` + tanda tangan instance |
| 5 | Migrasi legacy | §15: inventarisasi, kelas A–E, dual-path, rollback |
| 6 | Grace 30 hari; empat sumbu status | §3.1–3.2: administrative/temporal/certificate/connectivity |
| 7 | Test gate tambahan | §12: replay, clone, forged signature, offline expiry, clock rollback, concurrent, authz, legacy |
| 8 | Batas implementasi | §0.3, §13: Phase 3 BLOCKED, tanpa perubahan produksi |
| 9 | Key proof + bootstrap | §4.1: HMAC ber-pepper, bootstrap HTTPS diizinkan, PoP wajib, test replay & pencurian request |
| 10 | Rollback dipisah | §15.7: operasional vs autentikasi vs data; `data_rescue` tanpa menerima kunci teks |
| 11 | Expiry dipisah 4 kondisi | §3.3.1: `invalid_signature`, `cert_expired`, `license_expired`, `verification_overdue` + floor/counter |
| 12 | Sesi admin per risiko | §9.1: 8 jam / 30 menit idle, step-up 5 menit, token ≤90 hari tanpa step-up |
