import assert from 'node:assert/strict';
import test from 'node:test';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { RESOURCE_MIME_TYPE } from '@modelcontextprotocol/ext-apps/server';
import { createServer } from '../src/tools.js';
import { RESULTS_VIEW_HTML, RESULTS_VIEW_URI } from '../src/view.js';

async function connect() {
  const server = createServer();
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'apps-test', version: '1.0.0' });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return client;
}

async function withFetch(mock: typeof fetch, run: () => Promise<void>) {
  const original = globalThis.fetch;
  globalThis.fetch = mock;
  try { await run(); } finally { globalThis.fetch = original; }
}

test('result tools link the MCP Apps view; other tools stay plain', async () => {
  const client = await connect();
  const { tools } = await client.listTools();
  const byName = new Map(tools.map((tool) => [tool.name, tool]));
  for (const name of ['scan_stocks', 'get_stock_snapshots']) {
    const meta = byName.get(name)?._meta as Record<string, unknown> | undefined;
    assert.deepEqual(meta?.ui, { resourceUri: RESULTS_VIEW_URI }, name);
    // registerAppTool also fills the legacy flat key for older hosts.
    assert.equal(meta?.['ui/resourceUri'], RESULTS_VIEW_URI, name);
    assert.equal(byName.get(name)?.annotations?.readOnlyHint, true);
  }
  for (const name of ['search_fields', 'list_scan_presets']) {
    assert.equal((byName.get(name)?._meta as Record<string, unknown> | undefined)?.ui, undefined, name);
  }
});

test('the ui:// view is listed and readable as an MCP App HTML resource', async () => {
  const client = await connect();
  const { resources } = await client.listResources();
  const listed = resources.find((resource) => resource.uri === RESULTS_VIEW_URI);
  assert.ok(listed);
  assert.equal(listed.mimeType, RESOURCE_MIME_TYPE);
  assert.equal(RESOURCE_MIME_TYPE, 'text/html;profile=mcp-app');
  const read = await client.readResource({ uri: RESULTS_VIEW_URI });
  assert.equal(read.contents.length, 1);
  const [content] = read.contents;
  assert.equal(content.mimeType, RESOURCE_MIME_TYPE);
  assert.ok('text' in content && content.text === RESULTS_VIEW_HTML);
});

test('view HTML is self-contained and its script parses', () => {
  assert.match(RESULTS_VIEW_HTML, /^<!DOCTYPE html>/);
  assert.doesNotMatch(RESULTS_VIEW_HTML, /<script[^>]+src=|<link[^>]+href=|@import|https?:\/\/(?!www\.tradingview\.com\/symbols\/)/);
  const scripts = [...RESULTS_VIEW_HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((match) => match[1]);
  assert.equal(scripts.length, 1);
  assert.doesNotThrow(() => new Function(scripts[0]));
  for (const method of ['ui/initialize', 'ui/notifications/initialized', 'ui/notifications/tool-result', 'ui/notifications/size-changed']) {
    assert.ok(RESULTS_VIEW_HTML.includes(`"${method}"`), method);
  }
  assert.ok(RESULTS_VIEW_HTML.includes('"2026-01-26"'));
});

test('UI-linked tools still return text JSON matching structuredContent', async () => {
  const client = await connect();
  await withFetch(async () => Response.json({
    totalCount: 1,
    data: [{ s: 'NASDAQ:AAPL', d: ['AAPL', 'Apple Inc.', 200.5, 1.25, 1000, 1.1, 3e12, 'NASDAQ', 'delayed_streaming_900'] }],
  }), async () => {
    const result = await client.callTool({ name: 'scan_stocks', arguments: { limit: 1 } });
    assert.notEqual(result.isError, true);
    const content = result.content as Array<{ type: string; text?: string }>;
    const text = content.find((item) => item.type === 'text');
    assert.ok(text?.text);
    assert.deepEqual(JSON.parse(text.text), result.structuredContent);
    const payload = result.structuredContent as { data: Array<{ symbol: string }> };
    assert.equal(payload.data[0].symbol, 'NASDAQ:AAPL');
  });
});
