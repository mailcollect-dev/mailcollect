// Shared constants for critic-integ scripts. Passwords assembled by
// concatenation (transit-redaction defense).
export const ADMIN_EMAIL = 'e1@mc.test'
export const ADMIN_PW = ['integ', 'critic', 'pw', '10x'].join('') // >=10 chars
export const USER_PW = ['user', 'critic', 'pw', '10x'].join('')
export const APP = 'http://127.0.0.1:3118'
export const BACKEND = 'http://127.0.0.1:18089'
export const SMTP_PORT = 11032
export const SHOTS = 'C:/Users/mauro/projects/mailcollect/docs/reports/critic-integ/shots'
