import nodemailer, { type Transporter } from "nodemailer";

let transport: Transporter | null = null;

function getTransport() {
  if (!transport) {
    const host = process.env.SMTP_HOST;
    if (!host) throw new Error("SMTP_HOST is not set");
    transport = nodemailer.createTransport({
      host,
      port: Number(process.env.SMTP_PORT ?? 587),
      secure: process.env.SMTP_SECURE === "true",
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
        : undefined,
      connectionTimeout: 15000,
      greetingTimeout: 15000,
      socketTimeout: 30000,
    });
  }
  return transport;
}

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function shell(title: string, body: string): string {
  return `<!doctype html><html><body style="margin:0;background:#050d18;padding:24px;font-family:Segoe UI,Arial,sans-serif;color:#d8fbff">
<table role="presentation" width="100%" style="max-width:560px;margin:0 auto;background:#0f2a44;border:4px solid #1d4f7a">
<tr><td style="padding:20px 24px;background:#0a1f33;border-bottom:4px solid #1d4f7a">
<div style="font-size:12px;letter-spacing:3px;color:#3fe0d0">XENITH 2.0 &middot; IIT PATNA</div>
<div style="font-size:22px;font-weight:700;color:#8be9ff;margin-top:6px">${esc(title)}</div></td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.55">${body}</td></tr>
<tr><td style="padding:14px 24px;background:#0a1f33;font-size:12px;color:#7fa6c4">Client Hunt &middot; Student Technical Council, IIT Patna</td></tr>
</table></body></html>`;
}

const box = (inner: string) =>
  `<div style="background:#050d18;border:2px solid #1d4f7a;padding:14px 16px;margin:14px 0;font-family:Consolas,monospace;font-size:20px;color:#58f07c;letter-spacing:2px">${inner}</div>`;

export async function sendQrMail(opts: {
  to: string;
  leaderName: string;
  teamName: string;
  teamCode: string;
  qrPng: Buffer;
  messageId?: string;
}) {
  const html = shell(
    "Your Client Hunt check-in pass",
    `<p>Hi ${esc(opts.leaderName)},</p>
<p>Team <b>${esc(opts.teamName)}</b> is registered for <b>Client Hunt</b>.</p>
<p>Your team code:</p>${box(esc(opts.teamCode))}
<p>Show the QR code below to the gate team when you arrive at the venue. <b>It works only once</b>, so one member should carry it for the whole team - please don't share it or post it online.</p>
<p style="text-align:center;margin:18px 0"><img src="cid:checkin-qr" width="260" height="260" alt="Check-in QR" style="background:#fff;padding:8px"></p>
<p>After a successful check-in you'll receive another email with the login details for the team portal, where the client brief is revealed.</p>`,
  );
  await getTransport().sendMail({
    from: process.env.MAIL_FROM,
    to: opts.to,
    messageId: opts.messageId, // same id on every retry of one job, so a duplicate can be recognised and dropped
    subject: `Client Hunt check-in QR - team ${opts.teamCode}`,
    text: `Team ${opts.teamName} (${opts.teamCode}) is registered for Client Hunt. Show the attached QR code at the gate. It can be used only once.`,
    html,
    attachments: [
      { filename: `checkin-${opts.teamCode}.png`, content: opts.qrPng, cid: "checkin-qr", contentType: "image/png" },
    ],
  });
}

export async function sendCredentialsMail(opts: {
  to: string;
  leaderName: string;
  teamName: string;
  teamCode: string;
  password: string;
  loginUrl: string;
  messageId?: string;
}) {
  const html = shell(
    "You're checked in - portal login",
    `<p>Hi ${esc(opts.leaderName)},</p>
<p>Team <b>${esc(opts.teamName)}</b> is checked in. Log in to the portal to see your client brief:</p>
${box(`Team code &nbsp;${esc(opts.teamCode)}<br>Password &nbsp;${esc(opts.password)}`)}
<p>On the login page enter the team code, <b>the email of any one team member</b> (as used at registration), and this password. Every member can use the same details.</p>
<p><a href="${esc(opts.loginUrl)}" style="color:#8be9ff">${esc(opts.loginUrl)}</a></p>
<p>The submission portal opens at the time shown on the same dashboard (the problem statement appears there too). You'll submit a website/GitHub link and your logo (image upload or Google Drive link).</p>`,
  );
  await getTransport().sendMail({
    from: process.env.MAIL_FROM,
    to: opts.to,
    messageId: opts.messageId,
    subject: `Client Hunt portal login - team ${opts.teamCode}`,
    text: `Team ${opts.teamName} is checked in.\nTeam code: ${opts.teamCode}\nPassword: ${opts.password}\nLogin: ${opts.loginUrl}\nUse the email of any team member.`,
    html,
  });
}
