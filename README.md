# B2B ΕΡΓΟ // NETWORK

B2B πλατφόρμα έργων με πραγματική σύνδεση χρήστη, εταιρικό προφίλ, φωτογραφίες, συνημμένα και προσφορές. Υποστηρίζει δύο τρόπους λειτουργίας:

- **Τοπικά (Windows):** PowerShell 5.1 HttpListener + SQL Server LocalDB (`ErgoNetwork`).
- **Δημόσια, δωρεάν φιλοξενία:** GitHub + Cloudflare Pages + Supabase (Postgres, Storage, Edge Function).

Το frontend είναι κοινό και στις δύο περιπτώσεις και βρίσκεται στον φάκελο `public/`.

---

## 1. Τοπική λειτουργία (Windows / PowerShell / LocalDB)

### Εκκίνηση

1. Διπλό κλικ στο **`start-server.cmd`**.
2. Ο server ξεκινά και ανοίγει αυτόματα το `http://localhost:5180/`.
3. Για τερματισμό, πατήστε `Ctrl+C` στο παράθυρο του server.

> Η εφαρμογή πρέπει να ανοίγει μέσω του server. Το άνοιγμα του `public/index.html` με `file://` δεν υποστηρίζει σύνδεση ή αποθήκευση.

Η τοπική έκδοση διαβάζει το frontend από το `public/` (`public/index.html`, `public/assets/...`) και συνεχίζει να χρησιμοποιεί την ίδια βάση SQL Server LocalDB **`ErgoNetwork`** και τα υπάρχοντα δεδομένα σας. Δεν απαιτείται σύνδεση στο διαδίκτυο.

### Demo λογαριασμός

- **Email:** `demo@archeton.gr`
- **Κωδικός:** `Demo1234!`

Μπορείτε επίσης να δημιουργήσετε νέο εταιρικό λογαριασμό από το κουμπί «Εγγραφή Εταιρείας». Το **ΑΦΜ είναι προαιρετικό** — αρκούν επωνυμία, κατηγορία δραστηριότητας, email, τηλέφωνο και υπεύθυνος επικοινωνίας. Αν δηλωθεί ΑΦΜ, πρέπει να είναι μοναδικό και 9ψήφιο.

### Επαλήθευση email (τοπικά)

Κατά την εγγραφή δημιουργείται 6ψήφιος κωδικός και ο λογαριασμός παραμένει ανενεργός μέχρι να επαληθευτεί το email. Η σύνδεση πριν από την επαλήθευση απορρίπτεται και η εφαρμογή ανοίγει αυτόματα τη σχετική φόρμα.

- **Χωρίς SMTP (default):** ο κωδικός εμφανίζεται στη φόρμα επαλήθευσης ως demo code και τυπώνεται στο παράθυρο του server.
- **Με πραγματικό email:** ορίστε πριν την εκκίνηση τις μεταβλητές περιβάλλοντος `ERGO_SMTP_HOST`, `ERGO_SMTP_PORT`, `ERGO_SMTP_USER`, `ERGO_SMTP_PASSWORD`, `ERGO_SMTP_FROM` και προαιρετικά `ERGO_SMTP_SSL=0` για SMTP χωρίς TLS.

Ο κωδικός λήγει σε 30 λεπτά, επιτρέπονται έως 6 προσπάθειες και υπάρχει όριο 30 δευτερολέπτων για νέα αποστολή.

### Επεξεργασία προφίλ & φωτογραφία (τοπικά)

Το dashboard είναι read-only. Για αλλαγές απαιτείται επανείσαγωγή του κωδικού πρόσβασης, που εκδίδει edit token 15 λεπτών. Χωρίς αυτό, το API απορρίπτει το `PUT /api/profile` με `403`.

Στη λειτουργία επεξεργασίας μπορείτε να ανεβάσετε φωτογραφία προφίλ. Η εικόνα κόβεται αυτόματα σε τετράγωνο, συμπιέζεται και αποθηκεύεται ως binary στη βάση (`PhotoData`), ενώ σερβίρεται από το `/api/profile/photo/{id}`.

### Αγγελίες με φωτογραφίες, αρχεία & προσφορές

Οι επισκέπτες μπορούν να διαβάσουν ολόκληρη την αγγελία. Χωρίς ενεργή συνεδρία, το `GET /api/projects` επιστρέφει `company: { masked: true }`, `companyId: null` και μόνο το πλήθος των συνημμένων. Για το εταιρικό προφίλ, το λογότυπο και τα ονόματα των αρχείων απαιτείται σύνδεση. Το κείμενο και οι φωτογραφίες του έργου δημοσιεύονται όπως τα υποβάλλει η επιχείρηση.

Κατά τη δημοσίευση έργου μπορείτε να προσθέσετε έως **6 φωτογραφίες** (JPG, PNG ή WebP) και έως **8 τεχνικά αρχεία** (PDF, DWG, DXF, STEP, STP, IGES, IGS, 3DM, ZIP, JPG, PNG) έως **15 MB** το καθένα.

- Οι φωτογραφίες αγγελίας σερβίρονται δημόσια από το `/api/projects/photo/{id}` (τοπικά) ή από public Supabase Storage URL (cloud).
- Η λήψη συνημμένων απαιτεί σύνδεση και γίνεται από το `/api/projects/{projectId}/attachments/{attachmentId}`. Χωρίς ενεργή συνεδρία το API επιστρέφει `401`.
- Κάθε επιχείρηση μπορεί να υποβάλει **μία προσφορά ανά αγγελία** και να την ενημερώσει αργότερα χωρίς να αλλάξει ο αριθμός αναφοράς.
- Στο **«Οι αγγελίες μου»** εμφανίζονται οι προσφορές που λάβατε μαζί με επιλογές προβολής του εταιρικού προφίλ και αποστολής μηνύματος. Το **«Οι προσφορές μου»** περιλαμβάνει όσες έχετε υποβάλει.
- Στα **«Μηνύματα»** εμφανίζονται οι συνομιλίες κατά σειρά πρόσφατης δραστηριότητας, με προεπισκόπηση και αριθμό αδιάβαστων. Η πρώτη αποστολή ξεκινά μία κοινή συνομιλία ανά ζεύγος επιχειρήσεων, ανεξάρτητα από την αγγελία. Κάθε μήνυμα δέχεται έως 2.000 χαρακτήρες (Enter για αποστολή, Shift+Enter για αλλαγή γραμμής).
- Το ανοιχτό chat ελέγχει για νέα μηνύματα κάθε 5 δευτερόλεπτα. Το ιστορικό φορτώνεται ανά 50 μηνύματα. Η αυτόματη ανανέωση σταματά όταν η καρτέλα του browser δεν είναι ορατή.

Στην τοπική έκδοση, τα συνημμένα μεταφορτώνονται σε δύο βήματα μέσω του API (`/attachments` με base64). Στην cloud έκδοση, το frontend χρησιμοποιεί πρώτα signed upload URL και απευθείας `PUT` στο Supabase Storage, με fallback στο τοπικό API όταν τρέχει ο PowerShell server.

### Τι αποθηκεύεται στη βάση (τοπικά)

Η βάση **`ErgoNetwork`** δημιουργείται αυτόματα στο SQL Server LocalDB με τους πίνακες:

- `dbo.Profiles` — εταιρικά προφίλ, hashed passwords, στοιχεία επικοινωνίας, verification κωδικοί και φωτογραφία.
- `dbo.Sessions` — ασφαλείς συνεδρίες σύνδεσης (HttpOnly cookie).
- `dbo.ProfileEditTokens` — βραχύβια tokens για password-gated επεξεργασία.
- `dbo.Projects` — δημοσιευμένα έργα και βασικά μεταδεδομένα.
- `dbo.ProjectPhotos` — φωτογραφίες αγγελιών ως binary.
- `dbo.ProjectAttachments` — τεχνικά αρχεία αγγελιών ως binary.
- `dbo.ProjectOffers` — αποθηκευμένες προσφορές, μία ανά έργο και επιχείρηση.
- `dbo.ChatMessages` — κείμενο, αποστολέας, παραλήπτης, χρόνοι αποστολής και ανάγνωσης.

Τα προφίλ, οι φωτογραφίες, τα αρχεία, οι αγγελίες και οι προσφορές παραμένουν μετά από reload ή επανεκκίνηση του server. Η migration προσθέτει αυτόματα τις νέες στήλες και τους νέους πίνακες σε υπάρχουσα βάση.

### Δυνατότητες

- Υποχρεωτική σύνδεση ή εγγραφή πριν από τη δημοσίευση έργου.
- Προφίλ πάνω δεξιά με εταιρικό dashboard.
- Εγγραφή χωρίς ΑΦΜ, με επαλήθευση email.
- Επεξεργασία επωνυμίας, κατηγορίας, προαιρετικού ΑΦΜ, πόλης, τηλεφώνου, υπεύθυνου, περιγραφής και φωτογραφίας.
- Password-gated επεξεργασία και read-only προβολή.
- Δημοσίευση αγγελιών με φωτογραφίες και τεχνικά αρχεία.
- Λήψη συνημμένων από κάθε συνδεδεμένο εταιρικό προφίλ.
- Persistent προσφορές με ενημέρωση, μετρητή και στοιχεία επικοινωνίας.
- Dashboard με «Οι αγγελίες μου», «Οι προσφορές μου» και «Μηνύματα».
- Αποσύνδεση και προστασία των API endpoints με session cookie.

### Απαιτήσεις τοπικής λειτουργίας

- Windows PowerShell 5.1
- SQL Server Express LocalDB (instance `MSSQLLocalDB`)
- Πρόσβαση στην πόρτα `5180`

Αν η πόρτα χρησιμοποιείται, αλλάξτε την πόρτα:

```powershell
powershell -ExecutionPolicy Bypass -File .\server.ps1 -Port 5190 -OpenBrowser
```

---

## 2. Δημόσια φιλοξενία (δωρεάν): GitHub + Cloudflare Pages + Supabase

### Αρχιτεκτονική

```text
Browser → https://<project>.pages.dev (ή custom domain)
  ├─ στατικά αρχεία → Cloudflare Pages (φάκελος public/)
  └─ /api/* → Pages Function proxy (functions/api/[[path]].ts)
        → Supabase Edge Function `api` (supabase/functions/api/index.ts)
              ├─ Supabase Postgres (πίνακες στο public schema, RLS κλειδωμένο)
              ├─ Supabase Storage:
              │     profile-photos     (private, έως 1,2 MB)
              │     project-photos     (public, έως 2 MB)
              │     project-attachments (private, έως 15 MB)
              └─ Resend ή Brevo (προαιρετικά, για πραγματικά emails επαλήθευσης)
```

Το browser μιλά μόνο με το ίδιο origin (`/api/...`), άρα το `ergo_session` HttpOnly cookie είναι first-party και δεν χρειάζεται CORS ρύθμιση στο frontend. Το Pages Function προσθέτει απλώς το `SUPABASE_FUNCTION_URL` και προωθεί το αίτημα στην Edge Function.

### Αρχεία cloud έκδοσης

| Αρχείο | Ρόλος |
| --- | --- |
| `public/` | Static frontend για Cloudflare Pages (`index.html`, `assets/`). |
| `public/_routes.json` | Περιορίζει την εκτέλεση Pages Function μόνο στα `/api/*`. |
| `public/_headers` | Βασικά security headers για τα στατικά αρχεία. |
| `functions/api/[[path]].ts` | Cloudflare Pages Function proxy για `/api/*` → Supabase Edge Function. |
| `supabase/migrations/20261215120000_init.sql` | Πίνακες, indexes, RLS/grants, Storage buckets, demo προφίλ. |
| `supabase/migrations/20261222130000_company_chat.sql` | Ιδιωτικά μηνύματα (`chat_messages`) και λίστα συνομιλιών (`chat_inbox`). |
| `supabase/functions/api/index.ts` | Ολόκληρο το API σε μία Edge Function (`api`). |
| `supabase/config.toml` | Ρυθμίσεις Supabase CLI (`verify_jwt = false` για τη συνάρτηση `api`). |
| `supabase/functions/.env.example` | Πρότυπο μεταβλητών για τοπική δοκιμή/email (χωρίς πραγματικά κλειδιά). |
| `server.ps1`, `start-server.cmd` | Τοπική έκδοση PowerShell/LocalDB — δεν χρησιμοποιούνται στο cloud. |

### Βήμα 1 — Supabase project και βάση

1. Δημιουργήστε δωρεάν λογαριασμό στο [supabase.com](https://supabase.com) και νέο project (π.χ. όνομα `aicreations`, region Frankfurt/EU για μικρότερη καθυστέρηση από την Ελλάδα). Κρατήστε το **Project Ref** και το **Project URL** (`https://<PROJECT_REF>.supabase.co`).
2. Από το μενού **SQL Editor → New query**, επικολλήστε ολόκληρο το περιεχόμενο του `supabase/migrations/20261215120000_init.sql` και πατήστε **Run**.
   - Δημιουργούνται οι πίνακες `profiles`, `sessions`, `profile_edit_tokens`, `projects`, `project_photos`, `project_attachments`, `project_offers`.
   - Ενεργοποιείται RLS χωρίς public policies και ανακαλούνται τα δικαιώματα από `anon`/`authenticated`. Πρόσβαση έχει μόνο το backend με το secret/service key.
   - Δημιουργούνται τα buckets `project-photos` (public), `profile-photos` και `project-attachments` (private).
   - Σε υπάρχον project, μετά την ενημέρωση της Edge Function `api`, εκτελέστε στο SQL Editor το `supabase/migrations/20261222120000_private_profile_photos.sql`. Έτσι τα λογότυπα χρειάζονται σύνδεση ακόμη και με απευθείας URL στο Storage.
   - Δημιουργείται το demo προφίλ `demo@archeton.gr` / `Demo1234!` με συμβατό PBKDF2-SHA256 hash.
3. Για το chat, σε νέο **ή υπάρχον** project, εκτελέστε στο **SQL Editor** το `supabase/migrations/20261222130000_company_chat.sql` πριν ενημερώσετε τη συνάρτηση `api`. Δεν χρειάζεται να επαναλάβετε το αρχικό migration.

### Βήμα 2 — Deploy της Edge Function `api`

Το Edge Function πρέπει **υποχρεωτικά** να έχει το όνομα **`api`** και το **Verify JWT απενεργοποιημένο**. Η αυθεντικοποίηση χρηστών γίνεται μέσα στη συνάρτηση με το δικό μας `ergo_session` cookie· το Supabase JWT δεν χρησιμοποιείται.

**Τρόπος Α — Μέσω Supabase Dashboard (χωρίς εργαλεία):**

1. **Edge Functions → Deploy a new function → Via Editor**.
2. Όνομα συνάρτησης: `api` (ακριβώς).
3. Επικολλήστε ολόκληρο το `supabase/functions/api/index.ts` στον editor.
4. Βεβαιωθείτε ότι το **Verify JWT** / **Enforce JWT verification** είναι **OFF**. Αν δεν φαίνεται στη φόρμα δημιουργίας, απενεργοποιήστε το μετά το deploy από τις ρυθμίσεις της συνάρτησης (`Edge Functions → api → Settings/Details → Verify JWT`).
5. **Deploy**.

**Τρόπος Β — Μέσω Supabase CLI (αν έχετε Node.js στον υπολογιστή σας):**

```bash
npm install -g supabase
supabase login
supabase link --project-ref <PROJECT_REF>
supabase db push
supabase functions deploy api --no-verify-jwt
```

Το `supabase/config.toml` περιέχει ήδη `verify_jwt = false` για τη συνάρτηση `api`.

Έλεγχος: ανοίξτε στον browser το `https://<PROJECT_REF>.supabase.co/functions/v1/api/health`. Πρέπει να επιστρέψει JSON με `"ok": true`. Αν επιστρέψει `401 Invalid JWT`, το `verify_jwt` είναι ακόμα ενεργό. Αν επιστρέψει σφάλμα βάσης, ελέγξτε ότι έτρεξε το SQL migration.

### Βήμα 3 — Email επαλήθευσης (προαιρετικό)

Χωρίς ρυθμίσεις email, ο 6ψήφιος κωδικός εμφανίζεται στη φόρμα επαλήθευσης ως **demo code** — αρκεί για να δοκιμάσετε ολόκληρη τη ροή δωρεάν.

Για πραγματικά emails, προσθέστε secrets στη Supabase: **Project Settings → Edge Functions → Secrets** (ή `supabase secrets set ...` με CLI). Χρησιμοποιήστε **έναν** από τους δύο providers:

- **Resend (προτεινόμενο):**
  - `RESEND_API_KEY=re_...`
  - `ERGO_EMAIL_FROM=B2B ΕΡΓΟ // NETWORK <no-reply@your-verified-domain.gr>`
  - προαιρετικά `ERGO_EMAIL_PROVIDER=resend`
  - Επαληθεύστε το domain αποστολέα στο Resend.
- **Brevo:**
  - `BREVO_API_KEY=xkeysib-...`
  - `ERGO_EMAIL_FROM=B2B ΕΡΓΟ // NETWORK <no-reply@your-verified-domain.gr>`
  - προαιρετικά `ERGO_EMAIL_PROVIDER=brevo`
  - Επαληθεύστε τον αποστολέα στο Brevo.

Προαιρετικά `ERGO_DEMO_MODE=true`: αν ο provider είναι ρυθμισμένος αλλά αποτύχει η αποστολή, το API επιστρέφει `demoCode` ώστε να μη μπλοκάρεται η δοκιμή. Χρησιμοποιήστε το μόνο προσωρινά για debugging.

> Μη βάζετε `SUPABASE_URL` ή `SUPABASE_SECRET_KEYS` χειροκίνητα: το Supabase τα παρέχει αυτόματα στη συνάρτηση. Η συνάρτηση διαβάζει `SUPABASE_SECRET_KEYS` (κλειδί `default`) και υποστηρίζει και το παλιό `SUPABASE_SERVICE_ROLE_KEY`. Τα νέα κλειδιά `sb_secret_...` στέλνονται μόνο στο `apikey` header, όπως απαιτεί η πλατφόρμα.

### Βήμα 4 — Ανέβασμα του project στο GitHub

Δημιουργήστε έναν κενό repository στο GitHub (π.χ. `aicreations`) και ανεβάστε τα περιεχόμενα του φακέλου `C:\jim\jim\aicreations` διατηρώντας τη δομή:

```text
public/
functions/
supabase/
server.ps1
start-server.cmd
README.md
.gitignore
```

Επειδή στον υπολογιστή δεν είναι εγκατεστημένο `git`, μπορείτε να χρησιμοποιήσετε **GitHub Desktop** (Add local repository → Publish) ή το κουμπί **Add file → Upload files** στο GitHub. Μην ανεβάσετε αρχεία `.env` ή κλειδιά (το `.gitignore` τα εξαιρεί αυτόματα).

Αν χρησιμοποιήσετε Git αλλού:

```bash
git init
git add .
git commit -m "B2B Ergo Network με cloud hosting"
git branch -M main
git remote add origin https://github.com/<USERNAME>/aicreations.git
git push -u origin main
```

### Βήμα 5 — Cloudflare Pages

1. Δημιουργήστε δωρεάν λογαριασμό στο [dash.cloudflare.com](https://dash.cloudflare.com) → **Workers & Pages → Create → Pages → Connect to Git**.
2. Επιλέξτε το repository `aicreations` (επιτρέψτε πρόσβαση στο GitHub αν είναι private).
3. Ρυθμίσεις build:
   - **Framework preset:** `None` (ή No framework)
   - **Build command:** κενό
   - **Build output directory:** `public`
   - **Root directory:** κενό / `/`
   - Το Cloudflare ανιχνεύει αυτόματα τον φάκελο `functions/` στη ρίζα του repo (δεν τον αλλάζουμε).
4. **Environment variables** (Production — και Preview αν θέλετε):
   - `SUPABASE_FUNCTION_URL` = `https://<PROJECT_REF>.supabase.co/functions/v1/api`
5. **Save and Deploy**. Αν είχατε ήδη κάνει deploy πριν προσθέσετε τη μεταβλητή, κάντε **Retry deployment** ώστε να εφαρμοστεί.
6. Ανοίξτε τη διεύθυνση `https://<project>.pages.dev` και ελέγξτε:
   - `https://<project>.pages.dev/api/health` → `{"ok":true,...}`
   - Αν υπάρχει ήδη λογαριασμός στη βάση, συνδεθείτε κανονικά· για καθαρό τοπικό έλεγχο χρησιμοποιήστε νέο λογαριασμό ή το demo seed της cloud έκδοσης (βλ. παρακάτω).
   - Εγγραφή νέου χρήστη και επαλήθευση email (demo code ή πραγματικό email)
   - Δημοσίευση έργου με φωτογραφία και συνημμένο
   - Λήψη συνημμένου μόνο μετά από σύνδεση
   - Υποβολή/ενημέρωση προσφοράς και έλεγχος στις δύο καρτέλες του προφίλ

**Custom domain (προαιρετικό):** Pages project → **Custom domains → Set up a custom domain**. Αν το domain είναι στο Cloudflare, γίνεται αυτόματα· αλλιώς προσθέστε το CNAME που υποδεικνύει το Cloudflare. Το HTTPS ενεργοποιείται αυτόματα. Το session cookie παραμένει first-party στο νέο domain.

### Αντιμετώπιση προβλημάτων

| Σύμπτωμα | Έλεγχος |
| --- | --- |
| `/api/health` επιστρέφει «Ο διακομιστής API δεν έχει ρυθμιστεί» | Λείπει το `SUPABASE_FUNCTION_URL` από τα Pages environment variables ή δεν έγινε νέο deployment μετά την προσθήκη του. |
| `/api/health` επιστρέφει `401 Invalid JWT` | Το `verify_jwt` είναι ενεργό στη Supabase για τη συνάρτηση `api`. Απενεργοποιήστε το ή κάντε deploy με `--no-verify-jwt`. |
| 404 στο `/api/health` ή «Η διαδρομή δεν βρέθηκε» | Η Edge Function δεν ονομάζεται `api` ή το `SUPABASE_FUNCTION_URL` δείχνει σε λάθος URL (πρέπει να τελειώνει σε `/functions/v1/api`). |
| Σφάλμα βάσης / «δεν είναι διαθέσιμη» | Δεν έχει εκτελεστεί το `supabase/migrations/20261215120000_init.sql` στο SQL Editor ή το project είναι paused (Free plan μετά από αδράνεια). |
| Σφάλμα 500 στη συνάρτηση | Δείτε **Supabase → Edge Functions → api → Logs** και **Cloudflare Pages → Functions → Real-time logs**. |
| Το email επαλήθευσης δεν φτάνει | Ελέγξτε `RESEND_API_KEY`/`BREVO_API_KEY`, `ERGO_EMAIL_FROM`, την επαλήθευση αποστολέα/domain και τα logs. Χωρίς provider ο κωδικός εμφανίζεται ως demo code. |
| Η μεταφόρτωση συνημμένου αποτυγχάνει | Ελέγξτε ότι υπάρχει το private bucket `project-attachments` (τρέξτε ξανά το migration) και δείτε τα Storage/Edge Function logs. |
| Το Pages build λέει «Output directory not found» | Το **Build output directory** πρέπει να είναι `public` και το **Root directory** `/`. |

### Όρια δωρεάν πλάνου & σημειώσεις

- **Supabase Free:** 500 MB βάση, 1 GB Storage, 500.000 εκτελέσεις Edge Functions/μήνα, 2 s CPU και 150 s wall-clock ανά εκτέλεση. Τα δωρεάν projects μπαίνουν σε παύση μετά από 1 εβδομάδα αδράνειας και επαναενεργοποιούνται από το dashboard.
- **Cloudflare Pages:** στατικό hosting δωρεάν· τα Pages Functions μοιράζονται το όριο των 100.000 αιτημάτων/ημέρα του Workers Free. Το `public/_routes.json` περιορίζει την εκτέλεση της Function μόνο στα `/api/*`, ώστε τα στατικά αρχεία να μη καταναλώνουν το όριο.
- **Email providers:** τα δωρεάν όρια των Resend/Brevo αλλάζουν· ελέγξτε τον τρέχοντα περιορισμό τους.
- **Backups:** το δωρεάν πλάνο δεν αντικαθιστά επαγγελματικό backup. Κρατάτε περιοδικά αντίγραφο της βάσης (SQL export / `pg_dump` ή Supabase backup) και των αρχείων του Storage. Η τοπική βάση LocalDB και τα αρχεία σας παραμένουν ανέπαφα.
- **Μετανάστευση τοπικών δεδομένων:** το cloud ξεκινά με το demo προφίλ και κενές αγγελίες. Τα υπάρχοντα τοπικά δεδομένα δεν μεταφέρονται αυτόματα· μπορούν να μεταφερθούν χειροκίνητα/με script αργότερα (οι κωδικοί είναι συμβατοί PBKDF2-SHA256, ενώ φωτογραφίες/αρχεία πρέπει να ανέβουν στα αντίστοιχα Storage buckets).
- **Ασφάλεια:** το `SUPABASE_SECRET_KEYS` / `sb_secret_...` υπάρχει μόνο στα Supabase secrets και δεν πρέπει να μπει στο GitHub, στο Cloudflare ή στο frontend. Τα tables είναι κλειδωμένα με RLS και χωρίς public policies.
