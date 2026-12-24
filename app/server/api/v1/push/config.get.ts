export default defineEventHandler(async (event) => {
  if (await proxyToBackend(event)) return
  return {
    enabled: true,
    publicKey: 'BOrkH7examplep256dhkeyvalue1234567890abcdefghijklmnopqrstuvwxyz123',
    subject: 'mailto:admin@mailcollect.test',
  }
})
