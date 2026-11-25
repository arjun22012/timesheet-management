/**
 * GFT Connect — free Gmail HTTPS mail relay (no custom domain).
 *
 * Deploy once:
 * 1. https://script.google.com → New project → paste this file
 * 2. Edit WEBHOOK_SECRET below to a long random string
 * 3. Deploy → New deployment → Web app
 *    - Execute as: Me
 *    - Who has access: Anyone
 * 4. Copy the Web App URL
 * 5. Railway variables:
 *      WORKFORCE_MAIL_BACKEND=webhook
 *      WORKFORCE_MAIL_WEBHOOK_URL=<web app URL>
 *      WORKFORCE_MAIL_WEBHOOK_SECRET=<same secret>
 *      WORKFORCE_SMTP_FROM=<your gmail address>   (optional display)
 *
 * Gmail free quota is roughly 100–500 messages/day depending on account type.
 * Railway calls this over HTTPS (SMTP to Gmail is blocked on Railway).
 */

var WEBHOOK_SECRET = "replace-with-a-long-random-secret";

function doPost(e) {
  try {
    var raw = (e && e.postData && e.postData.contents) || "{}";
    var body = JSON.parse(raw);
    if (WEBHOOK_SECRET && body.secret !== WEBHOOK_SECRET) {
      return json_({ ok: false, error: "unauthorized" });
    }
    var to = String(body.to || "").trim();
    var subject = String(body.subject || "").trim();
    var text = String(body.text || "");
    if (!to || !subject) {
      return json_({ ok: false, error: "missing to or subject" });
    }
    GmailApp.sendEmail(to, subject, text);
    return json_({ ok: true });
  } catch (err) {
    return json_({ ok: false, error: String(err) });
  }
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(
    ContentService.MimeType.JSON,
  );
}
