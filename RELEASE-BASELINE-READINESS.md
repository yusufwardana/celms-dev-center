# Verified Release Baseline — Readiness Assessment

Baseline `cac32b3` · read-only audit of `D:\Project\celms-prod` · tidak ada build, deploy, atau modifikasi source.

## 1. Kondisi source yang diaudit

| Item | Nilai |
|---|---|
| Project root | `D:\Project\celms-prod` |
| HEAD | `38d3520934610c4e7b1f376b7f641f814e1bb9ad` (`38d3520`) |
| Working tree | bersih |
| `composer.lock` sha256 | `52b2d0202426…` (sama dengan salinan live yang dipantau — indikasi dependensi konsisten) |
| PHP terpasang | 8.3.36 · requirement `^8.3` |
| `vendor/autoload.php` | ada |
| Berkas identitas (5) | 5/5 ada, `file_manifest_sha256 = ab23cef0d3ec2f5b…` |
| Tag di HEAD | tidak ada |
| Remote origin | tidak ada |

Bukti JSON: `docs/evidence/baseline-readiness.json` (dihasilkan `scripts/baseline-readiness.mjs`, read-only).

## 2. Verdict

```
BASELINE READINESS: BLOCKED
blockers: remote_configured, release_tag, artifact_exists
```

## 3. Blocker nyata

1. **`remote_configured`** — repo tanpa remote. Commit `38d3520` tidak dapat direproduksi dari sumber lain; siapa pun tidak bisa membuktikan bahwa commit ini identik dengan yang dipakai build.
2. **`release_tag`** — tidak ada tag/semver di HEAD. Identitas rilis hanya bisa datang dari manifest build yang dihasilkan sendiri, tanpa anchor eksternal.
3. **`artifact_exists`** — belum ada artefak build untuk kandidat baseline ini. Tanpa artefak, tidak ada yang bisa di-approve founder.

Warnings: tidak ada. `vendor/` sudah ada tetapi tetap wajib `composer install` dari `composer.lock` saat build agar reproducible.

## 4. Mekanisme identitas build (baru)

`build-provenance.mjs` — dipakai oleh proses build, bukan diisi manual:

| Field | Sumber |
|---|---|
| `commit` | `git rev-parse HEAD` |
| `build_provenance.working_tree_clean` | `git status --porcelain` kosong |
| `build_provenance.remote` / `tags_at_head` | git |
| `files[].sha256` / `bytes` | hash byte nyata 5 berkas identitas |
| `file_manifest_sha256` | hash kanonik daftar berkas (urutan tidak berpengaruh) |
| `artifact.sha256` / `bytes` | hash file artefak hasil build |
| `release_date`, `generated_at` | waktu build berjalan |
| `approved` | selalu `false` — manifest tidak boleh meng-approve dirinya |

`validateBuildManifest()` → `VERIFIED_INPUTS` hanya bila commit ada, tree bersih, artefak ter-hash, release id + versi ada, hash manifest cocok, dan `approved !== true`. Selain itu `INCOMPLETE` dengan alasan eksplisit.

`writeBuildManifest()` menolak menulis ke dalam source project yang diaudit — manifest hanya boleh lahir di direktori rilis/Dev Center.

5 test: build bersih → VERIFIED_INPUTS; tree kotor → INCOMPLETE; tanpa artefak → INCOMPLETE; hash manifest stabil + mendeteksi tamper; tulis ke source ditolak.

## 5. Jalur ke baseline terverifikasi

1. Selesaikan 3 blocker (remote/tag, lalu jalankan build).
2. Build dari commit bersih: `composer install --no-dev` dari lock, lalu `createBuildManifest({ projectRoot, artifactPath, releaseId, version, build })`.
3. `validateBuildManifest()` harus `VERIFIED_INPUTS`.
4. Artefak + manifest diserahkan ke founder; approval record diisi **setelah** keputusan, bukan sebelumnya.
5. Baru setelah itu `latestApproved` bisa terisi; sebelum itu `mismatch`/`update` tetap `UNKNOWN`.

Tidak ada versi baru yang ditetapkan approved pada pekerjaan ini.

## 6. Klasifikasi rilis historis

`20261020-173849` sekarang:

```
status            : HISTORICAL_RELEASE_CANDIDATE
commit_origin     : UNVERIFIED
approval.decision : null (DITUNDA)
deferral trail    : docs/approvals/deferrals/20261020-173849.json
latestApproved    : tidak berubah (null)
```

Checksum ZIP `a6b3629e…cbe8` (39 916 623 B) tetap dipertahankan sebagai bukti; tidak ada evidence yang dihapus atau diubah.
