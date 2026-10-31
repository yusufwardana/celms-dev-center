# Release Provenance Audit — `20261020-173849`

Baseline: `47ed30e` · Workspace `D:\Project\celms-dev-center` · Read-only (tidak ada deploy, tidak ada tulis ke `celms-prod` atau hosting).

## 1. Artefak

| Item | Nilai |
|---|---|
| Artefak | `celms-cpanel-install-20261020.zip` |
| Ukuran disk | 39 916 623 byte (manifest: 39 916 623 — cocok) |
| SHA-256 dihitung ulang | `a6b3629e315566a1f356db288a136892bc859b903634b20a8f91e9d0a196cbe8` |
| SHA-256 manifest | `a6b3629e…cbe8` (identik) |
| Verdict checksum | **VERIFIED** |
| Entri ZIP | 10 831 berkas, **tanpa `.git`** |
| Dump DB | `celms-database-HISTORICAL-20261017.sql` (historis, bukan bukti build) |

## 2. Bukti commit sumber (5 berkas sampel)

Metode: isi tiap berkas dibaca dari ZIP tanpa ekstraksi, dinormalisasi CRLF→LF, lalu dicari di seluruh riwayat `D:\Project\celms-prod` (2 commit: `a400867`, `38d3520`).

| Berkas | Byte | SHA-256 (12) | Ditemukan di git |
|---|---|---|---|
| composer.json | 3 055 | `1d5cb893e917` | **tidak ada di commit mana pun** |
| composer.lock | 359 439 | `fd67868a3b9d` | **tidak ada di commit mana pun** |
| config/version.php | 1 671 | `44c067f37df9` | `a400867` |
| public/index.php | 563 | `eba77cba3969` | `a400867` |
| routes/web.php | 5 781 | `b25a4ea1c060` | `a400867` (diubah oleh `38d3520`) |

Kesimpulan: **3/5 berkas menunjuk `a400867`**, 2/5 tidak pernah ada di riwayat repo. Satu commit sumber **tidak dapat disimpulkan**.

Catatan penting: `routes/web.php` di ZIP identik dengan commit awal `a400867`, sedangkan working tree lokal sekarang berbeda (`326d3d62…`). Jadi arah drift adalah lokal → menyimpang dari artefak rilis, bukan sebaliknya.

## 3. Verdict provenance

| Aspek | Verdict | Dasar |
|---|---|---|
| Checksum artefak | **PASS** | sha256 + ukuran cocok dengan manifest |
| Integritas manifest berkas | **PASS** | 5/5 berkas `application/` cocok manifest |
| Commit sumber build | **BLOCKED** | 2/5 berkas tidak ada di riwayat git mana pun |
| Keseluruhan provenance | **PARTIAL** | artefak terbukti utuh, tapi tidak dapat diikat ke commit |

`provenCommit` = `null`. Tidak ada commit yang diisi berdasarkan perkiraan.

## 4. Snapshot lama bertanda INVALID

`release-snapshot-invalidations.json` (schema 2) memuat 4 entri; tidak ada berkas yang dihapus.

| observedAt | Alasan | Commit |
|---|---|---|
| `2026-10-31T21:00:00+07:00` | tanpa hash berkas | `1196ba6` |
| `2026-10-31T22:15:00+07:00` | hash dari salinan lokal, bukan live | `2e13d17` |
| `2026-10-31T16:09:11.996Z` | base64-decode teks: composer.json 607 B (asli 3 055 B) | `f8cd0bc` |
| `2026-10-31T16:24:15.226Z` | sama, hash berkas salah | `c9e874c` |

Snapshot valid pertama: `2026-10-31T16:36:12.135Z` (`47ed30e`), composer.json 3 055 byte, `encoding=utf8`, `charset=utf-8`.

## 5. Kontrak encoding collector (diperketat)

- cPanel `Fileman::get_file_content` mengembalikan **teks** dengan `from_charset`.
- Aturan baru: isi dipakai apa adanya; base64 **hanya** didecode bila `charset` menyatakan `base64`/`binary` **dan** payload round-trip.
- Teks yang kebetulan tampak base64 (mis. token 40 karakter) tidak lagi didecode — ini yang sebelumnya merusak hash.
- 6 test encoding: teks, teks ber-charset, base64 teks, base64 biner, PHP dengan newline, token-like text.

## 6. Batas 5 berkas sampel

5 dari 10 831 entri ZIP (~0,05%). Kecocokan 5/5 hanya berarti **kandidat sampled-file**, bukan bukti seluruh deployment identik. Nilai ini tidak pernah dinaikkan menjadi `VERIFIED` tanpa bukti independen (header rilis bertanda tangan / manifest deployment).

## 7. Approval record (memisahkan bukti dan keputusan)

`docs/approvals/releases/20261020-173849.json`:

- `metadata_verified`: artefak verified, file manifest 5/5, commit evidence (proven null, kandidat `a400867`, 3/5), sampling 5/10831, `verified_at`.
- `founder_decision`: `decision: null` — **approval tidak diisi otomatis**.
- Registry hanya memberi status `APPROVED` bila `founder_decision.decision === "APPROVED"` **dan** ada `decided_by` + `decided_at`. Manifest `approved: true` saja tidak cukup (3 test mengunci aturan ini).

## 8. Bukti yang masih kurang

1. Commit asal build — tidak ada di riwayat `celms-prod`; perlu log build/CI, tag rilis, atau arsip `.git` saat build.
2. `composer.json` + `composer.lock` asli saat build (2 berkas tidak pernah masuk repo).
3. Identitas deployment live (header rilis bertanda tangan / manifest deployment di app) untuk menaikkan live dari kandidat ke VERIFIED.
4. Keputusan founder atas rilis ini (approve / reject) beserta alasannya.

## 9. Status akhir

```
PROVENANCE: PARTIAL
- artefak: VERIFIED (sha256 + bytes cocok)
- file manifest: VERIFIED (5/5)
- commit sumber: BLOCKED (2/5 berkas tidak ada di git)
- approval: UNVERIFIED (founder_decision kosong, sesuai aturan no-auto-approval)
- live identity: UNVERIFIED (3/5 sampled terhadap rilis)
- mismatch/update: UNKNOWN (tidak ada rilis approved)
```

Tidak ada deployment, tidak ada penulisan ke produksi/hosting, tidak ada approval otomatis. Berhenti pada approval gate founder.

## 10. Penutupan audit (keputusan founder)

Audit ditutup. `founder_decision.decision` tetap **null**; alasan penundaan dicatat terpisah.

| Item | Nilai |
|---|---|
| Status rilis | `HISTORICAL_RELEASE_CANDIDATE` |
| Commit origin | `UNVERIFIED` |
| Keputusan | `DEFERRED` (`docs/approvals/deferrals/20261020-173849.json`) |
| Checksum ZIP | tetap `a6b3629e…cbe8`, 39 916 623 byte — bukti tidak diubah |
| latestApproved | tetap kosong; rilis historis tidak pernah otomatis jadi approved |
| Pencarian commit historis | dihentikan sampai ada sumber bukti baru |

Larangan yang tetap berlaku: tidak ada deployment, tidak ada approval otomatis, tidak ada perubahan `celms-prod` atau hosting live.
