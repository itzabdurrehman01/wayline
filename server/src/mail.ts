import nodemailer from 'nodemailer'
import { config } from './config.ts'

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null

export const mailer = {
  /** Whether an email would go anywhere: to the person, or to the terminal in development. */
  ready: () => !!transport || !config.production,
  async send(to: string, subject: string, text: string, calendar?: string) {
    if (transport) await transport.sendMail({
      from: config.mailFrom, to, subject, text,
      attachments: calendar ? [{ filename: 'appointment.ics', content: calendar, contentType: 'text/calendar; charset=utf-8; method=PUBLISH' }] : [],
    })
    else if (config.production) throw new Error('SMTP_URL is not set, so no email was sent.')
    else console.log(`\n--- Email to ${to} (set SMTP_URL to send it) ---\n${subject}\n\n${text}\n---\n`)
  },
}
