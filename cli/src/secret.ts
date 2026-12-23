// Secret/password input helper for CLI commands: flag > env > stdin/prompt.
import { createInterface } from 'node:readline'

/** Read a secret: explicit flag, env var, else pipe on stdin or interactive prompt (hidden). */
export async function readSecret(flag: string | undefined, envName: string): Promise<string | null> {
  if (flag) return flag
  const fromEnv = process.env[envName]
  if (fromEnv) return fromEnv
  if (process.stdin.isTTY) {
    const answer = await promptHidden('Password: ')
    return answer || null
  }
  const chunks: Buffer[] = []
  for await (const chunk of process.stdin) chunks.push(Buffer.from(chunk as Uint8Array))
  const firstLine = Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0]?.trim()
  return firstLine || null
}

function promptHidden(prompt: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true })
    const internal = rl as unknown as { output: NodeJS.WritableStream; _writeToOutput?: (s: string) => void }
    // Suppress echo so the password never appears on the terminal.
    internal._writeToOutput = () => {}
    internal.output.write(prompt)
    rl.question('', (answer) => {
      rl.close()
      internal.output.write('\n')
      resolve(answer.trim())
    })
  })
}
