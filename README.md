# GVU MemoFlow

GVU MemoFlow is a Node.js and SQLite university correspondence workflow. It serves the student, teaching-staff, non-teaching-staff, and separate administrator experiences from one application and database.

## Run locally in VS Code

1. Install Node.js 22 or newer.
2. Open this folder in VS Code and open **Terminal → New Terminal**.
3. Start the application:

   ```powershell
   npm start
   ```

4. Open [http://localhost:3000](http://localhost:3000) for the full portal. The administrator login can also be opened with local VS Code Live Server while the Node server is running; direct file access is not supported.

The existing application uses SQLite (`memoflow.db`), not PHP/MySQL. XAMPP is not required and should not be used to serve this project. The server creates or upgrades its tables when it starts.

## Student and staff accounts

Open the main page and choose **Create account**. Students enter their matriculation number, email, faculty, department, academic level, and password. Teaching staff enter their staff ID, email, faculty, department, designation, and password. Non-teaching staff enter their staff ID, email, department, office/unit, and password. Registration signs the user in immediately and saves the account in SQLite. Passwords are stored as salted scrypt hashes.

On later visits, select the same account category and sign in with the matriculation/staff ID or email and password. **Remember me** keeps the portal session for 30 days; otherwise it expires after 8 hours. Password reset requests are handled by an authorized university administrator.

Registration collects user-supplied profile details and does not verify them against university records. Account categories are restricted to Student, Teaching Staff, and Non-Teaching Staff; administrator accounts remain separate and cannot be created through public registration. Administrators can review and deactivate user accounts from the existing Administrator Portal.

## Administrator access

The administrator portal remains separate at [http://localhost:3000/admin/login.html](http://localhost:3000/admin/login.html). Follow [docs/ADMIN_SETUP.md](./docs/ADMIN_SETUP.md) to create the first authorized administrator. There is no public administrator registration.

## Development and tests

```powershell
npm run dev
npm test
```

Keep the SQLite database and backups private. For deployment, use HTTPS, set `COOKIE_SECURE=1`, and restrict access to authentication secrets and database files.
