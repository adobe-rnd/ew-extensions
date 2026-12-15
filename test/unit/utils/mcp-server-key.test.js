import { expect } from '@esm-bundle/chai';
import {
  MCP_SERVER_KEY_MAX_LENGTH, MCP_SERVER_KEY_PATTERN, mcpServerKeyError, suggestMcpServerKey,
} from '../../../blocks/skills/utils/mcp-server-key.js';

describe('mcpServerKeyError', () => {
  it('accepts letters, numbers, hyphens and underscores', () => {
    ['github', 'test-server', 'my_mcp_2', 'AEM'].forEach((key) => {
      expect(mcpServerKeyError(key), key).to.equal('');
    });
  });

  it('leaves empty names to the caller\'s "required" check', () => {
    expect(mcpServerKeyError('')).to.equal('');
    expect(mcpServerKeyError('   ')).to.equal('');
    expect(mcpServerKeyError(undefined)).to.equal('');
  });

  it('ignores surrounding whitespace, which callers trim', () => {
    expect(mcpServerKeyError('  github  ')).to.equal('');
  });

  it('rejects spaces and other characters, suggesting a valid name', () => {
    const error = mcpServerKeyError('Test server');
    expect(error).to.include('no spaces');
    expect(error).to.include('Try "Test-server"');
    expect(mcpServerKeyError('my.mcp')).to.include('Try "my-mcp"');
    expect(mcpServerKeyError('a/b')).to.not.equal('');
  });

  it('caps the name at 30 characters so tool names stay within 64', () => {
    expect(MCP_SERVER_KEY_MAX_LENGTH).to.equal(30);
    expect(mcpServerKeyError('a'.repeat(30))).to.equal('');
    const error = mcpServerKeyError('a'.repeat(31));
    expect(error).to.include('30 characters or fewer');
    expect(error).to.include(`Try "${'a'.repeat(30)}"`);
  });

  it('omits the suggestion when nothing valid is left', () => {
    const error = mcpServerKeyError('!!!');
    expect(error).to.not.equal('');
    expect(error).to.not.include('Try');
  });
});

describe('MCP_SERVER_KEY_PATTERN', () => {
  it('compiles with the v flag that browsers use for the pattern attribute', () => {
    const re = new RegExp(`^(?:${MCP_SERVER_KEY_PATTERN})$`, 'v');
    expect(re.test('test-server')).to.be.true;
    expect(re.test('Test server')).to.be.false;
    expect(re.test('a'.repeat(31))).to.be.false;
  });
});

describe('suggestMcpServerKey', () => {
  it('replaces runs of invalid characters with one hyphen and trims hyphens', () => {
    expect(suggestMcpServerKey('Test server')).to.equal('Test-server');
    expect(suggestMcpServerKey(' my  cool / server! ')).to.equal('my-cool-server');
    expect(suggestMcpServerKey('ok_name')).to.equal('ok_name');
  });

  it('truncates to the maximum length without a trailing hyphen', () => {
    expect(suggestMcpServerKey(`${'a'.repeat(29)} b`)).to.equal('a'.repeat(29));
  });
});
