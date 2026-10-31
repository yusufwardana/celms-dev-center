# WEBPROS MCP — Audit Koneksi dan Kapabilitas

Tanggal audit: 31 Oktober 2026
Lingkup: koneksi MCP WebPros di Hermes, inventaris server, kemampuan baca UAPI, dan
kesesuaiannya untuk membuktikan identitas rilis live CELMS.
Status: **audit selesai. Koneksi terautentikasi, tetapi pembacaan server gagal karena
pemetaan host di akun WebPros. Tidak ada perubahan pada produksi.**

---

## 1. Koneksi yang tersedia (tidak meminta kredensial baru)

| Item | Nilai | Bukti |
|---|---|---|
| Server MCP | `https://mcp.webpros.com/api/mcp` | `hermes config get mcp_servers.webpros-mcp` |
| Autentikasi | OAuth (client `Hf3QmY8LpRs2KaV7NxTwJe6CgUz9BdMiP4vXnLq1Zo`) | `mcp-tokens/webpros-mcp.client.json` |
| Token aktif | ada, `expires_at` valid, scope `openid offline_access` | `mcp-tokens/webpros-mcp.json` |
| Tools ekspos | 5 | `tools/list` via JSON-RPC |
| Tool tulis | `si_cpanel_user_api_method_execute_on_host_write` **di-exclude** di config Hermes | `mcp_servers.webpros-mcp.tools.exclude` |
| Lokasi kredensial | di luar repo (`%LOCALAPPDATA%/hermes/mcp-tokens`) | tidak ada salinan di `celms-dev-center` |

Kesimpulan: koneksi sah sudah ada. Tidak ada kredensial baru yang diminta atau dibuat.

Tools yang terdaftar:

1. `si_cpanel_allowed_hosts_list`
2. `si_cpanel_user_api_method_list`
3. `si_cpanel_user_api_method_usage`
4. `si_cpanel_user_api_method_execute_on_host_read`
5. `si_cpanel_user_api_method_execute_on_host_write` (tidak tersedia untuk Hermes — di-exclude)

Read-only ditegakkan di dua lapis: tool tulis tidak diekspos ke agen, dan tool read
menolak method yang tidak bertanda `readOnly: true`.

---

## 2. Inventaris server dan akun

| Item | Nilai |
|---|---|
| Jumlah server terdaftar | 1 |
| `serverGuid` | `bcbd9f59-9fa0-470a-9c5c-5b88d48983e7` |
| `serverHost` | `https://admin.websitesekolah1.my.id:2083` |
| Akun cPanel yang menghosting live CELMS | `sma1nguntoronadi` |
| Domain akun | `smanegeri1nguntoronadi.sch.id` |
| Subdomain aplikasi | `perpus.smanegeri1nguntoronadi.sch.id` |
| Docroot live | `/home/sma1nguntoronadi/public_html/perpus.smanegeri1nguntoronadi.sch.id/public` |

Bukti docroot dan domain: UAPI `DomainInfo/primary_domain`, `DomainInfo/list_domains`,
`DomainLookup/getdocroot` melalui sesi cPanel read-only (bukan MCP).

**Temuan kunci:** host yang terdaftar di akun WebPros (`admin.websitesekolah1.my.id`)
berbeda dari server/akun yang benar-benar menjalankan CELMS live
(`smanegeri1nguntoronadi.sch.id`). Keduanya menunjuk IP publik yang sama
(`54.255.114.212`), tetapi registrasi akun pada MCP tidak cocok.

---

## 3. Uji eksekusi UAPI melalui MCP

Setiap panggilan `si_cpanel_user_api_method_execute_on_host_read` mengembalikan galat
identik, baik lewat tool MCP maupun lewat JSON-RPC langsung ke `mcp.webpros.com`:

```
The host name admin.websitesekolah1.my.id:2083 could not be resolved.
Check the server address in Dashboard; if it is correct, retry later.
```

Percobaan: `DomainInfo/primary_domain`, `DomainInfo/list_domains`,
`Variables/get_user_information`, `Fileman/list_files`, dan `si_cpanel_allowed_hosts_list`
dengan filter `serverHost` — semuanya gagal pada eksekusi, sementara
`allowed_hosts_list` (yang tidak menyentuh host) sukses.

Uji pembanding dari mesin lokal:

| Uji | Hasil |
|---|---|
| `nslookup admin.websitesekolah1.my.id` (resolver lokal) | `54.255.114.212` |
| Resolve via `8.8.8.8` dan `1.1.1.1` | `54.255.114.212` |
| Resolve via NS otoritatif `ns1.websitesekolah1.my.id` | `54.255.114.212` |
| `AAAA` record | tidak ada (bukan penyebab) |
| TLS `openssl s_client` port 2083 | `CN=admin.websitesekolah1.my.id`, SAN lengkap |
| `curl https://admin.websitesekolah1.my.id:2083/` | HTTP 200 |

Artinya host hidup dan dapat di-resolve dari publik. Kegagalan resolusi terjadi di sisi
WebPros (registrasi/pemetaan server), bukan di jaringan lokal.

### 3.1 Alias `admin.websitesekolah1.my.id` terbukti mesin dan akun yang sama

Login cPanel lewat `https://admin.websitesekolah1.my.id:2083` berhasil dengan akun yang
sama (`sma1nguntoronadi`), dan UAPI dari host itu mengembalikan:

| Uji | Hasil |
|---|---|
| `DomainInfo/primary_domain` | `smanegeri1nguntoronadi.sch.id` |
| `DomainInfo/list_domains` | subdomain `perpus.smanegeri1nguntoronadi.sch.id` |
| `DomainLookup/getdocroot` | `/home/sma1nguntoronadi/public_html/perpus.smanegeri1nguntoronadi.sch.id/public` |
| `Fileman/get_file_content` `config/version.php` | 1671 byte, `sha256 44c067f3…4242ee` |
| `Fileman/get_file_information` `release-manifest.json` | tidak ada ("not available") |

Kesimpulan: nama host yang didaftarkan **valid dan mengarah ke server yang benar**. Karena
itu galat "could not be resolved" adalah kegagalan di sisi WebPros (resolver/registrasi),
bukan salah alamat yang bisa diperbaiki dari repo. Pesan galat menulis host **beserta port**
(`admin.websitesekolah1.my.id:2083`) sebagai "host name", yang mengindikasikan port ikut
diumpankan ke resolver DNS.

Sementara MCP belum bisa dipakai, bukti live diambil lewat sesi cPanel read-only
(`Fileman/get_file_content`) dan ditulis ke `release-cpanel-observation.json` sebagai hash
per berkas. Jalur ini read-only, tidak menyimpan kredensial di repo, dan dipakai Release
Monitor untuk perbandingan lokal vs live.

---

## 4. Kapabilitas baca yang tersedia (untuk Release Monitor)

Method read yang relevan dan tersedia untuk koneksi ini:

| Method | Kegunaan untuk bukti rilis | readOnly |
|---|---|---|
| `fileman-list_files` | daftar isi docroot / direktori rilis | ya |
| `fileman-get_file_information` | ukuran, mtime, permission berkas | ya |
| `fileman-get_file_content` | baca `config/version.php`, `release-manifest.json` | ya |
| `domaininfo-list_domains` | konfirmasi subdomain aplikasi | ya |
| `domainlookup-getdocroot` | docroot sebenarnya | ya |
| `variables-get_user_information` | identitas akun, home dir | ya |
| `backup-list_backups` | keberadaan backup akun | ya |
| `logmanager-list_error_logs` / `view_error_log` | galat PHP domain | ya |

Tidak ada method read-only yang memberi commit SHA, tag git, atau tanda tangan artefak.
Kesimpulan kapabilitas:

| Pertanyaan | Jawaban berbasis bukti |
|---|---|
| Bisa baca release manifest? | **Bisa**, jika berkas `release-manifest.json` ada di docroot dan host mapping diperbaiki |
| Bisa baca commit SHA? | **Tidak langsung.** Hanya jika commit ditulis ke berkas di dalam deployment |
| Bisa baca versi aplikasi? | **Bisa sebagai isi berkas** (`config/version.php`), bukan versi runtime |
| Bisa buktikan identitas rilis live? | **Tidak** dari MCP saja. Perlu header HTTP bertanda tangan atau manifest + hash yang dibandingkan |
| Versi cPanel = versi CELMS? | **Tidak.** Tidak pernah dipakai sebagai proksi versi aplikasi |

---

## 5. Keputusan arsitektur integrasi

| Opsi | Keputusan |
|---|---|
| Dev Center memanggil MCP langsung | **Ditolak.** Token OAuth berada di Hermes; menaruhnya di proses dashboard memperluas permukaan kredensial dan melanggar larangan menaruh kunci di source/frontend |
| Dev Center memakai adapter snapshot | **Dipilih.** Hermes melakukan pembacaan read-only, menulis `release-cpanel-observation.json` (metadata nonrahasia + `observedAt`), Dev Center mengonsumsinya lewat `fileCpanelEvidenceProvider()` |
| Snapshot tanpa batas waktu | **Ditolak.** Snapshot lebih tua dari 30 menit menjadi `blocked`, bukan `present` |

Berkas adapter divalidasi: field bernama rahasia ditolak, timestamp wajib, dan
`identityVerified` tidak pernah dinaikkan sendiri oleh dashboard.

---

## 6. Larangan yang dipatuhi

- Tidak ada deploy, unggah, atau tulis berkas ke server live.
- Tidak ada perubahan basis data atau migrasi.
- Tidak ada restart aplikasi.
- Tidak ada perubahan pada sistem lisensi.
- Tidak ada konektor SSH/SFTP alternatif yang dibuat.
- Tidak ada panggilan tool write (`execute_on_host_write` tidak diekspos dan tidak dipanggil).

---

## 7. Blocker aktual

1. **Pemetaan/resolusi host di sisi WebPros gagal.** Server terdaftar
   `admin.websitesekolah1.my.id:2083`; host terbukti hidup, valid TLS, dan mengarah ke akun
   yang benar (§3.1), tetapi backend WebPros tetap menjawab "could not be resolved".
   Perbaikan ada di sisi WebPros (re-registrasi server / dukungan WebPros), bukan di repo.
2. **WebPros Dashboard memerlukan login email + password.** Vault Hermes menyimpan login
   cPanel (`sma1nguntoronadi`) untuk host tersebut, bukan akun WebPros Dashboard. Tanpa itu
   entri server tidak dapat diedit/didaftarkan ulang dari sini.
3. **Identitas rilis live belum terbukti.** HTTP live tidak mengirim `X-CELMS-Version`,
   `X-CELMS-Build`, atau `X-CELMS-Release`, dan tidak ada manifest terpasang di docroot
   yang dapat dibaca. Status: **UNVERIFIED**.
4. **Belum ada rilis bertanda approved.** Manifest `20261020-173849` dibuat, tetapi
   `approved: false` karena keputusan approval adalah milik founder.
5. **Commit asal artefak 20261020 tidak dapat dibuktikan.** Artefak dibangun sebelum
   riwayat git `celms-prod` ada (commit awal 30 Okt 2026), jadi field `commit`
   dikosongkan, bukan diisi tebakan.
