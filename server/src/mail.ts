import nodemailer from 'nodemailer'
import { config } from './config.ts'

const transport = config.smtpUrl ? nodemailer.createTransport(config.smtpUrl) : null

export const mailer = {
  async send(to: string, subject: string, text: string) {
    if (transport) await transport.sendMail({ from: config.mailFrom, to, subject, text })
    else if (config.production) throw new Error('SMTP_URL is not set, so no email was sent.')
    else console.log(`\n--- Email to ${to} (set SMTP_URL to send it) ---\n${subject}\n\n${text}\n---\n`)
  },
}
