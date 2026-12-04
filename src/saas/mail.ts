import { Resend } from "resend";
import { getSecrets, getSettings } from "./settings";
export async function emailConfiguration() {
  const [settings, secrets] = await Promise.all([
    getSettings(),
    getSecrets(["RESEND_API_KEY"]),
  ]);
  return {
    key: secrets.RESEND_API_KEY,
    from: settings.emailFrom,
    replyTo: settings.emailReplyTo,
    platformName: settings.platformName,
  };
}
export async function sendPlatformEmail(
  to: string,
  subject: string,
  text: string,
  idempotencyKey?: string,
) {
  const config = await emailConfiguration();
  if (!config.key || !config.from)
    throw Error("Email delivery is not configured");
  const result = await new Resend(config.key).emails.send(
    {
      from: config.from,
      to,
      subject: subject.replaceAll("مكث", config.platformName),
      text: text.replaceAll("مكث", config.platformName),
      ...(config.replyTo ? { replyTo: config.replyTo } : {}),
    },
    idempotencyKey ? { idempotencyKey } : undefined,
  );
  if (result.error) throw Error("Email delivery failed");
  return result.data;
}
