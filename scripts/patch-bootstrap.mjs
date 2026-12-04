#!/usr/bin/env node
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { zipEntries, hash } from '../patch-builder.mjs';
const project = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../celms-prod');
const releases = path.resolve(project, '../celms-releases');
const data =
  process.env.CELMS_PATCH_DATA ||
  path.join(process.env.LOCALAPPDATA, 'CELMS-Dev-Center', 'data', 'patches');
const targets = [
  'app/Services/SystemUpdateService.php',
  'app/Http/Controllers/System/SystemUpdateController.php',
  'app/Providers/AppServiceProvider.php',
];
const entries = [],
  checksums = {};
for (const file of targets) {
  const bytes = await readFile(path.join(project, file));
  entries.push(['application/' + file, bytes]);
  checksums[file] = hash(bytes);
}
const publicKey = await readFile(path.join(data, 'keys', 'update-private.pem.public.pem'));
entries.push(['configuration/update-public.pem', publicKey]);
checksums['configuration/update-public.pem'] = hash(publicKey);
const instructions = `BOOTSTRAP UPDATER CELMS — pemasangan manual sekali, bukan paket System Update.\n\n1. Backup ketiga file aplikasi pada checksums.json dan database hosting melalui cPanel.\n2. Root Laravel live: /home/sma1nguntoronadi/public_html/perpus.smanegeri1nguntoronadi.sch.id (folder yang berisi artisan).\n3. Salin isi folder application/ ke root Laravel tersebut, pertahankan struktur app/. Jangan mengekstrak seluruh ZIP langsung ke public/.\n4. Salin configuration/update-public.pem ke storage/app/update-public.pem. Ini public key, private key tetap lokal dan tidak ada di ZIP.\n5. Melalui Terminal cPanel di root Laravel, jalankan: php artisan optimize:clear\n6. Buka halaman utama, login, dan System Update. Jika UPDATE_PUBLIC_KEY sudah terisi sebelumnya di .env, nilainya harus sesuai public key ini karena konfigurasi tersebut memiliki prioritas.\n7. Ambil baseline hosting baru setelah bootstrap dengan: node scripts/patch-hosting.mjs --id hosting-after-bootstrap-YYYYMMDD\n8. Di Dev Center pilih baseline baru, periksa perubahan, validasi kandidat, isi versi yang lebih baru, lalu buat ZIP.\n\nJangan upload bootstrap ZIP ini melalui System Update. ZIP patch berikutnya memakai update.json dan tanda tangan RSA/SHA-256. Bootstrap ini tidak mengubah .env, database, versi aplikasi, atau media unggahan.\nPengembalian bootstrap: pulihkan ketiga file dari backup dan public key lama bila sebelumnya ada, lalu php artisan optimize:clear.\n`;
entries.push(
  ['INSTALL.txt', Buffer.from(instructions)],
  ['checksums.json', Buffer.from(JSON.stringify(checksums, null, 2))],
);
const bytes = zipEntries(entries);
const out = path.join(releases, 'updater-bootstrap');
await mkdir(out, { recursive: true });
const zip = path.join(out, 'celms-updater-bootstrap.zip');
await writeFile(zip, bytes);
await writeFile(zip + '.sha256', hash(bytes) + '  celms-updater-bootstrap.zip\n');
await writeFile(path.join(out, 'INSTALL.txt'), instructions);
console.log(JSON.stringify({ zip, sha256: hash(bytes), files: targets.length }));
