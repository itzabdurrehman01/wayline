import { logins } from './logins.ts'

/** Staff logins exist only while the tests run. */
export default async function () {
  process.env.STAFF_PASSWORD = (await logins('open')).password
  return () => logins('close')
}
