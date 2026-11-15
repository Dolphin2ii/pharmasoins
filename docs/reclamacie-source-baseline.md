# Réclamacie clinical source baseline

Recorded 2026-11-15 from `/root/npm/data/reclamacie.com` (reached through `/root/reclamacie`), read-only.
This is an integrity inventory, not a copy, not a licence review and not deployment evidence. The
live site is **not a git repository**; it was not edited. No database, WAL/SHM, backup, `.env`,
log, upload or session file was opened or hashed.

## Scope

Code and configuration under `outils/` only, excluding `*/data/*`, `*/logs/*`, `*/node_modules/*`,
environment files, SQLite files and PDFs. Paths are relative to the live site root.

| SHA-256 | Bytes | Path |
|---|---|---|
| 1abdfcfda854fed2805d35fbdec425c98c1ef43e665d70115856db755924c7d6 | 15446 | outils/calculateurs-cliniques/app.js |
| b2391e1429b5235fdde654381ea29879e537adc07918728b3d8700c7335ffd8d | 2356 | outils/calculateurs-cliniques/index.html |
| 83cff5742fc82e8454e1391b8f589dea0458397a8c0b71c4d36c49e1c660dbbc | 3011 | outils/calculateurs-cliniques/styles.css |
| 6eb11f28ed087b1676cad459a24120de95b7288b8ce036e26386dec972e7bdb9 | 17926 | outils/clinical-auth/admin.js |
| 464654443a36d86f59a83315f01b574b511ea08a8570f182738397517e0572a2 | 9500 | outils/clinical-auth/auth-db.js |
| 898bba75d94015e787d6d8570bd48ccabaae92840c7e6d904a6f707782160369 | 1339 | outils/clinical-auth/clinical-auth.service |
| 1a8919a9fecef5e09d036d75d5864e64b582e63a1f17ff88e4acd77affabfcad | 8094 | outils/clinical-auth/DEPLOYMENT.md |
| 997e94244a67bc00263311e639a29084e30796526855c3ae5db5f6e7a1e635e8 | 2060 | outils/clinical-auth/login.css |
| 0739bafe3a3059ea793551bf1fd452f71eb1234f6552af145a2644184b908d4c | 1654 | outils/clinical-auth/login.html |
| f63d276f13c4ca1f94e4768ad3445f0790650be3048c666719d7d1e5ee324498 | 400 | outils/clinical-auth/login.js |
| 10dc9000d025abdf64c41d88d5d1674faaabccc7088d52328b5feaa97d82d02c | 3269 | outils/clinical-auth/migrate-existing.js |
| 4d4d2d23a61f1d39e5089e59afe65f6f5c9c95542cd5cb471f4e02eaf2ba58e0 | 1785 | outils/clinical-auth/nginx-gateway.conf |
| c2bdd037718b34f7b14847eabd989777936ff24e2148980ce7aa67375d35c0a6 | 380 | outils/clinical-auth/package.json |
| 5b9d97fa3b94d38271c138312606624aa2d15e63138dee00a9e4fd01e7aa504c | 20543 | outils/clinical-auth/server.js |
| ff9493d726b2c9b38bc53be56bdd9f69ebe64f094ce0ac93f12bd405ffdb2789 | 3539 | outils/clinical-auth/test/auth-db.test.js |
| b34567862af371027e64db59352dcd653e6e7129f94a1f47f8cac1ae779ca6cc | 20290 | outils/clinical-auth/test/import-restore.test.js |
| 7a707f4df241e2afca2a179bc662c68524906d4be29db0fd2dbaf468ae077724 | 19451 | outils/clinical-auth/test/logout-http.test.js |
| 95ba547ed438e0ca965b1279a76bedeca9b1d932da7ef10bbfaba24ec9ebcdcc | 5266 | outils/clinical-auth/test/migration.test.js |
| 702a76ce8877bf5feca6fcd8ceb89883058336a5cb748a8150b0c3e4e9f9234b | 25490 | outils/clinical-auth/test/vaccination-http.test.js |
| e020a92232534aec897ed95338b9c41f9093f050eed6b8d7846265ad7601e9be | 207451 | outils/collecte-clinique/app.js |
| f1aeb28ed6a0b83a7008bc0795e95c51cf86f5f64e22cefcb5dfa292604d97d0 | 16006 | outils/collecte-clinique/index.html |
| 7661f3c15a08c7b8270b1e39b29f1c523009e15a9a89ab329a2d901d0ead043f | 1080 | outils/collecte-clinique/server/collecte-clinique-api.service |
| cba4fe2bd40bee76b73e7c6c2ce63e5e8e8d4de08d30331b97f44d8808aa5bb1 | 21308 | outils/collecte-clinique/server/db.js |
| 193e5e7911c6c7e0b2d888c1053b5a9c1ec1f8ef0da19c1ee8cb74313d0643e5 | 457 | outils/collecte-clinique/server/package.json |
| d3f488909e8ced19dbfc588998a647998fe8110326aca4705e917aa34e216ac5 | 9195 | outils/collecte-clinique/server/server.js |
| 41bf679ebbcb25a19cc9b6c3d127925a030415d9ae51b035bb54c78b690e56d5 | 25079 | outils/collecte-clinique/styles.css |
| 8176156fa696b98013a0150395652ddfeedc52a7c78e736e25d30f99820a3f96 | 29485 | outils/suivis-cliniques/app.js |
| 98bc0122f53feb72000d0e9274040a12500843018b8e1e1438c2db9e4ef13365 | 6772 | outils/suivis-cliniques/index.html |
| 349fe477b024828afa13c213354ab4f3604b233143f974e6c91914760569203b | 10426 | outils/suivis-cliniques/styles.css |
| eab472b168b18f8395fa727564044d9c56091808343a49a0e239f0c0980d1026 | 113725 | outils/vaccination/app.js |
| 45cd534147311fa5be53e9bfbff2b0ee3ab35bca3924972ffcec5fcfe87b8386 | 48048 | outils/vaccination/index.html |
| 3c17e14be77a8d435a8a94082df92b8bd99e93501a35468412a7d86bb0ac01f2 | 4571 | outils/vaccination/server/convert-pharmflo-fluzone.js |
| 47ba69b7abdd60159ef413ae6e06dadb3be8a5eed6bde2a2d165844042bb951e | 73734 | outils/vaccination/server/db.js |
| ec66429588744dcd5ae112b950f56bca51cfcfd01295078d8462f5b69e30d118 | 67695 | outils/vaccination/server/db.test.js |
| a81410a681c0ef04e317a38b7c035498ead023b0222132fe1d66975b57474444 | 54329 | outils/vaccination/server/fluzone.test.js |
| e8658521095b344ab4b9bc0523e4e6f1c84715da1716ec846ea3dde790f20037 | 635 | outils/vaccination/server/package.json |
| 49c1a9c4bfb3157ffa0dafe65e3b29c25d8f3a01cd388468a991a6635bfe6a88 | 9407 | outils/vaccination/server/server.js |
| 2ae31f6bd86b1365edfb4d840e262e44ab9375875d8502caab64c3c4c77686c3 | 1065 | outils/vaccination/server/vaccination-api.service |
| 24b036cd16a234fbc6797448e12292c45fc29b410393ec2feb6d9f957bdc5a46 | 36521 | outils/vaccination/styles.css |

## Exclusions and limits

- No database, backup, upload, log, session, environment or secret file is included or was read for
  this inventory.
- Hashes prove identity at recording time, nothing about correctness, rights or safety.
- The public `aipharmagent/reclamacie` repository currently covers the static site, suivi and
  calculators, not clinical auth/collecte/vaccination servers. This clinical source has no versioned
  home yet.

## Blocker: versioning destination

Vendoring this source into a repository is a product-boundary decision, not a build step. Options:

1. a `clinical/reclamacie/` subtree in this private repository (`brxtrac/aipharmagent-cg`);
2. a separate private repository dedicated to the clinical application.

Until the owner chooses, this baseline is the minimum source record and no live clinical source is
copied. Never place it in the public repository, and never copy `data/`, `.env`, logs or uploads.
