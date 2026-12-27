# Admin Portal: end-to-end test checklist (two administrators)

For ESG-OPS-001 v2.1. Run this on production (https://www.everythingsidegig.com) after all migrations through 0065 are applied. Many rules need **two administrators**, so you need two real people (or two phones), plus test members.

Tick each box as you go. Write down anything that surprises you, with the page and what you tapped.

## 0. Before you start

- [ ] All migrations through `20240101000065` have been run in Supabase as postgres.
- [ ] Supabase > Authentication > Sign In / Providers > Multi-Factor: TOTP is **enabled** (needed for the authenticator step).
- [ ] Vercel has deployed the latest `main`.
- [ ] People and accounts:
  - **Admin A** and **Admin B**: two real accounts that are already administrators (see 1.1 if only one exists).
  - **Member M1** (poster) and **Member M2** (helper): ordinary test accounts, each with a username.
  - **Applicant X**: a third ordinary account that will ask for admin access (section 1).
  - An authenticator app on each admin's phone.
- [ ] Write down the readable IDs (ESG-USR-…, ESG-GIG-…) as you meet them; later steps use them.

Where things are (admin menu): Home, Dashboard, Users, Gigs, Assisted, Safety, Notices, Disputes, Catalog, Templates, Admins, Settings, Audit log.

---

## 1. Admin access and the two-admin rules (spec 3.1, 3.2)

### 1.1 Getting access
- [ ] Signed in as a **non-admin** (M1), open `/admin`: you see "This area is for ESG administrators only" and a link to ask for access.
- [ ] Admin A and B can open `/admin` and see the menu.

### 1.2 New administrator needs every current admin (min 2)
- [ ] As **Applicant X**, open `/admin-access` and send a request with a reason.
- [ ] Admin A: Admins page shows X's request "Waiting for approvals · 0 of 2".
- [ ] Admin A approves. The request now shows "1 of 2". Admin A cannot approve twice.
- [ ] Admin B **declines** a second test request with a reason (use another test account); the applicant is told.
- [ ] Admin B approves X's request. X's status becomes "approved, set up your authenticator".
- [ ] X scans the QR code, enters the 6-digit code, and only then reaches `/admin`.
- [ ] Before the authenticator step, X still gets "administrators only" at `/admin`.
- [ ] Entering a wrong code does not give access.

### 1.3 Removing an administrator
- [ ] Admin A asks to remove X (reason required). Admin B is told and sees it under Open removal requests.
- [ ] Admin B approves. X is removed at once and sees "administrators only".
- [ ] A removal needs **every other admin** to approve: with three admins, one approval is not enough.
- [ ] With only two admins left, trying to remove one is refused (needs at least two to remain).
- [ ] **Step down** as yourself works immediately (try with a spare admin), and the **last administrator can never step down or be removed** (the page and database both refuse).

---

## 2. Users (spec 5)

- [ ] Users page: search by username, by a readable ID (ESG-USR-…), and by full UUID. Short fragments under 2 characters are refused politely.
- [ ] User detail shows the readable ID, role, status, posting restriction, and the user's gigs.
- [ ] **Restrict posting** (reason required, 5 to 1000 characters). M1 gets an in-app notice. M1 now cannot publish a gig (try it: the publish is refused, including a saved draft).
- [ ] **Restore posting.** M1 gets a notice and can publish again.
- [ ] **Suspend** M1 (reason). M1 gets a notice and cannot post, send offers or message. **Reactivate**, and M1 can again.
- [ ] A stale screen is refused: open M1 in two tabs, restrict in one, then try to restrict in the other. You see "changed by someone else. Reload and try again."
- [ ] **Edit profile field** (phone, "Other" skill or service text, remove photo). The member gets a notice naming the field. Username and email cannot be edited here.
- [ ] A reason shorter than 5 characters is refused everywhere a reason is asked.

## 3. Gigs (spec 6)

- [ ] Gigs page: search by title, readable ID (ESG-GIG-…), status filter. Readable IDs appear in the list.
- [ ] **Hide a gig** (reason): the poster gets a notice; the gig no longer appears in browse or search for members. **Unhide**: it returns.
- [ ] **Cancel a gig** (reason) for an active gig: everyone on it (poster, chosen helper, anyone who made an offer) gets a notice. A completed or already-cancelled gig cannot be cancelled here.
- [ ] Open the gig in two tabs, cancel in one; the second says the gig changed.

## 4. Admin-assisted posting (spec 9)

- [ ] Assisted > New: pick M1, pick a service from the active catalog only, fill title, price, description, location. Save as a private draft.
- [ ] The draft is **not** visible in browse/search and M2 gets no "new nearby gig" alert.
- [ ] M1 gets an in-app notice "ESG support prepared a gig for you".
- [ ] M1 edits, rejects, or publishes the draft themself, in the app.
- [ ] Admin records poster authorization (method + reference) for the **current version**, then publishes. The gig keeps the same ID and M1 as owner.
- [ ] Edit the draft **after** authorization: the old approval no longer counts and the publish button is refused until a new authorization.
- [ ] Restrict M1's posting, then try to publish an authorized draft: it is refused (even via retry).
- [ ] Day-7 reminder and day-30 expiry: these are timed. To test quickly, ask me to give you a one-off SQL snippet that moves a test draft's `pending_since` back; the reminder is sent **once** and the 30-day expiry never publishes.

## 5. Safety reports (spec 12)

- [ ] As M2, report M1's gig (and separately M1 as a user) with a reason.
- [ ] Safety page: the report appears with priority and state. Open it, add an outcome note, close it. The reporter gets a "thank you" style notice.
- [ ] Hiding the gig or suspending the user can be done from the report.
- [ ] Evidence and chat history cannot be deleted from the admin pages.

## 6. Notices, templates, resend (spec 11)

- [ ] Notices > Send a notice: audience "People on a gig" with an ESG-GIG number, then "One member" with an ESG-USR number. **Preview** lists exactly who gets it; **Send** confirms with a head count.
- [ ] Sending the same notice twice (double tap) does not create two sets.
- [ ] There is no "everyone" option (all-member broadcast stays off).
- [ ] The list below shows what members were sent, with read / not read, template and version.
- [ ] Templates page: edit one (e.g. posting restricted), see the preview, save with a reason. A body without a required placeholder (such as `{reason}`) is refused. The new text appears in the next real notice, and the version number goes up.
- [ ] Roll the template back to version 1. Version history shows the rollback.
- [ ] **Resend**: restrict M1, then on Notices find the "restricted" notice and tap **Resend this notice** with a reason. M1 gets the same text again; the list shows "2 deliveries". M1 is **not** restricted a second time (check the audit log shows no second restriction).
- [ ] Restore M1's posting, then try to resend the old "restricted" notice: refused ("no longer restricted").
- [ ] Resend the same notice more than 3 times: refused after the third.
- [ ] The day-7 reminder notice has **no** resend button.

### 6b. Email delivery (needs the email provider set up)
- [ ] Vercel has `RESEND_API_KEY` (and `ESG_EMAIL_FROM` for your own sender address). Optional: `CRON_SECRET` if a scheduler will call the sender.
- [ ] Without `RESEND_API_KEY`, "Send waiting emails now" says email sending is not set up and sends nothing.
- [ ] Restrict M1's posting. On Notices, the notice shows "Email waiting to be sent". Tap **Send waiting emails now**: M1 gets an email with the same text, and the notice shows "Email accepted by the email provider (not proof it arrived)".
- [ ] A member with no email address shows "Email not sent".
- [ ] To see a failure, temporarily set a wrong `RESEND_API_KEY`, send, and the notice shows "Email failed" with a short reason. Fix the key, tap **Retry the email** with a reason, then **Send waiting emails now**.
- [ ] Retrying an email whose event is no longer true (for example the restriction was lifted) is refused.
- [ ] A scheduler (optional) can call `GET /api/notifications/send-emails` with `Authorization: Bearer <CRON_SECRET>`; anyone else gets 401.

## 7. Marketplace settings and catalog (spec 10, 13)

- [ ] Settings: switch one approved service off with a reason and effective date. In Post a Gig (as M1) that category is hidden; existing gigs in it stay visible to admins.
- [ ] Switch it back on. History shows both changes and the reasons, with undo.
- [ ] You cannot rename, delete or re-parent a category, and there is no "pause all posting" switch.
- [ ] Catalog page lists legacy/unclassified items visibly; no guessed mappings.

## 8. Dashboard and CSV export (spec 14, 19)

- [ ] Dashboard loads for Today, Last 7 Days, Last 30 Days and custom dates; filter by market and category. The period boundaries and refresh time are shown.
- [ ] **Export CSV** on Users, Gigs, one user's gigs and the Dashboard. Open the file: it starts with a metadata block, has **no** emails, phone numbers or addresses, and a cell starting with `=` or `+` is defanged.
- [ ] A very large export stops at the cap and says it was cut short.
- [ ] Each export appears in the audit log.

## 9. Audit log and refused attempts (spec 7.4, 18)

- [ ] Audit log lists every admin action above, newest first, with the admin's name and the readable ID. It cannot be edited or deleted from the portal.
- [ ] Filtering by action works, including `notice_resend`, `refused_attempts_view` and the export actions.
- [ ] **Refused attempts** (bottom of the Audit log): open `/admin` as M1, then check it lists M1 once with "Opened the admin area without admin access".
- [ ] Trigger a stale refusal (section 2, "stale screen"): it is listed as refused as out of date.
- [ ] Rapidly refreshing as M1 does not flood the list (limited to 30 per 10 minutes, and the page reports once a minute).

## 10. Things that must NOT work (spot checks)

- [ ] M1 cannot reach any admin data by guessing `/admin/users`, `/admin/audit`, etc. (each shows "administrators only").
- [ ] An admin who is signed in without finishing the authenticator step (not `aal2`) is refused admin actions.
- [ ] A reason of 4 characters is always refused; a reason over 1000 is refused.
- [ ] Nothing in the portal shows a member's email or password.

---

## Known limits (not failures)

- Refused attempts are reported by the pages; a direct API call that never loads a page is not recorded there (Supabase API logs show those).
- "Accepted by the email provider" is not proof the member received or read the email. Emails are sent when someone taps **Send waiting emails now** or a scheduler calls the sender; nothing sends them automatically until you set up a schedule (Vercel Cron on a plan that allows frequent runs, or any scheduler that can send the bearer token).
- Emails before this change were not recorded and are not shown.
- Dispute-closure notices have no in-app notice to resend yet.
- Nearby new-gig alerts are not monitored in the portal.
- Reminder (day 7) and expiry (day 30) timing is exact only if `pg_cron` is enabled in Supabase; otherwise it runs when the app next triggers it.

## Setup items still on your side

Custom SMTP, Supabase Site URL and redirect URLs for the www domain, admin environment variables (`ESG_ADMIN_EMAIL`, `RESEND_API_KEY` for dispute emails), changing the Spaceship password, enabling `pg_cron`, and TOTP in Supabase.
