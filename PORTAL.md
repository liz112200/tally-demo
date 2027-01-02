# Recipient portal access

The live viewer is off until its production environment has a Google Web client ID. The demo never loads Google or asks for a real account. It simulates Google sign-in and runs the manual request flow against sample data. Anyone on the public demo can act as the owner. Use sample data only.

## Configure the viewer

1. Apply migration 0045 after 0044. Use the separate demo migration command for the demo database.
2. Open [Google Auth Platform](https://console.cloud.google.com/auth/overview) in a Google Cloud project. Set up Branding and Audience, choose External for friends outside an organization, and provide the support and contact emails. Use basic sign-in only. No Gmail access is needed.
3. Under Clients, create a Web application. Register the viewer's exact HTTPS origin under Authorized JavaScript origins. Omit paths, trailing slashes and receipt tokens. The Google Identity Services button uses a JavaScript callback. No redirect URI or client secret is needed.
4. Set `PORTAL_GOOGLE_CLIENT_ID` to the public Web client ID in the **receipt viewer** production environment and redeploy that project. Previews stay disabled. The viewer's `/api/portal-ready` endpoint checks configuration only. It cannot verify the Google origin or confirm a successful sign-in.
5. In the private app, go to People → Recipient updates → Portal. Enter the recipient's exact Gmail or Google Workspace address. Leave it empty for manual access only. Review the scope and enable access. Each active receipt for that person can open the same private portal. The receipt itself remains a snapshot anyone with the link can read.
6. Test with a consenting account on a test person's existing sample receipt. Check a mismatched account, the intended account, sign-out, the manual fallback and Revoke access. Saving access settings signs out all devices. To replace a Google account that now has the same address, revoke and then enable access again.

## Share a manual code

1. The recipient selects View live balance → Request access code and stays in that browser.
2. Open People → Recipient updates → Access requests within 15 minutes. Confirm the request through an existing private conversation. The name comes from the receipt and does not establish who made the request.
3. Select Generate code. Use Share code on supported devices or Copy code and send it yourself. Never send it to a contact supplied by an unknown requester. Deny unexpected requests.
4. The recipient enters the code on the same receipt in the requesting browser. The code expires five minutes after generation and allows five attempts. If you lose the displayed code, cancel it and ask for a new request. The viewer limits live requests to five per hour with a 45-second cooldown.
5. Both methods create a 30-day session. Revoke access to invalidate all sessions for that person.

[Google setup](https://developers.google.com/identity/gsi/web/guides/get-google-api-clientid) · [Google ID token checks](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token)
