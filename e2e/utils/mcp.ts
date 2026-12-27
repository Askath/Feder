import { execFileSync } from 'node:child_process';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';

export function mcpTransport(dataDir: string): StdioClientTransport {
  // Prepare in the test runner so the server never needs repository credentials.
  const server = execFileSync(process.execPath, ['scripts/mcp-fixture.mjs'], {
    encoding: 'utf8',
  });
  return new StdioClientTransport({ command: process.execPath, args: [server, dataDir] });
}
