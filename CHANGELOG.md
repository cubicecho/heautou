# [1.25.0](https://github.com/cubicecho/heautou/compare/v1.24.1...v1.25.0) (2026-12-25)

### Bug Fixes

* **docs:** give sssd the schema heautou's groups use ([118cd23](https://github.com/cubicecho/heautou/commit/118cd2381c926367316150c6faa4a651ff56d9c9))
* **server:** keep to one account when a rename after a lost create fails ([1500568](https://github.com/cubicecho/heautou/commit/15005683aa6b4d477852559f68d674ec63ed251b))
* **server:** look for an account before taking a 404 as its removal ([053f339](https://github.com/cubicecho/heautou/commit/053f33912e7ff2af87b85af26fc0cdcd68b8df72))
* **web:** keep a host's authselect features when setting up sssd ([97d4311](https://github.com/cubicecho/heautou/commit/97d4311a455b69f51cb58f37562584da70b2873c))

### Features

* **server:** keep an app's users in step over SCIM ([fd3552a](https://github.com/cubicecho/heautou/commit/fd3552ac1281d781530550b453ac93f71937585c))
* **server:** let an admin set an app's SCIM address and token on a client ([851de2d](https://github.com/cubicecho/heautou/commit/851de2d3c43e411f2a0fe1749047eeb65480788e))
* **server:** show how provisioning to an app stands, and retry on request ([d9c62f4](https://github.com/cubicecho/heautou/commit/d9c62f49a98b3cf96f56490c7ce78eabf00e88f5))
* **web:** build a linux host's setup command under Settings, LDAP ([28add45](https://github.com/cubicecho/heautou/commit/28add457c076e6745afcc2fdaa50c1d50b80d705))
* **web:** set up and follow user provisioning on the Clients page ([e37c250](https://github.com/cubicecho/heautou/commit/e37c25068f5d0de290256eb575147e009fd995ac))
* **web:** write the command that sets a linux host up with sssd ([30e3468](https://github.com/cubicecho/heautou/commit/30e34681f067a99e3b0fc48ac895e310933fcb24))

## [1.24.1](https://github.com/cubicecho/heautou/compare/v1.24.0...v1.24.1) (2026-12-24)

### Bug Fixes

* survive an idle Postgres connection that drops ([d83eadf](https://github.com/cubicecho/heautou/commit/d83eadf4141874aa9a94fec37b3b30cdbb50d1d2))

# [1.24.0](https://github.com/cubicecho/heautou/compare/v1.23.0...v1.24.0) (2026-12-10)

### Bug Fixes

* **server:** name the field a group name clash is in when creating or renaming a group ([c50b377](https://github.com/cubicecho/heautou/commit/c50b3770ca4380773c1a960ce8c4cf52b6e8f93e))

### Features

* **server:** let an admin create a group that exists with no member ([9d42481](https://github.com/cubicecho/heautou/commit/9d4248159070c7b916724d8e1be6cfd2c67ba6cb))
* **web:** add a New group button and dialog to the Groups page ([e5222fb](https://github.com/cubicecho/heautou/commit/e5222fbdd1f16fda06beb2713e08eb9dcd1e764d))

# [1.23.0](https://github.com/cubicecho/heautou/compare/v1.22.0...v1.23.0) (2026-12-10)

### Bug Fixes

* **mail:** link the second-factor and SSH key notices to their tabs on the account page ([0004fc4](https://github.com/cubicecho/heautou/commit/0004fc4b9b4f52e10d89dcf064c0224cbc4007d9))
* **web:** give Overview, Settings and Account the page width every other page has ([6b0ea0c](https://github.com/cubicecho/heautou/commit/6b0ea0c835472d91101fd144dbc9aeb0b997fe2a))
* **web:** give the recovery codes row an icon, so it lines up with the second factors above it ([e4f7645](https://github.com/cubicecho/heautou/commit/e4f764563db1ee5de3929faf6a98a66660c28d21))
* **web:** keep the SSH keys tab's link to Security inside its sentence ([59ae640](https://github.com/cubicecho/heautou/commit/59ae640dd03871743d7c54cfa81c84cf3111c37a))
* **web:** name the Security tab's buttons for what they act on, call second factors one name, and say what each section is for ([0224b60](https://github.com/cubicecho/heautou/commit/0224b608e338fb0866d114e1b7005881203cd3c8))
* **web:** put Sign out everywhere under the sessions it ends, and show a list only when it has rows ([2a48b63](https://github.com/cubicecho/heautou/commit/2a48b63fa3cbf3d9b40d071ac2a2c3dd521d91e9))
* **web:** split the SSH keys tab into Your keys and Add a key, and link a user with nothing to confirm with to Security ([35ab12e](https://github.com/cubicecho/heautou/commit/35ab12e1aaad684fb4a78b4fab77308020a7d74f))

### Features

* **web:** split the account page into Profile, Security, SSH keys and Sessions tabs, opened by ?section= ([e9d2e26](https://github.com/cubicecho/heautou/commit/e9d2e2680a5a355751ba7f17d227a0a5ace97355))

# [1.22.0](https://github.com/cubicecho/heautou/compare/v1.21.1...v1.22.0) (2026-12-10)

### Bug Fixes

* **auth:** reserve sign-in attempts before checking the password ([50de2df](https://github.com/cubicecho/heautou/commit/50de2df95395899f24b74f120f9670a7a9cc3555))
* **http:** say how long to wait in words, and call SSH key limits changes ([78e68aa](https://github.com/cubicecho/heautou/commit/78e68aa420b2269cf6dbeb819818ca0952efc6bf))
* **ldap:** a key's fingerprint is unique across all accounts ([9029b1e](https://github.com/cubicecho/heautou/commit/9029b1efab2fa5d5f7f56aa7ab89fad6bd023b1e))
* **ldap:** backpressure and request limits ([8c8a0e7](https://github.com/cubicecho/heautou/commit/8c8a0e72653b5747698e6212f277346e171a4bd2))
* **ldap:** bound filter and DN cost ([9323af1](https://github.com/cubicecho/heautou/commit/9323af10ef901db9fda0888deea4e9ccda208818))
* **ldap:** check POSIX data and SSH keys on restore and when serving them ([04e7af2](https://github.com/cubicecho/heautou/commit/04e7af2518c5a7ce01793a061bff25f6212106ac))
* **ldap:** check SSH key parameters and refuse format characters in comments ([1474885](https://github.com/cubicecho/heautou/commit/1474885da15de98967aa3fe046461e9079cb44c6))
* **ldap:** check the home directory template and login shell ([c4a171f](https://github.com/cubicecho/heautou/commit/c4a171ff2ade98831efe6e0f34a04b067d96e8eb))
* **ldap:** give POSIX ids when names are saved, and never lower them on restore ([e04fe0f](https://github.com/cubicecho/heautou/commit/e04fe0f1e2b7ba1ff7aa5ed34600cf8c5d4a7f0f))
* **ldap:** rate-limit binds and audit refusals once ([0ed9579](https://github.com/cubicecho/heautou/commit/0ed957999c25280f1bf017f5018c2a5555b0bead))
* **ldap:** rate-limit SSH key changes per user and per address ([2b9e2d7](https://github.com/cubicecho/heautou/commit/2b9e2d755380dd197257381a35790f60814a3a9f))
* **ldap:** require the PROXY header from trusted proxies ([5e78931](https://github.com/cubicecho/heautou/commit/5e7893105a5181818d8593e86079dfe36d804239))
* **ldap:** smaller hardening ([902aaa7](https://github.com/cubicecho/heautou/commit/902aaa74a0911e4a9df270f4aa84cf30ba873164))
* **ldap:** take an address list's prefix only as digits in range ([05a609b](https://github.com/cubicecho/heautou/commit/05a609b0dc575842274c68a6ae5847006aac5d07))
* **mail:** write times readably and link the account page from notices ([8a96b91](https://github.com/cubicecho/heautou/commit/8a96b9135e306f210b17b1b6b32b6b8be3deabaa))
* **store:** say token lifetime limits as durations, not counts of seconds ([af856c6](https://github.com/cubicecho/heautou/commit/af856c66508b947b65eda33d992e04a42bcde216))
* **web:** ask for the authenticator code in a plain numeric field when adding an SSH key ([3e8f26b](https://github.com/cubicecho/heautou/commit/3e8f26b9b73205d224668ce49f532ac0e8cd24c1))
* **web:** confirm removing SSH keys from the link dialog, and show the link that works after ([bf30748](https://github.com/cubicecho/heautou/commit/bf307483c42b97ca17fd78475a501472e3f87311))
* **web:** count this browser's own session when naming sign out everywhere ([7c25b55](https://github.com/cubicecho/heautou/commit/7c25b55aac33c854653bd3ab618b61caa0d70563))
* **web:** draw an SSH key the same way on the account page and in the admin's dialog ([c8dc2d8](https://github.com/cubicecho/heautou/commit/c8dc2d8406f560ea8bccf06169bb733967f1fadc))
* **web:** draw scopes, URIs, hosts and usernames in the code type every other value uses ([53e8257](https://github.com/cubicecho/heautou/commit/53e8257b81b02018f7f11db6f0f0de5b4bcab464))
* **web:** keep a refused save off the console, shown only in its form ([9d2cc7f](https://github.com/cubicecho/heautou/commit/9d2cc7f658ea4259190b45d7d1281b55cf44e2fe))
* **web:** keep API and site names on their rows at phone widths ([615de0b](https://github.com/cubicecho/heautou/commit/615de0b0eaaf82e2fdf9c09cc7fa14e98c63f71c))
* **web:** keep focus on an LDAP switch after it is turned on or off ([6f45392](https://github.com/cubicecho/heautou/commit/6f453924a02790f25d8ae9c61dc014f55fc0df0a))
* **web:** keep the APIs page out of the dev server's API proxy ([b86344a](https://github.com/cubicecho/heautou/commit/b86344a6c98c7884925942b0fbb0c0e8fc12c651))
* **web:** let the activity filters go back to every kind and user, and name them ([d38b4af](https://github.com/cubicecho/heautou/commit/d38b4af2d094893b1a555d1b4288cd4db37cca65))
* **web:** load a user's SSH keys in their dialog, so the users list stays within the query cost limit ([fe087cf](https://github.com/cubicecho/heautou/commit/fe087cfe76d526a0935de1b05d7e69b38ae641a9))
* **web:** name a group's LDAP switch on the row, and drop the badge that repeated it ([19544bc](https://github.com/cubicecho/heautou/commit/19544bc1520b5fbb975d083c64bbcd6d4c6f950a))
* **web:** name npm run backup -- export as the shell's way to the same archive ([b057806](https://github.com/cubicecho/heautou/commit/b0578067667a6df308255c7ed9a33fd53ec1ddd6))
* **web:** name sign out everywhere for what it does when it also removes SSH keys ([ec865f2](https://github.com/cubicecho/heautou/commit/ec865f279c1408b48050dd513a8f04dbdc2a5455))
* **web:** name the JWKS copy button with its initialism ([a9e12b4](https://github.com/cubicecho/heautou/commit/a9e12b410ad0e669ed17443dab0d4c76efdc596e))
* **web:** name the minimum password strength in the words the meter uses ([40c1b2d](https://github.com/cubicecho/heautou/commit/40c1b2dadf6ff6c934af10ea2c3518b010f8d677))
* **web:** name the profile picture once, in the section or dialog around it ([8fe6f62](https://github.com/cubicecho/heautou/commit/8fe6f6204698809cece4764a4eccc58fcff211ee))
* **web:** name the uids, gids and SSH keys among what a backup holds ([a1e284f](https://github.com/cubicecho/heautou/commit/a1e284fe9d64002e0cb43fda74938d9cdc457c71))
* **web:** offer Also remove SSH keys only to a user who has some ([7653305](https://github.com/cubicecho/heautou/commit/765330573826d570226b79f7c9a46dda6b1ab1c3))
* **web:** place the Add key button and its error as Change password places its own ([35ba00a](https://github.com/cubicecho/heautou/commit/35ba00a8ebc0597b9eda55cc1598198878e2d8d4))
* **web:** put Save reserved usernames at the right, as the LDAP tab's other save buttons are ([0703de0](https://github.com/cubicecho/heautou/commit/0703de0bd1d5dba326c325558e3559c32bd8a079))
* **web:** put Sign in straight after the password, and the other ways to sign in below it ([118fc8d](https://github.com/cubicecho/heautou/commit/118fc8d25483bcb5c11d1f60e0b38c1145fec7d5))
* **web:** put the badges of users and groups under the row's line on a phone ([45f3d28](https://github.com/cubicecho/heautou/commit/45f3d28dff4a5f3d80f5f092db3bc969a16a2a9f))
* **web:** put the name and test email fields beside their buttons, as their forms meant ([868b5e8](https://github.com/cubicecho/heautou/commit/868b5e8e3e55b5e7173f9d4aa75ae5012186dae6))
* **web:** say a user's gid has no private group behind it while a group has their name ([2bbb7ef](https://github.com/cubicecho/heautou/commit/2bbb7ef14ccd0d36ba76228daee9f0e9db18486d))
* **web:** say an SSH key was added on the account page ([7badecf](https://github.com/cubicecho/heautou/commit/7badecfd4a69906a10650e285792412d7997d67a))
* **web:** say what happens to links without an SMTP server, not how it was before ([7b34869](https://github.com/cubicecho/heautou/commit/7b3486982f3f184edfd3ccccd87bc1bf6fa1aca2))
* **web:** space a group's LDAP switch from its label ([83fb1d7](https://github.com/cubicecho/heautou/commit/83fb1d7efd6fdc7fa18a4153d76f4b937e7f1c2e))
* **web:** start each item of a user's menu with a verb ([d7e7c88](https://github.com/cubicecho/heautou/commit/d7e7c88197c9e77457ce48ace0cd9b51dc2c076c))
* **web:** tell a user with no password or second factor how to add an SSH key ([14cdf80](https://github.com/cubicecho/heautou/commit/14cdf80299760cd0fa667912da4a5cd08c8a5877))
* **web:** tidy the LDAP tab: copy button names, the port line, the base DN buttons and the warning only while on ([f76c8b8](https://github.com/cubicecho/heautou/commit/f76c8b89769a4cc56b644c81dc872d589d91950b))
* **web:** warn that any address may reach LDAP only while it speaks plain LDAP ([421c0b9](https://github.com/cubicecho/heautou/commit/421c0b98076243352c0ba589c00325ac281c9c6c))

### Features

* **account:** confirm and notify ssh key changes ([cc688b0](https://github.com/cubicecho/heautou/commit/cc688b0c98e3ac2c00fae0fba2b6ad583499f00c))
* **account:** let a user with no password set one on the account page ([061233f](https://github.com/cubicecho/heautou/commit/061233fb343fda73c0ec5b1710476f78f06ae90a))
* **account:** ssh public keys served over ldap ([3cf0a6c](https://github.com/cubicecho/heautou/commit/3cf0a6cd863f5c9b4bc777c44e7221f6c856a144))
* **core:** word a length of time and a moment for people ([de27248](https://github.com/cubicecho/heautou/commit/de27248f8ef546d106e3e569cb587e7c3964812d))
* **ldap:** exposure groups and anonymous search switch ([9e528ca](https://github.com/cubicecho/heautou/commit/9e528ca4b1870785c9f56d9f7ba6fcfeefb01dc4))
* **ldap:** optional LDAPS ([975a9e1](https://github.com/cubicecho/heautou/commit/975a9e11cf73ab7d8821fd88607af958b4d78cb4))
* **ldap:** posix accounts and groups ([d95767a](https://github.com/cubicecho/heautou/commit/d95767a4e4c9e85dc7fe9cfad6b1ec2eb5cf7466))
* **ldap:** separate failure counts from the web sign-in ([bf9fd10](https://github.com/cubicecho/heautou/commit/bf9fd101ad8768e4ddc6301df88d5a17bb26fbb7))
* **ldap:** serve users and groups as a read-only LDAP directory ([1ee6a59](https://github.com/cubicecho/heautou/commit/1ee6a595adb0ad82048dbd311aad67a61f356f6f))
* **ldap:** trusted proxies and PROXY protocol ([70a42bd](https://github.com/cubicecho/heautou/commit/70a42bd8015aa0cd2842d37cfe4f524ed5f47c19))
* **users:** reserved usernames ([9a1e620](https://github.com/cubicecho/heautou/commit/9a1e6201f9d94086156e4417f00aa0023f7f9df1))
* **web:** offer a user with no password a form to set one on the account page ([6941052](https://github.com/cubicecho/heautou/commit/694105228a3847fee87e9b1da5cf83f92a40cb7b))

## [1.21.1](https://github.com/cubicecho/heautou/compare/v1.21.0...v1.21.1) (2026-11-09)


### Bug Fixes

* **web:** reinstall cubeui tabs for the 40px strip, and drop the touchTarget workaround ([b3eeac6](https://github.com/cubicecho/heautou/commit/b3eeac600e5047a9e90b402c6d4628c896232c62)), closes [cubeui#540](https://github.com/cubeui/issues/540) [cubeui#541](https://github.com/cubeui/issues/541)

# [1.21.0](https://github.com/cubicecho/heautou/compare/v1.20.4...v1.21.0) (2026-11-06)


### Features

* **server:** reset a forgotten admin password from the environment ([a23144b](https://github.com/cubicecho/heautou/commit/a23144bfb9fffeee982ba7c970e124e328e75497))

## [1.20.4](https://github.com/cubicecho/heautou/compare/v1.20.3...v1.20.4) (2026-10-27)


### Bug Fixes

* **web:** submit dialog and sign-in forms on Enter ([edfae25](https://github.com/cubicecho/heautou/commit/edfae254751a290ef11b7a3adde4719641121e47))

## [1.20.3](https://github.com/cubicecho/heautou/compare/v1.20.2...v1.20.3) (2026-10-27)


### Bug Fixes

* **web:** hold the upstream ID field to the server's length limit ([ec3fcb8](https://github.com/cubicecho/heautou/commit/ec3fcb8013251e52ee2b484de8b8d58ed394e193))
* **web:** keep Save off in the client, user and site edit dialogs until something changes ([85af1c3](https://github.com/cubicecho/heautou/commit/85af1c360d0a753fd15b83c914db5d5665857433))

## [1.20.2](https://github.com/cubicecho/heautou/compare/v1.20.1...v1.20.2) (2026-10-23)


### Bug Fixes

* **account:** call the web sign-in's cookie heautou_sign_in ([145ed06](https://github.com/cubicecho/heautou/commit/145ed064176eacac7d09effdde2ab96f277931d0))
* **account:** serve the public account routes under /api ([0e5ea58](https://github.com/cubicecho/heautou/commit/0e5ea58acede6237f295714f32d9362c734c3b2f))
* **account:** stop reading the session cookie's former name ([1eb2d9f](https://github.com/cubicecho/heautou/commit/1eb2d9f41f529704f8b4cd9e6b9ae3be5bab86e5))
* **store:** name the keys document when it is emptied under the server ([059a6cb](https://github.com/cubicecho/heautou/commit/059a6cbdfc780c4a681920b75dab70ccb3211527))
* **web:** check the GraphQL reply instead of casting it ([168e08b](https://github.com/cubicecho/heautou/commit/168e08bb055fad04e4bd43b6a4cb4a457d99ddc6))
* **web:** name an API's scopes in the invalid_scope message ([f776301](https://github.com/cubicecho/heautou/commit/f7763018ec4988bffb4515798136f8a37293158c))

## [1.20.1](https://github.com/cubicecho/heautou/compare/v1.20.0...v1.20.1) (2026-10-23)


### Bug Fixes

* **db:** hold PGlite's directory lock across containers ([719f564](https://github.com/cubicecho/heautou/commit/719f56495a4c09d2557c63afd3ea6b0105a4007a))
* **db:** name a Postgres database's port once in the logs ([b46b1ac](https://github.com/cubicecho/heautou/commit/b46b1acead7d8fbfc356d74543a2899fc350f39d))
* **db:** refuse to open a database another heautou holds on Postgres ([6178eda](https://github.com/cubicecho/heautou/commit/6178eda194a635d23879f52ccc7a0f27c3a31186))

# [1.20.0](https://github.com/cubicecho/heautou/compare/v1.19.0...v1.20.0) (2026-10-23)


### Bug Fixes

* **graphql:** have the activity list wait for entries still queued (B1) ([dd82ab1](https://github.com/cubicecho/heautou/commit/dd82ab15727a3830cc1dc671e31372c752fbbefc))
* **pairing:** name an app's registration entries as the client store does (B2) ([9cd4f9a](https://github.com/cubicecho/heautou/commit/9cd4f9abbb6e2f871a87e743d23d4b0d801f05e3))
* **sites:** hold the host field to the server's length limits (B4) ([8b1e773](https://github.com/cubicecho/heautou/commit/8b1e77382189932950bcd54e038cb14875b103a2))
* **web:** fit the narrow top bar on a phone ([7d944c6](https://github.com/cubicecho/heautou/commit/7d944c6c4a0fa70428cf1a6e981bd5f96fc35ffd))
* **web:** say whether secrets are sealed, and why email options are off ([1f60a75](https://github.com/cubicecho/heautou/commit/1f60a75fffb3cebeb5985e38e12b7885e880402b))


### Features

* **web:** draw My account as a page, inside the admin shell for admins ([0d3e607](https://github.com/cubicecho/heautou/commit/0d3e607505db06143a6132de7fc4837a3178a54f))
* **web:** keep a client's rarely changed settings under Advanced ([d2f97d6](https://github.com/cubicecho/heautou/commit/d2f97d65cb49ddd8ab42cb57fc780d5ed6babad0))
* **web:** list protected sites first and fold the proxy setup ([a50b8dd](https://github.com/cubicecho/heautou/commit/a50b8ddbdf74c024a909602e429c7cd283c4b2d7))
* **web:** mask client secrets until shown ([52bedbe](https://github.com/cubicecho/heautou/commit/52bedbe56fe250aac60c1452f88624bbabb2d7e9))
* **web:** plainer setup copy and readable activity rows ([d7e0d16](https://github.com/cubicecho/heautou/commit/d7e0d16b5f1e426eccfdb8f05b2b5c90e327d9db))
* **web:** put a user's less used actions in a menu and mark admins ([0c30881](https://github.com/cubicecho/heautou/commit/0c30881e10f14b89210915c8ac89867f8d6b89af))
* **web:** show how to configure a client first, and quiet its row ([7545683](https://github.com/cubicecho/heautou/commit/7545683fd779e7b6736fdfc1086bf3110438752e))
* **web:** split Settings into tabs and move sign-in providers to Users ([3dd917c](https://github.com/cubicecho/heautou/commit/3dd917c03eeec02bb2fb1268ca90962c3f2484b5))

# [1.19.0](https://github.com/cubicecho/heautou/compare/v1.18.0...v1.19.0) (2026-10-23)


### Features

* **db:** keep the data in PGlite or Postgres, and generate the GraphQL reads ([f777117](https://github.com/cubicecho/heautou/commit/f777117e43c61898ce655382c6f7d836b136a956))

# [1.18.0](https://github.com/cubicecho/heautou/compare/v1.17.0...v1.18.0) (2026-10-21)


### Features

* **clients:** group a paired app's clients together ([7fc3a50](https://github.com/cubicecho/heautou/commit/7fc3a50dd6777b4c43d232d21ba129a8309e1962))
* **clients:** show the APIs a client may get tokens to ([d4c4a2f](https://github.com/cubicecho/heautou/commit/d4c4a2fa2f70da4b553c5d54db63cdcedd62a771))

# [1.17.0](https://github.com/cubicecho/heautou/compare/v1.16.1...v1.17.0) (2026-10-21)


### Features

* **pairing:** show that the dialog is still looking for offers ([2936fa0](https://github.com/cubicecho/heautou/commit/2936fa0a61c94bbad4bc64bab0f0f5d9646b106e))

## [1.16.1](https://github.com/cubicecho/heautou/compare/v1.16.0...v1.16.1) (2026-10-20)


### Bug Fixes

* **pairing:** look again for a paired app's API ([972956b](https://github.com/cubicecho/heautou/commit/972956b38177bc0087d72b38d291860248fe7259))

# [1.16.0](https://github.com/cubicecho/heautou/compare/v1.15.0...v1.16.0) (2026-10-20)


### Features

* **pairing:** let a paired app offer a device client and its API ([42c5a19](https://github.com/cubicecho/heautou/commit/42c5a19dee02e8b52cdf79ee6d5ba48e5e60913b))

# [1.15.0](https://github.com/cubicecho/heautou/compare/v1.14.0...v1.15.0) (2026-10-20)


### Features

* audit device flow codes shown, approved and refused ([0ca7542](https://github.com/cubicecho/heautou/commit/0ca754264679b99f0b6290668849dc71b66e2aca)), closes [#11](https://github.com/cubicecho/heautou/issues/11)

# [1.14.0](https://github.com/cubicecho/heautou/compare/v1.13.0...v1.14.0) (2026-10-20)


### Features

* sign devices in with the OAuth 2.0 device flow (RFC 8628) ([c7fba79](https://github.com/cubicecho/heautou/commit/c7fba79ff5f5babffd95e4268407e4d36ae86879))

# [1.13.0](https://github.com/cubicecho/heautou/compare/v1.12.0...v1.13.0) (2026-10-19)


### Features

* build forward auth proxy snippets on the Protected sites page ([e27801f](https://github.com/cubicecho/heautou/commit/e27801f42288f661e536f0f4d51f315822f75bd3))
* client presets for common homelab apps and the cubicecho apps ([87f5cba](https://github.com/cubicecho/heautou/commit/87f5cba9a179283cce4390798106417671297acc)), closes [#4](https://github.com/cubicecho/heautou/issues/4)

# [1.12.0](https://github.com/cubicecho/heautou/compare/v1.11.0...v1.12.0) (2026-10-19)


### Bug Fixes

* cap an API's access tokens at the API maximum when it sets no lifetime ([8d15bd7](https://github.com/cubicecho/heautou/commit/8d15bd740b7093913e4a457e1353c00fd3f3b9a2))


### Features

* access tokens for a named API with resource indicators ([80a9cfa](https://github.com/cubicecho/heautou/commit/80a9cfa093ac5edd48f21959389063c379369148)), closes [#12](https://github.com/cubicecho/heautou/issues/12)
* forward auth for sites behind a reverse proxy ([353172c](https://github.com/cubicecho/heautou/commit/353172ca2dddbe48204ff02d773d947ebd52b868)), closes [#10](https://github.com/cubicecho/heautou/issues/10)
* profile pictures, stored in S3-compatible storage ([902ee6c](https://github.com/cubicecho/heautou/commit/902ee6ceb50c5f208c7b1be55161c5979b559141)), closes [#14](https://github.com/cubicecho/heautou/issues/14)
* send invite and reset links, a forgot-password link and notices by email ([8a90cb5](https://github.com/cubicecho/heautou/commit/8a90cb5cce421cced38c37f755c589f7216c0724)), closes [#3](https://github.com/cubicecho/heautou/issues/3)

# [1.11.0](https://github.com/cubicecho/heautou/compare/v1.10.0...v1.11.0) (2026-10-18)


### Features

* back up and restore the data from Settings ([278a805](https://github.com/cubicecho/heautou/commit/278a8054196e6c4affaec07374d26295cf48db84)), closes [#15](https://github.com/cubicecho/heautou/issues/15)
* sign in through upstream providers such as Google and GitHub ([895cb0e](https://github.com/cubicecho/heautou/commit/895cb0eb73772f56ae2e19cb50fdf8fa8c260a4e)), closes [#17](https://github.com/cubicecho/heautou/issues/17)

# [1.10.0](https://github.com/cubicecho/heautou/compare/v1.9.0...v1.10.0) (2026-10-18)


### Features

* check new passwords for strength and known breaches ([64678aa](https://github.com/cubicecho/heautou/commit/64678aa1595ffef169782efae1e5acfe2c1f8ed6))
* let each client set its own token lifetimes ([ef27878](https://github.com/cubicecho/heautou/commit/ef27878f0a6db00536ff6ac768d84e1404fe148f))
* tell apps when their users sign out (back-channel logout) ([bfdb117](https://github.com/cubicecho/heautou/commit/bfdb117408eaeae1cac3cf5ffbde18a22f232447))
* two-factor sign-in with authenticator apps and passkeys ([98905d7](https://github.com/cubicecho/heautou/commit/98905d7f391f84562daf57a6410287742e4d170b)), closes [#2](https://github.com/cubicecho/heautou/issues/2)

# [1.9.0](https://github.com/cubicecho/heautou/compare/v1.8.0...v1.9.0) (2026-10-17)


### Features

* live activity and app sign-ins in the audit log ([88cd92e](https://github.com/cubicecho/heautou/commit/88cd92e52d42e392bf54895f94676bc689e9a6d4))

# [1.8.0](https://github.com/cubicecho/heautou/compare/v1.7.0...v1.8.0) (2026-10-17)


### Features

* add an audit log ([925696b](https://github.com/cubicecho/heautou/commit/925696b9430549a895690bc86b3d1465cf734702))

# [1.7.0](https://github.com/cubicecho/heautou/compare/v1.6.0...v1.7.0) (2026-10-17)


### Features

* require https redirect URIs unless allowed ([59381ca](https://github.com/cubicecho/heautou/commit/59381cad994ef86c4f6c72ef9d8d18f3eded613f))

# [1.6.0](https://github.com/cubicecho/heautou/compare/v1.5.0...v1.6.0) (2026-10-17)


### Features

* encrypt client secrets and signing keys at rest ([10bb226](https://github.com/cubicecho/heautou/commit/10bb226e101e575f04ee3e3df36600ba629d64b2))

# [1.5.0](https://github.com/cubicecho/heautou/compare/v1.4.1...v1.5.0) (2026-10-17)


### Features

* pair apps with a setup URL through dynamic client registration ([1b6469f](https://github.com/cubicecho/heautou/commit/1b6469fe1f7009e04c5297bdb720fa1b21b6b04a))

## [1.4.1](https://github.com/cubicecho/heautou/compare/v1.4.0...v1.4.1) (2026-10-17)


### Bug Fixes

* name the admin client by the brand in session lists ([7f11424](https://github.com/cubicecho/heautou/commit/7f11424618aadf35d197d2d25e3614197b1d96a4))

# [1.4.0](https://github.com/cubicecho/heautou/compare/v1.3.0...v1.4.0) (2026-10-16)


### Features

* add groups, invites, account page, sessions, key rotation and branding ([bb421b0](https://github.com/cubicecho/heautou/commit/bb421b06263ede2928a3762c9e19e60149b0a97a))

# [1.3.0](https://github.com/cubicecho/heautou/compare/v1.2.0...v1.3.0) (2026-10-16)


### Features

* let the first admin be made without a token for 10 minutes after boot ([1a6d79a](https://github.com/cubicecho/heautou/commit/1a6d79a68ca1812a1632e6b1aee369e8f9711e79))

# [1.2.0](https://github.com/cubicecho/heautou/compare/v1.1.0...v1.2.0) (2026-10-16)


### Features

* require an admin sign-in and harden the server for self-hosting ([efc4623](https://github.com/cubicecho/heautou/commit/efc46233651b340160e441987bda043b13a0affc))

# [1.1.0](https://github.com/cubicecho/heautou/compare/v1.0.0...v1.1.0) (2026-10-16)


### Features

* draw the sign-out, signed-out and error pages in the web app ([c9da1c8](https://github.com/cubicecho/heautou/commit/c9da1c83f5f7c0b5d60bd4f4e3d0c8f26cffae19))

# 1.0.0 (2026-10-16)


### Features

* minimal flat-file OIDC provider with a cubeui admin UI ([7dff678](https://github.com/cubicecho/heautou/commit/7dff6783202d0b7cfe45e4ada7bd18750bc8ad20))
