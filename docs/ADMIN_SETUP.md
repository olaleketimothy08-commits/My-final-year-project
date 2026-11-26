# GVU MemoFlow administrator setup

MemoFlow already uses the Node.js and SQLite backend in this project, so the administrator system extends that backend. PHP/MySQL is not required.

## Requirements

- Node.js 22 or newer
- A terminal in the project directory
- HTTPS for deployment. On local development, use `http://localhost:3000`.

## Create the first authorized administrator

Before any administrator exists, create a stable server-side pepper and keep it in the server's environment. Use the same secret for bootstrap, account creation, and every server start:

```powershell
$env:MEMOFLOW_ADMIN_PEPPER = node -p "require('node:crypto').randomBytes(32).toString('hex')"
npm run admin:bootstrap
npm start
```

`MEMOFLOW_ADMIN_PEPPER` must be a stable secret of at least 32 characters. Store it in the application service environment in production; do not generate a new value at each restart. The bootstrap command creates the Vice Chancellor first because only that role can provision further administrators. Enter the official's name, unique username, university email, and password (hidden input; minimum 12 characters). The setup command refuses to run once an active administrator account exists.

The bootstrap command initializes `memoflow.db` and its administrator, session, audit, and settings tables. Start the website with `npm start` after creating the first administrator, then open `http://localhost:3000/admin/login.html`. The administrator login also works from local VS Code Live Server while the Node API is running; direct file access is not supported.

Open `http://localhost:3000/admin/login.html` and sign in using that account. For normal administrator accounts, the selected position is checked against the role stored in SQLite; it does not grant privileges.

The first account is the only bootstrap account. The Vice Chancellor can create and manage later administrator accounts from **Administrator access**. Ordinary users cannot create administrator accounts. There are no default passwords for official accounts.

## Local demo administrator

Demo mode defaults on for local development and seeds one shared administrator account using the same SQLite storage and scrypt hashing as other administrators. It also seeds 12 sample memos when the memo store is empty. On the login page, choose **Use demo admin**, select an administrative position, then sign in:

- Email: `admin@demo.gvu.edu`
- Password: `Demo1234`

The demo account can use any listed position. Production defaults demo mode off; set `DEMO_MODE=false` on Render after your presentation and keep it disabled on public deployments. Setting `DEMO_MODE=false` prevents seeding and rejects demo sign-ins.

Demo mode also seeds two regular user accounts, which sign in from the Student/Staff portal using the matching account category:

| Account category | Demo staff ID | Official email | Password |
| --- | --- | --- | --- |
| Teaching Staff | `GVU/DEMO/TCH/001` | `teaching.staff@demo.gvu.edu` | `Demo1234` |
| Non-Teaching Staff | `GVU/DEMO/NTS/001` | `nonteaching.staff@demo.gvu.edu` | `Demo1234` |

These accounts use the normal user-account storage and scrypt password hashing. Demo user logins are rejected while `DEMO_MODE=false`, including accounts left in the database from an earlier demo run.

## Roles and workflow

- Every administrator uses the shared dashboard at `/admin/dashboard.html`. It provides Dashboard, Inbox, Pending Approval, Approved, Rejected, and All Memos views, with search, status/date filters, memo history, comments, and role-appropriate actions.
- **Head of Department:** sees memos addressed to their department and memos from their department; can approve, reject, comment, and forward to the Dean.
- **Dean:** assign a faculty. Sees memos addressed to their faculty and memos from departments in that faculty; can approve, reject, comment, and forward to Head of Campus, Registrar, or Vice Chancellor.
- **Head of Campus:** assign a campus. Sees memos addressed to that campus office and memos for their campus; can approve, reject, and forward to Registrar or Vice Chancellor.
- **Bursar:** sees Bursar correspondence and all Finance-category memos; can approve, reject, comment, and forward to Registrar, Head of Campus, or Vice Chancellor.
- **Registrar:** sees all memos and can approve, reject, comment, and forward to Bursar, Head of Campus, or Vice Chancellor. Can activate/deactivate university users and reset their passwords.
- **Vice Chancellor:** sees all memos and makes final approve/reject decisions. Can view all university users, manage administrator accounts, inspect reports/activity, and set categories requiring final approval.
- Rejections require a comment. All memo actions are recorded in the memo history with the acting person, position, comment where supplied, and timestamp. Memo categories are General, Academic, Finance, Administrative, and Welfare.

When a memo is marked for final approval (or its category is enabled in system settings), an approving office forwards it to the Vice Chancellor rather than completing it. Other categories can finish at the reviewing office. All administrator submissions, forwards, decisions, account changes, and settings changes are written to the activity log with timestamps and comments where supplied.

## Student and staff accounts

Users can create Student, Teaching Staff, or Non-Teaching Staff accounts from the main portal page. Registration stores the submitted profile fields and signs the user in immediately. Passwords are salted scrypt hashes. Public registration cannot create administrator accounts; administrators continue to sign in separately and can review or deactivate user accounts in the existing Administrator Portal.

Registration details are self-reported and are not matched against the legacy student/employment directory tables. If the university requires identity verification, review the account before relying on its submitted profile details or correspondence.

The Vice Chancellor can publish announcements using the authenticated `POST /api/admin/announcements` endpoint. Announcement audience can be `university`, `students`, `staff`, `faculty`, or `department`; faculty and department announcements are matched to the profile data supplied at registration. Student and staff dashboards show approved official memos and announcements matching their account audience.

## Deployment and account recovery

- Terminate TLS at the server or trusted reverse proxy. Set `COOKIE_SECURE=1` in the server environment so authentication cookies are marked `Secure`.
- Keep `memoflow.db` and backups out of public web roots and restrict filesystem access to the application service account.
- Back up the SQLite database before deployment or upgrades; the application does not delete existing memo records during schema setup.
- Password recovery is performed by an authorized university official. The UI intentionally does not expose a self-service password reset that could be abused to take over an administrator account. The Vice Chancellor or Registrar can reset a university user's password from **Users**; administrator accounts remain managed separately by the Vice Chancellor.
- Do not share administrator passwords over email or commit them to source control.

## Tests

Run the isolated authentication, authorization, and workflow checks with:

```powershell
npm test
```
