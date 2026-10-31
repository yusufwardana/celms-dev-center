# Release Monitor v1 — Test Report dan Evidence

Tanggal: 31 Oktober 2026
Lingkungan: Windows 10, Node.js lokal, Dev Center loopback `127.0.0.1:4310`
Status: **82 test lulus, 0 gagal. Tidak ada perubahan produksi.**

---

## 1. Suite test lengkap

Perintah: `node --test *.test.mjs` di `D:/Project/celms-dev-center`

| Berkas | Jumlah test | Hasil |
|---|---|---|
| `release-monitor.test.mjs` | 24 | lulus |
| `release-api.test.mjs` | 4 | lulus |
| `drift.test.mjs` | 5 | lulus |
| `history.test.mjs` | 3 | lulus |
| `instance-connector.test.mjs` | 6 | lulus |
| `instance-registry.test.mjs` | 6 | lulus |
| `instances-api.test.mjs` | 6 | lulus |
| `jobs.test.mjs` | 1 | lulus |
| `managed-server.test.mjs` | 3 | lulus |
| `persistence.test.mjs` | 1 | lulus |
| `process.test.mjs` | 3 | lulus |
| `process-dispatcher.test.mjs` | 7 | lulus |
| `server.test.mjs` | 3 | lulus |
| `settings.test.mjs` | 2 | lulus |
| `sync-observation.test.mjs` | 6 | lulus |
| `versions.test.mjs` | 5 | lulus |
| **Total** | **85** | **85 pass · 0 fail** |

Keluaran ringkas:

```
ℹ tests 85
ℹ pass 85
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
```

---

## 2. Matriks kasus Release Monitor

| Kasus | Perilaku yang diuji | Hasil |
|---|---|---|
| Manifest tidak ada | `missing`, rilis approved `unknown` | lulus |
| Manifest memuat field rahasia | ditolak `invalid`, alasan menyebut rahasia | lulus |
| Manifest ada tanpa `approved` | bukan rilis resmi, detail menjelaskan | lulus |
| Dua rilis approved | dipilih `approved_at` terbaru | lulus |
| `config/version.php` dibaca sebagai teks | tidak mengeksekusi PHP | lulus |
| Path di luar allowlist (`.env`, `../`) | ditolak dengan alasan, bukan dilewati diam-diam | lulus |
| Live HTTP 200 tanpa header | `UNVERIFIED`, bukan "versi sama" | lulus |
| Live dengan header versi | `VERIFIED`, versi/build terbaca | lulus |
| Live timeout | `unreachable` + "bukan bukti hosting mati" | lulus |
| Tanpa manifest approved | komparasi `UNKNOWN` penuh | lulus |
| Build lokal cocok, live tanpa header | `updateAvailable MATCH`, `drift UNKNOWN` | lulus |
| Build lokal berbeda | `updateAvailable DRIFT`, `mismatch DRIFT` | lulus |
| Provider cPanel gagal | `blocked`, bukan sukses | lulus |
| Provider cPanel tidak dikonfigurasi | `blocked` dengan alasan eksplisit | lulus |
| Observasi cPanel basi | `blocked`, `evidence.fresh=false` | lulus |
| Observasi cPanel segar | `present`, `identityVerified` tetap `false` | lulus |
| Observasi cPanel berisi rahasia | ditolak `blocked` | lulus |
| Kesegaran dari waktu | `fresh`/`stale`/`unknown` untuk timestamp masa depan | lulus |
| Cache TTL | provider tidak dipanggil dua kali dalam 60 detik | lulus |
| Build lokal nyata dari disk | versi, build, fingerprint terbaca | lulus |
| Tanpa manifest approved, berkas live = lokal | drift/mismatch `MATCH`, `updateAvailable` tetap `UNKNOWN` | lulus |
| Tanpa manifest approved, berkas live berbeda | drift/mismatch `DRIFT` | lulus |
| Berkas live di luar allowlist (`.env`) | diabaikan provider, tidak masuk evidence | lulus |

### 2.1 Test endpoint (server HTTP nyata, port acak)

| Kasus | Harapan | Hasil |
|---|---|---|
| `GET /api/release-monitor` tanpa manifest approved | 200, `latestApproved.status=unknown`, `live.identity=UNVERIFIED`, `comparison.updateAvailable=UNKNOWN` | lulus |
| `GET /api/release-monitor?force=1` tanpa token | `403` + alasan token sesi | lulus |
| Request dengan `Origin: https://evil.test` | `403` | lulus |
| Payload laporan | tidak memuat `password`, `secret`, `bearer `, `api_key`, `private_key` | lulus |

---

## 3. Evidence UI (dashboard nyata, bukan unit test)

Server dijalankan dari `node server.mjs` (PID 13464, `127.0.0.1:4310`), panel dibuka di
browser, isinya dibaca dari DOM setelah data API dimuat:

```
Latest approved release :: UNKNOWN · tidak ada manifest approved
Local deployed version  :: v1.1 build 1000 · 38d3520
Live deployed version   :: UNVERIFIED · Hosting tidak menyediakan header versi CELMS.
                           HTTP aktif tidak membuktikan versi deployed.
Update available        :: UNKNOWN
Release mismatch        :: UNKNOWN
Deployment drift        :: UNKNOWN
Last successful check   :: 31 Okt 2026, 21.33 · kesegaran fresh
Connection / error status :: OK · live HTTP 200 · cPanel blocked
```

Status baris: `Tidak ada manifest rilis bertanda approved; perbandingan tidak dapat dilakukan.`

Kedelapan field yang diminta ada, dan semuanya berasal dari API — bukan nilai yang
ditulis tangan di handler.

---

## 4. Bukti tidak ada perubahan produksi

| Pemeriksaan | Perintah | Hasil |
|---|---|---|
| Working tree `celms-prod` | `git -C celms-prod status --short` | 0 baris |
| HEAD `celms-prod` | `git -C celms-prod rev-parse --short HEAD` | `38d3520` (tidak berubah) |
| Artefak rilis utuh | `sha256sum celms-releases/20261020-173849/celms-cpanel-install-20261020.zip` | `a6b3629e315566a1f356db288a136892bc859b903634b20a8f91e9d0a196cbe8` = nilai di manifest |
| Berkas baru di direktori rilis | `ls celms-releases/20261020-173849` | bertambah satu: `release-manifest.json` (metadata, bukan artefak) |
| Panggilan write ke cPanel | tool `si_cpanel_user_api_method_execute_on_host_write` | tidak diekspos di config, tidak pernah dipanggil |
| Panggilan UAPI ke server live | semua `execute_on_host_read` | gagal karena host tidak ter-resolve → tidak ada efek samping |
| Deploy / upload / migrasi / restart | — | tidak dilakukan |

Catatan: sesi cPanel yang dipakai untuk membaca docroot hanya memakai endpoint
`/execute/<Module>/<Method>` bertanda `readOnly: true`
(`DomainInfo/primary_domain`, `DomainInfo/list_domains`, `DomainLookup/getdocroot`).

---

## 5. Bukti manifest rilis

```json
{
  "release_id": "20261020-173849",
  "version": "1.1",
  "build": "1000",
  "commit": null,
  "approved": false,
  "artifact": {
    "name": "celms-cpanel-install-20261020.zip",
    "bytes": 39916623,
    "sha256": "a6b3629e315566a1f356db288a136892bc859b903634b20a8f91e9d0a196cbe8"
  }
}
```

`commit: null` disengaja: artefak dibuat 20 Okt 2026, sedangkan commit pertama
`celms-prod` bertanggal 30 Okt 2026. Tidak ada commit yang sah untuk diklaim.

---

## 6. Kesimpulan

- Klaim yang didukung bukti: monitor membaca manifest, build lokal, dan header live;
  status jaringan dan kegagalan konektor jujur; test 82/82 lulus; produksi tidak tersentuh.
- Klaim yang **tidak** didukung bukti: identitas release live, kesamaan deployment live,
  dan commit asal artefak terakhir. Ketiganya dilaporkan sebagai `UNVERIFIED`/`UNKNOWN`.
