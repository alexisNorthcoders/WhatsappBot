import nodemailer from 'nodemailer';

/** Mails the owner from the email agent's Gmail account; null without its credentials. */
export function createAlertEmailSender(env: NodeJS.ProcessEnv = process.env) {
  const user = env.GMAIL_EMAIL?.trim();
  const pass = env.GMAIL_PASSWORD?.trim();
  if (!user || !pass) return null;
  const to = env.WHATSAPP_ALERT_EMAIL?.trim() || user;
  const transporter = nodemailer.createTransport({ service: 'gmail', auth: { user, pass } });
  return async (subject: string, text: string) => {
    await transporter.sendMail({ from: user, to, subject, text });
  };
}
