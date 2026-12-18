// A tiny MCP server for test/themis.test.js (kept out of test/, where node --test would run it as a test): one tool, `add`, that sums two numbers.
import readline from 'node:readline';

console.log('banner line that is not JSON'); // real servers sometimes print noise; the client must skip it
const out = (msg) => process.stdout.write(`${JSON.stringify(msg)}\n`);
for await (const line of readline.createInterface({ input: process.stdin })) {
  const msg = JSON.parse(line);
  if (msg.id == null) continue;
  if (msg.method === 'initialize') out({ jsonrpc: '2.0', id: msg.id, result: { protocolVersion: msg.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } });
  else if (msg.method === 'tools/list') out({ jsonrpc: '2.0', id: msg.id, result: { tools: [{ name: 'add', description: 'Adds a and b', inputSchema: { type: 'object', properties: { a: { type: 'number' }, b: { type: 'number' } }, required: ['a', 'b'] } }] } });
  else if (msg.method === 'tools/call') {
    const { a, b } = msg.params.arguments;
    out({ jsonrpc: '2.0', id: msg.id, result: typeof a === 'number' ? { content: [{ type: 'text', text: String(a + b) }] } : { isError: true, content: [{ type: 'text', text: 'a must be a number' }] } });
  } else out({ jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } });
}
