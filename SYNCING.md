# Syncing this repo to Loren's deployment

The site lives in two GitHub repositories, and they do different jobs.

| | |
|---|---|
| **Source** | `marcusg999/lorenodenWebsite` — where the code is written |
| **Deployment** | `lorenodenmusic-create/lorenodensite` — what Netlify builds |

Netlify builds **only** the deployment repo. A merge into the source repo
changes nothing on the live site until it is synced across. That is the one
thing to remember; everything below is how to do it.

Live site: <https://lorenodenwebsite.netlify.app>
Netlify project: <https://app.netlify.com/projects/lorenodenwebsite>

---

## One-time: join the two histories

The deployment repo was created as a copy, not a fork, so the two have
**unrelated histories**. An ordinary push is rejected, and the obvious next
move — `--force` — overwrites Loren's history. This avoids that.

```bash
git clone https://github.com/marcusg999/lorenodenWebsite.git
cd lorenodenWebsite
git status                            # confirm you are on main
git remote add loren https://github.com/lorenodenmusic-create/lorenodensite.git
git fetch loren

git merge -s ours --allow-unrelated-histories loren/main \
  -m "Adopt the deployment repo's history; files come from the source repo"

git diff --stat loren/main HEAD       # READ THIS — see below
git push loren main
```

Only the last line writes anything. `remote add` records a URL, `fetch`
downloads, and `merge` commits in this clone and leaves the files here
untouched — until the push, `git reset --hard origin/main` backs the whole
thing out.

`-s ours` records Loren's `main` as a parent of the merge while keeping
*this* repo's files. His history survives, and the push is an ordinary
fast-forward — no force, nothing discarded.

### Read that diff before pushing

The push does not merely add this repo's code to his: it makes his files
**match this repo exactly**. Anything that exists only on his side is
removed from the tree — recoverable from history, but gone from what Netlify
builds.

`git diff --stat loren/main HEAD` is that list. Lines ending in **`-` alone**
are the files that will disappear:

```
 some-file-only-he-has.txt | 1 -      <- would be deleted
 SYNCING.md                | 1 +      <- added
 server/app.js             | 2 +-     <- replaced with this repo's version
```

If nothing in the `-` column matters, push. If something does, use a plain
`git merge loren/main` instead (dropping `-s ours`) and resolve the
conflicts: that keeps both sides' files, at the cost of having to make those
decisions by hand.

**Run this once.** After it, the histories are joined and syncing is a normal
merge. Doing it a second time would throw away whatever the deployment repo
has gained since, which after the portal is working means Loren's edits.

## Every time after that

```bash
git fetch loren
git merge loren/main          # brings Loren's content edits in
git push loren main           # sends the code out
```

No flags. The merge direction matters: pull his edits in before pushing, or
the push is rejected.

---

## What lives where

Once the portal is running, the two repos stop being copies of each other.
Saving in the portal commits to the **deployment** repo — that is how an edit
reaches the live site.

| | Changes in | Travels |
|---|---|---|
| Code, templates, styles | the source repo | source → deployment, by the merge above |
| `data/content.json` | the deployment repo, written by the portal | deployment → source, by `git merge loren/main` |
| Uploaded images | Supabase Storage, not git | neither — they are served from Supabase |
| Environment variables | Loren's Netlify project | neither — they are not in git at all |

So **never force-push the deployment repo.** It holds content that exists
nowhere else, and a force-push is the one operation that loses it.

If a sync ever conflicts on `data/content.json`, Loren's side is the newer
one — he edited it through the portal:

```bash
git checkout --theirs data/content.json && git add data/content.json
```

---

## The portal's settings live on Netlify, not in git

Syncing code does not configure the portal. These go in Loren's Netlify
project under **Project configuration → Environment variables**, and
**each one's scope must include Functions** — a variable scoped to Builds
only is invisible to the portal, which looks exactly like not setting it.

```
DB_DRIVER=postgres
DATABASE_URL=postgresql://postgres.<ref>:<password>@<host>:6543/postgres
STORAGE=supabase
SUPABASE_URL=https://<ref>.supabase.co
SUPABASE_SERVICE_KEY=<secret key>
SUPABASE_BUCKET=uploads
SESSION_SECRET=<openssl rand -hex 32>
NODE_ENV=production
APP_URL=https://lorenodenwebsite.netlify.app
```

Optional, and described in the README: `SMTP_*` for password reset, and
`GITHUB_TOKEN` / `GITHUB_REPO` for edits that publish themselves.

**`GITHUB_REPO` must be the deployment repo**, not this one:

```
GITHUB_REPO=lorenodenmusic-create/lorenodensite
```

Point it at the source repo and Loren's saves would commit here, where
Netlify never looks, and the live site would never change.

---

## Gotchas, in the order they tend to happen

| Symptom | Cause |
|---|---|
| A merge here changes nothing on the live site | Normal. It is not synced yet — run the sync above. |
| `! [rejected] ... non-fast-forward` pushing to `loren` | Either the one-time merge has not been done, or his repo has commits you have not merged. Never reach for `--force`; `git fetch loren && git merge loren/main` first. |
| `/admin/login` returns 401, and so does the home page | Not the portal: Netlify's own site protection, under *Project configuration → Access & security → Visitor access*. |
| `/admin/login` lists missing variables | Set them, and check each scope includes **Functions**. Netlify applies variable changes **at deploy time**, so redeploy afterwards or the function keeps the values it started with. |
| It lists the same variables after you set them | No deploy since. *Deploys → Trigger deploy*. |
| It names something under *not blocking* | `NODE_ENV` and `APP_URL`. The portal runs without them, but the session cookie is not `Secure` and reset links point nowhere. |
| The login page loads, but signing in says the session expired (**403**) | The request body is not reaching Express. serverless-http marks its request complete and body-parser 2 skips a finished request, so `req.body` stays a raw Buffer and the CSRF field is lost. The function wrapper parses the body itself. GETs are unaffected, which is why everything else looks healthy. |
| Every page **500**s but `/css/admin.css` and `/js/admin.js` are fine | The view engine is missing from the function bundle. Express resolves a named engine with a dynamic `require`, which esbuild cannot follow; `app.engine('ejs', require('ejs').__express)` makes the dependency visible. Static files working while nothing renders is the giveaway. |
| `/admin/login` returns a bare **500**, but `/admin` and `/api/...` redirect normally | The function cannot find `views/` or `public/`. Everything that reads a file fails while routing, auth and the database work, which makes it look unrelated to paths. `netlify.toml` must keep its `included_files`, and the code locates the project root rather than deriving it from `__dirname`, which esbuild moves. |
| `/admin/login` says it cannot reach the database, `ENOTFOUND db.<ref>.supabase.co` | That is the **direct** connection host, and newer Supabase projects do not have one. Take the string from the **Transaction pooler** tab: host `aws-N-<region>.pooler.supabase.com`, port **6543**, username `postgres.<project-ref>`. |
| It cannot reach the database, `self-signed certificate in certificate chain` | Verification is on and Node's CA bundle does not carry Supabase's. Download the certificate (Project Settings → Database → SSL Configuration → Download Certificate) and paste the whole thing, BEGIN and END lines included, into a `PGSSL_CA` variable. Netlify's editor replaces the certificate's newlines with spaces, which Node cannot parse; the driver rebuilds it, so paste it as-is. Locally, giving the **path** to the file avoids the question entirely. `PGSSL_NO_VERIFY=true` gets you running but leaves the connection unverified. |
| It cannot reach the database some other way | Check the password in the string, and that the project is not paused. `no tenant identifier` means the username lost its `.<project-ref>` suffix. |
| A login page appears, but no password works | No account in the database yet. See the README's step 6. |
| Loren's edits save but the site never updates | `GITHUB_TOKEN` / `GITHUB_REPO` missing, or `GITHUB_REPO` pointing at the source repo. |
| The portal worked, then stopped for no reason | A free Supabase project pauses after about a week without activity, and only the portal touches it. Restore it in the Supabase dashboard. The public pages are unaffected. |

The public site is static and needs none of the above, so it keeps working
while the portal is being sorted out.
